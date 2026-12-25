"use client";

import { useEffect, useMemo, useState } from "react";
import { Eye, EyeOff, Globe, Image as ImageIcon, Link2, Orbit, Sparkles, Star } from "lucide-react";
import { groupChildCollections } from "@/lib/collection-groups";
import { isMarkedWorld, isWorldCollection, orderRootCollections } from "@/lib/collection-worlds";
import { collectionRoute, galleryRoutePath, type GalleryRoute } from "@/lib/gallery-routes";
import type { HomeCollection, HomeCollectionAction, HomeCover, HomeGroup } from "./types";

export type FolderRow = {
  _id: string;
  name: string;
  description?: string;
  parentFolderId?: string;
  kind?: string;
  group?: string;
  sortOrder?: number;
  pinnedAt?: number;
  memberCount?: number;
  publicMemberCount?: number;
  worldKey?: string;
  slug?: string;
  showcased?: boolean;
  showcaseFeatured?: boolean;
  tasteCollection?: boolean;
  hiddenFromGallery?: boolean;
  coverAssetId?: string;
};

type Preview = { kind: "image" | "video"; url?: string; thumbUrl?: string; width?: number; height?: number; thumbWidth?: number; thumbHeight?: number };
export type SummaryRow = { _id: string; previewAssets: Preview[] };

const coversOf = (previews: Preview[]): HomeCover[] =>
  previews.flatMap((preview) => {
    // A clip's own url is the clip, never a picture.
    const src = preview.thumbUrl ?? (preview.kind === "image" ? preview.url : undefined);
    return src ? [{ src, width: preview.width ?? preview.thumbWidth, height: preview.height ?? preview.thumbHeight }] : [];
  });

/** Folder rows and their covers, as the walls and lists draw them. Storybooks stay out. */
export function buildCollections(folders: FolderRow[], covers: Map<string, HomeCover[]>): HomeCollection[] {
  const plain = folders.filter((folder) => folder.kind === undefined);
  const childCounts = new Map<string, number>();
  for (const folder of plain) {
    if (folder.parentFolderId) childCounts.set(folder.parentFolderId, (childCounts.get(folder.parentFolderId) ?? 0) + 1);
  }
  const hidden = new Set(plain.filter((folder) => folder.hiddenFromGallery).map((folder) => folder._id));
  const known = new Map(plain.map((folder) => [folder._id, folder]));
  const routeOf = (folder: FolderRow): GalleryRoute => {
    const parent = folder.parentFolderId ? known.get(folder.parentFolderId) : undefined;
    return collectionRoute(parent ? [parent] : [], folder);
  };
  return plain.map((folder) => ({
    id: folder._id,
    name: folder.name,
    description: folder.description,
    parentId: folder.parentFolderId,
    group: folder.group,
    count: folder.memberCount ?? 0,
    childCount: childCounts.get(folder._id) ?? 0,
    isWorld: isWorldCollection(folder),
    hidden: hidden.has(folder._id) || Boolean(folder.parentFolderId && hidden.has(folder.parentFolderId)),
    covers: covers.get(folder._id) ?? [],
    href: galleryRoutePath(routeOf(folder)),
  }));
}

export const isEmptyCollection = (entry: HomeCollection) => entry.count === 0 && entry.childCount === 0;

const CACHE_KEY = "lm-home-walls-1";
type Cached = { owner: string; worlds: HomeCollection[]; collections: HomeCollection[] };
const readCache = (owner: string): Cached | null => {
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "null") as Cached | null;
    return cached?.owner === owner && Array.isArray(cached.worlds) ? cached : null;
  } catch {
    return null;
  }
};

/**
 * The walls and lists. The first paint uses the walls as they were last time
 * (names, sizes and picture addresses, kept in this browser), so a reload
 * shows the worlds at once and the live rows replace them when they land.
 */
export function useHomeCollections({ enabled, ownerUserId, folders, summaries }: {
  enabled: boolean;
  ownerUserId: string;
  folders: FolderRow[] | undefined;
  summaries: SummaryRow[] | undefined;
}) {
  const [cached] = useState(() => (enabled ? readCache(ownerUserId) : null));
  const covers = useMemo(() => new Map((summaries ?? []).map((row) => [row._id, coversOf(row.previewAssets)])), [summaries]);
  const all = useMemo(() => (enabled && folders ? buildCollections(folders, covers) : null), [covers, enabled, folders]);
  const built = useMemo(() => {
    if (!all || !folders) return null;
    const byId = new Map(all.map((entry) => [entry.id, entry]));
    const roots = orderRootCollections(folders.filter((folder) => !folder.parentFolderId && folder.kind === undefined))
      .flatMap((folder) => byId.get(folder._id) ?? []);
    const onWall = (entry: HomeCollection) => !entry.hidden && !isEmptyCollection(entry);
    return {
      worlds: roots.filter((entry) => entry.isWorld && onWall(entry)),
      collections: roots.filter((entry) => !entry.isWorld && onWall(entry)),
      rest: roots.filter((entry) => !onWall(entry)),
    };
  }, [all, folders]);
  const live = built && summaries ? built : null;
  useEffect(() => {
    if (!live) return;
    try {
      const slim = (entry: HomeCollection) => ({ ...entry, description: undefined, covers: entry.covers.slice(0, 1) });
      localStorage.setItem(CACHE_KEY, JSON.stringify({ owner: ownerUserId, worlds: live.worlds.map(slim), collections: live.collections.map(slim) } satisfies Cached));
    } catch {
      // Private window: the next visit waits for the live rows.
    }
  }, [live, ownerUserId]);
  // Folder rows land before their covers: keep the remembered walls until both are in.
  const walls = live ?? (cached ? { worlds: cached.worlds, collections: cached.collections, rest: built?.rest ?? [] } : built ?? { worlds: [], collections: [], rest: [] });
  return {
    ...walls,
    all: all ?? [...walls.worlds, ...walls.collections],
    ready: Boolean(live ?? cached),
  };
}

export const groupsOf = (children: HomeCollection[], folders: FolderRow[]): HomeGroup[] => {
  if (children.length === 0) return [];
  const orderById = new Map(folders.map((folder) => [folder._id, folder.sortOrder]));
  // A folder with nothing in it stands last, so one just made can be found.
  const empty = children.filter(isEmptyCollection);
  const { groups, ungrouped } = groupChildCollections(
    children.filter((child) => !isEmptyCollection(child)).map((child) => ({ ...child, sortOrder: orderById.get(child.id) })),
  );
  return [
    ...(ungrouped.length > 0 ? [{ key: "folders", label: groups.length > 0 ? "Folders" : "", items: ungrouped }] : []),
    ...groups.map((group) => ({ key: group.key, label: group.label, items: group.members })),
    ...(empty.length > 0 ? [{ key: "lm-empty", label: "Empty", items: [...empty].sort((left, right) => left.name.localeCompare(right.name)) }] : []),
  ];
};

export type CollectionSwitches = {
  toggleWorld?: (id: string, next: boolean) => void;
  toggleHidden?: (id: string, next: boolean) => void;
  toggleShowcase?: (id: string, next: boolean) => void;
  toggleFeatured?: (id: string, next: boolean) => void;
  toggleTaste?: (id: string, next: boolean) => void;
  togglePublic?: (id: string, next: boolean) => void;
  uploadCover?: () => void;
  /** The world's public page, when it has one. */
  publicPath?: string;
};

/** The switches of a collection's menu, named by what they do. */
export function collectionActions(folder: FolderRow | undefined, open: boolean, parentHidden: boolean, switches: CollectionSwitches): HomeCollectionAction[] {
  if (!folder) return [];
  const id = folder._id;
  const isRoot = !folder.parentFolderId;
  const actions: HomeCollectionAction[] = [];
  const add = (key: string, label: string, hint: string, icon: HomeCollectionAction["icon"], on: boolean, set: ((id: string, next: boolean) => void) | undefined, options: { disabled?: boolean; ask?: string } = {}) => {
    if (!set) return;
    const confirm = options.ask && !on ? { title: `${options.ask}?`, body: `${folder.name}: anyone on the internet will be able to see it.`, button: "Make public" } : undefined;
    actions.push({ key, label, hint, icon, checked: on, disabled: options.disabled, confirm, onSelect: () => set(id, !on) });
  };
  if (open && switches.uploadCover) actions.push({ key: "cover", label: folder.coverAssetId ? "Change cover" : "Choose a cover", icon: ImageIcon, onSelect: switches.uploadCover });
  if (open && switches.publicPath) {
    const path = switches.publicPath;
    actions.push(
      { key: "pitch", label: "Open the public page", icon: Globe, onSelect: () => window.open(`${path}?public=1`, "_blank", "noopener") },
      { key: "pitch-link", label: "Copy the public link", icon: Link2, onSelect: () => void navigator.clipboard?.writeText(new URL(path, window.location.origin).toString()) },
    );
  }
  if (isRoot) {
    const world = isWorldCollection(folder);
    // A showcased root is a world whatever its own mark says.
    add("world", "World", world ? "Listed with the worlds" : "Moves it up to the worlds", Orbit, world, switches.toggleWorld, { disabled: world && !isMarkedWorld(folder) });
  }
  add("hidden", "Hide from the gallery", "Its pieces leave the main grid and stay in here", EyeOff, parentHidden || Boolean(folder.hiddenFromGallery), switches.toggleHidden, { disabled: parentHidden });
  add("showcase", "On the public page", "Shown on Public / Worlds", Globe, Boolean(folder.showcased), switches.toggleShowcase, { ask: "Put it on the public page" });
  add("featured", "Featured on the public page", "Leads the public home", Star, Boolean(folder.showcaseFeatured), switches.toggleFeatured, { ask: "Feature it on the public page" });
  if (isRoot) add("taste", "Taste collection", "Fills the public inspiration grid", Sparkles, Boolean(folder.tasteCollection), switches.toggleTaste, { ask: "Fill the public inspiration grid from it" });
  add("public", "Pieces are public", "Every piece in here is in the public gallery", Eye, (folder.publicMemberCount ?? 0) > 0, switches.togglePublic, { ask: "Make every piece in here public" });
  return actions;
}
