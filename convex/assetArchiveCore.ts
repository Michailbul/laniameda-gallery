import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { adjustFolderMemberCounts } from "./folderHelpers";
import { syncPublicCollectionMembership } from "./publicCollectionCounts";
import { assetFolderIds, worldIdOfFolder, worldsOfFolders } from "./worldCore";
import { canActorAccessOwnerUserId } from "./authz";
import {
  archiveEntryForAsset,
  archivedAssetLookup,
  isHiddenSkillExampleAsset,
  syncAssetFolderCountFlags,
} from "./assetVisibility";
import { updateMenuCounts } from "./menuFilterCounts";

// Gallery archive. A project Drop lives on its draft placements only.

/** The world-page hide reason archive sets, so restore undoes only its own hide. */
export const ARCHIVE_HIDE_REASON = "Archived (D)";

export const archiveEntryOf = archiveEntryForAsset;
export const archivedLookup = archivedAssetLookup;

// Bulk curation recounts each affected folder once and syncs public counts
// after changing visibility. Standalone owner actions do both here.
type Touched = Set<Id<"folders">>;

/** Archive one asset; returns when it was archived (the existing time if it already was). */
const ensureArchive = async (
  ctx: MutationCtx,
  ownerUserId: string,
  asset: Doc<"assets">,
  batch?: Touched,
) => {
  const prior = await archiveEntryOf(ctx, asset._id);
  if (prior) return { id: prior._id, archivedAt: prior.archivedAt ?? prior._creationTime, prior };
  const archivedAt = Date.now();
  const id = await ctx.db.insert("assetArchive", { ownerUserId, assetId: asset._id, archivedAt });
  // Off the world page, as the old delete took it off; restore brings it back.
  if (!asset.worldPageHidden) {
    await ctx.db.patch(asset._id, { worldPageHidden: true, worldPageHiddenReason: ARCHIVE_HIDE_REASON });
  }
  await updateMenuCounts(ctx, asset, [], {
    beforeExcluded: isHiddenSkillExampleAsset(asset),
    afterExcluded: true,
  });
  const flagged = await syncAssetFolderCountFlags(ctx, asset._id, true);
  if (batch) {
    for (const folderId of flagged) batch.add(folderId);
  } else if (flagged.length > 0) {
    const deltas = new Map<Id<"folders">, number>();
    for (const folderId of flagged) deltas.set(folderId, -1);
    await adjustFolderMemberCounts(ctx, deltas);
  }
  return { id, archivedAt, prior };
};

export const archiveAsset = async (ctx: MutationCtx, ownerUserId: string, asset: Doc<"assets">) => {
  return (await ensureArchive(ctx, ownerUserId, asset)).archivedAt;
};

export const archiveFromWorld = async (
  ctx: MutationCtx, ownerUserId: string, asset: Doc<"assets">, batch?: Touched,
) => {
  const { id, archivedAt, prior } = await ensureArchive(ctx, ownerUserId, asset, batch);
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
  const removedDeltas = new Map<Id<"folders">, number>();
  for (const link of links) {
    if (removed.has(link.folderId)) {
      if (!link.excludedFromCount) removedDeltas.set(link.folderId, -1);
      await ctx.db.delete(link._id);
    }
  }
  if (primary) await ctx.db.patch(asset._id, { folderId: links.find((l) => !removed.has(l.folderId))?.folderId });
  if (batch) {
    for (const folderId of removed.keys()) batch.add(folderId);
  } else {
    if (removedDeltas.size > 0) {
      await adjustFolderMemberCounts(ctx, removedDeltas);
    }
    await syncPublicCollectionMembership(ctx, asset._id);
  }
  return archivedAt;
};

export const restoreAsset = async (ctx: MutationCtx, entry: Doc<"assetArchive">, batch?: Touched) => {
  const asset = await ctx.db.get(entry.assetId);
  const placement = entry.worldPlacement;
  const keepArchived = Boolean(batch && placement?.previouslyArchived);
  const touched = batch ?? new Set<Id<"folders">>();
  const hiddenSkill = asset ? isHiddenSkillExampleAsset(asset) : false;
  const restoreDeltas = new Map<Id<"folders">, number>();
  if (asset && placement) {
    const current = new Set(await assetFolderIds(ctx, asset));
    const worlds = await worldsOfFolders(ctx, current);
    // A later move wins. Never recreate deleted shelves or follow a reparented shelf.
    if (placement.worldId && (!worlds.size || (worlds.size === 1 && worlds.has(placement.worldId)))) {
      for (const { folderId, createdAt } of placement.links) {
        const folder = await ctx.db.get(folderId);
        if (!folder || !canActorAccessOwnerUserId(entry.ownerUserId, folder.ownerUserId)) continue;
        if (await worldIdOfFolder(ctx, folderId) !== placement.worldId) continue;
        if (!current.has(folderId)) {
          await ctx.db.insert("assetFolders", {
            ownerUserId: entry.ownerUserId,
            assetId: asset._id,
            folderId,
            createdAt,
            ...(keepArchived || hiddenSkill ? { excludedFromCount: true } : {}),
          });
          touched.add(folderId);
          if (!keepArchived && !hiddenSkill) restoreDeltas.set(folderId, 1);
        }
        if (folderId === placement.primary) await ctx.db.patch(asset._id, { folderId });
      }
    }
    if (keepArchived) {
      // Undoing a portfolio drop must leave an earlier Gallery archive intact.
      await ctx.db.patch(entry._id, { worldPlacement: undefined });
      return;
    }
  }
  await ctx.db.delete(entry._id);
  if (asset) {
    const unflagged = await syncAssetFolderCountFlags(ctx, asset._id, hiddenSkill);
    for (const folderId of unflagged) {
      touched.add(folderId);
      if (!hiddenSkill) restoreDeltas.set(folderId, 1);
    }
    await updateMenuCounts(ctx, { ...asset, tagIds: [] }, asset.tagIds, {
      beforeExcluded: true,
      afterExcluded: hiddenSkill,
    });
  }
  if (!batch && touched.size > 0) {
    if (restoreDeltas.size > 0) {
      await adjustFolderMemberCounts(ctx, restoreDeltas);
    }
    if (asset) await syncPublicCollectionMembership(ctx, asset._id);
  }
  if (asset?.worldPageHidden && asset.worldPageHiddenReason === ARCHIVE_HIDE_REASON) {
    await ctx.db.patch(entry.assetId, { worldPageHidden: undefined, worldPageHiddenReason: undefined });
  }
};
