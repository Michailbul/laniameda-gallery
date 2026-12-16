import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { recountFolderMembers } from "./folderHelpers";
import { syncPublicCollectionMembership } from "./publicCollectionCounts";
import { assetFolderIds, worldIdOfFolder, worldsOfFolders } from "./worldCore";
import { canActorAccessOwnerUserId, resolveUserIdCandidates } from "./authz";

// The one archive every surface shares: D on a gallery board (assetReview)
// and D on the director review page (review.setArchived). Soft: a row in
// assetArchive grays the frame out and lists it in the gallery's Archive
// tray; nothing is deleted until "Delete for good" there.

/** The world-page hide reason archive sets, so restore undoes only its own hide. */
export const ARCHIVE_HIDE_REASON = "Archived (D)";

export const archiveEntryOf = async (ctx: QueryCtx | MutationCtx, assetId: Id<"assets">) =>
  await ctx.db
    .query("assetArchive")
    .withIndex("by_asset", (q) => q.eq("assetId", assetId))
    .unique();

// Past this many archive rows, archivedLookup goes back to one index read per
// asset. Rows are tiny; this keeps the scan far under Convex's document limits.
const ARCHIVE_SCAN_CAP = 8000;

/**
 * "Is this asset archived?" for a long list of assets (a review round of
 * thousands of frames). Convex allows 4096 reads per function, so one index
 * read per frame plus one asset read per frame breaks a 2048-frame round.
 * This reads the owner's whole archive in one indexed scan instead, and falls
 * back to per-asset reads only when that archive is very large.
 */
export const archivedLookup = async (ctx: QueryCtx | MutationCtx, ownerUserId: string) => {
  const archived = new Set<string>();
  let complete = true;
  for (const candidate of resolveUserIdCandidates(ownerUserId)) {
    const rows = await ctx.db
      .query("assetArchive")
      .withIndex("by_owner", (q) => q.eq("ownerUserId", candidate))
      .take(ARCHIVE_SCAN_CAP + 1);
    if (rows.length > ARCHIVE_SCAN_CAP) complete = false;
    for (const row of rows) archived.add(row.assetId);
  }
  const cache = new Map<string, boolean>();
  return async (assetId: Id<"assets">) => {
    if (archived.has(assetId)) return true;
    if (complete) return false;
    const hit = cache.get(assetId);
    if (hit !== undefined) return hit;
    const value = Boolean(await archiveEntryOf(ctx, assetId));
    cache.set(assetId, value);
    return value;
  };
};

/** Archive one asset; returns when it was archived (the existing time if it already was). */
const ensureArchive = async (ctx: MutationCtx, ownerUserId: string, asset: Doc<"assets">) => {
  const prior = await archiveEntryOf(ctx, asset._id);
  if (prior) return { id: prior._id, archivedAt: prior.archivedAt ?? prior._creationTime, prior };
  const archivedAt = Date.now();
  const id = await ctx.db.insert("assetArchive", { ownerUserId, assetId: asset._id, archivedAt });
  // Off the world page, as the old delete took it off; restore brings it back.
  if (!asset.worldPageHidden) {
    await ctx.db.patch(asset._id, { worldPageHidden: true, worldPageHiddenReason: ARCHIVE_HIDE_REASON });
  }
  return { id, archivedAt, prior };
};

export const archiveAsset = async (ctx: MutationCtx, ownerUserId: string, asset: Doc<"assets">) => {
  return (await ensureArchive(ctx, ownerUserId, asset)).archivedAt;
};

// Bulk curation recounts each affected folder once and syncs public counts
// after changing visibility. Standalone owner actions do both here.
type Touched = Set<Id<"folders">>;

export const archiveFromWorld = async (
  ctx: MutationCtx, ownerUserId: string, asset: Doc<"assets">, batch?: Touched,
) => {
  const { id, archivedAt, prior } = await ensureArchive(ctx, ownerUserId, asset);
  if (prior?.worldPlacement) return archivedAt;
  const links = await ctx.db.query("assetFolders").withIndex("by_asset", (q) => q.eq("assetId", asset._id)).collect();
  const membership = new Map(links.map((link) => [link.folderId, link.createdAt]));
  // Legacy frames sometimes have only a primary folder and no join.
  if (asset.folderId && !membership.has(asset.folderId)) membership.set(asset.folderId, asset.createdAt);
  let worldId: Id<"folders"> | undefined;
  const removed = new Map<Id<"folders">, number>();
  for (const [folderId, createdAt] of membership) {
    const root = await worldIdOfFolder(ctx, folderId);
    if (!root) continue;
    if (worldId && worldId !== root) {
      // Preserve ambiguous legacy memberships. Keep an empty snapshot so
      // portfolio restore can still undo its archive, even for an unfiled frame.
      removed.clear();
      worldId = undefined;
      break;
    }
    worldId = root;
    removed.set(folderId, createdAt);
  }
  const primary = asset.folderId && removed.has(asset.folderId) ? asset.folderId : undefined;
  await ctx.db.patch(id, {
    worldPlacement: {
      worldId, primary, previouslyArchived: Boolean(prior),
      links: [...removed].map(([folderId, createdAt]) => ({ folderId, createdAt })),
    },
  });
  for (const link of links) {
    if (removed.has(link.folderId)) await ctx.db.delete(link._id);
  }
  if (primary) await ctx.db.patch(asset._id, { folderId: links.find((l) => !removed.has(l.folderId))?.folderId });
  if (batch) {
    for (const id of removed.keys()) batch.add(id);
  } else {
    await recountFolderMembers(ctx, removed.keys());
    await syncPublicCollectionMembership(ctx, asset._id);
  }
  return archivedAt;
};

export const restoreAsset = async (ctx: MutationCtx, entry: Doc<"assetArchive">, batch?: Touched) => {
  const asset = await ctx.db.get(entry.assetId);
  const placement = entry.worldPlacement;
  if (asset && placement) {
    const current = new Set(await assetFolderIds(ctx, asset));
    const worlds = await worldsOfFolders(ctx, current);
    const touched = batch ?? new Set<Id<"folders">>();
    // A later move wins. Never recreate deleted shelves or follow a reparented shelf.
    if (placement.worldId && (!worlds.size || (worlds.size === 1 && worlds.has(placement.worldId)))) {
      for (const { folderId, createdAt } of placement.links) {
        const folder = await ctx.db.get(folderId);
        if (!folder || !canActorAccessOwnerUserId(entry.ownerUserId, folder.ownerUserId)) continue;
        if (await worldIdOfFolder(ctx, folderId) !== placement.worldId) continue;
        if (!current.has(folderId)) {
          await ctx.db.insert("assetFolders", { ownerUserId: entry.ownerUserId, assetId: asset._id, folderId, createdAt });
          touched.add(folderId);
        }
        if (folderId === placement.primary) await ctx.db.patch(asset._id, { folderId });
      }
    }
    if (!batch) {
      await recountFolderMembers(ctx, touched);
      await syncPublicCollectionMembership(ctx, asset._id);
    } else if (placement.previouslyArchived) {
      // Undoing a portfolio drop must leave an earlier Gallery archive intact.
      await ctx.db.patch(entry._id, { worldPlacement: undefined });
      return;
    }
  }
  await ctx.db.delete(entry._id);
  if (asset?.worldPageHidden && asset.worldPageHiddenReason === ARCHIVE_HIDE_REASON) {
    await ctx.db.patch(entry.assetId, { worldPageHidden: undefined, worldPageHiddenReason: undefined });
  }
};
