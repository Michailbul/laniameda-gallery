import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { resolveUserIdCandidates } from "./authz";

const SKILL_EXAMPLE_ROLES = new Set(["skill_example", "workflow_asset"]);

export const isHiddenSkillExampleAsset = (
  asset: Pick<Doc<"assets">, "assetRole">,
) => SKILL_EXAMPLE_ROLES.has(asset.assetRole ?? "");

export const archiveEntryForAsset = async (
  ctx: QueryCtx | MutationCtx,
  assetId: Id<"assets">,
) =>
  await ctx.db
    .query("assetArchive")
    .withIndex("by_asset", (q) => q.eq("assetId", assetId))
    .unique();

/**
 * Memoized point-lookup archive check via `assetArchive.by_asset`.
 * Use this for paginated queries and bounded cover/frame lists instead of
 * `archivedAssetLookup`, which eagerly reads all archived rows (thousands of
 * docs) upfront even when a query only checks a handful of assets.
 */
export const archivedAssetPointLookup = (ctx: QueryCtx | MutationCtx) => {
  const cache = new Map<string, boolean>();
  return async (assetId: Id<"assets">) => {
    const hit = cache.get(assetId);
    if (hit !== undefined) return hit;
    const value = Boolean(await archiveEntryForAsset(ctx, assetId));
    cache.set(assetId, value);
    return value;
  };
};

// Past this many archive rows, archivedAssetLookup goes back to one index read
// per asset. Rows are tiny; this keeps scans far under Convex's document limits.
const ARCHIVE_SCAN_CAP = 8000;

export const archivedAssetLookup = async (
  ctx: QueryCtx | MutationCtx,
  ownerUserId: string,
) => {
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
    const value = Boolean(await archiveEntryForAsset(ctx, assetId));
    cache.set(assetId, value);
    return value;
  };
};

/**
 * True when an asset is excluded from gallery-visible counts (hidden skill
 * examples or archived assets hidden from the owner's grid).
 */
export const isAssetExcludedFromGalleryCounts = async (
  ctx: QueryCtx | MutationCtx,
  asset: Pick<Doc<"assets">, "_id" | "assetRole">,
) => {
  if (isHiddenSkillExampleAsset(asset)) return true;
  return Boolean(await archiveEntryForAsset(ctx, asset._id));
};

/**
 * Syncs `excludedFromCount` on all `assetFolders` links of one asset and
 * returns the folder IDs whose count flag changed.
 */
export const syncAssetFolderCountFlags = async (
  ctx: MutationCtx,
  assetId: Id<"assets">,
  excluded: boolean,
): Promise<Id<"folders">[]> => {
  const links = await ctx.db
    .query("assetFolders")
    .withIndex("by_asset", (q) => q.eq("assetId", assetId))
    .collect();
  const touched: Id<"folders">[] = [];
  for (const link of links) {
    if ((link.excludedFromCount === true) === excluded) continue;
    await ctx.db.patch(link._id, {
      excludedFromCount: excluded ? true : undefined,
    });
    touched.push(link.folderId);
  }
  return touched;
};
