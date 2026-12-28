import { z } from "zod";
import { GALLERY_ORIGIN } from "./gallery-routes";

export const SOCIAL_PLATFORMS = [
  "x",
  "linkedin",
  "instagram",
  "youtube_shorts",
  "threads",
  "bluesky",
  "mastodon",
] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];

export const SOCIAL_FORMATS = [
  "carousel",
  "single_image",
  "reel",
  "trial_reel",
  "short",
  "thread",
  "post",
  "video",
] as const;
export type SocialFormat = (typeof SOCIAL_FORMATS)[number];

export const SOCIAL_STATUSES = [
  "draft",
  "review",
  "approved",
  "handoff_muse",
  "scheduled",
  "published",
  "archived",
] as const;
export type SocialStatus = (typeof SOCIAL_STATUSES)[number];

export const SOCIAL_HANDOFF_TARGETS = [
  "muse",
  "typefully",
  "youtube",
  "meta_graph",
  "manual",
] as const;
export type SocialHandoffTarget = (typeof SOCIAL_HANDOFF_TARGETS)[number];

export const SOCIAL_LIMITS = {
  title: 160,
  caption: 4000,
  hook: 280,
  firstComment: 2200,
  ctaKeyword: 60,
  threadItems: 25,
  threadItemText: 3000,
  assets: 20,
  localMediaPaths: 20,
  hashtags: 30,
  notes: 4000,
  accountHandle: 120,
  projectSlug: 120,
  ingestKey: 200,
  url: 1000,
  externalId: 200,
  listDefault: 100,
  listMax: 200,
} as const;

export const PRIVATE_WORLD_KEYS = new Set([
  "haryyy",
  "retro-cyberpunk",
  "painted-nights",
  "the-copper-thread",
]);

const BANNED_COPY_WORDS = [
  "delve",
  "underscore",
  "showcase",
  "foster",
  "tapestry",
  "testament",
  "interplay",
  "vibrant",
  "seamless",
  "pivotal",
  "crucial",
  "groundbreaking",
  "transformative",
];

export const publicationsPageUrl = (id?: string) => {
  const base = `${GALLERY_ORIGIN}/publications`;
  if (!id) return base;
  const bare = id.trim().replace(/^pub:/i, "");
  return `${base}?pub=${encodeURIComponent(bare)}`;
};

export const isPrivateWorldKey = (worldKey?: string | null, worldName?: string | null): boolean => {
  const key = worldKey?.trim().toLowerCase() ?? "";
  const name = worldName?.trim().toLowerCase() ?? "";
  if (PRIVATE_WORLD_KEYS.has(key)) return true;
  if (name.includes("haryyy") || name.includes("painted nights") || name.includes("retro cyberpunk")) return true;
  return false;
};

export const lintSocialCopy = (text?: string | null): string[] => {
  if (!text) return [];
  const lower = text.toLowerCase();
  const warnings: string[] = [];
  const hits = BANNED_COPY_WORDS.filter((word) => new RegExp(`\\b${word}\\b`, "i").test(lower));
  if (hits.length > 0) {
    warnings.push(`Copy contains banned cliché word(s): ${hits.join(", ")}.`);
  }
  const emDashes = (text.match(/—/g) ?? []).length;
  if (emDashes > 2) {
    warnings.push(`Copy uses ${emDashes} em-dashes; trim to at most one per paragraph.`);
  }
  return warnings;
};

export const defaultHandoffTargetFor = (platform: SocialPlatform): SocialHandoffTarget => {
  if (platform === "instagram") return "muse";
  if (platform === "youtube_shorts") return "youtube";
  if (platform === "x" || platform === "linkedin" || platform === "threads" || platform === "bluesky" || platform === "mastodon") {
    return "typefully";
  }
  return "manual";
};

export const socialMetricsSchema = z.object({
  views: z.number().nonnegative().optional(),
  likes: z.number().nonnegative().optional(),
  comments: z.number().nonnegative().optional(),
  shares: z.number().nonnegative().optional(),
  saves: z.number().nonnegative().optional(),
  follows: z.number().nonnegative().optional(),
  capturedAt: z.number().int().positive().optional(),
});

export const socialPlanSchema = z.object({
  title: z.string().min(1).max(SOCIAL_LIMITS.title),
  platform: z.enum(SOCIAL_PLATFORMS),
  format: z.enum(SOCIAL_FORMATS),
  world: z.string().min(1).optional(),
  styleId: z.string().min(1).optional(),
  projectSlug: z.string().max(SOCIAL_LIMITS.projectSlug).optional(),
  accountHandle: z.string().max(SOCIAL_LIMITS.accountHandle).optional(),
  handoffTarget: z.enum(SOCIAL_HANDOFF_TARGETS).optional(),
  assetIds: z.array(z.string().min(1)).max(SOCIAL_LIMITS.assets).optional(),
  localMediaPaths: z.array(z.string().min(1)).max(SOCIAL_LIMITS.localMediaPaths).optional(),
  caption: z.string().max(SOCIAL_LIMITS.caption).optional(),
  hook: z.string().max(SOCIAL_LIMITS.hook).optional(),
  threadItems: z.array(z.string().max(SOCIAL_LIMITS.threadItemText)).max(SOCIAL_LIMITS.threadItems).optional(),
  firstComment: z.string().max(SOCIAL_LIMITS.firstComment).optional(),
  ctaKeyword: z.string().max(SOCIAL_LIMITS.ctaKeyword).optional(),
  hashtags: z.array(z.string().min(1).max(60)).max(SOCIAL_LIMITS.hashtags).optional(),
  scheduledFor: z.number().int().positive().optional(),
  status: z.enum(["draft", "review"]).optional(),
  notes: z.string().max(SOCIAL_LIMITS.notes).optional(),
  ingestKey: z.string().min(1).max(SOCIAL_LIMITS.ingestKey).optional(),
  session: z.string().max(120).optional(),
});

export const socialListSchema = z.object({
  status: z.union([z.enum(SOCIAL_STATUSES), z.literal("active"), z.literal("all")]).optional(),
  platform: z.enum(SOCIAL_PLATFORMS).optional(),
  world: z.string().min(1).optional(),
  projectSlug: z.string().min(1).optional(),
  handoffTarget: z.enum(SOCIAL_HANDOFF_TARGETS).optional(),
  limit: z.number().int().min(1).max(SOCIAL_LIMITS.listMax).optional(),
});

export const socialGetSchema = z.object({
  id: z.string().min(1),
});

export const socialUpdateSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(SOCIAL_LIMITS.title).optional(),
  platform: z.enum(SOCIAL_PLATFORMS).optional(),
  format: z.enum(SOCIAL_FORMATS).optional(),
  world: z.string().min(1).nullable().optional(),
  styleId: z.string().min(1).nullable().optional(),
  projectSlug: z.string().max(SOCIAL_LIMITS.projectSlug).nullable().optional(),
  accountHandle: z.string().max(SOCIAL_LIMITS.accountHandle).nullable().optional(),
  handoffTarget: z.enum(SOCIAL_HANDOFF_TARGETS).optional(),
  localHandoffPath: z.string().max(SOCIAL_LIMITS.url).nullable().optional(),
  assetIds: z.array(z.string().min(1)).max(SOCIAL_LIMITS.assets).optional(),
  localMediaPaths: z.array(z.string().min(1)).max(SOCIAL_LIMITS.localMediaPaths).optional(),
  caption: z.string().max(SOCIAL_LIMITS.caption).nullable().optional(),
  hook: z.string().max(SOCIAL_LIMITS.hook).nullable().optional(),
  threadItems: z.array(z.string().max(SOCIAL_LIMITS.threadItemText)).max(SOCIAL_LIMITS.threadItems).optional(),
  firstComment: z.string().max(SOCIAL_LIMITS.firstComment).nullable().optional(),
  ctaKeyword: z.string().max(SOCIAL_LIMITS.ctaKeyword).nullable().optional(),
  hashtags: z.array(z.string().min(1).max(60)).max(SOCIAL_LIMITS.hashtags).optional(),
  scheduledFor: z.number().int().positive().nullable().optional(),
  status: z.enum(SOCIAL_STATUSES).optional(),
  privacyOverride: z.boolean().optional(),
  externalDraftId: z.string().max(SOCIAL_LIMITS.externalId).nullable().optional(),
  externalDraftUrl: z.string().max(SOCIAL_LIMITS.url).nullable().optional(),
  notes: z.string().max(SOCIAL_LIMITS.notes).nullable().optional(),
  expectedRevision: z.number().int().nonnegative().optional(),
});

export const socialApproveSchema = z.object({
  id: z.string().min(1),
  scheduledFor: z.number().int().positive().optional(),
  handoffTarget: z.enum(SOCIAL_HANDOFF_TARGETS).optional(),
  privacyOverride: z.boolean().optional(),
});

export const socialRecordPublishSchema = z.object({
  id: z.string().min(1),
  publishedUrl: z.string().url().max(SOCIAL_LIMITS.url),
  externalPostId: z.string().max(SOCIAL_LIMITS.externalId).optional(),
  publishedAt: z.number().int().positive().optional(),
  metrics: socialMetricsSchema.optional(),
  notes: z.string().max(SOCIAL_LIMITS.notes).optional(),
});

export const socialDuplicateCheckSchema = z.object({
  platform: z.enum(SOCIAL_PLATFORMS),
  assetIds: z.array(z.string().min(1)).max(SOCIAL_LIMITS.assets).optional(),
  world: z.string().min(1).optional(),
  projectSlug: z.string().min(1).optional(),
  title: z.string().min(1).optional(),
  windowDays: z.number().int().min(1).max(365).optional(),
});
