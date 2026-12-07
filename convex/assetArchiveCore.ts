import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { resolveUserIdCandidates } from "./authz";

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
export const archiveAsset = async (ctx: MutationCtx, ownerUserId: string, asset: Doc<"assets">) => {
  const existing = await archiveEntryOf(ctx, asset._id);
  if (existing) return existing.archivedAt ?? existing._creationTime;
  const archivedAt = Date.now();
  await ctx.db.insert("assetArchive", { ownerUserId, assetId: asset._id, archivedAt });
  // Off the world page, as the old delete took it off; restore brings it back.
  if (!asset.worldPageHidden) {
    await ctx.db.patch(asset._id, { worldPageHidden: true, worldPageHiddenReason: ARCHIVE_HIDE_REASON });
  }
  return archivedAt;
};

/** Bring an archived asset back; false when it was not archived. */
export const restoreAsset = async (ctx: MutationCtx, entry: Doc<"assetArchive">) => {
  await ctx.db.delete(entry._id);
  const asset = await ctx.db.get(entry.assetId);
  if (asset?.worldPageHidden && asset.worldPageHiddenReason === ARCHIVE_HIDE_REASON) {
    await ctx.db.patch(entry.assetId, { worldPageHidden: undefined, worldPageHiddenReason: undefined });
  }
};
