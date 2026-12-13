import { ConvexError, v } from "convex/values";
import { makeFunctionReference } from "convex/server";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { ownerSessionMutation, signedOwnerMutation, signedOwnerQuery } from "./actor";
import { canActorAccessByUserId, canActorAccessOwnerUserId, parseUserIdList, resolveUserIdCandidates } from "./authz";
import { buildR2PublicUrl, resolveAssetThumbUrl, resolveAssetUrl } from "./r2_url";
import { archiveAsset, archiveEntryOf, restoreAsset } from "./assetArchiveCore";
import { replaceAssetFolderLinks, replaceAssetTagLinks, resolveTagIdsForNames } from "./assets";
import { assetFolderIds, childrenOf, listWorldRoots, scopedName, worldRootOfFolder, type WorldMemo } from "./worldCore";
import { syncPublicCollectionMembership } from "./publicCollectionCounts";
import { normalizeFolderName } from "./folderHelpers";
import { inboxOf, inboxSingles, isDecided, rewindInbox, settleGridOf } from "./swipeInboxCore";
import {
  ARCHIVE_KEY, INBOX_START, NEW_WINDOW_MS, RATING_START, SEED_CARD_MAX, SHELF_KEYS, SWIPE_DECK_SIZE,
  battlePoints, isGrowProposal, isLookProposal, parseProposal, plainWords, seedKeyOf, unitHash,
} from "../lib/swipe";

/**
 * The swipe sorter (/swipe). Michael sorts on his phone. Every deck asks one
 * question and a swipe answers it: left is no, right is yes. Each answer is
 * written into the gallery here and kept in a ledger with the state before
 * it, so undo puts back exactly what the swipe changed.
 *
 *   keep    right on "Keep it?": stays where it is, never asked again
 *   drop    left on "Keep it?": archive (grays, off public pages; the tray restores)
 *   grow    right on "New world?": into a world seed or a shelf
 *   file    right on "Into <world>?": out of every other world, into that one
 *   public / best / character   the hold menu (public and best: curator only)
 *   later   nothing in the gallery; the frame comes back
 *
 * Battle is king of the hill: two frames, he taps the better, the winner
 * stays. Each win takes points from the loser (Elo), so over time the ladder
 * shows the best and worst frames, per world or overall.
 *
 * Seeds (the agents' sort, imported from the portfolio sorter) say where each
 * frame sits and what the agents propose for strays. A world that exists only
 * on the site (HEEL, Art Deco City) is written to the ledger alone until it is
 * a gallery world; the portfolio export reads the ledger.
 */

type Seed = Doc<"swipeSeeds">;
type Dest = Doc<"swipeDestinations">;
type Ctx = QueryCtx | MutationCtx;

const reindexAssetAction = makeFunctionReference<"action">("semanticIndex:reindexAsset");
const MAX_DECISIONS = 24;
const MAX_IMPORT = 400;
const CHARACTER_TAG = "character";
const LOOK_STUDIES_NAME = "LOOK STUDIES";
const LOCATIONS_NAME = "LOCATIONS";

const verbValidator = v.union(
  v.literal("keep"), v.literal("file"), v.literal("grow"), v.literal("drop"), v.literal("public"),
  v.literal("best"), v.literal("later"), v.literal("character"), v.literal("promote"),
);
const modeValidator = v.union(
  v.literal("shuffle"), v.literal("cleanup"), v.literal("seeds"), v.literal("new"), v.literal("world"), v.literal("bottom"), v.literal("inbox"),
);
export const frameValidator = v.object({
  assetId: v.id("assets"), kind: v.union(v.literal("image"), v.literal("video")),
  w: v.number(), h: v.number(), src: v.string(), small: v.string(), full: v.string(),
  video: v.optional(v.string()), isPublic: v.boolean(), isFeatured: v.boolean(),
});
/** The one question a card asks. Right says yes; left drops it ("Keep it?") or leaves it ("New world?"). */
const askValidator = v.object({
  yes: v.union(v.literal("keep"), v.literal("file"), v.literal("grow")),
  question: v.string(),
  name: v.optional(v.string()),
  target: v.optional(v.string()),
  why: v.optional(v.string()),
  strip: v.optional(v.object({ label: v.string(), thumbs: v.array(v.string()) })),
});
const cardValidator = v.object({
  id: v.string(),
  frame: frameValidator,
  // What a yes or no applies to: the frame, or every open frame of the look.
  members: v.array(v.id("assets")),
  home: v.object({ key: v.optional(v.string()), name: v.string() }),
  stray: v.boolean(),
  ask: askValidator,
  rating: v.optional(v.number()),
});
export type Frame = typeof frameValidator.type;
type Card = typeof cardValidator.type;

const owned = <T extends { ownerUserId?: string }>(owner: string, row: T | null): row is T =>
  Boolean(row && canActorAccessOwnerUserId(owner, row.ownerUserId ?? ""));

const isCurator = (owner: string) =>
  canActorAccessByUserId(owner.trim(), parseUserIdList(process.env.CURATION_ADMIN_USER_IDS ?? process.env.KB_OWNER_USER_ID));

/* ── Reads ───────────────────────────────────────────────────────────────── */

export const loadDestinations = async (ctx: Ctx, owner: string) => {
  const rows: Dest[] = [];
  for (const candidate of resolveUserIdCandidates(owner)) {
    rows.push(...await ctx.db.query("swipeDestinations").withIndex("by_owner_key", (q) => q.eq("ownerUserId", candidate)).collect());
  }
  return [...new Map(rows.map((row) => [row.key, row])).values()].sort((a, b) => a.sortOrder - b.sortOrder);
};

export const seedOf = async (ctx: Ctx, assetId: Id<"assets">) =>
  await ctx.db.query("swipeSeeds").withIndex("by_asset", (q) => q.eq("assetId", assetId)).first();

/** The 480 rendition for strips and chips; the card thumb when there is none. */
export const smallUrlOf = async (ctx: Ctx, asset: Doc<"assets">) => {
  const variant = [...(asset.thumbVariants ?? [])].sort((a, b) => a.width - b.width).find((entry) => entry.width >= 400);
  return (variant ? buildR2PublicUrl(variant.r2Key) : undefined) ?? (await resolveAssetThumbUrl(ctx, asset));
};

export const frameOf = async (ctx: Ctx, asset: Doc<"assets">): Promise<Frame | null> => {
  const thumb = await resolveAssetThumbUrl(ctx, asset);
  const original = await resolveAssetUrl(ctx, asset);
  if (!thumb && !original) return null;
  const isVideo = asset.kind === "video";
  // A video without a poster has no still to show; the clip itself plays.
  const still = isVideo && !asset.thumbR2Key && !asset.thumbStorageId ? "" : (thumb ?? original ?? "");
  const w = asset.width ?? asset.thumbWidth ?? 16;
  const h = asset.height ?? asset.thumbHeight ?? 9;
  return {
    assetId: asset._id, kind: asset.kind, w, h,
    src: still, small: (await smallUrlOf(ctx, asset)) ?? still, full: isVideo ? still : (original ?? still),
    video: isVideo ? original : undefined,
    isPublic: Boolean(asset.isPublic), isFeatured: Boolean(asset.isFeatured),
  };
};

/** A live asset of this owner that is not archived. */
export const liveAsset = async (ctx: Ctx, owner: string, assetId: Id<"assets">) => {
  const asset = await ctx.db.get(assetId);
  if (!owned(owner, asset)) return null;
  if (await archiveEntryOf(ctx, assetId)) return null;
  return asset;
};

const coverCache = new WeakMap<object, Map<string, string | undefined>>();
const coverOf = async (ctx: Ctx, dest: Dest | undefined) => {
  if (!dest?.coverAssetId) return undefined;
  let cache = coverCache.get(ctx);
  if (!cache) coverCache.set(ctx, (cache = new Map()));
  if (cache.has(dest.key)) return cache.get(dest.key);
  const asset = await ctx.db.get(dest.coverAssetId);
  const url = asset ? await smallUrlOf(ctx, asset) : undefined;
  cache.set(dest.key, url);
  return url;
};

/** The gallery world an asset is filed in, as a destination when one matches. */
const galleryHomeOf = async (ctx: Ctx, asset: Doc<"assets">, dests: Dest[], memo: WorldMemo) => {
  for (const folderId of await assetFolderIds(ctx, asset)) {
    const root = await worldRootOfFolder(ctx, folderId, memo);
    if (!root?.worldKey) continue;
    const dest = dests.find((entry) => entry.galleryWorldKey === root.worldKey);
    return { key: dest?.key, name: dest?.name ?? root.name, galleryKey: root.worldKey };
  }
  return null;
};

/** The frame a duplicate repeats, so "Keep it?" is judged by looking at both. */
const twinStrip = async (ctx: Ctx, owner: string, seed: Seed | null) => {
  const twin = /\b(j[0-9a-z]{31})\b/.exec(seed?.why ?? "")?.[1];
  const twinId = twin ? ctx.db.normalizeId("assets", twin) : null;
  const twinAsset = twinId ? await liveAsset(ctx, owner, twinId) : null;
  const url = twinAsset ? await smallUrlOf(ctx, twinAsset) : undefined;
  return url ? { label: "The one it repeats", thumbs: [url] } : undefined;
};

/** Where a frame lives now: the agents' world for a seed, else its gallery world. */
export const homeOf = async (ctx: Ctx, asset: Doc<"assets">, seed: Seed | null, dests: Dest[], memo: WorldMemo) => {
  if (seed) return { key: seed.world, name: dests.find((dest) => dest.key === seed.world)?.name ?? seed.world };
  const gallery = await galleryHomeOf(ctx, asset, dests, memo);
  return gallery ? { key: gallery.key, name: gallery.name } : { name: "No world" };
};

/** "Keep it?": right keeps it where it is, left drops it. */
const keepCard = async (
  ctx: Ctx, owner: string, asset: Doc<"assets">, seed: Seed | null, dests: Dest[], memo: WorldMemo, rating?: number,
): Promise<Card | null> => {
  const frame = await frameOf(ctx, asset);
  if (!frame) return null;
  const home = await homeOf(ctx, asset, seed, dests, memo);
  const stray = seed ? seed.stray : !home.key;
  const proposal = parseProposal(seed?.proposal, dests);
  const drop = proposal?.action === "drop";
  const why = drop ? plainWords(seed?.why) || proposal.label : stray ? plainWords(seed?.why) || undefined : undefined;
  return {
    id: asset._id, frame, members: [asset._id], home, stray, rating,
    ask: { yes: "keep", question: "Keep it?", target: home.key, why, strip: drop ? await twinStrip(ctx, owner, seed) : undefined },
  };
};

/** A shelf the agents propose for one stray: "Cinematic shelf?" or "Locations?". */
const shelfCard = async (ctx: Ctx, asset: Doc<"assets">, seed: Seed, dests: Dest[], memo: WorldMemo): Promise<Card | null> => {
  const proposal = parseProposal(seed.proposal, dests);
  if (!proposal || proposal.action !== "grow") return null;
  const frame = await frameOf(ctx, asset);
  if (!frame) return null;
  return {
    id: asset._id, frame, members: [asset._id], home: await homeOf(ctx, asset, seed, dests, memo), stray: seed.stray,
    ask: {
      yes: "grow", question: proposal.target === SHELF_KEYS.locations ? "Locations?" : "Cinematic shelf?",
      name: proposal.label, target: proposal.target, why: plainWords(seed.why) || undefined,
    },
  };
};

/** Open frames the agents gave one proposal; a yes grows (or files) all of them. */
const membersOf = async (ctx: Ctx, owner: string, proposal: string) => {
  const rows: Seed[] = [];
  for (const candidate of resolveUserIdCandidates(owner)) {
    const page = await ctx.db.query("swipeSeeds").withIndex("by_owner_proposal", (q) => q.eq("ownerUserId", candidate).eq("proposal", proposal)).take(SEED_CARD_MAX * 2);
    rows.push(...page.filter((row) => row.open));
  }
  return rows.slice(0, SEED_CARD_MAX);
};

/** "New world?" or "Into HEEL?": one card for a whole look the agents found. */
const lookSeedCard = async (ctx: Ctx, owner: string, seed: Seed, dests: Dest[], memo: WorldMemo): Promise<Card | null> => {
  const proposal = parseProposal(seed.proposal, dests);
  if (!proposal || (proposal.action !== "grow" && proposal.action !== "file")) return null;
  const members = await membersOf(ctx, owner, seed.proposal!);
  if (!members.some((row) => row.assetId === seed.assetId)) members.unshift(seed);
  let hero: Doc<"assets"> | null = null;
  const thumbs: string[] = [];
  for (const row of [seed, ...members.filter((entry) => entry.assetId !== seed.assetId)]) {
    if (hero && thumbs.length >= 4) break;
    const asset = await liveAsset(ctx, owner, row.assetId);
    if (!asset) continue;
    if (!hero) { hero = asset; continue; }
    const url = await smallUrlOf(ctx, asset);
    if (url) thumbs.push(url);
  }
  const frame = hero ? await frameOf(ctx, hero) : null;
  if (!hero || !frame) return null;
  const count = members.length;
  const world = proposal.action === "file" ? dests.find((dest) => dest.key === proposal.target)?.name ?? proposal.label : undefined;
  return {
    id: `look:${seed.proposal}`, frame, members: members.map((row) => row.assetId),
    home: await homeOf(ctx, hero, seed, dests, memo), stray: true,
    ask: {
      yes: proposal.action, question: world ? `Into ${world}?` : "New world?", name: proposal.label, target: proposal.target,
      why: plainWords(seed.why) || undefined,
      strip: { label: `${count >= SEED_CARD_MAX ? `${count}+` : count} frame${count === 1 ? "" : "s"} share this look`, thumbs },
    },
  };
};

/** Open seeds drawn at random: an index range from a random point, wrapping round. */
const sampleSeeds = async (ctx: Ctx, owner: string, at: number, take: number, scope: { stray?: boolean; world?: string }) => {
  const rows: Seed[] = [];
  const range = async (from: number, to: number, limit: number) => {
    for (const candidate of resolveUserIdCandidates(owner)) {
      const query = scope.world !== undefined
        ? ctx.db.query("swipeSeeds").withIndex("by_owner_open_world_rand", (q) => q.eq("ownerUserId", candidate).eq("open", true).eq("world", scope.world!).gte("rand", from).lt("rand", to))
        : scope.stray !== undefined
          ? ctx.db.query("swipeSeeds").withIndex("by_owner_open_stray_rand", (q) => q.eq("ownerUserId", candidate).eq("open", true).eq("stray", scope.stray!).gte("rand", from).lt("rand", to))
          : ctx.db.query("swipeSeeds").withIndex("by_owner_open_rand", (q) => q.eq("ownerUserId", candidate).eq("open", true).gte("rand", from).lt("rand", to));
      rows.push(...await query.take(limit));
    }
  };
  await range(at, 2, take);
  if (rows.length < take) await range(-1, at, take - rows.length);
  return rows;
};

/** Styled frames for battles, decided or not: a world's, or every world's. */
const sampleStyled = async (ctx: Ctx, owner: string, at: number, take: number, world: string | undefined) => {
  const rows: Seed[] = [];
  const range = async (from: number, to: number, limit: number) => {
    for (const candidate of resolveUserIdCandidates(owner)) {
      const query = world !== undefined
        ? ctx.db.query("swipeSeeds").withIndex("by_owner_world_rand", (q) => q.eq("ownerUserId", candidate).eq("world", world).gte("rand", from).lt("rand", to))
        : ctx.db.query("swipeSeeds").withIndex("by_owner_stray_rand", (q) => q.eq("ownerUserId", candidate).eq("stray", false).gte("rand", from).lt("rand", to));
      rows.push(...(await query.take(limit)).filter((row) => !row.stray));
    }
  };
  await range(at, 2, take);
  if (rows.length < take) await range(-1, at, take - rows.length);
  return rows;
};

const ratingOf = async (ctx: Ctx, assetId: Id<"assets">) =>
  await ctx.db.query("swipeRatings").withIndex("by_asset", (q) => q.eq("assetId", assetId)).first();

/** Rated frames from the top or the bottom of the ladder, across the owner's ids. */
export const ratedRows = async (ctx: Ctx, owner: string, world: string | undefined, order: "asc" | "desc", take: number) => {
  const rows: Doc<"swipeRatings">[] = [];
  for (const candidate of resolveUserIdCandidates(owner)) {
    const query = world !== undefined
      ? ctx.db.query("swipeRatings").withIndex("by_owner_world_rating", (q) => q.eq("ownerUserId", candidate).eq("world", world))
      : ctx.db.query("swipeRatings").withIndex("by_owner_rating", (q) => q.eq("ownerUserId", candidate));
    rows.push(...await query.order(order).take(take));
  }
  return rows.sort((a, b) => (order === "desc" ? b.rating - a.rating : a.rating - b.rating));
};

export const deck = signedOwnerQuery({
  args: {
    ownerUserId: v.string(),
    mode: modeValidator,
    world: v.optional(v.string()),
    // 0..1, a new value per deck: where the random draw starts.
    at: v.number(),
    exclude: v.optional(v.array(v.id("assets"))),
    size: v.optional(v.number()),
    now: v.optional(v.number()),
  },
  returns: v.array(cardValidator),
  handler: async (ctx, args) => {
    const owner = args.ownerUserId;
    const size = Math.max(1, Math.min(SWIPE_DECK_SIZE, Math.floor(args.size ?? SWIPE_DECK_SIZE)));
    const at = Math.min(1, Math.max(0, args.at));
    const dests = await loadDestinations(ctx, owner);
    const used = new Set<string>(args.exclude ?? []);
    const memo: WorldMemo = new Map();
    const cards: Card[] = [];
    const add = (card: Card | null) => {
      if (!card) return;
      cards.push(card);
      for (const id of card.members) used.add(id);
    };

    if (args.mode === "new") {
      const since = (args.now ?? Date.now()) - NEW_WINDOW_MS;
      const rows: Doc<"assets">[] = [];
      for (const candidate of resolveUserIdCandidates(owner)) {
        rows.push(...await ctx.db.query("assets").withIndex("by_owner_createdAt", (q) => q.eq("ownerUserId", candidate).gte("createdAt", since)).order("desc").take(240));
      }
      const shuffled = rows
        .filter((asset) => asset.assetRole !== "bookmark")
        .sort((a, b) => unitHash(`${a._id}${at}`) - unitHash(`${b._id}${at}`));
      for (const asset of shuffled) {
        if (cards.length >= size) break;
        if (used.has(asset._id)) continue;
        if (await archiveEntryOf(ctx, asset._id)) continue;
        const seed = await seedOf(ctx, asset._id);
        if (seed ? !seed.open || isGrowProposal(seed.proposal) : await isDecided(ctx, asset._id)) continue;
        add(await keepCard(ctx, owner, asset, seed, dests, memo));
      }
      return cards;
    }

    if (args.mode === "inbox") {
      // New saves, oldest first, one at a time; grids wait for Pick one.
      const inbox = await inboxOf(ctx, owner);
      const { assets } = await inboxSingles(ctx, owner, inbox?.through ?? INBOX_START, size, used);
      for (const asset of assets) add(await keepCard(ctx, owner, asset, await seedOf(ctx, asset._id), dests, memo));
      return cards;
    }

    if (args.mode === "bottom") {
      // The bottom of the ladder: frames that lost most, to keep or drop.
      for (const row of await ratedRows(ctx, owner, args.world, "asc", size * 3)) {
        if (cards.length >= size) break;
        if (used.has(row.assetId) || row.games === 0) continue;
        const asset = await liveAsset(ctx, owner, row.assetId);
        if (asset) add(await keepCard(ctx, owner, asset, await seedOf(ctx, asset._id), dests, memo, row.rating));
      }
      return cards;
    }

    if (args.mode === "seeds") {
      const looks = new Set<string>();
      for (const seed of await sampleSeeds(ctx, owner, at, size * 6, { stray: true })) {
        if (cards.length >= size) break;
        if (used.has(seed.assetId) || !isGrowProposal(seed.proposal)) continue;
        if (isLookProposal(seed.proposal)) {
          if (looks.has(seed.proposal!)) continue;
          looks.add(seed.proposal!);
          add(await lookSeedCard(ctx, owner, seed, dests, memo));
        } else {
          const asset = await liveAsset(ctx, owner, seed.assetId);
          if (asset) add(await shelfCard(ctx, asset, seed, dests, memo));
        }
      }
      return cards;
    }

    // Shuffle, Clean up and one world: "Keep it?". Frames the agents want to
    // grow into a world wait in World seeds instead.
    const scope = args.mode === "cleanup" ? { stray: true } : args.mode === "world" ? { world: args.world ?? "" } : {};
    for (const seed of await sampleSeeds(ctx, owner, at, size * 3, scope)) {
      if (cards.length >= size) break;
      if (used.has(seed.assetId) || isGrowProposal(seed.proposal)) continue;
      const asset = await liveAsset(ctx, owner, seed.assetId);
      if (asset) add(await keepCard(ctx, owner, asset, seed, dests, memo));
    }
    return cards;
  },
});

/* ── Battle and the ladder ───────────────────────────────────────────────── */

const POOL_DRAW = 70;
const POOL_SIZE = 40;
const battleFrameValidator = v.object({ frame: frameValidator, rating: v.number(), games: v.number() });

/** Frames for king of the hill: least-battled first, so every frame earns a score. */
export const battlePool = signedOwnerQuery({
  args: { ownerUserId: v.string(), world: v.optional(v.string()), at: v.number(), exclude: v.optional(v.array(v.id("assets"))) },
  returns: v.array(battleFrameValidator),
  handler: async (ctx, args) => {
    const owner = args.ownerUserId;
    const at = Math.min(1, Math.max(0, args.at));
    const used = new Set<string>(args.exclude ?? []);
    const out: (typeof battleFrameValidator.type)[] = [];
    for (const seed of await sampleStyled(ctx, owner, at, POOL_DRAW, args.world)) {
      if (out.length >= POOL_SIZE) break;
      if (used.has(seed.assetId)) continue;
      used.add(seed.assetId);
      const asset = await liveAsset(ctx, owner, seed.assetId);
      if (!asset || asset.kind !== "image") continue;
      const frame = await frameOf(ctx, asset);
      if (!frame?.src) continue;
      const row = await ratingOf(ctx, asset._id);
      out.push({ frame, rating: row?.rating ?? RATING_START, games: row?.games ?? 0 });
    }
    return out.sort((a, b) => a.games - b.games || unitHash(`${a.frame.assetId}${at}`) - unitHash(`${b.frame.assetId}${at}`));
  },
});

/** Best or worst frames by score, for all worlds or one. */
export const ladder = signedOwnerQuery({
  args: {
    ownerUserId: v.string(), world: v.optional(v.string()),
    side: v.union(v.literal("best"), v.literal("worst")), limit: v.optional(v.number()),
  },
  returns: v.array(v.object({
    frame: frameValidator, rating: v.number(), games: v.number(), wins: v.number(), losses: v.number(), world: v.string(),
  })),
  handler: async (ctx, args) => {
    const owner = args.ownerUserId;
    const limit = Math.max(1, Math.min(120, Math.floor(args.limit ?? 40)));
    const out = [];
    for (const row of await ratedRows(ctx, owner, args.world, args.side === "best" ? "desc" : "asc", limit * 2)) {
      if (out.length >= limit) break;
      if (row.games === 0) continue;
      const asset = await liveAsset(ctx, owner, row.assetId);
      const frame = asset ? await frameOf(ctx, asset) : null;
      if (frame) out.push({ frame, rating: row.rating, games: row.games, wins: row.wins, losses: row.losses, world: row.world });
    }
    return out;
  },
});

export const destinations = signedOwnerQuery({
  args: { ownerUserId: v.string() },
  returns: v.array(v.object({
    key: v.string(), name: v.string(), kind: v.union(v.literal("world"), v.literal("seed"), v.literal("shelf")),
    count: v.number(), cover: v.optional(v.string()), inGallery: v.boolean(),
  })),
  handler: async (ctx, args) => {
    const out = [];
    for (const dest of await loadDestinations(ctx, args.ownerUserId)) {
      out.push({
        key: dest.key, name: dest.name, kind: dest.kind, count: dest.count, cover: await coverOf(ctx, dest),
        inGallery: Boolean(dest.galleryWorldKey || dest.folderId || dest.kind !== "world"),
      });
    }
    return out;
  },
});

export const overview = signedOwnerQuery({
  args: { ownerUserId: v.string(), since: v.number(), now: v.optional(v.number()) },
  returns: v.object({
    open: v.number(), cleanup: v.number(), seeds: v.number(), today: v.number(), battles: v.number(), newCount: v.number(),
    worlds: v.array(v.object({ key: v.string(), name: v.string(), open: v.number(), cover: v.optional(v.string()) })),
    covers: v.object({
      shuffle: v.array(v.string()), cleanup: v.array(v.string()), seeds: v.array(v.string()), new: v.array(v.string()),
      battle: v.array(v.string()), ladder: v.array(v.string()),
    }),
  }),
  handler: async (ctx, args) => {
    const owner = args.ownerUserId;
    const open: Seed[] = [];
    for (const candidate of resolveUserIdCandidates(owner)) {
      open.push(...await ctx.db.query("swipeSeeds").withIndex("by_owner_open_rand", (q) => q.eq("ownerUserId", candidate).eq("open", true)).collect());
    }
    // "Keep it?" frames, and what World seeds holds: one card per look, one per shelf frame.
    const keepable = open.filter((seed) => !isGrowProposal(seed.proposal));
    const growing = open.filter((seed) => seed.stray && isGrowProposal(seed.proposal));
    const seedCards = new Set(growing.map((seed) => (isLookProposal(seed.proposal) ? seed.proposal! : seed._id))).size;
    const perWorld = new Map<string, number>();
    for (const seed of keepable) perWorld.set(seed.world, (perWorld.get(seed.world) ?? 0) + 1);
    const dests = await loadDestinations(ctx, owner);
    const worlds = [];
    for (const dest of dests) {
      if (dest.kind !== "world" || !perWorld.get(dest.key)) continue;
      worlds.push({ key: dest.key, name: dest.name, open: perWorld.get(dest.key)!, cover: await coverOf(ctx, dest) });
    }
    let today = 0;
    let battles = 0;
    for (const candidate of resolveUserIdCandidates(owner)) {
      const rows = await ctx.db.query("swipeDecisions").withIndex("by_owner_at", (q) => q.eq("ownerUserId", candidate).gte("at", args.since)).take(2000);
      today += rows.filter((row) => !row.undoneAt && row.verb !== "later" && row.verb !== "character").length;
      const fights = await ctx.db.query("swipeBattles").withIndex("by_owner_at", (q) => q.eq("ownerUserId", candidate).gte("at", args.since)).take(2000);
      battles += fights.filter((row) => !row.undoneAt).length;
    }
    let newCount = 0;
    const newest: Doc<"assets">[] = [];
    // Cap at 200 full asset reads per owner id (UI displays "200+" at the cap)
    // instead of pulling 1,000 full documents on every /swipe overview load.
    const NEW_COUNT_CAP = 200;
    for (const candidate of resolveUserIdCandidates(owner)) {
      const rows = await ctx.db.query("assets").withIndex("by_owner_createdAt", (q) => q.eq("ownerUserId", candidate).gte("createdAt", (args.now ?? Date.now()) - NEW_WINDOW_MS)).order("desc").take(NEW_COUNT_CAP);
      newCount += rows.length;
      newest.push(...rows.slice(0, 3));
    }
    // Mosaic covers for the deck tiles.
    const urlsOf = async (assetIds: Id<"assets">[], count: number) => {
      const urls: string[] = [];
      for (const assetId of assetIds) {
        if (urls.length >= count) break;
        const asset = await ctx.db.get(assetId);
        const url = asset && asset.kind === "image" ? await smallUrlOf(ctx, asset) : undefined;
        if (url) urls.push(url);
      }
      return urls;
    };
    const spread = (seeds: Seed[], step: number) => seeds.filter((_, index) => index % step === 0).map((seed) => seed.assetId);
    const sorted = [...keepable].sort((a, b) => a.rand - b.rand);
    const strays = sorted.filter((seed) => seed.stray);
    const styled = sorted.filter((seed) => !seed.stray);
    const top = await ratedRows(ctx, owner, undefined, "desc", 3);
    return {
      open: keepable.length, cleanup: strays.length, seeds: seedCards, today, battles, newCount, worlds,
      covers: {
        shuffle: await urlsOf(spread(sorted, Math.max(1, Math.floor(sorted.length / 7))), 5),
        cleanup: await urlsOf(spread(strays, Math.max(1, Math.floor(strays.length / 5))), 3),
        seeds: await urlsOf(spread(growing, Math.max(1, Math.floor(growing.length / 5))), 3),
        new: await urlsOf(newest.map((asset) => asset._id), 3),
        battle: await urlsOf(spread(styled, Math.max(1, Math.floor(styled.length / 4))), 2),
        ladder: await urlsOf(top.map((row) => row.assetId), 3),
      },
    };
  },
});

/* ── Decisions ───────────────────────────────────────────────────────────── */

type Before = {
  folderIds: Id<"folders">[];
  isPublic?: boolean; isFeatured?: boolean; starredAt?: number;
  curatedByUserId?: string; curatedAt?: number;
  tagIds?: Id<"tags">[];
};

const folderNamed = async (ctx: Ctx, owner: string, name: string, parent?: Id<"folders">) => {
  const normalizedName = scopedName(name, parent);
  for (const candidate of resolveUserIdCandidates(owner)) {
    const hit = await ctx.db.query("folders").withIndex("by_owner_normalizedName", (q) => q.eq("ownerUserId", candidate).eq("normalizedName", normalizedName)).first();
    if (hit) return hit;
  }
  return null;
};

const createFolder = async (ctx: MutationCtx, owner: string, name: string, parent?: Id<"folders">, description?: string) => {
  const clean = normalizeFolderName(name);
  const now = Date.now();
  return await ctx.db.insert("folders", {
    ownerUserId: owner, name: clean, normalizedName: scopedName(clean, parent), parentFolderId: parent,
    description, memberCount: 0, createdAt: now, updatedAt: now,
  });
};

/** The collection a seed or shelf files into; made the first time it is used. */
const folderOfDestination = async (ctx: MutationCtx, owner: string, dest: Dest): Promise<Id<"folders">> => {
  if (dest.folderId && await ctx.db.get(dest.folderId)) return dest.folderId;
  let folderId: Id<"folders">;
  if (dest.kind === "shelf") {
    const name = dest.key === SHELF_KEYS.locations ? LOCATIONS_NAME : dest.name.toUpperCase();
    folderId = (await folderNamed(ctx, owner, name))?._id
      ?? await createFolder(ctx, owner, name, undefined, dest.key === SHELF_KEYS.locations ? "Free places with no world yet." : undefined);
  } else {
    const studies = (await folderNamed(ctx, owner, LOOK_STUDIES_NAME))?._id ?? await createFolder(ctx, owner, LOOK_STUDIES_NAME);
    const children = await ctx.db.query("folders").withIndex("by_parent", (q) => q.eq("parentFolderId", studies)).collect();
    const lower = dest.name.toLowerCase();
    folderId = children.find((child) => child.name.toLowerCase() === lower)?._id
      ?? children.find((child) => child.name.toLowerCase().startsWith(lower))?._id
      ?? await createFolder(ctx, owner, dest.name, studies, "A world seed: a look with no world yet. Named in the swipe sorter.");
  }
  await ctx.db.patch(dest._id, { folderId });
  return folderId;
};

/**
 * Files the asset where the destination says, out of every other world. A
 * world that is not (yet) a gallery world changes nothing here; the ledger
 * still records it. Returns whether the folder links changed.
 */
const placeInto = async (ctx: MutationCtx, owner: string, asset: Doc<"assets">, dest: Dest, before: Before) => {
  const memo: WorldMemo = new Map();
  let target: Id<"folders"> | null = null;
  if (dest.kind === "world") {
    if (!dest.galleryWorldKey) return false;
    for (const candidate of resolveUserIdCandidates(owner)) {
      const root = await ctx.db.query("folders").withIndex("by_owner_worldKey", (q) => q.eq("ownerUserId", candidate).eq("worldKey", dest.galleryWorldKey)).first();
      if (root) { target = root._id; break; }
    }
    if (!target) return false;
    for (const folderId of before.folderIds) {
      if ((await worldRootOfFolder(ctx, folderId, memo))?._id === target) return false;
    }
  } else {
    target = await folderOfDestination(ctx, owner, dest);
  }
  const kept: Id<"folders">[] = [];
  for (const folderId of before.folderIds) {
    if (folderId !== target && !(await worldRootOfFolder(ctx, folderId, memo))) kept.push(folderId);
  }
  const next = [target, ...kept];
  if (next.length === before.folderIds.length && next.every((id) => before.folderIds.includes(id))) return false;
  await replaceAssetFolderLinks(ctx, owner, asset, next);
  return true;
};

const flagsChanged = async (ctx: MutationCtx, assetId: Id<"assets">) => {
  await syncPublicCollectionMembership(ctx, assetId);
  await ctx.scheduler.runAfter(0, reindexAssetAction, { assetId });
};

const decisionValidator = v.object({
  clientId: v.string(),
  assetId: v.optional(v.id("assets")),
  verb: verbValidator,
  target: v.optional(v.string()),
  targetName: v.optional(v.string()),
  at: v.number(),
});
type Decision = typeof decisionValidator.type;

const ensureDestination = async (ctx: MutationCtx, owner: string, dests: Map<string, Dest>, decision: Decision) => {
  if (!decision.target || decision.target === ARCHIVE_KEY) return null;
  const known = dests.get(decision.target);
  if (known) return known;
  // A world seed named on the phone: it becomes a destination for every frame after it.
  const name = decision.targetName?.trim().replace(/\s+/g, " ").slice(0, 60);
  if (!decision.target.startsWith("seed:") || !name || seedKeyOf(name) !== decision.target) {
    throw new ConvexError(`Unknown destination ${decision.target}.`);
  }
  const id = await ctx.db.insert("swipeDestinations", {
    ownerUserId: owner, key: decision.target, name, kind: "seed", count: 0, groups: [],
    sortOrder: 5000 + dests.size, importedAt: Date.now(),
  });
  const row = (await ctx.db.get(id))!;
  dests.set(row.key, row);
  return row;
};

const applyDecision = async (ctx: MutationCtx, owner: string, decision: Decision, dests: Map<string, Dest>, session: string | undefined) => {
  const seen = await ctx.db.query("swipeDecisions").withIndex("by_owner_client", (q) => q.eq("ownerUserId", owner).eq("clientId", decision.clientId)).first();
  if (seen) return { repeat: true };
  const base = { ownerUserId: owner, clientId: decision.clientId, verb: decision.verb, session, at: decision.at };

  if (decision.verb === "promote") {
    const dest = decision.target ? dests.get(decision.target) : undefined;
    if (!dest || dest.kind !== "world") throw new ConvexError("Name the world to promote.");
    await ctx.db.insert("swipeDecisions", { ...base, target: dest.key, targetName: dest.name, changes: [] });
    return { repeat: false };
  }

  if (!decision.assetId) throw new ConvexError("This decision needs a frame.");
  const asset = await ctx.db.get(decision.assetId);
  if (!owned(owner, asset)) throw new ConvexError("That frame is no longer in the gallery.");
  if ((decision.verb === "public" || decision.verb === "best") && !isCurator(owner)) {
    throw new ConvexError("Only the curator can make a frame public.");
  }
  const dest = decision.verb === "keep" ? null : await ensureDestination(ctx, owner, dests, decision);
  if ((decision.verb === "file" || decision.verb === "grow") && !dest) throw new ConvexError("Say where it goes.");
  // Keep records where it stays and changes nothing in the gallery.

  const seed = await seedOf(ctx, asset._id);
  const before: Before = {
    folderIds: [...new Set([...(asset.folderId ? [asset.folderId] : []), ...await assetFolderIds(ctx, asset)])],
    isPublic: asset.isPublic, isFeatured: asset.isFeatured, starredAt: asset.starredAt,
    curatedByUserId: asset.curatedByUserId, curatedAt: asset.curatedAt,
  };
  const changes: string[] = [];
  switch (decision.verb) {
    case "drop": {
      // Undo restores only an archive this swipe made.
      if (!(await archiveEntryOf(ctx, asset._id))) {
        await archiveAsset(ctx, owner, asset);
        changes.push("archive");
      }
      if (asset.isPublic || asset.isFeatured) {
        await ctx.db.patch(asset._id, { isPublic: false, isFeatured: false, starredAt: asset.isFeatured ? undefined : asset.starredAt });
        await flagsChanged(ctx, asset._id);
        changes.push("flags");
      }
      break;
    }
    case "file":
    case "grow":
    case "public":
    case "best": {
      // A frame archived since the card was dealt stays where it is.
      if (await archiveEntryOf(ctx, asset._id)) break;
      if (dest && await placeInto(ctx, owner, asset, dest, before)) changes.push("folders");
      if (decision.verb === "public" || decision.verb === "best") {
        const now = Date.now();
        const featured = decision.verb === "best" || Boolean(asset.isFeatured);
        const fresh = (await ctx.db.get(asset._id))!;
        await ctx.db.patch(asset._id, {
          isPublic: true, isFeatured: featured, starredAt: featured ? (fresh.starredAt ?? now) : fresh.starredAt,
          curatedByUserId: owner, curatedAt: now,
        });
        await flagsChanged(ctx, asset._id);
        changes.push("flags");
      }
      break;
    }
    case "character": {
      const [tagId] = await resolveTagIdsForNames(ctx, [CHARACTER_TAG], undefined);
      if (tagId && !asset.tagIds.includes(tagId)) {
        before.tagIds = [...asset.tagIds];
        const fresh = (await ctx.db.get(asset._id))!;
        const next = [...fresh.tagIds, tagId];
        await replaceAssetTagLinks(ctx, fresh, next);
        await ctx.db.patch(asset._id, { tagIds: next });
        await ctx.scheduler.runAfter(0, reindexAssetAction, { assetId: asset._id });
        changes.push("tags");
      }
      break;
    }
    case "keep":
    case "later":
      break;
  }
  const memo: WorldMemo = new Map();
  const from = seed?.world ?? (await galleryHomeOf(ctx, asset, [...dests.values()], memo))?.key;
  await ctx.db.insert("swipeDecisions", {
    ...base, assetId: asset._id, target: decision.verb === "drop" ? undefined : dest?.key ?? (decision.verb === "keep" ? decision.target?.slice(0, 80) : undefined),
    targetName: decision.verb === "drop" ? undefined : dest?.name, from, before: JSON.stringify(before), changes,
  });
  if (seed && seed.open && decision.verb !== "later" && decision.verb !== "character") await ctx.db.patch(seed._id, { open: false });
  // Its Midjourney grid closes once fewer than two frames wait.
  if (decision.verb !== "later" && decision.verb !== "character") await settleGridOf(ctx, owner, asset);
  return { repeat: false };
};

/** Michael's swipes, in the order made. Each is applied once (clientId); a refused one says why. */
export const decide = ownerSessionMutation({
  args: { ownerUserId: v.string(), session: v.optional(v.string()), decisions: v.array(decisionValidator) },
  returns: v.array(v.object({ clientId: v.string(), ok: v.boolean(), repeat: v.optional(v.boolean()), error: v.optional(v.string()) })),
  handler: async (ctx, args) => {
    if (args.decisions.length > MAX_DECISIONS) throw new ConvexError(`Send at most ${MAX_DECISIONS} decisions at once.`);
    const owner = args.ownerUserId;
    const dests = new Map((await loadDestinations(ctx, owner)).map((dest) => [dest.key, dest]));
    const session = args.session?.trim().slice(0, 60) || undefined;
    const out = [];
    for (const decision of args.decisions) {
      try {
        const { repeat } = await applyDecision(ctx, owner, decision, dests, session);
        out.push({ clientId: decision.clientId, ok: true, repeat: repeat || undefined });
      } catch (error) {
        if (!(error instanceof ConvexError)) throw error;
        out.push({ clientId: decision.clientId, ok: false, error: typeof error.data === "string" ? error.data : "Refused." });
      }
    }
    return out;
  },
});

/** Undo swipes: put back what each one changed, newest first. */
export const undo = ownerSessionMutation({
  args: { ownerUserId: v.string(), clientIds: v.array(v.string()) },
  returns: v.array(v.object({ clientId: v.string(), undone: v.boolean() })),
  handler: async (ctx, args) => {
    if (args.clientIds.length > MAX_DECISIONS) throw new ConvexError(`Undo at most ${MAX_DECISIONS} at once.`);
    const owner = args.ownerUserId;
    const out = [];
    for (const clientId of [...args.clientIds].reverse()) {
      let row: Doc<"swipeDecisions"> | null = null;
      for (const candidate of resolveUserIdCandidates(owner)) {
        row = await ctx.db.query("swipeDecisions").withIndex("by_owner_client", (q) => q.eq("ownerUserId", candidate).eq("clientId", clientId)).first();
        if (row) break;
      }
      if (!row || row.undoneAt) { out.push({ clientId, undone: false }); continue; }
      const before = row.before ? JSON.parse(row.before) as Before : null;
      const asset = row.assetId ? await ctx.db.get(row.assetId) : null;
      if (asset && before) {
        if (row.changes.includes("archive")) {
          const entry = await archiveEntryOf(ctx, asset._id);
          if (entry) await restoreAsset(ctx, entry);
        }
        if (row.changes.includes("folders")) {
          const fresh = (await ctx.db.get(asset._id))!;
          const live: Id<"folders">[] = [];
          for (const id of before.folderIds) if (await ctx.db.get(id)) live.push(id);
          await replaceAssetFolderLinks(ctx, owner, fresh, live);
        }
        if (row.changes.includes("flags")) {
          await ctx.db.patch(asset._id, {
            isPublic: before.isPublic, isFeatured: before.isFeatured, starredAt: before.starredAt,
            curatedByUserId: before.curatedByUserId, curatedAt: before.curatedAt,
          });
          await flagsChanged(ctx, asset._id);
        }
        if (row.changes.includes("tags") && before.tagIds) {
          const fresh = (await ctx.db.get(asset._id))!;
          await replaceAssetTagLinks(ctx, fresh, before.tagIds);
          await ctx.db.patch(asset._id, { tagIds: before.tagIds });
        }
        const seed = await seedOf(ctx, asset._id);
        if (seed && !seed.open && row.verb !== "later" && row.verb !== "character") await ctx.db.patch(seed._id, { open: true });
      }
      await ctx.db.patch(row._id, { undoneAt: Date.now() });
      if (asset) { await settleGridOf(ctx, owner, asset); await rewindInbox(ctx, owner, asset); }
      out.push({ clientId, undone: true });
    }
    return out;
  },
});

/* ── Battles ─────────────────────────────────────────────────────────────── */

const battleInput = v.object({
  clientId: v.string(), winnerId: v.id("assets"), loserId: v.id("assets"),
  // "all" or the world key the battle ran in.
  scope: v.string(), at: v.number(),
});

/** The frame's score row, made at the start score the first time it battles. */
const ratingRow = async (ctx: MutationCtx, owner: string, asset: Doc<"assets">) => {
  const row = await ratingOf(ctx, asset._id);
  if (row) return row;
  const id = await ctx.db.insert("swipeRatings", {
    ownerUserId: owner, assetId: asset._id, world: (await seedOf(ctx, asset._id))?.world ?? "",
    rating: RATING_START, games: 0, wins: 0, losses: 0, updatedAt: Date.now(),
  });
  return (await ctx.db.get(id))!;
};

const battleOf = async (ctx: Ctx, owner: string, clientId: string) => {
  for (const candidate of resolveUserIdCandidates(owner)) {
    const row = await ctx.db.query("swipeBattles").withIndex("by_owner_client", (q) => q.eq("ownerUserId", candidate).eq("clientId", clientId)).first();
    if (row) return row;
  }
  return null;
};

/** Battles in the order tapped: the winner takes points from the loser. Each is applied once (clientId). */
export const battle = ownerSessionMutation({
  args: { ownerUserId: v.string(), session: v.optional(v.string()), results: v.array(battleInput) },
  returns: v.array(v.object({ clientId: v.string(), ok: v.boolean(), repeat: v.optional(v.boolean()), error: v.optional(v.string()) })),
  handler: async (ctx, args) => {
    if (args.results.length > MAX_DECISIONS) throw new ConvexError(`Send at most ${MAX_DECISIONS} battles at once.`);
    const owner = args.ownerUserId;
    const session = args.session?.trim().slice(0, 60) || undefined;
    const out = [];
    for (const result of args.results) {
      if (await battleOf(ctx, owner, result.clientId)) { out.push({ clientId: result.clientId, ok: true, repeat: true }); continue; }
      const winner = await ctx.db.get(result.winnerId);
      const loser = await ctx.db.get(result.loserId);
      if (result.winnerId === result.loserId || !owned(owner, winner) || !owned(owner, loser)) {
        out.push({ clientId: result.clientId, ok: false, error: "That frame is no longer in the gallery." });
        continue;
      }
      const w = await ratingRow(ctx, owner, winner);
      const l = await ratingRow(ctx, owner, loser);
      const points = battlePoints(w, l);
      const now = Date.now();
      await ctx.db.patch(w._id, { rating: w.rating + points.winner, games: w.games + 1, wins: w.wins + 1, updatedAt: now });
      await ctx.db.patch(l._id, { rating: l.rating - points.loser, games: l.games + 1, losses: l.losses + 1, updatedAt: now });
      await ctx.db.insert("swipeBattles", {
        ownerUserId: owner, clientId: result.clientId, winnerId: winner._id, loserId: loser._id,
        scope: result.scope.slice(0, 80), winnerPoints: points.winner, loserPoints: points.loser, session, at: result.at,
      });
      out.push({ clientId: result.clientId, ok: true });
    }
    return out;
  },
});

/** Undo battles, newest first: each gives back the points it moved. */
export const undoBattles = ownerSessionMutation({
  args: { ownerUserId: v.string(), clientIds: v.array(v.string()) },
  returns: v.array(v.object({ clientId: v.string(), undone: v.boolean() })),
  handler: async (ctx, args) => {
    if (args.clientIds.length > MAX_DECISIONS) throw new ConvexError(`Undo at most ${MAX_DECISIONS} at once.`);
    const out = [];
    for (const clientId of [...args.clientIds].reverse()) {
      const row = await battleOf(ctx, args.ownerUserId, clientId);
      if (!row || row.undoneAt) { out.push({ clientId, undone: false }); continue; }
      const now = Date.now();
      const w = await ratingOf(ctx, row.winnerId);
      const l = await ratingOf(ctx, row.loserId);
      if (w) await ctx.db.patch(w._id, { rating: w.rating - row.winnerPoints, games: Math.max(0, w.games - 1), wins: Math.max(0, w.wins - 1), updatedAt: now });
      if (l) await ctx.db.patch(l._id, { rating: l.rating + row.loserPoints, games: Math.max(0, l.games - 1), losses: Math.max(0, l.losses - 1), updatedAt: now });
      await ctx.db.patch(row._id, { undoneAt: now });
      out.push({ clientId, undone: true });
    }
    return out;
  },
});

/* ── Import and the ledger for agents ────────────────────────────────────── */

const groupInput = v.object({
  key: v.string(), name: v.string(), recipe: v.optional(v.string()), count: v.number(),
  codes: v.array(v.object({ code: v.string(), kind: v.string() })),
});

/** The agents' sort from the portfolio sorter: upserts seeds, keeps what Michael already decided. */
export const importSeeds = signedOwnerMutation({
  args: {
    ownerUserId: v.string(),
    importedAt: v.number(),
    seeds: v.array(v.object({
      assetId: v.string(), world: v.string(), group: v.string(), stray: v.boolean(),
      proposal: v.optional(v.string()), why: v.optional(v.string()),
    })),
  },
  returns: v.object({ inserted: v.number(), updated: v.number(), missing: v.array(v.string()) }),
  handler: async (ctx, args) => {
    if (args.seeds.length > MAX_IMPORT) throw new ConvexError(`Send at most ${MAX_IMPORT} seeds at once.`);
    const owner = args.ownerUserId;
    let inserted = 0;
    let updated = 0;
    const missing: string[] = [];
    for (const input of args.seeds) {
      const assetId = ctx.db.normalizeId("assets", input.assetId);
      const asset = assetId ? await ctx.db.get(assetId) : null;
      if (!assetId || !owned(owner, asset)) { missing.push(input.assetId); continue; }
      const fields = {
        world: input.world, group: input.group, stray: input.stray,
        proposal: input.proposal || undefined, why: input.why?.slice(0, 400) || undefined, importedAt: args.importedAt,
      };
      const existing = await seedOf(ctx, assetId);
      if (existing) {
        if (existing.world !== fields.world || existing.group !== fields.group || existing.stray !== fields.stray
          || existing.proposal !== fields.proposal || existing.why !== fields.why) {
          await ctx.db.patch(existing._id, fields);
          updated += 1;
        }
        continue;
      }
      const decided = await isDecided(ctx, assetId) || Boolean(await archiveEntryOf(ctx, assetId));
      await ctx.db.insert("swipeSeeds", { ownerUserId: owner, assetId, ...fields, open: !decided, rand: Math.random() });
      inserted += 1;
    }
    return { inserted, updated, missing };
  },
});

export const importDestinations = signedOwnerMutation({
  args: {
    ownerUserId: v.string(),
    importedAt: v.number(),
    destinations: v.array(v.object({
      key: v.string(), name: v.string(), kind: v.union(v.literal("world"), v.literal("seed"), v.literal("shelf")),
      galleryWorldKey: v.optional(v.string()), folderId: v.optional(v.string()), coverAssetId: v.optional(v.string()),
      count: v.number(), groups: v.array(groupInput), sortOrder: v.number(),
    })),
  },
  returns: v.object({ inserted: v.number(), updated: v.number() }),
  handler: async (ctx, args) => {
    if (args.destinations.length > 80) throw new ConvexError("Send at most 80 destinations at once.");
    const owner = args.ownerUserId;
    let inserted = 0;
    let updated = 0;
    for (const input of args.destinations) {
      const folderId = input.folderId ? ctx.db.normalizeId("folders", input.folderId) ?? undefined : undefined;
      const coverAssetId = input.coverAssetId ? ctx.db.normalizeId("assets", input.coverAssetId) ?? undefined : undefined;
      const existing = await ctx.db.query("swipeDestinations").withIndex("by_owner_key", (q) => q.eq("ownerUserId", owner).eq("key", input.key)).first();
      const fields = {
        name: input.name, kind: input.kind, galleryWorldKey: input.galleryWorldKey, count: input.count,
        groups: input.groups, sortOrder: input.sortOrder, importedAt: args.importedAt,
        folderId: folderId ?? existing?.folderId, coverAssetId: coverAssetId ?? existing?.coverAssetId,
      };
      if (existing) { await ctx.db.patch(existing._id, fields); updated += 1; }
      else { await ctx.db.insert("swipeDestinations", { ownerUserId: owner, key: input.key, ...fields }); inserted += 1; }
    }
    return { inserted, updated };
  },
});

/** The ledger, newest first: what the portfolio export and agents apply. */
export const listDecisions = signedOwnerQuery({
  args: { ownerUserId: v.string(), since: v.optional(v.number()), limit: v.optional(v.number()), includeUndone: v.optional(v.boolean()) },
  returns: v.array(v.object({
    clientId: v.string(), assetId: v.optional(v.id("assets")), verb: verbValidator,
    target: v.optional(v.string()), targetName: v.optional(v.string()), from: v.optional(v.string()),
    changes: v.array(v.string()), at: v.number(), undoneAt: v.optional(v.number()),
  })),
  handler: async (ctx, args) => {
    const limit = Math.max(1, Math.min(1000, Math.floor(args.limit ?? 500)));
    const rows: Doc<"swipeDecisions">[] = [];
    for (const candidate of resolveUserIdCandidates(args.ownerUserId)) {
      rows.push(...await ctx.db.query("swipeDecisions").withIndex("by_owner_at", (q) => q.eq("ownerUserId", candidate).gte("at", args.since ?? 0)).order("desc").take(limit));
    }
    return rows
      .filter((row) => args.includeUndone || !row.undoneAt)
      .sort((a, b) => b.at - a.at)
      .slice(0, limit)
      .map((row) => ({
        clientId: row.clientId, assetId: row.assetId, verb: row.verb, target: row.target, targetName: row.targetName,
        from: row.from, changes: row.changes, at: row.at, undoneAt: row.undoneAt,
      }));
  },
});

/** What the import script maps the sorter's worlds onto: gallery worlds and the shared shelves. */
export const importContext = signedOwnerQuery({
  args: { ownerUserId: v.string() },
  returns: v.object({
    worlds: v.array(v.object({ id: v.id("folders"), name: v.string(), worldKey: v.string() })),
    shelves: v.array(v.object({ key: v.string(), id: v.id("folders"), name: v.string() })),
    lookStudies: v.array(v.object({ id: v.id("folders"), name: v.string() })),
  }),
  handler: async (ctx, args) => {
    const owner = args.ownerUserId;
    const worlds = (await listWorldRoots(ctx, owner)).map((root) => ({ id: root._id, name: root.name, worldKey: root.worldKey ?? "" }));
    const shelves = [];
    for (const [key, name] of [[SHELF_KEYS.cinematic, "CINEMATIC"], [SHELF_KEYS.lookStudies, LOOK_STUDIES_NAME], [SHELF_KEYS.locations, LOCATIONS_NAME]] as const) {
      const folder = await folderNamed(ctx, owner, name);
      if (folder) shelves.push({ key, id: folder._id, name: folder.name });
    }
    const studies = shelves.find((shelf) => shelf.key === SHELF_KEYS.lookStudies);
    const lookStudies = studies ? (await childrenOf(ctx, studies.id)).map((child) => ({ id: child._id, name: child.name })) : [];
    return { worlds, shelves, lookStudies };
  },
});

/** What the phone may offer: Public and Best work are the curator's. */
export const access = signedOwnerQuery({
  args: { ownerUserId: v.string() },
  returns: v.object({ curator: v.boolean() }),
  handler: async (_ctx, args) => ({ curator: isCurator(args.ownerUserId) }),
});
