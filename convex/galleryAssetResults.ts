import { internalQuery, type QueryCtx } from "./_generated/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { dedupeIds } from "./helpers";
import { buildR2PublicUrl, resolveAssetThumbUrl, resolveAssetUrl } from "./r2_url";
import {
  assetRoleValidator,
  agentDescriptionSourceValidator,
  bookmarkSummaryValidator,
  cinemaMetadataValidator,
  midjourneyMetadataValidator,
  generationTypeValidator,
  ingestSourceValidator,
  optionalPillarValidator,
  shotCardValidator,
} from "./validators";

export const galleryAssetResultValidator = v.object({
  _id: v.id("assets"),
  _creationTime: v.number(),
  ownerUserId: v.optional(v.string()),
  name: v.optional(v.string()),
  orderPriority: v.optional(v.number()),
  pinnedAt: v.optional(v.number()),
  kind: v.union(v.literal("image"), v.literal("video")),
  storageId: v.optional(v.id("_storage")),
  thumbStorageId: v.optional(v.id("_storage")),
  r2Key: v.optional(v.string()),
  r2Bucket: v.optional(v.string()),
  thumbR2Key: v.optional(v.string()),
  thumbR2Bucket: v.optional(v.string()),
  sourceUrl: v.optional(v.string()),
  fileName: v.optional(v.string()),
  description: v.optional(v.string()),
  agentDescription: v.optional(v.string()),
  agentDescriptionSource: v.optional(agentDescriptionSourceValidator),
  shotCard: v.optional(shotCardValidator),
  contentType: v.optional(v.string()),
  size: v.optional(v.number()),
  width: v.optional(v.number()),
  height: v.optional(v.number()),
  thumbSize: v.optional(v.number()),
  thumbWidth: v.optional(v.number()),
  thumbHeight: v.optional(v.number()),
  promptId: v.optional(v.id("prompts")),
  designInspirationId: v.optional(v.id("designInspirations")),
  bookmarkId: v.optional(v.id("bookmarks")),
  // The saved post behind a bookmark asset; the grid renders it as a post card.
  bookmark: v.optional(bookmarkSummaryValidator),
  promptText: v.optional(v.string()),
  tagIds: v.array(v.id("tags")),
  tagNames: v.array(v.string()),
  folderId: v.optional(v.id("folders")),
  folderIds: v.array(v.id("folders")),
  modelName: v.optional(v.string()),
  isPublic: v.optional(v.boolean()),
  isFeatured: v.optional(v.boolean()),
  isLiked: v.optional(v.boolean()),
  likedAt: v.optional(v.number()),
  // The owner's super like ("ready to use"). Owner reads only: public
  // results never carry it.
  superLikedAt: v.optional(v.number()),
  starredAt: v.optional(v.number()),
  starNote: v.optional(v.string()),
  curatedByUserId: v.optional(v.string()),
  curatedAt: v.optional(v.number()),
  pillar: optionalPillarValidator,
  generationType: generationTypeValidator,
  assetRole: assetRoleValidator,
  ingestSource: ingestSourceValidator,
  assetPackId: v.optional(v.id("assetPacks")),
  packSlotIndex: v.optional(v.number()),
  cinemaMetadata: cinemaMetadataValidator,
  // Set by getGalleryAsset only, so grid pages stay slim.
  midjourneyMetadata: midjourneyMetadataValidator,
  createdAt: v.number(),
  url: v.optional(v.string()),
  thumbUrl: v.optional(v.string()),
  // Grid renditions below the card thumb, smallest first, for the tile srcset.
  thumbVariants: v.optional(v.array(v.object({ width: v.number(), height: v.number(), url: v.string() }))),
});

export const scoredGalleryAssetResultValidator = v.object({
  ...galleryAssetResultValidator.fields,
  score: v.number(),
  // Raw cosine similarity per search lane, when that lane matched.
  visualScore: v.optional(v.number()),
  textScore: v.optional(v.number()),
});

const resolvePromptTextMap = async (ctx: QueryCtx, assets: Doc<"assets">[]) => {
  const promptIds = dedupeIds(
    assets
      .map((asset) => asset.promptId)
      .filter((promptId): promptId is Id<"prompts"> => Boolean(promptId)),
  );

  if (promptIds.length === 0) {
    return new Map<Id<"prompts">, string>();
  }

  const promptEntries = await Promise.all(
    promptIds.map(async (promptId) => {
      const prompt = await ctx.db.get(promptId);
      return [promptId, prompt?.text] as const;
    }),
  );

  const promptTextById = new Map<Id<"prompts">, string>();
  for (const [promptId, promptText] of promptEntries) {
    if (promptText) {
      promptTextById.set(promptId, promptText);
    }
  }

  return promptTextById;
};

const resolveTagNameMap = async (ctx: QueryCtx, assets: Doc<"assets">[]) => {
  const tagIds = dedupeIds(assets.flatMap((asset) => asset.tagIds));

  if (tagIds.length === 0) {
    return new Map<Id<"tags">, string>();
  }

  const tagEntries = await Promise.all(
    tagIds.map(async (tagId) => {
      const tag = await ctx.db.get(tagId);
      return [tagId, tag?.name] as const;
    }),
  );

  const tagNameById = new Map<Id<"tags">, string>();
  for (const [tagId, tagName] of tagEntries) {
    if (tagName) {
      tagNameById.set(tagId, tagName);
    }
  }

  return tagNameById;
};

const resolveBookmarkMap = async (ctx: QueryCtx, assets: Doc<"assets">[]) => {
  const bookmarkIds = dedupeIds(
    assets
      .map((asset) => asset.bookmarkId)
      .filter((bookmarkId): bookmarkId is Id<"bookmarks"> => Boolean(bookmarkId)),
  );
  const bookmarkById = new Map<Id<"bookmarks">, Doc<"bookmarks">>();
  if (bookmarkIds.length === 0) {
    return bookmarkById;
  }
  const rows = await Promise.all(bookmarkIds.map((bookmarkId) => ctx.db.get(bookmarkId)));
  for (const row of rows) {
    if (row) bookmarkById.set(row._id, row);
  }
  return bookmarkById;
};

export const toBookmarkSummary = (row: Doc<"bookmarks">) => ({
  _id: row._id,
  platform: row.platform,
  externalId: row.externalId,
  url: row.url,
  authorName: row.authorName,
  authorHandle: row.authorHandle,
  authorAvatarUrl: row.authorAvatarUrl,
  authorVerified: row.authorVerified,
  text: row.text,
  lang: row.lang,
  postedAt: row.postedAt,
  media: row.media,
  quotedPost: row.quotedPost,
  metrics: row.metrics,
  userNote: row.userNote,
  savedAt: row.createdAt,
});

const resolveFolderIdsMap = async (ctx: QueryCtx, assets: Doc<"assets">[]) => {
  const entries = await Promise.all(
    assets.map(async (asset) => {
      const links = await ctx.db
        .query("assetFolders")
        .withIndex("by_asset", (q) => q.eq("assetId", asset._id))
        .collect();
      return [
        asset._id,
        dedupeIds([
          asset.folderId,
          ...links.map((link) => link.folderId),
        ].filter((folderId): folderId is Id<"folders"> => Boolean(folderId))),
      ] as const;
    }),
  );

  return new Map(entries);
};

export const hydrateGalleryAssetResults = async (
  ctx: QueryCtx,
  assets: Doc<"assets">[],
  options: {
    folderIdsByAssetId?: Map<Id<"assets">, Id<"folders">[]>;
    /** The owner is reading: include the private marks (superLikedAt). */
    ownerMarks?: boolean;
    /** Grid pages skip loading full prompt documents (detail panel loads via getGalleryAsset). */
    skipPrompts?: boolean;
  } = {},
) => {
  if (assets.length === 0) {
    return [];
  }

  const [promptTextById, tagNameById, folderIdsByAssetId, bookmarkById] = await Promise.all([
    options.skipPrompts
      ? Promise.resolve(new Map<Id<"prompts">, string>())
      : resolvePromptTextMap(ctx, assets),
    resolveTagNameMap(ctx, assets),
    options.folderIdsByAssetId ?? resolveFolderIdsMap(ctx, assets),
    resolveBookmarkMap(ctx, assets),
  ]);

  return await Promise.all(
    assets.map(async (asset) => {
      const promptText = asset.promptId
        ? promptTextById.get(asset.promptId)
        : undefined;
      const tagNames = asset.tagIds
        .map((tagId) => tagNameById.get(tagId))
        .filter((tagName): tagName is string => Boolean(tagName));

      const bookmark = asset.bookmarkId
        ? bookmarkById.get(asset.bookmarkId)
        : undefined;

      const [url, thumbUrl] = await Promise.all([
        resolveAssetUrl(ctx, asset),
        resolveAssetThumbUrl(ctx, asset),
      ]);
      const thumbVariants = (asset.thumbVariants ?? [])
        .flatMap((variant) => {
          const variantUrl = buildR2PublicUrl(variant.r2Key);
          return variantUrl ? [{ width: variant.width, height: variant.height, url: variantUrl }] : [];
        })
        .sort((left, right) => left.width - right.width);

      return {
        _id: asset._id,
        _creationTime: asset._creationTime,
        ownerUserId: asset.ownerUserId,
        kind: asset.kind,
        storageId: asset.storageId,
        thumbStorageId: asset.thumbStorageId,
        r2Key: asset.r2Key,
        r2Bucket: asset.r2Bucket,
        thumbR2Key: asset.thumbR2Key,
        thumbR2Bucket: asset.thumbR2Bucket,
        sourceUrl: asset.sourceUrl,
        name: asset.name,
        orderPriority: asset.orderPriority,
        pinnedAt: asset.pinnedAt,
        fileName: asset.fileName,
        description: asset.description,
        agentDescription: asset.agentDescription,
        agentDescriptionSource: asset.agentDescriptionSource,
        ...(asset.shotCard ? { shotCard: asset.shotCard } : {}),
        contentType: asset.contentType,
        size: asset.size,
        width: asset.width,
        height: asset.height,
        thumbSize: asset.thumbSize,
        thumbWidth: asset.thumbWidth,
        thumbHeight: asset.thumbHeight,
        promptId: asset.promptId,
        designInspirationId: asset.designInspirationId,
        bookmarkId: asset.bookmarkId,
        ...(bookmark ? { bookmark: toBookmarkSummary(bookmark) } : {}),
        promptText,
        tagIds: asset.tagIds,
        tagNames,
        folderId: asset.folderId,
        folderIds: folderIdsByAssetId.get(asset._id) ?? [],
        modelName: asset.modelName,
        isPublic: asset.isPublic,
        isFeatured: asset.isFeatured,
        isLiked: asset.isLiked,
        ...(options.ownerMarks && asset.likedAt ? { likedAt: asset.likedAt } : {}),
        ...(options.ownerMarks && asset.superLikedAt ? { superLikedAt: asset.superLikedAt } : {}),
        starredAt: asset.starredAt,
        starNote: asset.starNote,
        curatedByUserId: asset.curatedByUserId,
        curatedAt: asset.curatedAt,
        pillar: asset.pillar,
        generationType: asset.generationType,
        assetRole: asset.assetRole,
        ingestSource: asset.ingestSource,
        assetPackId: asset.assetPackId,
        packSlotIndex: asset.packSlotIndex,
        cinemaMetadata: asset.cinemaMetadata,
        createdAt: asset.createdAt,
        url,
        thumbUrl,
        ...(thumbVariants.length > 0 ? { thumbVariants } : {}),
      };
    }),
  );
};

export const listScoredGalleryAssetsByIds = internalQuery({
  args: {
    items: v.array(
      v.object({
        assetId: v.id("assets"),
        score: v.number(),
        visualScore: v.optional(v.number()),
        textScore: v.optional(v.number()),
      }),
    ),
    // The owner's own search: results carry the private marks.
    ownerMarks: v.optional(v.boolean()),
  },
  returns: v.array(scoredGalleryAssetResultValidator),
  handler: async (ctx, args) => {
    if (args.items.length === 0) {
      return [];
    }

    const uniqueIds = dedupeIds(args.items.map((item) => item.assetId));
    const assets = await Promise.all(uniqueIds.map(async (assetId) => await ctx.db.get(assetId)));
    const assetById = new Map(
      assets
        .filter((asset): asset is Doc<"assets"> => Boolean(asset))
        .map((asset) => [asset._id, asset] as const),
    );
    const orderedAssets = uniqueIds
      .map((assetId) => assetById.get(assetId))
      .filter((asset): asset is Doc<"assets"> => Boolean(asset));

    const hydrated = await hydrateGalleryAssetResults(ctx, orderedAssets, { ownerMarks: args.ownerMarks === true });
    const itemById = new Map(args.items.map((item) => [item.assetId, item] as const));

    return hydrated
      .map((asset) => {
        const item = itemById.get(asset._id);
        return {
          ...asset,
          score: item?.score ?? 0,
          ...(item?.visualScore !== undefined ? { visualScore: item.visualScore } : {}),
          ...(item?.textScore !== undefined ? { textScore: item.textScore } : {}),
        };
      })
      .sort((left, right) => right.score - left.score);
  },
});
