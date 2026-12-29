import { ConvexError, v, type Infer } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { signedOwnerMutation as ownerMutation, signedOwnerQuery as ownerQuery } from "./actor";
import { archivedAssetLookup, isHiddenSkillExampleAsset } from "./assetVisibility";
import { resolveUserIdCandidates } from "./authz";
import { canonicalTagKey, findTagIdsByCanonicalKeys } from "./helpers";
import { buildR2PublicUrl, resolveAssetThumbUrl, resolveAssetUrl } from "./r2_url";
import { sparkCardContentFields, sparkCardMarkFields, sparkMarksValidator, sparkPhotoFields, sparkSourceContentFields } from "./sparkCardValidators";
import {
  ROMANCE_FOLDER_NAMES, ROMANCE_TAG_KEYS, backdropBadge, backdropWeight, isBackdropShape, isExcludedTag, isExcludedText,
  isRomanticTag, pickBackdropPool, tidyCaption,
} from "../lib/spark-backdrops";

// Spark Cards (/cards): Michael's own notes, cut into cards to flip through.
// Every function here is signedOwner*: no signed owner token, no words.

const NOTEBOOK_LIMIT = 20;
const COMMENT_LIMIT = 4000;
const BATCH_LIMIT = 200;

type Marks = Infer<typeof sparkMarksValidator>;

const marksOf = (card: Doc<"sparkCards">): Marks => ({
  cardKey: card.cardKey,
  ...(card.keptAt !== undefined ? { keptAt: card.keptAt } : {}),
  ...(card.hiddenAt !== undefined ? { hiddenAt: card.hiddenAt } : {}),
  ...(card.comment !== undefined ? { comment: card.comment } : {}),
});

/** An owner id is stored as "telegram:<id>" or "<id>"; read both spellings. */
export const findCard = async (ctx: QueryCtx | MutationCtx, owner: string, cardKey: string) => {
  for (const spelling of resolveUserIdCandidates(owner)) {
    const card = await ctx.db.query("sparkCards").withIndex("by_owner_cardKey", (q) => q.eq("ownerUserId", spelling).eq("cardKey", cardKey)).unique();
    if (card) return card;
  }
  return null;
};

const findSource = async (ctx: QueryCtx | MutationCtx, owner: string, sourceKey: string) => {
  for (const spelling of resolveUserIdCandidates(owner)) {
    const source = await ctx.db.query("sparkSources").withIndex("by_owner_sourceKey", (q) => q.eq("ownerUserId", spelling).eq("sourceKey", sourceKey)).unique();
    if (source) return source;
  }
  return null;
};

const requireCard = async (ctx: MutationCtx, owner: string, cardKey: string) => {
  const card = await findCard(ctx, owner, cardKey);
  if (!card) throw new ConvexError("Card not found.");
  return card;
};

/** Every card in order, and the notes with the most cards. The page reads this once; marks stay live through listMarks. */
export const listDeck = ownerQuery({
  args: { ownerUserId: v.string() },
  returns: v.object({
    cards: v.array(v.object({ ...sparkCardContentFields, ...sparkCardMarkFields })),
    notebooks: v.array(v.object({ sourceKey: v.string(), label: v.string(), count: v.number() })),
  }),
  handler: async (ctx, args) => {
    const rows: Doc<"sparkCards">[] = [];
    for (const spelling of resolveUserIdCandidates(args.ownerUserId)) {
      rows.push(...await ctx.db.query("sparkCards").withIndex("by_owner", (q) => q.eq("ownerUserId", spelling)).collect());
    }
    rows.sort((a, b) => a.sortOrder - b.sortOrder);
    const notebooks = new Map<string, { sourceKey: string; label: string; count: number }>();
    for (const row of rows) {
      const book = notebooks.get(row.sourceKey);
      if (book) book.count += 1;
      else notebooks.set(row.sourceKey, { sourceKey: row.sourceKey, label: row.sourceLabel, count: 1 });
    }
    return {
      cards: rows.map(({ _id, _creationTime, ownerUserId: _owner, updatedAt: _updated, commentedAt: _commented, ...card }) => card),
      notebooks: [...notebooks.values()].sort((a, b) => b.count - a.count || a.sourceKey.localeCompare(b.sourceKey)).slice(0, NOTEBOOK_LIMIT),
    };
  },
});

/** Kept, hidden and commented cards only. Small enough to stay subscribed, so a pick on the phone shows on the desk. */
export const listMarks = ownerQuery({
  args: { ownerUserId: v.string() },
  returns: v.array(sparkMarksValidator),
  handler: async (ctx, args) => {
    const marked = new Map<string, Marks>();
    for (const spelling of resolveUserIdCandidates(args.ownerUserId)) {
      const sets = await Promise.all([
        ctx.db.query("sparkCards").withIndex("by_owner_keptAt", (q) => q.eq("ownerUserId", spelling).gt("keptAt", 0)).collect(),
        ctx.db.query("sparkCards").withIndex("by_owner_hiddenAt", (q) => q.eq("ownerUserId", spelling).gt("hiddenAt", 0)).collect(),
        ctx.db.query("sparkCards").withIndex("by_owner_commentedAt", (q) => q.eq("ownerUserId", spelling).gt("commentedAt", 0)).collect(),
      ]);
      for (const card of sets.flat()) marked.set(card.cardKey, marksOf(card));
    }
    return [...marked.values()].sort((a, b) => a.cardKey.localeCompare(b.cardKey));
  },
});

/** One full note, read when its sheet opens. */
export const getSourceNote = ownerQuery({
  args: { ownerUserId: v.string(), sourceKey: v.string() },
  returns: v.union(v.null(), v.object({ ...sparkSourceContentFields, createdAt: v.number(), updatedAt: v.number() })),
  handler: async (ctx, args) => {
    const source = await findSource(ctx, args.ownerUserId, args.sourceKey);
    if (!source) return null;
    const { _id, _creationTime, ownerUserId: _owner, ...note } = source;
    return note;
  },
});

// The caller says the state it wants, not "flip it": a retry or a second
// device sending the same press can never undo it. Keep and hide exclude
// each other, as on the wall.
export const toggleKeep = ownerMutation({
  args: { ownerUserId: v.string(), cardKey: v.string(), kept: v.boolean() },
  returns: sparkMarksValidator,
  handler: async (ctx, args) => {
    const card = await requireCard(ctx, args.ownerUserId, args.cardKey);
    const now = Date.now();
    if (args.kept ? card.keptAt !== undefined && card.hiddenAt === undefined : card.keptAt === undefined) return marksOf(card);
    await ctx.db.patch(card._id, args.kept ? { keptAt: card.keptAt ?? now, hiddenAt: undefined, updatedAt: now } : { keptAt: undefined, updatedAt: now });
    return marksOf((await ctx.db.get(card._id))!);
  },
});

export const toggleHide = ownerMutation({
  args: { ownerUserId: v.string(), cardKey: v.string(), hidden: v.boolean() },
  returns: sparkMarksValidator,
  handler: async (ctx, args) => {
    const card = await requireCard(ctx, args.ownerUserId, args.cardKey);
    const now = Date.now();
    if (args.hidden ? card.hiddenAt !== undefined && card.keptAt === undefined : card.hiddenAt === undefined) return marksOf(card);
    await ctx.db.patch(card._id, args.hidden ? { hiddenAt: card.hiddenAt ?? now, keptAt: undefined, updatedAt: now } : { hiddenAt: undefined, updatedAt: now });
    return marksOf((await ctx.db.get(card._id))!);
  },
});

/** An empty comment removes it. */
export const setComment = ownerMutation({
  args: { ownerUserId: v.string(), cardKey: v.string(), comment: v.string() },
  returns: sparkMarksValidator,
  handler: async (ctx, args) => {
    if (args.comment.length > COMMENT_LIMIT) throw new ConvexError(`A comment can be at most ${COMMENT_LIMIT} characters.`);
    const card = await requireCard(ctx, args.ownerUserId, args.cardKey);
    const comment = args.comment.trim() ? args.comment : undefined;
    if (card.comment === comment) return marksOf(card);
    const now = Date.now();
    await ctx.db.patch(card._id, { comment, commentedAt: comment === undefined ? undefined : now, updatedAt: now });
    return marksOf((await ctx.db.get(card._id))!);
  },
});

const upsertCounts = v.object({ inserted: v.number(), updated: v.number(), unchanged: v.number() });

const CARD_FIELDS = Object.keys(sparkCardContentFields) as (keyof typeof sparkCardContentFields)[];
const SOURCE_FIELDS = Object.keys(sparkSourceContentFields) as (keyof typeof sparkSourceContentFields)[];

/** The seed (scripts/seed-spark-cards.ts). Writes the words only: keptAt, hiddenAt and comment of a card already here stay as Michael left them. */
export const upsertBatch = ownerMutation({
  args: {
    ownerUserId: v.string(),
    sources: v.array(v.object(sparkSourceContentFields)),
    cards: v.array(v.object(sparkCardContentFields)),
  },
  returns: v.object({ sources: upsertCounts, cards: upsertCounts }),
  handler: async (ctx, args) => {
    if (args.sources.length + args.cards.length > BATCH_LIMIT) throw new ConvexError(`Send at most ${BATCH_LIMIT} notes and cards at a time.`);
    const now = Date.now();
    const sources = { inserted: 0, updated: 0, unchanged: 0 };
    const cards = { inserted: 0, updated: 0, unchanged: 0 };
    for (const source of args.sources) {
      const existing = await findSource(ctx, args.ownerUserId, source.sourceKey);
      if (!existing) {
        await ctx.db.insert("sparkSources", { ownerUserId: args.ownerUserId, ...source, createdAt: now, updatedAt: now });
        sources.inserted += 1;
      } else if (SOURCE_FIELDS.every((field) => existing[field] === source[field])) sources.unchanged += 1;
      else { await ctx.db.patch(existing._id, { ...source, updatedAt: now }); sources.updated += 1; }
    }
    for (const card of args.cards) {
      const existing = await findCard(ctx, args.ownerUserId, card.cardKey);
      if (!existing) {
        await ctx.db.insert("sparkCards", { ownerUserId: args.ownerUserId, ...card, updatedAt: now });
        cards.inserted += 1;
      } else if (CARD_FIELDS.every((field) => existing[field] === card[field])) cards.unchanged += 1;
      else { await ctx.db.patch(existing._id, { ...card, hook: card.hook, punch: card.punch, updatedAt: now }); cards.updated += 1; }
    }
    return { sources, cards };
  },
});

/* ── Live gallery backdrops ─────────────────────────────────────────────── */

// Newest rows read per place; together under about 1,000 pictures, whatever the vault grows to.
const READ = { featured: 120, superLiked: 120, liked: 200, perTag: 40, perFolder: 40 } as const;
const MAX_FOLDERS = 10;

/** An asset as a picture behind the cards; null when its file is gone. */
export const backdropPhoto = async (ctx: QueryCtx, asset: Doc<"assets">) => {
  const url = await resolveAssetUrl(ctx, asset);
  if (!url) return null;
  const grid = [...(asset.thumbVariants ?? [])].sort((a, b) => b.width - a.width)[0];
  return {
    assetId: asset._id, url,
    thumbUrl: (grid ? buildR2PublicUrl(grid.r2Key) : undefined) ?? await resolveAssetThumbUrl(ctx, asset) ?? url,
    width: asset.width ?? 0, height: asset.height ?? 0,
    caption: tidyCaption(asset.description ?? asset.agentDescription ?? asset.name),
    galleryUrl: `/?asset=${asset._id}`,
  };
};

/**
 * Michael's own landscape pictures to stand behind the cards: romance first,
 * then featured and super liked, then his likes. `seed` deals another pool of
 * the same mix; the page draws from it by weight.
 */
export const listBackdropPool = ownerQuery({
  args: { ownerUserId: v.string(), seed: v.optional(v.number()) },
  returns: v.array(v.object(sparkPhotoFields)),
  handler: async (ctx, args) => {
    const owners = resolveUserIdCandidates(args.ownerUserId);
    const found = new Map<Id<"assets">, Doc<"assets">>();
    const romantic = new Set<Id<"assets">>();
    const add = (rows: Doc<"assets">[]) => { for (const row of rows) found.set(row._id, row); };

    for (const owner of owners) {
      const [superLiked, liked] = await Promise.all([
        ctx.db.query("assets").withIndex("by_owner_superLikedAt", (q) => q.eq("ownerUserId", owner).gt("superLikedAt", 0)).order("desc").take(READ.superLiked),
        ctx.db.query("assets").withIndex("by_owner_isLiked_createdAt", (q) => q.eq("ownerUserId", owner).eq("isLiked", true)).order("desc").take(READ.liked),
      ]);
      add(superLiked);
      add(liked);
    }
    add(await ctx.db.query("assets").withIndex("by_isPublic_isFeatured_createdAt", (q) => q.eq("isPublic", true).eq("isFeatured", true)).order("desc").take(READ.featured));

    const romanticLinks: Id<"assets">[] = [];
    const tagIds = [...(await findTagIdsByCanonicalKeys(ctx, ROMANCE_TAG_KEYS)).values()].flat();
    const romanceFolders = new Set<Id<"folders">>();
    for (const owner of owners) {
      for (const name of ROMANCE_FOLDER_NAMES) {
        const folders = await ctx.db.query("folders").withIndex("by_owner_normalizedName", (q) => q.eq("ownerUserId", owner).eq("normalizedName", name)).take(4);
        for (const folder of folders) if (romanceFolders.size < MAX_FOLDERS) romanceFolders.add(folder._id);
      }
    }
    const [tagLinks, folderLinks] = await Promise.all([
      Promise.all(tagIds.map((tagId) => ctx.db.query("assetTags").withIndex("by_tag_createdAt", (q) => q.eq("tagId", tagId)).order("desc").take(READ.perTag))),
      Promise.all([...romanceFolders].map((folderId) => ctx.db.query("assetFolders").withIndex("by_folder_createdAt", (q) => q.eq("folderId", folderId)).order("desc").take(READ.perFolder))),
    ]);
    for (const link of [...tagLinks.flat(), ...folderLinks.flat()]) { romantic.add(link.assetId); romanticLinks.push(link.assetId); }
    const missing = [...new Set(romanticLinks)].filter((id) => !found.has(id));
    add((await Promise.all(missing.map((id) => ctx.db.get(id)))).filter((row) => row !== null));

    const isArchived = await archivedAssetLookup(ctx, args.ownerUserId);
    const shaped: Doc<"assets">[] = [];
    for (const asset of found.values()) {
      if (asset.kind !== "image" || !asset.ownerUserId || !owners.includes(asset.ownerUserId)) continue;
      if (!isBackdropShape(asset.width, asset.height)) continue;
      if (asset.assetRole === "bookmark" || isHiddenSkillExampleAsset(asset) || await isArchived(asset._id)) continue;
      if (isExcludedText([asset.name, asset.fileName, asset.description, asset.agentDescription].filter(Boolean).join(" "))) continue;
      shaped.push(asset);
    }
    const allTagIds = [...new Set(shaped.flatMap((asset) => asset.tagIds))];
    const tagKeys = new Map((await Promise.all(allTagIds.map((id) => ctx.db.get(id)))).flatMap((tag) => (tag ? [[tag._id, canonicalTagKey(tag.name)] as const] : [])));

    const candidates = shaped.flatMap((asset) => {
      const keys = asset.tagIds.flatMap((id) => tagKeys.get(id) ?? []);
      if (keys.some(isExcludedTag)) return [];
      const signals = {
        featured: asset.isFeatured === true,
        superLiked: asset.superLikedAt !== undefined,
        liked: asset.isLiked === true,
        romantic: romantic.has(asset._id) || keys.some(isRomanticTag) || (asset.folderId !== undefined && romanceFolders.has(asset.folderId)),
      };
      const weight = backdropWeight(signals);
      return weight ? [{ id: asset._id as string, weight, promptKey: asset.promptId as string | undefined, asset, badge: backdropBadge(signals) }] : [];
    });

    const pool = await Promise.all(pickBackdropPool(candidates, args.seed ?? 0).map(async ({ asset, weight, badge }) => {
      const photo = await backdropPhoto(ctx, asset);
      return photo && { ...photo, weight, badge };
    }));
    return pool.filter((item) => item !== null);
  },
});
