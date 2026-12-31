"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import dynamic from "next/dynamic";
import Image from "next/image";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useCoralToastSafe } from "@/components/ui/coral-toast";
import {
  ASSET_HOTKEYS,
  LIKE_DOUBLE_MS,
  assetHotkeyOf,
  likeLevelOf,
  promoteHotkeyOf,
  type LikeLevel,
} from "@/lib/asset-hotkeys";
import { handleEditTakeKey } from "@/lib/edit-take-keys";
import { useFrameMarks } from "@/lib/use-frame-marks";
import { MOODBOARD_KEYS, moodboardKeysActive, useMoodboardKeysActive } from "@/components/gallery/moodboard-frame-keys";
import type { PromoteFrame } from "@/components/review-promote/promote-model";
import { useReviewPromote } from "@/components/review-promote/use-review-promote";
import { heroNotice } from "@/lib/world-hero-inserts";
import "./asset-review.css";

type Target = { id: string; src: string; name: string };
export type ArchiveItem = {
  assetId: string;
  archivedAt: number;
  name: string;
  thumb: string | null;
};

/**
 * The archive lives in a small external store instead of a context value, so
 * a card subscribes to its own row only: archiving one picture re-renders
 * that one card (and the dock count), not every memoised tile in the grid.
 */
export type ArchiveStore = {
  active: () => boolean;
  items: () => ArchiveItem[];
  /** When the asset was archived, if it is; undefined otherwise. */
  deleteAt: (assetId: string) => number | undefined;
  /** Optimistic archive / restore before the server query settles. */
  setArchiveOverride: (
    assetId: string,
    archivedAt: number | null | undefined,
    preview?: { name: string; thumb: string | null },
  ) => void;
  trayOpen: () => boolean;
  subscribe: (listener: () => void) => () => void;
  set: (items: ArchiveItem[], active: boolean) => void;
  setTrayOpen: (open: boolean) => void;
  restore: (assetId: string) => void;
  bindRestore: (fn: (assetId: string) => void) => void;
  /** F pressed on a frame, before the server answers: starred or not. */
  starOverride: (assetId: string) => boolean | undefined;
  setStarOverride: (assetId: string, starred: boolean | undefined) => void;
  /**
   * The like level a frame shows (key 1): what 1 just set on it, else its own
   * like plus the owner's super likes. `liked` is the frame's like as its
   * grid query has it.
   */
  likeLevel: (assetId: string, liked: boolean) => LikeLevel;
  /** 1 pressed on a frame whose query said `liked`; undefined clears it. */
  setLikeOverride: (assetId: string, level: LikeLevel | undefined, liked?: boolean) => void;
  /** Whether the frame carries a comment. */
  isNoted: (assetId: string) => boolean;
  /** The owner's marks for every grid: super-liked frames and frames with a comment. */
  setMarks: (superLiked: ReadonlySet<string>, noted: ReadonlySet<string>) => void;
  /** A hero frame on its world page (H), with H's answer applied before the query lands. */
  isHero: (assetId: string) => boolean;
  setHeroIds: (ids: ReadonlySet<string>) => void;
  setHeroOverride: (assetId: string, hero: boolean | undefined) => void;
  /**
   * Frames archived before this page loaded: the grid leaves them out, so an
   * archive clears the gallery on the next refresh (the tray still has them).
   * Empty while "show archived in the grid" is on.
   */
  hiddenIds: () => ReadonlySet<string>;
  showArchived: () => boolean;
  setShowArchived: (show: boolean) => void;
  /** Active collection name when key 2 drops a frame from the open collection. */
  dropLabel: () => string | null;
  setDropLabel: (label: string | null) => void;
};

const SHOW_ARCHIVED_KEY = "lm-show-archived";
const NO_IDS: ReadonlySet<string> = new Set();

const EMPTY_ARCHIVE: ArchiveItem[] = [];

export function createArchiveStore(): ArchiveStore {
  let items = EMPTY_ARCHIVE;
  let mergedItems = EMPTY_ARCHIVE;
  let byId = new Map<string, number>();
  const archiveOverrides = new Map<
    string,
    { archivedAt: number | null; item?: ArchiveItem }
  >();
  // Archived in this visit: stays grayed in place (undo is one key away).
  const loadedAt = Date.now();
  let showArchived = false;
  try {
    showArchived = typeof window !== "undefined" && window.localStorage.getItem(SHOW_ARCHIVED_KEY) === "1";
  } catch {
    showArchived = false;
  }
  let hidden: ReadonlySet<string> = NO_IDS;
  const rebuildArchiveView = () => {
    if (archiveOverrides.size === 0) {
      mergedItems = items;
    } else {
      const next: ArchiveItem[] = [];
      const seen = new Set<string>();
      for (const [assetId, override] of archiveOverrides) {
        if (override.archivedAt !== null && override.item && !byId.has(assetId)) {
          next.push(override.item);
          seen.add(assetId);
        }
      }
      for (const item of items) {
        const override = archiveOverrides.get(item.assetId);
        if (override && override.archivedAt === null) continue;
        if (!seen.has(item.assetId)) {
          next.push(item);
          seen.add(item.assetId);
        }
      }
      mergedItems = next;
    }
    const nextHidden = showArchived
      ? []
      : mergedItems.filter((item) => item.archivedAt < loadedAt).map((item) => item.assetId);
    hidden = nextHidden.length ? new Set(nextHidden) : NO_IDS;
  };
  let active = false;
  let trayOpen = false;
  let restoreFn: (assetId: string) => void = () => {};
  const stars = new Map<string, boolean>();
  let heroIds: ReadonlySet<string> = new Set();
  const heroes = new Map<string, boolean>();
  const likes = new Map<string, { level: LikeLevel; liked: boolean }>();
  let superLiked: ReadonlySet<string> = NO_IDS;
  let noted: ReadonlySet<string> = NO_IDS;
  let dropLabel: string | null = null;
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((listener) => listener());
  return {
    active: () => active,
    items: () => mergedItems,
    deleteAt: (assetId) => {
      const override = archiveOverrides.get(assetId);
      if (override) return override.archivedAt ?? undefined;
      return byId.get(assetId);
    },
    setArchiveOverride: (assetId, archivedAt, preview) => {
      if (archivedAt === undefined) {
        if (!archiveOverrides.delete(assetId)) return;
      } else {
        archiveOverrides.set(assetId, {
          archivedAt,
          item:
            archivedAt !== null
              ? {
                  assetId,
                  archivedAt,
                  name: preview?.name ?? "Archived asset",
                  thumb: preview?.thumb ?? null,
                }
              : undefined,
        });
      }
      rebuildArchiveView();
      emit();
    },
    trayOpen: () => trayOpen,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set: (next, nextActive) => {
      if (next === items && nextActive === active) return;
      items = next;
      active = nextActive;
      byId = new Map(next.map((item) => [item.assetId, item.archivedAt]));
      for (const [assetId, override] of archiveOverrides) {
        if (
          (override.archivedAt !== null && byId.has(assetId)) ||
          (override.archivedAt === null && !byId.has(assetId))
        ) {
          archiveOverrides.delete(assetId);
        }
      }
      rebuildArchiveView();
      if (!mergedItems.length) trayOpen = false;
      emit();
    },
    setTrayOpen: (open) => {
      if (open === trayOpen) return;
      trayOpen = open;
      emit();
    },
    restore: (assetId) => restoreFn(assetId),
    bindRestore: (fn) => {
      restoreFn = fn;
    },
    starOverride: (assetId) => stars.get(assetId),
    setStarOverride: (assetId, starred) => {
      if (stars.get(assetId) === starred) return;
      if (starred === undefined) stars.delete(assetId);
      else stars.set(assetId, starred);
      emit();
    },
    likeLevel: (assetId, liked) => {
      // The press stands until the frame's own query moves: then the server
      // has spoken since, and it wins.
      const pressed = likes.get(assetId);
      if (pressed && pressed.liked === liked) return pressed.level;
      return likeLevelOf(liked, superLiked.has(assetId));
    },
    setLikeOverride: (assetId, level, liked = false) => {
      if (level === undefined) {
        if (!likes.delete(assetId)) return;
      } else {
        likes.set(assetId, { level, liked });
      }
      emit();
    },
    isNoted: (assetId) => noted.has(assetId),
    setMarks: (nextSuperLiked, nextNoted) => {
      superLiked = nextSuperLiked;
      noted = nextNoted;
      emit();
    },
    hiddenIds: () => hidden,
    showArchived: () => showArchived,
    setShowArchived: (show) => {
      if (show === showArchived) return;
      showArchived = show;
      try {
        window.localStorage.setItem(SHOW_ARCHIVED_KEY, show ? "1" : "0");
      } catch {
        // Private mode: the choice lasts for this visit.
      }
      rebuildArchiveView();
      emit();
    },
    isHero: (assetId) => heroes.get(assetId) ?? heroIds.has(assetId),
    setHeroIds: (ids) => {
      heroIds = ids;
      emit();
    },
    setHeroOverride: (assetId, hero) => {
      if (heroes.get(assetId) === hero) return;
      if (hero === undefined) heroes.delete(assetId);
      else heroes.set(assetId, hero);
      emit();
    },
    dropLabel: () => dropLabel,
    setDropLabel: (label) => {
      if (label === dropLabel) return;
      dropLabel = label;
      emit();
    },
  };
}

const INACTIVE_STORE = createArchiveStore();
export const ArchiveStoreContext = createContext<ArchiveStore>(INACTIVE_STORE);
export const useArchiveStore = () => useContext(ArchiveStoreContext);

/** When this asset deletes, if it is archived; undefined otherwise. */
export function useArchivedAt(assetId: string | undefined) {
  const store = useArchiveStore();
  return useSyncExternalStore(
    store.subscribe,
    () => (assetId ? store.deleteAt(assetId) : undefined),
    () => undefined,
  );
}

/** The star F just set on this asset, until the gallery query carries it. */
export function useStarOverride(assetId: string | undefined) {
  const store = useArchiveStore();
  return useSyncExternalStore(
    store.subscribe,
    () => (assetId ? store.starOverride(assetId) : undefined),
    () => undefined,
  );
}

/** The like level this frame shows: none, like or super (key 1). */
export function useLikeLevel(assetId: string | undefined, liked: boolean | undefined): LikeLevel {
  const store = useArchiveStore();
  return useSyncExternalStore(
    store.subscribe,
    () => (assetId ? store.likeLevel(assetId, liked === true) : "none"),
    () => "none",
  );
}

/** Whether this frame carries a comment (the COMMENT chip). */
export function useIsNoted(assetId: string | undefined) {
  const store = useArchiveStore();
  return useSyncExternalStore(
    store.subscribe,
    () => (assetId ? store.isNoted(assetId) : false),
    () => false,
  );
}

/**
 * The owner's private marks on a frame, as chips for the tile's label line
 * (.lm-chips): liked or super liked, and whether it carries a comment.
 */
export function FrameMarkChips({ level, noted }: { level: LikeLevel; noted: boolean }) {
  return (
    <>
      {level === "super" ? (
        <span className="sl" title="Super liked: ready to use (1 takes it off)">Super liked</span>
      ) : level === "like" ? (
        <span className="lk" title="Liked (1 takes it off, 1 twice makes it a super like)">Liked</span>
      ) : null}
      {noted && <span className="nt" title="Has a comment (C opens it)">Comment</span>}
    </>
  );
}

/** Whether this asset is a hero frame on its world page (the HERO chip). */
export function useIsHero(assetId: string | undefined) {
  const store = useArchiveStore();
  return useSyncExternalStore(
    store.subscribe,
    () => (assetId ? store.isHero(assetId) : false),
    () => false,
  );
}

export function useArchiveItems() {
  const store = useArchiveStore();
  return useSyncExternalStore(store.subscribe, store.items, () => EMPTY_ARCHIVE);
}

export function useReviewActive() {
  const store = useArchiveStore();
  return useSyncExternalStore(store.subscribe, store.active, () => false);
}

/** Asset ids the grid leaves out (archived before this page loaded). */
export function useHiddenArchivedIds() {
  const store = useArchiveStore();
  return useSyncExternalStore(store.subscribe, store.hiddenIds, () => NO_IDS);
}

function useShowArchived() {
  const store = useArchiveStore();
  return useSyncExternalStore(store.subscribe, store.showArchived, () => false);
}

function useTrayOpen() {
  const store = useArchiveStore();
  return useSyncExternalStore(store.subscribe, store.trayOpen, () => false);
}

/** The recently archived pieces: how many, and a way to open their tray. */
export function useArchiveTray() {
  const store = useArchiveStore();
  const active = useReviewActive();
  const count = useArchiveItems().length;
  return active ? { count, open: () => store.setTrayOpen(true) } : null;
}

/** Collection label when key 2 drops a frame from the open collection. */
export function useDropLabel() {
  const store = useArchiveStore();
  return useSyncExternalStore(store.subscribe, store.dropLabel, () => null);
}

/**
 * The archived state on a frame: the picture stays visible, grayed, with
 * one small chip that restores. Nothing covers the image. Archive never
 * deletes: only "Delete for good" in the Archive tray does.
 */
export function ArchivedChip({
  assetId,
}: {
  assetId: string;
  /** When it was archived (kept for callers; the chip does not count down). */
  deleteAt?: number;
}) {
  const store = useArchiveStore();
  return (
    <span className="asset-review-chip" data-review-restore>
      <span className="asset-review-chip-label">Archived</span>
      <button
        type="button"
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          store.restore(assetId);
        }}
        aria-label="Restore to the gallery"
        title="Restore (D, or double-click the frame)"
      >
        Restore
      </button>
    </span>
  );
}

/** The keys a hovered picture answers to, for hint rows and the shortcuts list. */
export const FRAME_KEYS = [
  { key: "1", label: "Like" },
  { key: "1 1", label: "Super" },
  { key: "F", label: "Feature" },
  { key: "D", label: "Archive" },
  { key: "H", label: "Hero" },
  { key: "C", label: "Comment" },
  { key: "V", label: "Scene idea" },
  { key: "R", label: "Review" },
] as const;

/**
 * The key hints and the Archive toggle as one segment of the bottom dock, so
 * the two can never sit on top of each other at any width.
 */
export function ReviewDockHints() {
  const store = useArchiveStore();
  const active = useReviewActive();
  const count = useArchiveItems().length;
  const open = useTrayOpen();
  const dropLabel = useDropLabel();
  // On a moodboard the frame keys are the board's: D off the board, Z undo.
  const onBoard = useMoodboardKeysActive();
  if (!active) return null;
  const keys = dropLabel
    ? [...FRAME_KEYS.slice(0, 2), { key: "2", label: "Drop" }, ...FRAME_KEYS.slice(2)]
    : FRAME_KEYS;
  return (
    <div className="asset-review-dock" aria-label="Frame keys">
      <span className="asset-review-dock-keys">
        {onBoard ? MOODBOARD_KEYS.map(({ key, label, title }) => (
          <span key={key} title={title}>
            <kbd>{key}</kbd>
            <span className="asset-review-dock-label">{label}</span>
          </span>
        )) : keys.map(({ key, label }) => (
          <span
            key={key}
            title={
              key === "R"
                ? "R: promote the hovered frame (or the selection) to the director review · Shift+R: to the last place"
                : key === "1"
                  ? "1: like the hovered frame · 1 again takes the like off"
                  : key === "1 1"
                    ? "1 twice, quickly: super like. The image is ready to use."
                    : key === "2" && dropLabel
                      ? `2: drop the hovered frame from ${dropLabel} (stays in the gallery · Z undoes)`
                      : `${key}: ${label} the hovered frame`
            }
          >
            <kbd>{key}</kbd>
            <span className="asset-review-dock-label">{label}</span>
          </span>
        ))}
      </span>
      <button
        type="button"
        className="asset-review-dock-archive"
        onClick={() => store.setTrayOpen(!open)}
        aria-expanded={open}
        aria-label={`Archive tray, ${count} ${count === 1 ? "frame" : "frames"}`}
        data-open={open || undefined}
      >
        Archive
        <span>{count}</span>
      </button>
    </div>
  );
}

/** The same keys, small, in the expanded view's header. */
export function ReviewHeaderHints({ assetId }: { assetId?: string }) {
  const active = useReviewActive();
  const deleteAt = useArchivedAt(assetId);
  const dropLabel = useDropLabel();
  if (!active || !assetId) return null;
  if (deleteAt !== undefined)
    return <ArchivedChip assetId={assetId} deleteAt={deleteAt} />;
  const keys = dropLabel
    ? [...FRAME_KEYS.slice(0, 2), { key: "2", label: "Drop" }, ...FRAME_KEYS.slice(2)]
    : FRAME_KEYS;
  return (
    <span className="asset-review-header-keys" aria-label="Frame keys">
      {keys.map(({ key, label }) => (
        <span
          key={key}
          title={
            key === "2" && dropLabel
              ? `2: drop from ${dropLabel} (stays in the gallery · Z undoes)`
              : undefined
          }
        >
          <kbd>{key}</kbd>
          {label}
        </span>
      ))}
    </span>
  );
}

function ArchiveTrayItem({ item, onPurge, purging }: { item: ArchiveItem; onPurge?: (assetId: string) => void; purging: boolean }) {
  const store = useArchiveStore();
  return (
    <div className="asset-review-archive-item">
      <button
        type="button"
        className="asset-review-archive-image"
        onDoubleClick={() => store.restore(item.assetId)}
        aria-label={`Restore ${item.name} with a double-click`}
      >
        {item.thumb && (
          <Image
            src={item.thumb}
            alt={item.name}
            width={200}
            height={130}
            unoptimized
          />
        )}
      </button>
      <button
        type="button"
        className="asset-review-restore"
        onClick={() => store.restore(item.assetId)}
      >
        Restore
      </button>
      {onPurge && (
        <button
          type="button"
          className="asset-review-purge"
          disabled={purging}
          onClick={() => onPurge(item.assetId)}
          title="Delete this frame for good. It cannot come back."
        >
          Delete for good
        </button>
      )}
    </div>
  );
}

export function ArchiveTray({ ownerUserId }: { ownerUserId?: string } = {}) {
  const store = useArchiveStore();
  const open = useTrayOpen();
  const showArchived = useShowArchived();
  const items = useArchiveItems();
  const purge = useMutation(api.assetReview.purge);
  const [purging, setPurging] = useState(false);
  const [purgeError, setPurgeError] = useState<string>();
  // Michael's explicit cleanup: one frame, or everything in the tray, after a
  // confirm. The only way an archived frame is deleted; each one is journaled.
  const purgeIds = async (ids: string[]) => {
    if (!ownerUserId || !ids.length || purging) return;
    const what = ids.length === 1 ? "this frame" : `these ${ids.length} frames`;
    if (!window.confirm(`Delete ${what} for good? This cannot be undone.`)) return;
    setPurging(true);
    setPurgeError(undefined);
    try {
      for (let start = 0; start < ids.length; start += 25) {
        await purge({ ownerUserId, assetIds: ids.slice(start, start + 25) as Id<"assets">[] });
      }
    } catch (error) {
      setPurgeError(error instanceof Error ? error.message : "Could not delete.");
    } finally {
      setPurging(false);
    }
  };
  useEffect(() => {
    if (!open) return;
    // Escape closes the tray first, before it reaches an open detail view.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      store.setTrayOpen(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, store]);
  if (!open) return null;
  return (
    <aside className="asset-review-tray" aria-label="Archived assets">
      <header>
        <strong>ARCHIVE</strong>
        <button
          type="button"
          onClick={() => store.setTrayOpen(false)}
          aria-label="Close archive"
        >
          ×
        </button>
      </header>
      <p>Archived frames stay here until you restore or delete them. In the gallery they gray out, then leave the grid when the page reloads.</p>
      <label className="asset-review-show-archived">
        <input
          type="checkbox"
          checked={showArchived}
          onChange={(event) => store.setShowArchived(event.target.checked)}
        />
        Show archived frames in the grid
      </label>
      {ownerUserId && items.length > 0 && (
        <button
          type="button"
          className="asset-review-purge all"
          disabled={purging}
          onClick={() => void purgeIds(items.map((item) => item.assetId))}
        >
          {purging ? "Deleting…" : `Delete all ${items.length} for good`}
        </button>
      )}
      {purgeError && <p role="alert">{purgeError}</p>}
      <div className="asset-review-archive-grid">
        {items.map((item) => (
          <ArchiveTrayItem
            key={item.assetId}
            item={item}
            purging={purging}
            onPurge={ownerUserId ? (assetId) => void purgeIds([assetId]) : undefined}
          />
        ))}
        {!items.length && <p>Archive is empty.</p>}
      </div>
    </aside>
  );
}

// Owner only (the note box and the on-frame confirmation): fetched once the
// owner is known, never in a visitor's first load.
type OwnerKit = typeof import("@/components/frame-composer/owner-kit");
const loadOwnerKit = () => import("@/components/frame-composer/owner-kit");
const FrameComposer = dynamic(() => loadOwnerKit().then((kit) => kit.FrameComposer), { ssr: false });

const visibleNode = (node: HTMLElement) => node.getClientRects().length > 0;

/**
 * Where a frame is on screen right now: the picture in the open view when
 * that view shows it, else its tile in the grid.
 */
function frameNodeOf(id: string, hint?: HTMLElement | null): HTMLElement | null {
  const key = CSS.escape(id);
  const detail = Array.from(
    document.querySelectorAll<HTMLElement>(`[data-review-detail][data-review-id="${key}"]`),
  ).find(visibleNode);
  if (detail) return detail.querySelector<HTMLElement>("[data-review-media]") ?? detail;
  if (hint?.isConnected && !hint.hasAttribute("data-review-detail")) return hint;
  return document.querySelector<HTMLElement>(`[data-review-id="${key}"]:not([data-review-detail])`);
}

/** A frame for the promote palette, read off its tile when it is on screen. */
function frameOf(id: string, node?: HTMLElement | null): PromoteFrame {
  const tile =
    node ??
    document.querySelector<HTMLElement>(`[data-review-id="${CSS.escape(id)}"]`);
  return {
    id,
    thumb: tile?.dataset.reviewSrc || undefined,
    name: tile?.dataset.reviewName || undefined,
  };
}

export function AssetReviewControls({
  ownerUserId,
  enabled,
  archiveReady = true,
  selectedAssetIds,
  collectionDrop,
  children,
}: {
  ownerUserId?: string;
  enabled: boolean;
  /** Read the archive only once the first pictures are in: it is a long list. */
  archiveReady?: boolean;
  /** The grid selection: R promotes all of it when several are selected. */
  selectedAssetIds?: string[];
  /** Active in collection mode: key 2 drops the hovered/open frame from this collection. */
  collectionDrop?: {
    label: string;
    onDrop: (assetId: string) => Promise<void> | void;
  } | null;
  children: ReactNode;
}) {
  const { isAuthenticated } = useConvexAuth();
  const active = Boolean(enabled && ownerUserId && isAuthenticated);
  const archived =
    useQuery(
      api.assetReview.list,
      active && archiveReady ? { ownerUserId: ownerUserId! } : "skip",
    ) ?? EMPTY_ARCHIVE;
  const [store] = useState(createArchiveStore);
  const archive = useMutation(api.assetReview.archive);
  const restoreMutation = useMutation(api.assetReview.restore);
  const setStarred = useMutation(api.assets.setAssetStarred);
  const saveStory = useMutation(api.stories.saveStory);
  const addComment = useMutation(api.assetComments.addAssetComment);
  const setHeroInsert = useMutation(api.worldPage.setHeroInsert);
  const heroRows = useQuery(
    api.worldPage.listHeroAssetIds,
    active ? { ownerUserId: ownerUserId! } : "skip",
  );
  const marks = useFrameMarks(active ? ownerUserId : undefined);
  const coral = useCoralToastSafe();
  const notify = useCallback(
    (title: string, warning = false) =>
      coral?.toast(title, undefined, warning ? "warning" : "success", 4000),
    [coral],
  );
  const [editor, setEditor] = useState<{
    target: Target;
    kind: "comment" | "scene";
    key: string;
  } | null>(null);
  const ownerKit = useRef<OwnerKit | null>(null);
  // Key 1: the mark paints on the press; the save follows once a double press
  // can no longer come, and whatever still waits is sent on the way out.
  const likePresses = useRef<ReturnType<OwnerKit["createLikePresses"]> | null>(null);
  const setLikeLevel = useMutation(api.assets.setAssetLikeLevel);
  useEffect(() => {
    if (!active) return;
    let gone = false;
    const flush = () => likePresses.current?.flush();
    void loadOwnerKit().then((kit) => {
      if (gone) return;
      ownerKit.current = kit;
      likePresses.current = kit.createLikePresses({
        doubleMs: LIKE_DOUBLE_MS,
        save: (assetId, level) =>
          setLikeLevel({ ownerUserId: ownerUserId!, assetId: assetId as Id<"assets">, level }),
        onError: (assetId, message) => {
          store.setLikeOverride(assetId, undefined);
          notify(message, true);
        },
      });
    });
    window.addEventListener("pagehide", flush);
    return () => {
      gone = true;
      window.removeEventListener("pagehide", flush);
      flush();
      likePresses.current = null;
    };
  }, [active, ownerUserId, setLikeLevel, store, notify]);
  // The tile C or V was pressed on, so the note opens on that very frame.
  const editorTile = useRef<HTMLElement | null>(null);
  const inFlight = useRef(new Set<string>());
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const {
    open: openPromote,
    sendToLast: promoteToLast,
    isOpen: promoteOpen,
    element: promoteElement,
  } = useReviewPromote({ ownerUserId, active });
  const selection = useRef<string[]>([]);
  const collectionDropRef = useRef<typeof collectionDrop>(null);

  useEffect(() => {
    selection.current = selectedAssetIds ?? [];
  }, [selectedAssetIds]);

  useEffect(() => {
    collectionDropRef.current = active ? (collectionDrop ?? null) : null;
    store.setDropLabel(active && collectionDrop ? collectionDrop.label : null);
  }, [store, active, collectionDrop]);

  useEffect(() => {
    store.set(active ? archived : EMPTY_ARCHIVE, active);
  }, [store, active, archived]);

  useEffect(() => {
    store.setHeroIds(new Set((heroRows ?? []).map((row) => row.assetId as string)));
  }, [store, heroRows]);

  useEffect(() => {
    if (marks) store.setMarks(new Set<string>(marks.superLiked), new Set<string>(marks.noted));
  }, [store, marks]);


  const restore = useCallback(
    async (id: string) => {
      if (!active || inFlight.current.has(id)) return;
      inFlight.current.add(id);
      store.setArchiveOverride(id, null);
      notify("Restored to the gallery");
      try {
        await restoreMutation({
          ownerUserId: ownerUserId!,
          assetId: id as Id<"assets">,
        });
      } catch (error) {
        store.setArchiveOverride(id, undefined);
        notify(
          error instanceof Error ? error.message : "Could not restore asset",
          true,
        );
      } finally {
        if (archiveReady) store.setArchiveOverride(id, undefined);
        inFlight.current.delete(id);
      }
    },
    [active, archiveReady, ownerUserId, restoreMutation, notify, store],
  );

  useEffect(() => {
    store.bindRestore((id) => {
      void restore(id);
    });
  }, [store, restore]);

  useEffect(() => {
    if (!active) return;
    const move = (event: PointerEvent) => {
      pointer.current = { x: event.clientX, y: event.clientY };
    };
    const keydown = (event: KeyboardEvent) => {
      if (promoteOpen) return;
      // The key set and the typing guard live in lib/asset-hotkeys.ts.
      const promoteKey = promoteHotkeyOf(event);
      const key = promoteKey ? null : assetHotkeyOf(event);
      // An edit take under the pointer (or in the wipe) owns 1 (approve) and 2 (discard).
      if ((key === ASSET_HOTKEYS.like || key === ASSET_HOTKEYS.drop) && handleEditTakeKey(event)) {
        event.stopImmediatePropagation();
        return;
      }
      // O belongs to the world page; 2 drops from the open collection when in collection mode.
      if (
        !promoteKey &&
        (!key ||
          key === ASSET_HOTKEYS.open ||
          (key === ASSET_HOTKEYS.drop && !collectionDropRef.current))
      )
        return;
      // On a moodboard (or an image opened from one), D takes the image off
      // that board instead: components/gallery/moodboard-frame-keys.tsx.
      if (
        (key === ASSET_HOTKEYS.archive || key === ASSET_HOTKEYS.drop) &&
        (moodboardKeysActive() || document.querySelector("[data-mb-open]"))
      )
        return;
      // Other open dialogs own their keys. The gallery detail view is allowed.
      const visible = visibleNode;
      if (
        Array.from(
          document.querySelectorAll<HTMLElement>(
            '[role="dialog"]:not([data-asset-detail])',
          ),
        ).some(visible) ||
        document.querySelector('[data-state="open"][role="menu"]')
      )
        return;
      const detail = Array.from(
        document.querySelectorAll<HTMLElement>(
          "[data-review-detail][data-review-id]",
        ),
      ).find(visible);
      // Keep the existing reviewer-note shortcut while inspecting an edit.
      if (
        key === ASSET_HOTKEYS.comment &&
        detail
          ?.querySelector<HTMLElement>('[aria-label="Note for the reviewer"]')
          ?.getClientRects().length
      )
        return;
      if (
        detail?.querySelector<HTMLElement>(".lm-wipe")?.getClientRects()
          .length &&
        (key === ASSET_HOTKEYS.archive || key === ASSET_HOTKEYS.drop)
      )
        return;
      const pointed = pointer.current
        ? document
            .elementFromPoint(pointer.current.x, pointer.current.y)
            ?.closest<HTMLElement>("[data-review-id]")
        : null;
      const focused =
        document.activeElement?.closest<HTMLElement>("[data-review-id]");
      const frame = detail ?? pointed ?? focused;
      if (promoteKey) {
        // R: the open frame; else the selection when several are picked (or
        // when nothing is hovered); else the hovered frame.
        const usable = frame?.dataset.reviewId && frame.dataset.reviewDisabled !== "true" ? frame : null;
        const picked = selection.current;
        const frames: PromoteFrame[] =
          !detail && (picked.length > 1 || (picked.length === 1 && !usable))
            ? picked.map((id) => frameOf(id))
            : usable
              ? [frameOf(usable.dataset.reviewId!, usable)]
              : [];
        if (!frames.length) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (promoteKey === "last") void promoteToLast(frames);
        else openPromote(frames);
        return;
      }
      if (!frame?.dataset.reviewId || frame.dataset.reviewDisabled === "true")
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const target = {
        id: frame.dataset.reviewId,
        src: frame.dataset.reviewSrc ?? "",
        name: frame.dataset.reviewName ?? "Scene",
      };
      if (key === ASSET_HOTKEYS.like) {
        const kit = ownerKit.current;
        const presses = likePresses.current;
        if (!kit || !presses) return;
        const liked = frame.dataset.reviewLiked === "true";
        const next = presses.press(target.id, store.likeLevel(target.id, liked));
        store.setLikeOverride(target.id, next, liked);
        const said = kit.likeFlash(next);
        kit.flashFrame(frameNodeOf(target.id, frame), said.label, said.tone);
      } else if (key === ASSET_HOTKEYS.hero) {
        const was = store.isHero(target.id);
        const pair = event.shiftKey;
        if (!pair) store.setHeroOverride(target.id, !was);
        void setHeroInsert({
          ownerUserId: ownerUserId!,
          assetId: target.id as Id<"assets">,
          action: pair ? "pair" : "toggle",
        })
          .then((result) => notify(heroNotice(result)))
          .catch((error) =>
            notify(error instanceof Error ? error.message : "Could not make it a hero", true),
          )
          .finally(() => store.setHeroOverride(target.id, undefined));
      } else if (key === ASSET_HOTKEYS.feature) {
        // Optimistic: the card repaints from the store this frame; the
        // override clears once the mutation (and so the query) has landed.
        const current = store.starOverride(target.id);
        const next = !(current ?? frame.dataset.reviewStarred === "true");
        store.setStarOverride(target.id, next);
        void setStarred({
          ownerUserId: ownerUserId!,
          assetId: target.id as Id<"assets">,
          starred: next,
        })
          .then(() => notify(next ? "Featured · leads the public page" : "Unfeatured"))
          .catch((error) =>
            notify(error instanceof Error ? error.message : "Could not feature asset", true),
          )
          .finally(() => store.setStarOverride(target.id, undefined));
      } else if (key === ASSET_HOTKEYS.drop) {
        const drop = collectionDropRef.current;
        if (!drop || inFlight.current.has(target.id)) return;
        inFlight.current.add(target.id);
        ownerKit.current?.flashFrame(frameNodeOf(target.id, frame), "Dropped", "coral");
        void Promise.resolve(drop.onDrop(target.id)).finally(() => {
          inFlight.current.delete(target.id);
        });
      } else if (key === ASSET_HOTKEYS.archive) {
        if (inFlight.current.has(target.id)) return;
        // D toggles: on an archived frame it brings the frame back.
        if (store.deleteAt(target.id) !== undefined) {
          void restore(target.id);
          return;
        }
        inFlight.current.add(target.id);
        store.setArchiveOverride(target.id, Date.now(), {
          name: target.name,
          thumb: target.src || null,
        });
        ownerKit.current?.flashFrame(frameNodeOf(target.id, frame), "Archived", "crimson");
        notify("Archived · D restores · delete for good in the Archive tray");
        void archive({
          ownerUserId: ownerUserId!,
          assetId: target.id as Id<"assets">,
        })
          .then(() => {
            if (archiveReady) store.setArchiveOverride(target.id, undefined);
          })
          .catch((error) => {
            store.setArchiveOverride(target.id, undefined);
            notify(
              error instanceof Error ? error.message : "Could not archive asset",
              true,
            );
          })
          .finally(() => inFlight.current.delete(target.id));
      } else {
        // A note already holding words keeps them: the key goes back to it.
        const open = document.querySelector<HTMLTextAreaElement>(".fc textarea");
        if (open?.value.trim()) {
          open.focus({ preventScroll: true });
          return;
        }
        editorTile.current = frame;
        setEditor({
          target,
          kind: key === ASSET_HOTKEYS.comment ? "comment" : "scene",
          key: `asset-note:${crypto.randomUUID()}`,
        });
      }
    };
    window.addEventListener("pointermove", move, { passive: true });
    window.addEventListener("keydown", keydown, true);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("keydown", keydown, true);
    };
  }, [active, archiveReady, ownerUserId, archive, restore, notify, store, setStarred, setHeroInsert, promoteOpen, openPromote, promoteToLast]);

  const editorFrame = useCallback(
    () => (editor ? frameNodeOf(editor.target.id, editorTile.current) : null),
    [editor],
  );

  async function save(body: string) {
    if (!editor) return false;
    try {
      if (editor.kind === "comment") {
        await addComment({
          ownerUserId: ownerUserId!,
          assetId: editor.target.id as Id<"assets">,
          body,
          context: "Gallery hotkey comment on the displayed frame.",
        });
      } else {
        await saveStory({
          ownerUserId: ownerUserId!,
          ingestKey: editor.key,
          title: body.split("\n")[0].slice(0, 200),
          // Stories link a picture only where the text names it (convex/stories.ts).
          body: `${body}\n\nFrame: asset:${editor.target.id}`,
          kind: "idea",
          status: "idea",
          tagNames: ["scene-note", "agent-review"],
          assetIds: [editor.target.id as Id<"assets">],
        });
      }
      ownerKit.current?.flashFrame(editorFrame(), editor.kind === "comment" ? "Comment saved" : "Idea saved", "coral");
      setEditor(null);
      notify(
        editor.kind === "comment"
          ? "Comment saved · queued for your agent"
          : "Saved in Stories / Scripts · ready for agent review",
      );
      return true;
    } catch (error) {
      notify(
        error instanceof Error ? error.message : "Could not save note",
        true,
      );
      return false;
    }
  }

  return (
    <ArchiveStoreContext.Provider value={store}>
      {children}
      {active && <ArchiveTray ownerUserId={ownerUserId} />}
      {promoteElement}
      {active && editor && (
        <FrameComposer
          key={editor.key}
          frame={editorFrame}
          assetId={editor.target.id}
          ownerUserId={ownerUserId!}
          kind={editor.kind}
          onSave={save}
          onClose={() => setEditor(null)}
        />
      )}
    </ArchiveStoreContext.Provider>
  );
}
