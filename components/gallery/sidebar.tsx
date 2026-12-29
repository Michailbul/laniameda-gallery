"use client";

import Image from "next/image";

import { Fragment, useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  BookOpenText,
  ChevronsDownUp,
  ChevronsUpDown,
  Orbit,
  Search as SearchIcon,
  X,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Clapperboard,
  Film,
  FolderOpen,
  Globe,
  Home,
  LayoutGrid,
  Layers,
  MonitorPlay,
  Moon,
  Pencil,
  Plus,
  Sparkles,
  Star,
  Sun,
  Trash2,
  WandSparkles,
  ListChecks,
  Lightbulb,
  Projector,
  Newspaper,
  SlidersHorizontal,
  Send,
  Share2,
  Shuffle,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { isGalleryPath } from "@/lib/gallery-routes";
import { ScrollArea } from "@/components/ui/scroll-area";
import { TelegramLoginButton } from "@/components/telegram-login-button";
import { useTheme } from "@/lib/use-theme";
import { MAIN_DIRECTOR_REVIEW } from "@/components/review-promote/promote-model";
import {
  hasAssetDragPayload,
  readAssetDragPayload,
} from "@/lib/asset-drag";
import {
  collectionGroupKey,
  normalizeCollectionGroup,
  orderChildCollections,
} from "@/lib/collection-groups";
import {
  collectionNameMatches,
  isMarkedWorld,
  partitionWorlds,
} from "@/lib/collection-worlds";

interface User {
  email?: string | null;
  firstName?: string | null;
  username?: string | null;
  photoUrl?: string | null;
}

interface Folder {
  _id: string;
  name: string;
  count?: number;
  /** Set when this collection is nested inside another (one level deep). */
  parentFolderId?: string;
  /** Display group of a child inside its world ("Styles"), and its order. */
  group?: string;
  sortOrder?: number;
  /** A showcased root is a world even without the World mark. */
  showcased?: boolean;
  pinnedAt?: number;
}

interface GallerySidebarProps {
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  onUploadClick: () => void;
  /** Opens the featured shelf — the owner's control over the public home reel. */
  onFeaturedShelf?: () => void;
  featuredShelfActive?: boolean;
  /** Opens the dedicated Storybooks masonry tab. */
  onStorybooksTab?: () => void;
  storybooksTabActive?: boolean;
  onStoriesTab?: () => void;
  storiesTabActive?: boolean;
  /** Opens the Moodboards tab: every board, grouped by world. */
  onMoodboardsTab?: () => void;
  moodboardsTabActive?: boolean;
  /** Opens the Bookmarks tab: saved X posts. */
  onBookmarksTab?: () => void;
  bookmarksTabActive?: boolean;
  /** Links to the public YouTube page (video references). */
  showYouTubeTab?: boolean;
  /** Open Inbox decisions across worlds; undefined hides the Decisions link. */
  inboxOpenCount?: number;
  /** Open decisions per world (root collection id), for the badges on world rows. */
  inboxCountByWorld?: ReadonlyMap<string, number>;
  /** Tasks waiting in the queue (/tasks); undefined hides the Tasks link. */
  tasksOpenCount?: number;
  /** Opens the Motion tab: motion design references with their own filters. */
  onMotionTab?: () => void;
  motionTabActive?: boolean;
  /** Opens the Cinematography tab: camera-move packs and shot references. */
  onCinematographyTab?: () => void;
  cinematographyTabActive?: boolean;
  /** Opens the Skills tab: every saved skill, searchable and filterable. */
  onSkillsTab?: () => void;
  skillsTabActive?: boolean;
  /** Clears any tab overlay and returns to the asset gallery. */
  onGalleryHome?: () => void;
  user?: User | null;
  onSignOut?: () => void;
  folders?: Folder[];
  selectedFolderId?: string | null;
  onFolderSelect?: (folderId: string | null) => void;
  /** When set, collection rows accept dragged gallery assets as drop targets. */
  onAssetsDropOnFolder?: (folderId: string, assetIds: string[]) => void;
  /** Manage any folder-backed row (collection / storybook). */
  onRenameFolder?: (folderId: string, name: string) => Promise<void> | void;
  /** Deletes the folder; its assets stay in the gallery. */
  onDeleteFolder?: (folderId: string) => Promise<void> | void;
  /** Folder ids currently published to the public page (Public / Worlds). */
  showcasedFolderIds?: Set<string>;
  /** Toggle a collection / storybook onto or off the public showcase. */
  onToggleShowcase?: (folderId: string, next: boolean) => void;
  /** Folder ids featured (hero treatment) on the public showcase home. */
  featuredFolderIds?: Set<string>;
  /** Toggle featured; featuring an unpublished set also publishes it. */
  onToggleFeatured?: (folderId: string, next: boolean) => void;
  /** Marks a root collection as a world (it then leads every list). */
  onToggleWorld?: (folderId: string, next: boolean) => void;
  /** Create a sub-collection inside a root collection. */
  onCreateSubCollection?: (
    parentFolderId: string,
    name: string,
  ) => Promise<string | null>;
  /** Create a root collection from the COLLECTIONS section header. */
  onCreateCollection?: (name: string) => Promise<string | null>;
  /** THE taste collection — its members are the showcase inspiration grid. */
  tasteFolderId?: string | null;
  /** Toggle a plain collection as the taste collection (one at a time). */
  onToggleTaste?: (folderId: string, next: boolean) => void;
  /** Opens the public showcase as a visitor sees it (owner preview). */
  onPreviewShowcase?: () => void;
  /** Folder ids with at least one asset in the public gallery. */
  publicFolderIds?: Set<string>;
  /** Publish/unpublish every asset of a collection to the public gallery. */
  onToggleFolderPublic?: (folderId: string, next: boolean) => void;
  /** Collections hidden from the main gallery grid. */
  hiddenFolderIds?: Set<string>;
  /** Hide/show a collection's pieces in the main gallery grid. */
  onToggleHidden?: (folderId: string, next: boolean) => void;
}

export function GallerySidebar({
  collapsed,
  onCollapsedChange,
  onUploadClick,
  onFeaturedShelf,
  featuredShelfActive = false,
  onStorybooksTab,
  storybooksTabActive = false,
  onStoriesTab,
  storiesTabActive = false,
  onMoodboardsTab,
  moodboardsTabActive = false,
  onBookmarksTab,
  bookmarksTabActive = false,
  showYouTubeTab = false,
  inboxOpenCount,
  tasksOpenCount,
  inboxCountByWorld,
  onMotionTab,
  motionTabActive = false,
  onCinematographyTab,
  cinematographyTabActive = false,
  onSkillsTab,
  skillsTabActive = false,
  onGalleryHome,
  user,
  onSignOut,
  folders = [],
  selectedFolderId,
  onFolderSelect,
  onAssetsDropOnFolder,
  onRenameFolder,
  onDeleteFolder,
  showcasedFolderIds,
  onToggleShowcase,
  featuredFolderIds,
  onToggleFeatured,
  onToggleWorld,
  onCreateSubCollection,
  onCreateCollection,
  tasteFolderId,
  onToggleTaste,
  onPreviewShowcase,
  publicFolderIds,
  onToggleFolderPublic,
  hiddenFolderIds,
  onToggleHidden,
}: GallerySidebarProps) {
  const pathname = usePathname();
  // Every gallery view is a URL now (/, /w/…, /storybooks/…); the Gallery item
  // is live on all of them and, there, resets the view in place.
  const isGalleryActive = isGalleryPath(pathname);

  // Root collections whose sub-collections are showing. The selected one
  // (or the parent of a selected sub-collection) is always open.
  // Remembered per browser, so the tree reopens the way it was left.
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() =>
    readExpandedIds(),
  );
  useEffect(() => {
    writeExpandedIds(expandedIds);
  }, [expandedIds]);
  const toggleExpanded = (folderId: string, next?: boolean) =>
    setExpandedIds((prev) => {
      const open = next ?? !prev.has(folderId);
      if (open === prev.has(folderId)) return prev;
      const copy = new Set(prev);
      if (open) copy.add(folderId);
      else copy.delete(folderId);
      return copy;
    });

  // Inline root-collection create (COLLECTIONS header "+").
  const [creatingCollection, setCreatingCollection] = useState(false);
  const [collectionDraft, setCollectionDraft] = useState("");
  const [collectionBusy, setCollectionBusy] = useState(false);

  const submitCollectionDraft = async () => {
    const name = collectionDraft.trim();
    if (!name || !onCreateCollection || collectionBusy) return;
    setCollectionBusy(true);
    try {
      const folderId = await onCreateCollection(name);
      if (folderId) {
        setCreatingCollection(false);
        setCollectionDraft("");
        onFolderSelect?.(folderId);
      }
    } finally {
      setCollectionBusy(false);
    }
  };

  // Inline sub-collection create: which root collection is being added to.
  const [subCreateFor, setSubCreateFor] = useState<string | null>(null);
  const [subDraft, setSubDraft] = useState("");
  const [subBusy, setSubBusy] = useState(false);

  const submitSubDraft = async () => {
    const name = subDraft.trim();
    if (!name || !onCreateSubCollection || !subCreateFor || subBusy) return;
    setSubBusy(true);
    try {
      const folderId = await onCreateSubCollection(subCreateFor, name);
      if (folderId) {
        setSubCreateFor(null);
        setSubDraft("");
      }
    } finally {
      setSubBusy(false);
    }
  };

  // Collections arrive flat; group sub-collections under their parent. A
  // child whose parent isn't in the list (filtered out) renders at root.
  const { rootFolders, childrenByParent } = useMemo(() => {
    const ids = new Set(folders.map((folder) => folder._id));
    const roots: Folder[] = [];
    const children = new Map<string, Folder[]>();
    for (const folder of folders) {
      if (folder.parentFolderId && ids.has(folder.parentFolderId)) {
        const list = children.get(folder.parentFolderId) ?? [];
        list.push(folder);
        children.set(folder.parentFolderId, list);
      } else {
        roots.push(folder);
      }
    }
    // Grouped children lead, group by group; without groups this is the
    // section-then-name order.
    for (const [parentId, childrenForParent] of children) {
      children.set(parentId, orderChildCollections(childrenForParent));
    }
    return { rootFolders: roots, childrenByParent: children };
  }, [folders]);

  // Worlds first, then the shared collections. The search narrows both and
  // opens a root whose folders match, so a child is one keystroke away.
  const [query, setQuery] = useState("");
  const searching = query.trim().length > 0;
  const { visibleWorlds, visibleCollections } = useMemo(() => {
    const { worlds, collections } = partitionWorlds(rootFolders);
    const filter = (roots: Folder[]) =>
      roots.flatMap((folder) => {
        const children = childrenByParent.get(folder._id) ?? [];
        if (!searching) return [{ folder, children, forcedOpen: false }];
        const rootMatch = collectionNameMatches(folder.name, query);
        const childMatches = children.filter((child) =>
          collectionNameMatches(child.name, query),
        );
        if (!rootMatch && childMatches.length === 0) return [];
        return [
          {
            folder,
            children: childMatches.length > 0 ? childMatches : children,
            forcedOpen: childMatches.length > 0,
          },
        ];
      });
    return {
      visibleWorlds: filter(worlds),
      visibleCollections: filter(collections),
    };
  }, [rootFolders, childrenByParent, query, searching]);

  const expandableIds = useMemo(
    () =>
      rootFolders
        .filter((folder) => (childrenByParent.get(folder._id) ?? []).length > 0)
        .map((folder) => folder._id),
    [rootFolders, childrenByParent],
  );
  const allExpanded =
    expandableIds.length > 0 && expandableIds.every((id) => expandedIds.has(id));

  const renderRoot = (
    {
      folder,
      children,
      forcedOpen,
    }: { folder: Folder; children: Folder[]; forcedOpen: boolean },
    world: boolean,
  ) => {
    const open =
      forcedOpen ||
      expandedIds.has(folder._id) ||
      selectedFolderId === folder._id ||
      children.some((child) => child._id === selectedFolderId);
    return (
      <div key={folder._id}>
        <FilterRow
          variant="root"
          label={folder.name}
          count={folder.count}
          inboxCount={inboxCountByWorld?.get(folder._id)}
          inboxHref={`/inbox/${folder._id}`}
          expanded={children.length > 0 ? open : undefined}
          onToggleExpand={
            children.length > 0
              ? () => toggleExpanded(folder._id, !open)
              : undefined
          }
          onDragEnterRow={
            children.length > 0
              ? () => toggleExpanded(folder._id, true)
              : undefined
          }
          active={selectedFolderId === folder._id}
          onClick={() => {
            onFolderSelect?.(
              selectedFolderId === folder._id ? null : folder._id,
            );
            // Opening a root also unfolds it: its folders are the next step.
            if (children.length > 0 && selectedFolderId !== folder._id) {
              toggleExpanded(folder._id, true);
            }
          }}
          onDropAssets={
            onAssetsDropOnFolder
              ? (assetIds) => onAssetsDropOnFolder(folder._id, assetIds)
              : undefined
          }
          onRename={
            onRenameFolder
              ? (name) => onRenameFolder(folder._id, name)
              : undefined
          }
          onDelete={
            onDeleteFolder ? () => onDeleteFolder(folder._id) : undefined
          }
          world={world}
          worldLocked={world && !isMarkedWorld(folder)}
          onToggleWorld={
            onToggleWorld
              ? (next) => onToggleWorld(folder._id, next)
              : undefined
          }
          showcased={showcasedFolderIds?.has(folder._id)}
          onToggleShowcase={
            onToggleShowcase
              ? (next) => onToggleShowcase(folder._id, next)
              : undefined
          }
          featured={featuredFolderIds?.has(folder._id)}
          onToggleFeatured={
            onToggleFeatured
              ? (next) => onToggleFeatured(folder._id, next)
              : undefined
          }
          taste={tasteFolderId === folder._id}
          onToggleTaste={
            onToggleTaste
              ? (next) => onToggleTaste(folder._id, next)
              : undefined
          }
          published={publicFolderIds?.has(folder._id)}
          onTogglePublish={
            onToggleFolderPublic
              ? (next) => onToggleFolderPublic(folder._id, next)
              : undefined
          }
          hidden={hiddenFolderIds?.has(folder._id)}
          onToggleHidden={
            onToggleHidden
              ? (next) => onToggleHidden(folder._id, next)
              : undefined
          }
          onAddSub={
            onCreateSubCollection
              ? () => {
                  setSubCreateFor((prev) =>
                    prev === folder._id ? null : folder._id,
                  );
                  toggleExpanded(folder._id, true);
                  setSubDraft("");
                }
              : undefined
          }
        />
        {subCreateFor === folder._id && (
          <div className="pb-2.5 pl-10 pr-4">
            <input
              autoFocus
              value={subDraft}
              disabled={subBusy}
              onChange={(event) => setSubDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  void submitSubDraft();
                }
                if (event.key === "Escape") {
                  setSubCreateFor(null);
                  setSubDraft("");
                }
              }}
              placeholder={`Folder inside ${folder.name}`}
              className="w-full bg-transparent pb-1 outline-none"
              style={{
                fontSize: "11.5px",
                color: "var(--lm-sidebar-text)",
                borderBottom: "1px solid var(--lm-coral)",
                caretColor: "var(--lm-coral)",
                opacity: subBusy ? 0.5 : 1,
              }}
              aria-label={`New sub-collection inside ${folder.name}`}
            />
          </div>
        )}
        {open && children.length > 0 && (
          <div className="relative pb-1.5">
            {/* The tree's spine: ties a root's folders to it. */}
            <span
              aria-hidden
              className="absolute"
              style={{
                left: "22px",
                top: 0,
                bottom: "8px",
                width: "1px",
                background: "var(--lm-sidebar-divider)",
              }}
            />
            {children.map((child, index) => {
              // A small label opens each display group.
              const groupKey = collectionGroupKey(child.group);
              const previousKey = collectionGroupKey(children[index - 1]?.group);
              const groupLabel =
                groupKey && groupKey !== previousKey
                  ? normalizeCollectionGroup(child.group)
                  : !groupKey && previousKey
                    ? "Other"
                    : undefined;
              return (
                <Fragment key={child._id}>
                  {groupLabel && (
                    <div
                      aria-hidden
                      className="truncate"
                      style={{
                        padding: "8px 12px 3px 34px",
                        fontFamily: "var(--lm-font)",
                        fontSize: "8.5px",
                        fontWeight: 800,
                        letterSpacing: "0.18em",
                        textTransform: "uppercase",
                        color: "var(--lm-sidebar-text-ghost)",
                      }}
                    >
                      {groupLabel}
                    </div>
                  )}
                  <FilterRow
                    variant="child"
                    label={child.name}
                    count={child.count}
                    active={selectedFolderId === child._id}
                    onClick={() =>
                      onFolderSelect?.(
                        selectedFolderId === child._id ? null : child._id,
                      )
                    }
                    onDropAssets={
                      onAssetsDropOnFolder
                        ? (assetIds) => onAssetsDropOnFolder(child._id, assetIds)
                        : undefined
                    }
                    onRename={
                      onRenameFolder
                        ? (name) => onRenameFolder(child._id, name)
                        : undefined
                    }
                    onDelete={
                      onDeleteFolder
                        ? () => onDeleteFolder(child._id)
                        : undefined
                    }
                    published={publicFolderIds?.has(child._id)}
                    onTogglePublish={
                      onToggleFolderPublic
                        ? (next) => onToggleFolderPublic(child._id, next)
                        : undefined
                    }
                    hidden={
                      hiddenFolderIds?.has(child._id) ||
                      hiddenFolderIds?.has(folder._id)
                    }
                    hiddenByParent={
                      !hiddenFolderIds?.has(child._id) &&
                      hiddenFolderIds?.has(folder._id)
                    }
                    onToggleHidden={
                      onToggleHidden
                        ? (next) => onToggleHidden(child._id, next)
                        : undefined
                    }
                  />
                </Fragment>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const sidebarWidth = collapsed
    ? "var(--lm-sidebar-collapsed)"
    : "var(--lm-sidebar-width)";

  return (
    <aside
      className="lm-liquid-glass-sidebar fixed left-0 top-0 z-40 flex h-dvh flex-col overflow-hidden"
      style={{
        width: sidebarWidth,
        transition: `width var(--lm-duration-normal) ease-out`,
        fontFamily: "var(--lm-font)",
      }}
    >
      {/* Header: Logo */}
      <div
        className="flex flex-shrink-0 items-center"
        style={{
          height: "60px",
          padding: collapsed ? "0" : "0 18px",
          justifyContent: collapsed ? "center" : "space-between",
          borderBottom: "1px solid var(--lm-sidebar-divider)",
        }}
      >
        {!collapsed && (
          <div className="flex select-none items-center gap-0">
            <span className="lm-glass-logo-letter">LANIA</span>
            <span
              className="mx-1.5 inline-block"
              style={{
                width: "7px",
                height: "7px",
                background:
                  "linear-gradient(135deg, var(--lm-coral) 0%, rgba(255, 122, 100, 0.65) 100%)",
                transform: "rotate(45deg)",
                flexShrink: 0,
                boxShadow: "0 0 8px rgba(255, 122, 100, 0.45)",
                borderRadius: "1px",
              }}
            />
            <span className="lm-glass-logo-letter">MEDA</span>
          </div>
        )}

        {collapsed && (
          <button
            type="button"
            onClick={() => onCollapsedChange(false)}
            className="group flex h-full w-full items-center justify-center"
            aria-label="Expand sidebar"
            title="Expand sidebar"
          >
            <span
              className="group-hover:hidden"
              style={{
                width: "10px",
                height: "10px",
                background:
                  "linear-gradient(135deg, var(--lm-coral) 0%, rgba(255, 122, 100, 0.65) 100%)",
                transform: "rotate(45deg)",
                flexShrink: 0,
                boxShadow: "0 0 10px rgba(255, 122, 100, 0.5)",
                borderRadius: "1px",
              }}
            />
            <ChevronRight
              className="hidden h-4 w-4 group-hover:block"
              style={{ color: "var(--lm-coral)" }}
            />
          </button>
        )}

        {!collapsed && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onCollapsedChange(true)}
              className="lm-glass-icon-btn"
              aria-label="Collapse sidebar"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Navigation — two columns when open, so the tabs take half the
          height and the collections tree below gets the room. */}
      <div
        className={collapsed ? "flex flex-col py-1" : "grid grid-cols-2 py-1.5"}
        style={{ borderBottom: "1px solid var(--lm-sidebar-divider)" }}
      >
        <NavItem
          icon={Home}
          label="Gallery"
          href="/"
          active={
            isGalleryActive &&
            !storybooksTabActive &&
            !storiesTabActive &&
            !moodboardsTabActive &&
            !bookmarksTabActive &&
            !motionTabActive &&
            !cinematographyTabActive &&
            !skillsTabActive
          }
          collapsed={collapsed}
          onClick={onGalleryHome}
          inPlace={isGalleryActive && Boolean(onGalleryHome)}
        />
        <NavItem
          icon={Plus}
          label="Upload"
          href="#"
          active={false}
          collapsed={collapsed}
          onClick={onUploadClick}
        />
        {onFeaturedShelf && (
          <NavItem
            icon={Star}
            label="Featured"
            href="#"
            active={featuredShelfActive}
            collapsed={collapsed}
            onClick={onFeaturedShelf}
          />
        )}
        {onStorybooksTab && (
          <NavItem
            icon={BookOpen}
            label="Storybooks"
            href="#"
            active={storybooksTabActive}
            collapsed={collapsed}
            onClick={onStorybooksTab}
          />
        )}
        {onStoriesTab && (
          <NavItem icon={BookOpenText} label="Stories" href="#" active={storiesTabActive} collapsed={collapsed} onClick={onStoriesTab} />
        )}
        {tasksOpenCount !== undefined && (
          <NavItem icon={WandSparkles} label="Spark Cards" href="/cards" active={false} collapsed={collapsed} />
        )}
        {onMoodboardsTab && (
          <NavItem icon={LayoutGrid} label="Moodboards" href="#" active={moodboardsTabActive} collapsed={collapsed} onClick={onMoodboardsTab} />
        )}
        {onBookmarksTab && (
          <NavItem
            icon={Bookmark}
            label="Bookmarks"
            href="#"
            active={bookmarksTabActive}
            collapsed={collapsed}
            onClick={onBookmarksTab}
          />
        )}
        {inboxOpenCount !== undefined && (
          <NavItem icon={Layers} label="Decisions" href="/inbox" active={false} collapsed={collapsed} badge={inboxOpenCount} />
        )}
        {inboxOpenCount !== undefined && (
          <NavItem icon={Shuffle} label="Swipe" href="/swipe" active={false} collapsed={collapsed} />
        )}
        {tasksOpenCount !== undefined && (
          <NavItem icon={ListChecks} label="Tasks" href="/tasks" active={false} collapsed={collapsed} badge={tasksOpenCount} />
        )}
        {tasksOpenCount !== undefined && (
          <NavItem icon={Send} label="Midjourney queue" href="/queue" active={false} collapsed={collapsed} />
        )}
        {tasksOpenCount !== undefined && (
          <NavItem icon={Share2} label="Publications" href="/publications" active={false} collapsed={collapsed} />
        )}
        {tasksOpenCount !== undefined && (
          <NavItem icon={Newspaper} label="Newspaper" href="/newspaper" active={false} collapsed={collapsed} />
        )}
        {tasksOpenCount !== undefined && (
          <NavItem icon={Lightbulb} label="Inspiration" href="/inspiration" active={false} collapsed={collapsed} />
        )}
        {tasksOpenCount !== undefined && (
          <NavItem icon={Projector} label="Director review" href={MAIN_DIRECTOR_REVIEW} active={false} collapsed={collapsed} />
        )}
        {tasksOpenCount !== undefined && (
          <NavItem icon={SlidersHorizontal} label="Settings" href="/settings" active={false} collapsed={collapsed} />
        )}
        {showYouTubeTab && (
          <NavItem
            icon={MonitorPlay}
            label="YouTube"
            href="/youtube"
            active={false}
            collapsed={collapsed}
          />
        )}
        {onMotionTab && (
          <NavItem
            icon={Clapperboard}
            label="Motion"
            href="#"
            active={motionTabActive}
            collapsed={collapsed}
            onClick={onMotionTab}
          />
        )}
        {onCinematographyTab && (
          <NavItem
            icon={Film}
            label="Cinematography"
            href="#"
            active={cinematographyTabActive}
            collapsed={collapsed}
            onClick={onCinematographyTab}
          />
        )}
        {onSkillsTab && (
          <NavItem
            icon={BookOpenText}
            label="Skills"
            href="#"
            active={skillsTabActive}
            collapsed={collapsed}
            onClick={onSkillsTab}
          />
        )}
        {onPreviewShowcase && (
          <NavItem
            icon={Globe}
            label="Public / Worlds"
            href="#"
            active={false}
            collapsed={collapsed}
            onClick={onPreviewShowcase}
          />
        )}
      </div>

      {/* Scrollable content */}
      {/* min-h-0 is load-bearing: a flex child defaults to min-height:auto, so
          without it a tall collections list refuses to shrink, grows past the
          aside's h-dvh, and the footer below (theme toggle + profile) gets
          clipped away by overflow-hidden. */}
      <ScrollArea className="min-h-0 flex-1">
        {!collapsed && (
          <div className="flex flex-col">
            {/* Folders — dashboard.tsx controls which folders are passed in
                per scope (all owned collections for "mine", a curated
                public-facing allowlist for "public"), so no scope gate here. */}
            {(folders.length > 0 || Boolean(onCreateCollection)) &&
              onFolderSelect && (
              <div className="pb-4">
                {/* Find + tree controls. The search filters roots and their
                    folders together and opens any root whose folder matches. */}
                <div
                  className="sticky top-0 z-10 flex items-center gap-1.5 px-3 pb-2 pt-3"
                  style={{ background: "var(--lm-sidebar-bg)" }}
                >
                  <label
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5"
                    style={{
                      height: "30px",
                      border: "1px solid var(--lm-sidebar-border)",
                      background: "var(--lm-sidebar-hover-fill)",
                    }}
                  >
                    <SearchIcon
                      className="h-3.5 w-3.5 flex-shrink-0"
                      style={{ color: "var(--lm-sidebar-text-ghost)" }}
                    />
                    <input
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") setQuery("");
                      }}
                      placeholder="Find a world or collection"
                      aria-label="Find a world or collection"
                      className="min-w-0 flex-1 bg-transparent outline-none"
                      style={{
                        fontSize: "11.5px",
                        color: "var(--lm-sidebar-text)",
                        caretColor: "var(--lm-coral)",
                      }}
                    />
                    {query && (
                      <button
                        type="button"
                        onClick={() => setQuery("")}
                        aria-label="Clear search"
                        style={{ color: "var(--lm-sidebar-text-ghost)" }}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </label>
                  {expandableIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedIds(
                          allExpanded ? new Set() : new Set(expandableIds),
                        )
                      }
                      className="lm-glass-icon-btn"
                      aria-label={allExpanded ? "Collapse all" : "Expand all"}
                      title={allExpanded ? "Collapse all" : "Expand all"}
                    >
                      {allExpanded ? (
                        <ChevronsDownUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronsUpDown className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}
                  {onCreateCollection && (
                    <button
                      type="button"
                      onClick={() => {
                        setCreatingCollection((prev) => !prev);
                        setCollectionDraft("");
                      }}
                      className="lm-glass-icon-btn"
                      aria-label="New collection"
                      title="New collection"
                      style={{ color: "var(--lm-coral)" }}
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                {creatingCollection && (
                  <div className="px-4 pb-2.5">
                    <input
                      autoFocus
                      value={collectionDraft}
                      disabled={collectionBusy}
                      onChange={(event) =>
                        setCollectionDraft(event.target.value)
                      }
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          void submitCollectionDraft();
                        }
                        if (event.key === "Escape") {
                          setCreatingCollection(false);
                          setCollectionDraft("");
                        }
                      }}
                      placeholder="Collection name"
                      className="w-full bg-transparent pb-1 outline-none"
                      style={{
                        fontSize: "10px",
                        fontWeight: 600,
                        textTransform: "uppercase",
                        letterSpacing: "0.10em",
                        color: "var(--lm-sidebar-text)",
                        borderBottom: "1px solid var(--lm-coral)",
                        caretColor: "var(--lm-coral)",
                        opacity: collectionBusy ? 0.5 : 1,
                      }}
                      aria-label="New collection name"
                    />
                  </div>
                )}
                {!searching && (
                  <FilterRow
                    variant="root"
                    icon={FolderOpen}
                    label="Everything"
                    active={
                      selectedFolderId === null ||
                      selectedFolderId === undefined
                    }
                    onClick={() => onFolderSelect(null)}
                  />
                )}
                {visibleWorlds.length > 0 && (
                  <SectionLabel
                    icon={Orbit}
                    label="Worlds"
                    count={visibleWorlds.length}
                  />
                )}
                {visibleWorlds.map((entry) => renderRoot(entry, true))}
                {visibleCollections.length > 0 && (
                  <SectionLabel
                    icon={FolderOpen}
                    label="Collections"
                    count={visibleCollections.length}
                  />
                )}
                {visibleCollections.map((entry) => renderRoot(entry, false))}
                {searching &&
                  visibleWorlds.length === 0 &&
                  visibleCollections.length === 0 && (
                    <p
                      className="px-4 py-3"
                      style={{
                        fontSize: "11px",
                        color: "var(--lm-sidebar-text-ghost)",
                      }}
                    >
                      Nothing called &ldquo;{query.trim()}&rdquo;.
                    </p>
                  )}
              </div>
            )}

          </div>
        )}
      </ScrollArea>

      {/* Bottom: Profile */}
      <div className="flex flex-col mt-auto">
        {/* Appearance */}
        <div
          className="px-3 py-2"
          style={{ borderTop: "1px solid var(--lm-sidebar-divider)" }}
        >
          <ThemeToggleRow collapsed={collapsed} />
        </div>

        {/* Profile */}
        <div
          className="px-3 py-3"
          style={{ borderTop: "1px solid var(--lm-sidebar-divider)" }}
        >
          {user ? (
            collapsed ? (
              <div className="flex justify-center">
                <span
                  style={{
                    width: "8px",
                    height: "8px",
                    backgroundColor: "var(--lm-success)",
                    borderRadius: "var(--lm-radius)",
                  }}
                />
              </div>
            ) : (
              <div className="flex items-center gap-2.5">
                {user.photoUrl ? (
                  <Image
                    src={user.photoUrl}
                    alt=""
                    width={28}
                    height={28}
                    unoptimized
                    style={{
                      borderRadius: "999px",
                      objectFit: "cover",
                    }}
                  />
                ) : (
                  <div
                    style={{
                      width: "28px",
                      height: "28px",
                      backgroundColor: "transparent",
                      border: "1px solid var(--lm-sidebar-glass-border)",
                      borderRadius: "999px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: "11px",
                      fontWeight: 900,
                      color: "var(--lm-sidebar-text)",
                    }}
                  >
                    {(user.firstName ?? user.username ?? "U").charAt(0).toUpperCase()}
                  </div>
                )}
                <div className="flex min-w-0 flex-1 flex-col">
                  <span
                    className="truncate"
                    style={{
                      fontSize: "10px",
                      fontWeight: 700,
                      textTransform: "uppercase",
                      letterSpacing: "0.10em",
                      color: "var(--lm-sidebar-text)",
                    }}
                  >
                    {user.username
                      ? `@${user.username}`
                      : user.email ?? user.firstName ?? "USER"}
                  </span>
                  <span
                    style={{
                      fontSize: "8px",
                      fontWeight: 600,
                      textTransform: "uppercase",
                      letterSpacing: "0.12em",
                      color: "var(--lm-success)",
                    }}
                  >
                    ONLINE
                  </span>
                </div>
                {onSignOut && (
                  <button
                    type="button"
                    onClick={onSignOut}
                    aria-label="Sign out"
                    title="Sign out"
                    className="lm-sidebar-text-link shrink-0"
                  >
                    sign out
                  </button>
                )}
              </div>
            )
          ) : collapsed ? (
            <div className="flex justify-center">
              <span
                style={{
                  width: "8px",
                  height: "8px",
                  backgroundColor: "var(--lm-sidebar-text-ghost)",
                  borderRadius: "var(--lm-radius)",
                }}
              />
            </div>
          ) : (
            <TelegramLoginButton size="small" />
          )}
        </div>
      </div>
    </aside>
  );
}

/* Theme toggle — editorial row, same language as the nav (no chrome, the
   label carries the state). Collapsed shows the icon only. */

function ThemeToggleRow({ collapsed }: { collapsed: boolean }) {
  const { theme, toggleTheme } = useTheme();
  const nextTheme = theme === "dark" ? "light" : "dark";
  const Icon = theme === "dark" ? Moon : Sun;
  const title = `Switch to ${nextTheme} theme`;

  if (collapsed) {
    return (
      <button
        type="button"
        onClick={toggleTheme}
        aria-label={title}
        title={title}
        className="flex w-full items-center justify-center py-1.5"
        style={{ color: "var(--lm-sidebar-text-muted)" }}
      >
        <Icon className="h-3.5 w-3.5" strokeWidth={2} />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={title}
      title={title}
      role="switch"
      aria-checked={theme === "light"}
      className="lm-sidebar-text-link flex w-full items-center gap-2 px-1"
    >
      <Icon className="h-3 w-3 shrink-0" strokeWidth={2} />
      <span>theme</span>
      <span className="ml-auto" style={{ color: "var(--lm-sidebar-text-muted)" }}>
        {theme}
      </span>
    </button>
  );
}

/* Nav Item */

function NavItem({
  icon: Icon,
  label,
  href,
  active,
  collapsed,
  onClick,
  badge,
  inPlace = false,
}: {
  icon: React.ElementType;
  label: string;
  href: string;
  active: boolean;
  collapsed: boolean;
  onClick?: () => void;
  /** A count shown beside the label (a dot when collapsed); 0 shows nothing. */
  badge?: number;
  /** The route is already mounted: onClick changes the view and the address
   *  without a page navigation. */
  inPlace?: boolean;
}) {
  const inner = (
    <div
      className="flex w-full items-center"
      style={{
        padding: collapsed ? "12px 0" : "8px 6px 8px 14px",
        justifyContent: collapsed ? "center" : "flex-start",
        gap: collapsed ? "0" : "8px",
        minWidth: 0,
      }}
    >
      <Icon
        className={collapsed ? "h-4 w-4 flex-shrink-0" : "h-3.5 w-3.5 flex-shrink-0"}
        style={{
          color: active
            ? "var(--lm-coral)"
            : "var(--lm-sidebar-text-ghost)",
          transition: "color var(--lm-duration-fast) ease-out",
        }}
      />
      {!collapsed && (
        <span
          className="truncate"
          style={{
            fontSize: "9px",
            fontWeight: active ? 800 : 600,
            textTransform: "uppercase",
            letterSpacing: "0.04em",
          }}
        >
          {label}
        </span>
      )}
      {badge !== undefined && badge > 0 && (collapsed ? (
        <span aria-label={`${badge} open`} className="absolute ml-5 -mt-4 h-[7px] w-[7px]" style={{ borderRadius: 999, background: "var(--lm-coral)" }} />
      ) : (
        <span
          aria-label={`${badge} open`}
          className="ml-auto px-1.5 py-[2px] text-[10px] font-bold leading-none tabular-nums"
          style={{ fontFamily: "var(--lm-font)", borderRadius: "var(--lm-radius)", background: "var(--lm-coral)", color: "var(--lm-paper)" }}
        >
          {badge}
        </span>
      ))}
    </div>
  );

  const sharedClass = "lm-glass-nav-item cursor-pointer";

  // A real route ("/") renders a Link so navigation still works; an onClick, if
  // present, also fires (e.g. Gallery resets any active tab overlay). The "#"
  // sentinel means "no route" — render a plain button.
  if (href && href !== "#") {
    return (
      <Link
        href={href}
        className={`${sharedClass} block`}
        data-active={active ? "true" : "false"}
        title={label}
        onClick={(event) => {
          if (inPlace) event.preventDefault();
          onClick?.();
        }}
      >
        {inner}
      </Link>
    );
  }

  return (
    <button
      type="button"
      className={sharedClass}
      data-active={active ? "true" : "false"}
      onClick={onClick}
      title={label}
    >
      {inner}
    </button>
  );
}

const EXPANDED_STORAGE_KEY = "lm-sidebar-expanded-collections";

function readExpandedIds() {
  try {
    const raw = window.localStorage.getItem(EXPANDED_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(
      Array.isArray(parsed)
        ? parsed.filter((id): id is string => typeof id === "string")
        : [],
    );
  } catch {
    return new Set<string>();
  }
}

function writeExpandedIds(ids: Set<string>) {
  try {
    window.localStorage.setItem(
      EXPANDED_STORAGE_KEY,
      JSON.stringify(Array.from(ids)),
    );
  } catch {
    // Private windows and blocked storage just forget the tree state.
  }
}

/* Section label — WORLDS / COLLECTIONS. */

function SectionLabel({
  icon: Icon,
  label,
  count,
}: {
  icon: React.ElementType;
  label: string;
  count: number;
}) {
  return (
    <div
      className="flex items-center gap-2 px-4 pb-1.5 pt-4"
      style={{ color: "var(--lm-sidebar-text-ghost)" }}
    >
      <Icon className="h-3 w-3 flex-shrink-0" />
      <span
        style={{
          fontSize: "8.5px",
          fontWeight: 800,
          letterSpacing: "0.2em",
          textTransform: "uppercase",
        }}
      >
        {label}
      </span>
      <span
        aria-hidden
        className="h-px flex-1"
        style={{ background: "var(--lm-sidebar-divider)" }}
      />
      <span
        style={{
          fontFamily: "var(--lm-font-mono, var(--lm-font))",
          fontSize: "9px",
          fontWeight: 700,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {count}
      </span>
    </div>
  );
}

/* Filter Row */

function FilterRow({
  icon: Icon,
  label,
  count,
  active,
  onClick,
  onDropAssets,
  onRename,
  onDelete,
  showcased = false,
  onToggleShowcase,
  featured = false,
  onToggleFeatured,
  taste = false,
  onToggleTaste,
  published = false,
  onTogglePublish,
  hidden = false,
  hiddenByParent = false,
  onToggleHidden,
  onAddSub,
  world = false,
  worldLocked = false,
  onToggleWorld,
  variant = "root",
  expanded,
  onToggleExpand,
  onDragEnterRow,
  inboxCount,
  inboxHref,
}: {
  icon?: React.ElementType;
  label: string;
  count?: number;
  /** Open decisions in this world's Inbox; a badge links to it. */
  inboxCount?: number;
  inboxHref?: string;
  active: boolean;
  onClick: () => void;
  /** When set, the row accepts dragged gallery assets. */
  onDropAssets?: (assetIds: string[]) => void;
  /** When set, the row shows hover manage controls. */
  onRename?: (name: string) => Promise<void> | void;
  onDelete?: () => Promise<void> | void;
  /** True when this row is published to the public showcase. */
  showcased?: boolean;
  /** When set, the row shows a public/showcase toggle. */
  onToggleShowcase?: (next: boolean) => void;
  /** True when this row is featured (hero) on the showcase home. */
  featured?: boolean;
  /** When set, the row shows a feature toggle (implies publishing). */
  onToggleFeatured?: (next: boolean) => void;
  /** True when this row is THE taste collection (showcase inspiration grid). */
  taste?: boolean;
  /** When set, the row shows a taste-collection toggle. */
  onToggleTaste?: (next: boolean) => void;
  /** True when at least one of this collection's assets is in the public gallery. */
  published?: boolean;
  /** When set, the row shows a publish-to-public-gallery toggle. */
  onTogglePublish?: (next: boolean) => void;
  /** True when this collection's pieces are left out of the main gallery. */
  hidden?: boolean;
  /** Hidden only because its parent collection is — the toggle is locked. */
  hiddenByParent?: boolean;
  /** When set, the row shows a hide-from-gallery toggle. */
  onToggleHidden?: (next: boolean) => void;
  /** When set, the row shows an add-sub-collection control. */
  onAddSub?: () => void;
  /** True for a world root (marked World, or showcased). */
  world?: boolean;
  /** A showcased world stays a world; the toggle is then read-only. */
  worldLocked?: boolean;
  /** When set, the row shows a mark-as-world toggle. */
  onToggleWorld?: (next: boolean) => void;
  /** "root" is a top-level collection; "child" a folder inside one. */
  variant?: "root" | "child";
  /** Set on a collection that has sub-collections: shows a chevron. */
  expanded?: boolean;
  onToggleExpand?: () => void;
  /** Fires when a drag first hovers the row (auto-expands a parent). */
  onDragEnterRow?: () => void;
}) {
  const [dragOver, setDragOver] = useState(false);
  const [renameDraft, setRenameDraft] = useState<string | null>(null);
  // Two-step delete: first click arms, second executes; leaving disarms.
  const [deleteArmed, setDeleteArmed] = useState(false);
  const manageable = Boolean(
    onRename ||
      onDelete ||
      onToggleShowcase ||
      onToggleFeatured ||
      onToggleTaste ||
      onTogglePublish ||
      onToggleHidden ||
      onToggleWorld ||
      onAddSub,
  );
  const child = variant === "child";

  const commitRename = () => {
    const name = (renameDraft ?? "").trim();
    setRenameDraft(null);
    if (!name || name === label || !onRename) return;
    void onRename(name);
  };

  return (
    // The row is a div so the management controls can be real buttons beside
    // the navigation button (a button cannot contain buttons), reachable by
    // keyboard and revealed on focus as well as hover.
    <div
      className="group lm-glass-filter-row"
      data-active={active ? "true" : "false"}
      onPointerLeave={() => setDeleteArmed(false)}
      onDragOver={
        onDropAssets
          ? (event) => {
              if (!hasAssetDragPayload(event.dataTransfer)) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "copy"; // every sidebar drop ADDS membership
              if (!dragOver) onDragEnterRow?.();
              setDragOver(true);
            }
          : undefined
      }
      onDragLeave={onDropAssets ? () => setDragOver(false) : undefined}
      onDrop={
        onDropAssets
          ? (event) => {
              setDragOver(false);
              if (!hasAssetDragPayload(event.dataTransfer)) return;
              event.preventDefault();
              const assetIds = readAssetDragPayload(event.dataTransfer);
              if (assetIds.length > 0) onDropAssets(assetIds);
            }
          : undefined
      }
      style={{
        paddingTop: 0,
        paddingBottom: 0,
        paddingLeft: 0,
        ...(dragOver
          ? {
              backgroundColor: "rgba(255, 122, 100, 0.14)",
              boxShadow: "inset 0 0 0 2px var(--lm-coral)",
              borderRadius: "8px",
            }
          : {}),
      }}
    >
      <button
        type="button"
        onClick={renameDraft !== null ? undefined : onClick}
        className="flex min-w-0 flex-1 cursor-pointer items-center self-stretch text-left"
        style={{
          gap: child ? "8px" : "6px",
          padding: child ? "5px 0 5px 34px" : "6px 0 6px 8px",
          color: "inherit",
        }}
      >
      {!child && (
        expanded !== undefined && onToggleExpand ? (
          <span
            role="button"
            tabIndex={-1}
            onClick={(event) => {
              event.stopPropagation();
              onToggleExpand();
            }}
            className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-md hover:bg-[var(--lm-sidebar-hover-fill)]"
            style={{ color: "var(--lm-sidebar-text-muted)" }}
            aria-label={expanded ? `Collapse ${label}` : `Expand ${label}`}
            aria-expanded={expanded}
          >
            <ChevronRight
              className="h-3.5 w-3.5"
              style={{
                transform: expanded ? "rotate(90deg)" : undefined,
                transition: "transform var(--lm-duration-fast)",
              }}
            />
          </span>
        ) : (
          <span aria-hidden className="h-5 w-5 flex-shrink-0" />
        )
      )}
      {Icon ? (
        <Icon
          className="h-3 w-3 flex-shrink-0"
          style={{
            color: active
              ? "var(--lm-coral)"
              : "var(--lm-sidebar-text-ghost)",
            transition: "color var(--lm-duration-fast)",
          }}
        />
      ) : null}
      {renameDraft !== null ? (
        <input
          autoFocus
          value={renameDraft}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => setRenameDraft(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") {
              e.preventDefault();
              commitRename();
            } else if (e.key === "Escape") {
              e.preventDefault();
              setRenameDraft(null);
            }
          }}
          onBlur={commitRename}
          className="min-w-0 flex-1 bg-transparent text-left outline-none"
          style={{
            fontSize: "10px",
            fontWeight: 600,
            textTransform: "uppercase",
            letterSpacing: "0.10em",
            color: "var(--lm-sidebar-text)",
            borderBottom: "1px solid var(--lm-coral)",
            caretColor: "var(--lm-coral)",
          }}
          aria-label={`Rename ${label}`}
        />
      ) : (
        <span
          className="min-w-0 flex-1 truncate text-left"
          title={label}
          style={
            child
              ? {
                  fontSize: "11.5px",
                  lineHeight: 1.3,
                  fontWeight: active ? 700 : 500,
                  opacity: hidden && !active ? 0.5 : undefined,
                }
              : {
                  fontSize: "10.5px",
                  lineHeight: 1.3,
                  fontWeight: active ? 800 : 700,
                  textTransform: "uppercase",
                  letterSpacing: "0.07em",
                  color: active ? undefined : "var(--lm-sidebar-text)",
                  opacity: hidden && !active ? 0.5 : undefined,
                }
          }
        >
          {label}
        </span>
      )}
      {renameDraft === null && (
        // Status marks and the count share one fixed column: it never
        // shrinks, so a long name truncates before it reaches the icons.
        <span className="flex shrink-0 items-center gap-1.5">
        {taste && renameDraft === null && (
          <Sparkles
            className="h-2.5 w-2.5 flex-shrink-0"
            style={{ color: "var(--lm-coral)", fill: "var(--lm-coral)" }}
            aria-label="Taste collection — feeds the showcase inspiration grid"
          />
        )}
        {featured && renameDraft === null && (
          <Star
            className="h-2.5 w-2.5 flex-shrink-0"
            style={{ color: "var(--lm-coral)", fill: "var(--lm-coral)" }}
            aria-label="Featured on showcase"
          />
        )}
        {showcased && !featured && renameDraft === null && (
          <Globe
            className="h-2.5 w-2.5 flex-shrink-0"
            style={{ color: "var(--lm-coral)" }}
            aria-label="Public on showcase"
          />
        )}
        {hidden && renameDraft === null && (
          <EyeOff
            className="h-2.5 w-2.5 flex-shrink-0"
            style={{ color: "var(--lm-sidebar-text-ghost)" }}
            aria-label="Hidden from the gallery"
          />
        )}
        {published && renameDraft === null && (
          <Eye
            className="h-2.5 w-2.5 flex-shrink-0"
            style={{ color: "var(--lm-coral)" }}
            aria-label="Has assets in the public gallery"
          />
        )}
        {count !== undefined && renameDraft === null && (
          <span
            style={{
              fontSize: "9px",
              fontVariantNumeric: "tabular-nums",
              color: active
                ? "var(--lm-coral)"
                : "var(--lm-sidebar-text-ghost)",
              fontWeight: 700,
            }}
          >
            {count}
          </span>
        )}
        </span>
      )}
      </button>
      {inboxHref && inboxCount !== undefined && inboxCount > 0 && renameDraft === null && (
        <Link
          href={inboxHref}
          title={`${inboxCount} ${inboxCount === 1 ? "decision" : "decisions"} waiting in this world's Inbox`}
          aria-label={`${label}: ${inboxCount} decisions waiting`}
          className="mr-1 shrink-0 px-1.5 py-[2px] text-[9px] font-bold leading-none tabular-nums transition-opacity hover:opacity-85"
          style={{ fontFamily: "var(--lm-font)", borderRadius: "var(--lm-radius)", background: "var(--lm-coral)", color: "var(--lm-paper)" }}
        >
          {inboxCount}
        </Link>
      )}
      {manageable && renameDraft === null && (
        <span
          className="absolute inset-y-0 right-0 hidden items-center gap-0.5 pl-6 pr-2 group-hover:flex group-focus-within:flex"
          style={{ background: "linear-gradient(to right, transparent, var(--lm-sidebar-bg) 22px)" }}
        >
          {onAddSub && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onAddSub();
              }}
              className="flex h-4 w-4 items-center justify-center rounded-sm focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--lm-coral)]"
              style={{ color: "var(--lm-sidebar-text-ghost)" }}
              aria-label={`New sub-collection inside ${label}`}
              title="New sub-collection"
            >
              <Plus className="h-2.5 w-2.5" />
            </button>
          )}
          {onToggleWorld && (
            <button
              type="button"
              disabled={worldLocked}
              aria-pressed={world}
              onClick={(e) => {
                e.stopPropagation();
                onToggleWorld(!world);
              }}
              className="flex h-4 w-4 items-center justify-center rounded-sm focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--lm-coral)]"
              style={{
                color: world
                  ? "var(--lm-coral)"
                  : "var(--lm-sidebar-text-ghost)",
                opacity: worldLocked ? 0.5 : undefined,
                cursor: worldLocked ? "default" : undefined,
              }}
              aria-label={world ? `Unmark ${label} as a world` : `Mark ${label} as a world`}
              title={
                worldLocked
                  ? "A world: it is showcased publicly"
                  : world
                    ? "A world: listed first everywhere. Click to make it a plain collection."
                    : "Mark as a world: it moves to the top of every collection list."
              }
            >
              <Orbit className="h-2.5 w-2.5" />
            </button>
          )}
          {onToggleTaste && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleTaste(!taste);
              }}
              className="flex h-4 w-4 items-center justify-center rounded-sm focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--lm-coral)]"
              style={{
                color: taste
                  ? "var(--lm-coral)"
                  : "var(--lm-sidebar-text-ghost)",
              }}
              aria-label={
                taste
                  ? `Unset ${label} as taste collection`
                  : `Make ${label} the taste collection`
              }
              title={
                taste
                  ? "This is your taste collection — the showcase inspiration grid. Click to unset."
                  : "Make this THE taste collection: exactly its contents fill the showcase inspiration grid."
              }
            >
              <Sparkles
                className="h-2.5 w-2.5"
                style={taste ? { fill: "var(--lm-coral)" } : undefined}
              />
            </button>
          )}
          {onToggleHidden && (
            <button
              type="button"
              disabled={hiddenByParent}
              aria-pressed={hidden}
              onClick={(e) => {
                e.stopPropagation();
                onToggleHidden(!hidden);
              }}
              className="flex h-4 w-4 items-center justify-center rounded-sm focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--lm-coral)]"
              style={{
                color: hidden
                  ? "var(--lm-coral)"
                  : "var(--lm-sidebar-text-ghost)",
                opacity: hiddenByParent ? 0.5 : undefined,
                cursor: hiddenByParent ? "default" : undefined,
              }}
              aria-label={
                hidden
                  ? `Show ${label} in the gallery`
                  : `Hide ${label} from the gallery`
              }
              title={
                hiddenByParent
                  ? "Hidden because its parent collection is hidden"
                  : hidden
                    ? "Hidden from the gallery. Click to show its pieces in the main grid again."
                    : "Hide from the gallery: its pieces leave the main grid but stay in this collection."
              }
            >
              <EyeOff className="h-2.5 w-2.5" />
            </button>
          )}
          {onTogglePublish && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onTogglePublish(!published);
              }}
              className="flex h-4 w-4 items-center justify-center rounded-sm focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--lm-coral)]"
              style={{
                color: published
                  ? "var(--lm-coral)"
                  : "var(--lm-sidebar-text-ghost)",
              }}
              aria-label={
                published
                  ? `Remove ${label} from the public gallery`
                  : `Publish ${label} to the public gallery`
              }
              title={
                published
                  ? "In the public gallery. Click to make every asset in this collection private."
                  : "Publish: make every asset in this collection visible in the public gallery."
              }
            >
              <Eye className="h-2.5 w-2.5" />
            </button>
          )}
          {onToggleFeatured && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleFeatured(!featured);
              }}
              className="flex h-4 w-4 items-center justify-center rounded-sm focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--lm-coral)]"
              style={{
                color: featured
                  ? "var(--lm-coral)"
                  : "var(--lm-sidebar-text-ghost)",
              }}
              aria-label={
                featured ? `Unfeature ${label}` : `Feature ${label} on showcase`
              }
              title={
                featured
                  ? "Featured on your showcase — click to unfeature"
                  : "Feature on your showcase home (publishes it too)"
              }
            >
              <Star
                className="h-2.5 w-2.5"
                style={featured ? { fill: "var(--lm-coral)" } : undefined}
              />
            </button>
          )}
          {onToggleShowcase && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleShowcase(!showcased);
              }}
              className="flex h-4 w-4 items-center justify-center rounded-sm focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--lm-coral)]"
              style={{
                color: showcased
                  ? "var(--lm-coral)"
                  : "var(--lm-sidebar-text-ghost)",
              }}
              aria-label={
                showcased
                  ? `Remove ${label} from the public page`
                  : `Publish ${label} to the public page`
              }
              title={
                showcased
                  ? "On your public page (Public / Worlds) — click to remove"
                  : "Show as a stack on your public page (Public / Worlds)"
              }
            >
              <Globe className="h-2.5 w-2.5" />
            </button>
          )}
          {onRename && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setRenameDraft(label);
              }}
              className="flex h-4 w-4 items-center justify-center rounded-sm focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--lm-coral)]"
              style={{ color: "var(--lm-sidebar-text-ghost)" }}
              aria-label={`Rename ${label}`}
              title="Rename"
            >
              <Pencil className="h-2.5 w-2.5" />
            </button>
          )}
          {onDelete && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (!deleteArmed) {
                  setDeleteArmed(true);
                  return;
                }
                setDeleteArmed(false);
                void onDelete();
              }}
              className="flex h-4 items-center justify-center gap-0.5 px-0.5 rounded-sm focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--lm-coral)]"
              style={{
                color: deleteArmed
                  ? "var(--lm-coral)"
                  : "var(--lm-sidebar-text-ghost)",
              }}
              aria-label={
                deleteArmed
                  ? `Confirm delete ${label}`
                  : `Delete ${label}`
              }
              title={
                deleteArmed
                  ? "Click again to delete — assets stay in the gallery"
                  : "Delete (assets stay in the gallery)"
              }
            >
              <Trash2 className="h-2.5 w-2.5" />
              {deleteArmed && (
                <span
                  style={{
                    fontSize: "8px",
                    fontWeight: 800,
                    textTransform: "uppercase",
                    letterSpacing: "0.08em",
                  }}
                >
                  sure?
                </span>
              )}
            </button>
          )}
        </span>
      )}
    </div>
  );
}
