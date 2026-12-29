import { v } from "convex/values";

export const sparkKindValidator = v.union(v.literal("story"), v.literal("line"), v.literal("verse"), v.literal("monologue"));
export const sparkLangValidator = v.union(v.literal("en"), v.literal("ru"), v.literal("mixed"));
export const sparkThemeValidator = v.union(v.literal("love"), v.literal("cinema"), v.literal("art"), v.literal("inner"));

/** One of Michael's own notes, in full. */
export const sparkSourceContentFields = {
  sourceKey: v.string(), label: v.string(), date: v.string(), chars: v.number(), cardCount: v.number(), text: v.string(),
};

/** What a card says; everything the seed script writes. */
export const sparkCardContentFields = {
  cardKey: v.string(), sourceKey: v.string(), sourceLabel: v.string(), date: v.string(),
  kind: sparkKindValidator, hook: v.optional(v.string()), text: v.string(), chars: v.number(),
  standout: v.boolean(), lang: sparkLangValidator, theme: sparkThemeValidator,
  punch: v.optional(v.string()), readSec: v.number(), sortOrder: v.number(),
};

/** What Michael did with it; never written by the seed script. */
export const sparkCardMarkFields = {
  keptAt: v.optional(v.number()), hiddenAt: v.optional(v.number()), comment: v.optional(v.string()),
};

export const sparkMarksValidator = v.object({ cardKey: v.string(), ...sparkCardMarkFields });
