import { v } from "convex/values";

export const socialPlatformValidator = v.union(
  v.literal("x"),
  v.literal("linkedin"),
  v.literal("instagram"),
  v.literal("youtube_shorts"),
  v.literal("threads"),
  v.literal("bluesky"),
  v.literal("mastodon"),
);

export const socialFormatValidator = v.union(
  v.literal("carousel"),
  v.literal("single_image"),
  v.literal("reel"),
  v.literal("trial_reel"),
  v.literal("short"),
  v.literal("thread"),
  v.literal("post"),
  v.literal("video"),
);

export const socialStatusValidator = v.union(
  v.literal("draft"),
  v.literal("review"),
  v.literal("approved"),
  v.literal("handoff_muse"),
  v.literal("scheduled"),
  v.literal("published"),
  v.literal("archived"),
);

export const socialHandoffTargetValidator = v.union(
  v.literal("muse"),
  v.literal("typefully"),
  v.literal("youtube"),
  v.literal("meta_graph"),
  v.literal("manual"),
);

export const socialMetricsValidator = v.object({
  views: v.optional(v.number()),
  likes: v.optional(v.number()),
  comments: v.optional(v.number()),
  shares: v.optional(v.number()),
  saves: v.optional(v.number()),
  follows: v.optional(v.number()),
  capturedAt: v.optional(v.number()),
});

export const socialPublicationFields = {
  ownerUserId: v.string(),
  ingestKey: v.optional(v.string()),
  title: v.string(),
  platform: socialPlatformValidator,
  format: socialFormatValidator,
  status: socialStatusValidator,
  handoffTarget: socialHandoffTargetValidator,
  worldFolderId: v.optional(v.id("folders")),
  styleId: v.optional(v.id("worldStyles")),
  projectSlug: v.optional(v.string()),
  accountHandle: v.optional(v.string()),
  assetIds: v.array(v.id("assets")),
  localMediaPaths: v.optional(v.array(v.string())),
  caption: v.optional(v.string()),
  hook: v.optional(v.string()),
  threadItems: v.optional(v.array(v.string())),
  firstComment: v.optional(v.string()),
  ctaKeyword: v.optional(v.string()),
  hashtags: v.optional(v.array(v.string())),
  scheduledFor: v.optional(v.number()),
  publishedAt: v.optional(v.number()),
  publishedUrl: v.optional(v.string()),
  externalPostId: v.optional(v.string()),
  externalDraftId: v.optional(v.string()),
  externalDraftUrl: v.optional(v.string()),
  localHandoffPath: v.optional(v.string()),
  releaseApprovedBy: v.optional(v.string()),
  releaseApprovedAt: v.optional(v.number()),
  privateWorldBlocked: v.optional(v.boolean()),
  privacyOverride: v.optional(v.boolean()),
  metrics: v.optional(socialMetricsValidator),
  notes: v.optional(v.string()),
  createdBy: v.string(),
  updatedBy: v.string(),
  revision: v.number(),
  createdAt: v.number(),
  updatedAt: v.number(),
};
