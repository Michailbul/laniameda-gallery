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

/** One Spotify song in Michael's pool. */
export const sparkSongFields = {
  spotifyId: v.string(), spotifyUri: v.string(), spotifyUrl: v.string(),
  title: v.string(), artist: v.optional(v.string()), coverUrl: v.optional(v.string()),
};
export const sparkTrackFields = { ...sparkSongFields, note: v.optional(v.string()), createdAt: v.number(), updatedAt: v.number() };

/** Words, a gallery frame and a song that worked together. */
export const sparkComboFields = {
  cardKey: v.string(), assetId: v.optional(v.string()), spotifyId: v.optional(v.string()),
  note: v.optional(v.string()), createdAt: v.number(),
};

/** A gallery picture as the page draws it behind the cards. */
export const sparkPhotoFields = {
  assetId: v.id("assets"), url: v.string(), thumbUrl: v.string(), width: v.number(), height: v.number(),
  weight: v.number(), badge: v.string(), caption: v.string(), galleryUrl: v.string(),
};
