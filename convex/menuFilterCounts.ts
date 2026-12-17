import { makeFunctionReference } from "convex/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { resolveUserIdCandidates } from "./authz";
import { canonicalTagKey, findTagIdsByCanonicalKeys } from "./helpers";
import {
  archiveEntryForAsset,
  archivedAssetLookup,
  isHiddenSkillExampleAsset,
} from "./assetVisibility";

export const listOwnerMenuFilters = async (ctx: QueryCtx, ownerUserId: string) => {
  const rows: Doc<"menuFilters">[] = [];
  const seen = new Set<string>();
  for (const ownerCandidate of resolveUserIdCandidates(ownerUserId)) {
    const rowsForOwner = await ctx.db
      .query("menuFilters")
      .withIndex("by_owner_sortOrder", (q) =>
        q.eq("ownerUserId", ownerCandidate).gte("sortOrder", Number.MIN_SAFE_INTEGER),
      )
      .collect();
    for (const row of rowsForOwner) {
      if (seen.has(row._id)) continue;
      seen.add(row._id);
      rows.push(row);
    }
  }
  return rows.sort(
    (a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt,
  );
};

// Every tags-table doc whose canonical name matches one of the entry's names
// (pre-resolved via the by_canonicalKey index).
export const resolveTagIdsForNames = (
  tagIdsByKey: Map<string, Id<"tags">[]>,
  tagNames: string[] | undefined,
) => {
  const ids: Id<"tags">[] = [];
  for (const name of tagNames ?? []) {
    const key = canonicalTagKey(name);
    if (!key) continue;
    ids.push(...(tagIdsByKey.get(key) ?? []));
  }
  return Array.from(new Set(ids));
};

// A new mapping starts pending so the menu never shows another owner's
// tag links while its scheduled count is waiting to run.
export const pendingMenuCount = { assetCount: 0, countThrough: -1 };

// A newly inserted asset cannot be behind an in-progress scan.
type Asset = Pick<Doc<"assets">, "ownerUserId" | "tagIds" | "assetRole"> & {
  _id?: Id<"assets">;
  _creationTime?: number;
};

export type MenuCountUpdateOptions = {
  /** Override whether the asset was excluded from visible counts before the change. */
  beforeExcluded?: boolean;
  /** Override whether the asset is excluded from visible counts after the change. */
  afterExcluded?: boolean;
  /** Next assetRole when the mutation changes assetRole alongside or without tag changes. */
  nextAssetRole?: Doc<"assets">["assetRole"];
};

// Reuse these lookups within one mutation. A bulk type change can touch
// 500 assets and remove several tags from each before adding a new one.
export function createMenuCountUpdater(ctx: MutationCtx) {
  const menus = new Map<string, Doc<"menuFilters">[]>();
  const keys = new Map<Id<"tags">, string>();
  const archivedCache = new Map<Id<"assets">, boolean>();
  const isArchived = async (assetId: Id<"assets">) => {
    const hit = archivedCache.get(assetId);
    if (hit !== undefined) return hit;
    const archived = Boolean(await archiveEntryForAsset(ctx, assetId));
    archivedCache.set(assetId, archived);
    return archived;
  };
  return async (asset: Asset, next: Id<"tags">[], opts?: MenuCountUpdateOptions) => {
    if (!asset.ownerUserId) return;
    const beforeExcluded =
      opts?.beforeExcluded ??
      (isHiddenSkillExampleAsset(asset) ||
        (asset._id ? await isArchived(asset._id) : false));
    const afterRole = opts && "nextAssetRole" in opts ? opts.nextAssetRole : asset.assetRole;
    const afterExcluded =
      opts?.afterExcluded ??
      (isHiddenSkillExampleAsset({ assetRole: afterRole }) ||
        (asset._id ? await isArchived(asset._id) : false));

    const prevTags = beforeExcluded ? [] : asset.tagIds;
    const nextTags = afterExcluded ? [] : next;

    const before = new Set(prevTags);
    const after = new Set(nextTags);
    if (before.size === after.size && nextTags.every((id) => before.has(id))) return;

    let filters = menus.get(asset.ownerUserId);
    if (!filters) {
      filters = (await listOwnerMenuFilters(ctx, asset.ownerUserId))
        .filter((f) => f.kind === "tag" && f.assetCount !== undefined);
      for (const owner of resolveUserIdCandidates(asset.ownerUserId)) menus.set(owner, filters);
    }
    if (!filters.length) return;
    for (const id of new Set([...before, ...after])) {
      if (!keys.has(id)) keys.set(id, (await ctx.db.get(id))?.canonicalKey ?? "");
    }
    for (const filter of filters) {
      if (filter.assetCount === undefined) continue;
      if (filter.countThrough !== undefined &&
          (asset._creationTime === undefined || asset._creationTime > filter.countThrough)) continue;
      // Count the OR once even when several tags match. usageCount also
      // includes prompts and designs, so it cannot supply an asset count.
      const wanted = new Set(filter.tagNames?.map(canonicalTagKey));
      const matches = (id: Id<"tags">) => wanted.has(keys.get(id) ?? "");
      const delta = Number(nextTags.some(matches)) - Number(prevTags.some(matches));
      if (!delta) continue;
      filter.assetCount = Math.max(0, filter.assetCount + delta);
      await ctx.db.patch(filter._id, { assetCount: filter.assetCount });
    }
  };
}

export const updateMenuCounts = (
  ctx: MutationCtx,
  asset: Asset,
  next: Id<"tags">[],
  opts?: MenuCountUpdateOptions,
) => createMenuCountUpdater(ctx)(asset, next, opts);

const rebuild = makeFunctionReference<"mutation", { ownerUserId: string }>("menuFilterCounts:backfill");
export const scheduleMenuCounts = (ctx: MutationCtx, ownerUserId: string) =>
  ctx.scheduler.runAfter(0, rebuild, { ownerUserId });

// All missing filters share one pass. Each page commits its counts and
// boundary together. A concurrent retag/delete/archive behind the boundary
// updates the stored total. Changes ahead of it will be seen by the next page.
// If a new mapping arrives mid-pass, it starts at the beginning in its own batch.
export const backfill = internalMutation({
  args: { ownerUserId: v.string() },
  returns: v.object({ complete: v.boolean(), scanned: v.number() }),
  handler: async (ctx, { ownerUserId }) => {
    const pending = (await listOwnerMenuFilters(ctx, ownerUserId)).filter(
      (f) => f.kind === "tag" && (f.assetCount === undefined || f.countThrough !== undefined),
    );
    if (!pending.length) return { complete: true, scanned: 0 };
    const through = pending[0].countThrough;
    const batch = pending.filter((f) => f.countThrough === through);
    const byKey = await findTagIdsByCanonicalKeys(
      ctx,
      batch.flatMap((f) => f.tagNames ?? []).map(canonicalTagKey),
    );
    const page = await ctx.db.query("assets")
      .withIndex("by_creation_time", (q) => q.gt("_creationTime", through ?? -1))
      .paginate({ cursor: null, numItems: 250, maximumBytesRead: 2_000_000 });
    const owners = new Set(resolveUserIdCandidates(ownerUserId));
    const isArchived = await archivedAssetLookup(ctx, ownerUserId);
    const owned: Doc<"assets">[] = [];
    for (const asset of page.page) {
      if (!asset.ownerUserId || !owners.has(asset.ownerUserId)) continue;
      if (isHiddenSkillExampleAsset(asset)) continue;
      if (await isArchived(asset._id)) continue;
      owned.push(asset);
    }
    for (const filter of batch) {
      const ids = new Set(resolveTagIdsForNames(byKey, filter.tagNames));
      const matches = owned.filter((a) => a.tagIds.some((id) => ids.has(id))).length;
      await ctx.db.patch(filter._id, {
        assetCount: (filter.assetCount ?? 0) + matches,
        countThrough: page.isDone ? undefined : page.page.at(-1)!._creationTime,
      });
    }
    const complete = page.isDone && batch.length === pending.length;
    if (!complete) await scheduleMenuCounts(ctx, ownerUserId);
    return { complete, scanned: page.page.length };
  },
});

// Resets all tag-kind menu filter totals for one owner and schedules a fresh
// recount (used after visibility rule changes or drift audits).
export const resetAndBackfill = internalMutation({
  args: { ownerUserId: v.string() },
  returns: v.object({ reset: v.number() }),
  handler: async (ctx, { ownerUserId }) => {
    const filters = (await listOwnerMenuFilters(ctx, ownerUserId)).filter(
      (f) => f.kind === "tag",
    );
    for (const filter of filters) {
      await ctx.db.patch(filter._id, pendingMenuCount);
    }
    if (filters.length > 0) await scheduleMenuCounts(ctx, ownerUserId);
    return { reset: filters.length };
  },
});
