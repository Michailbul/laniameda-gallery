import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { stageOfModel, type ReviewStage } from "../lib/review-stage";

export type ReviewItemMediaCache = {
  kind: "image" | "video";
  width: number;
  height: number;
  thumbs: Array<{ src: string; w: number }>;
  original?: string;
  modelStage?: ReviewStage;
};

/**
 * Compact, self-contained media projection for a review item (~250 bytes vs
 * ~5 KB full `assets` doc). Only built when no expiring Convex `_storage`
 * signed URL is required (i.e. R2 keys or external URLs only).
 */
export const buildReviewMediaCache = (asset: Doc<"assets">): ReviewItemMediaCache | undefined => {
  const needsSignedCard = !asset.thumbR2Key && Boolean(asset.thumbStorageId);
  const needsSignedOriginal = !asset.r2Key && Boolean(asset.storageId);
  if (needsSignedCard || needsSignedOriginal) return undefined;

  const thumbs: Array<{ src: string; w: number }> = [];
  for (const variant of asset.thumbVariants ?? []) {
    thumbs.push({ src: variant.r2Key, w: variant.width });
  }
  if (asset.thumbR2Key) {
    thumbs.push({ src: asset.thumbR2Key, w: asset.thumbWidth ?? asset.width ?? 1440 });
  }
  const original = asset.r2Key ?? asset.sourceUrl;
  if (thumbs.length === 0 && original && asset.kind === "image") {
    thumbs.push({ src: original, w: asset.width ?? 2048 });
  }
  thumbs.sort((a, b) => a.w - b.w);

  const modelStage = stageOfModel(asset.modelName);
  return {
    kind: asset.kind,
    width: asset.width ?? asset.thumbWidth ?? 1600,
    height: asset.height ?? asset.thumbHeight ?? 900,
    thumbs,
    ...(original ? { original } : {}),
    ...(modelStage ? { modelStage } : {}),
  };
};

/**
 * Clear cached review media whenever an asset's image/thumbnail changes or the
 * asset is deleted so `review:page` falls back to live `assets` (or drops a
 * deleted asset) on its next read.
 */
export const invalidateReviewMediaCacheForAsset = async (
  ctx: MutationCtx,
  assetId: Id<"assets">,
) => {
  const rows = await ctx.db
    .query("reviewItems")
    .withIndex("by_asset", (q) => q.eq("assetId", assetId))
    .collect();
  for (const row of rows) {
    if (row.mediaCache !== undefined) {
      await ctx.db.patch(row._id, { mediaCache: undefined });
    }
  }
};
