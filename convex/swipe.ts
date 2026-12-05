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
import {
  ARCHIVE_KEY, LOOK_CARD_MAX, LOOK_CARD_MIN, LOOK_CARD_SHARE, NEW_WINDOW_MS, SHELF_KEYS, SWIPE_DECK_SIZE,
  codesOfMidjourney, nearestWorlds, parseProposal, seedKeyOf, unitHash, type LockCode,
} from "../lib/swipe";

/**
 * The swipe sorter (/swipe). Michael sorts on his phone: a deck of frames
 * (or looks of up to six frames made with the same codes), one decision per
 * swipe, each written into the gallery here and kept in a ledger with the
 * state before it, so undo puts back exactly what the swipe changed.
 *
 *   file    the frame lives in that world (yes, or a tap on a world chip)
 *   grow    a world seed, Cinematic, Locations or Look Studies
 *   drop    archive (grays, off the world page and public pages; the tray restores)
 *   public  super like: filed where the proposal says and made public
 *   best    public and featured (the home wall)
 *   later   nothing in the gallery; the frame comes back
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
  v.literal("file"), v.literal("grow"), v.literal("drop"), v.literal("public"),
  v.literal("best"), v.literal("later"), v.literal("character"), v.literal("promote"),
);
const modeValidator = v.union(v.literal("shuffle"), v.literal("strays"), v.literal("new"), v.literal("looks"), v.literal("world"));
const frameValidator = v.object({
  assetId: v.id("assets"), kind: v.union(v.literal("image"), v.literal("video")),
  w: v.number(), h: v.number(), src: v.string(), small: v.string(), full: v.string(),
  video: v.optional(v.string()), isPublic: v.boolean(), isFeatured: v.boolean(),
});
const railValidator = v.object({
  key: v.string(), name: v.string(), sub: v.string(),
  kind: v.union(v.literal("world"), v.literal("seed"), v.literal("shelf"), v.literal("archive")),
  role: v.union(v.literal("proposed"), v.literal("now"), v.literal("near")),
  action: v.union(v.literal("file"), v.literal("grow"), v.literal("drop")),
  cover: v.optional(v.string()),
});
const cardValidator = v.object({
  kind: v.union(v.literal("frame"), v.literal("look")),
  id: v.string(),
  frames: v.array(frameValidator),
  home: v.object({ key: v.optional(v.string()), name: v.string(), group: v.optional(v.string()) }),
  why: v.optional(v.string()),
  stray: v.boolean(),
  rail: v.array(railValidator),
  looksLike: v.optional(v.object({ label: v.string(), thumbs: v.array(v.string()) })),
  look: v.optional(v.object({ name: v.string(), count: v.number() })),
});
type Frame = typeof frameValidator.type;
type Rail = typeof railValidator.type;
type Card = typeof cardValidator.type;

const owned = <T extends { ownerUserId?: string }>(owner: string, row: T | null): row is T =>
  Boolean(row && canActorAccessOwnerUserId(owner, row.ownerUserId ?? ""));

const isCurator = (owner: string) =>
  canActorAccessByUserId(owner.trim(), parseUserIdList(process.env.CURATION_ADMIN_USER_IDS ?? process.env.KB_OWNER_USER_ID));

/* ── Reads ───────────────────────────────────────────────────────────────── */

const loadDestinations = async (ctx: Ctx, owner: string) => {
  const rows: Dest[] = [];
  for (const candidate of resolveUserIdCandidates(owner)) {
    rows.push(...await ctx.db.query("swipeDestinations").withIndex("by_owner_key", (q) => q.eq("ownerUserId", candidate)).collect());
  }
  return [...new Map(rows.map((row) => [row.key, row])).values()].sort((a, b) => a.sortOrder - b.sortOrder);
};

const seedOf = async (ctx: Ctx, assetId: Id<"assets">) =>
  await ctx.db.query("swipeSeeds").withIndex("by_asset", (q) => q.eq("assetId", assetId)).first();

/** The 480 rendition for strips and chips; the card thumb when there is none. */
const smallUrlOf = async (ctx: Ctx, asset: Doc<"assets">) => {
  const variant = [...(asset.thumbVariants ?? [])].sort((a, b) => a.width - b.width).find((entry) => entry.width >= 400);
  return (variant ? buildR2PublicUrl(variant.r2Key) : undefined) ?? (await resolveAssetThumbUrl(ctx, asset));
};

const frameOf = async (ctx: Ctx, asset: Doc<"assets">): Promise<Frame | null> => {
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
const liveAsset = async (ctx: Ctx, owner: string, assetId: Id<"assets">) => {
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

const kindLabel = (dest: Dest) => (dest.kind === "seed" ? "New world" : dest.kind === "shelf" ? "Shelf" : "World");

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

const thumbsOfSeeds = async (ctx: Ctx, owner: string, seeds: Seed[], skip: Id<"assets">, limit = 4) => {
  const out: string[] = [];
  for (const seed of seeds) {
    if (out.length >= limit) break;
    if (seed.assetId === skip) continue;
    const asset = await liveAsset(ctx, owner, seed.assetId);
    const url = asset ? await smallUrlOf(ctx, asset) : undefined;
    if (url) out.push(url);
  }
  return out;
};

const seedsWhere = async (ctx: Ctx, owner: string, by: { world: string; group?: string } | { proposal: string }, take: number) => {
  const rows: Seed[] = [];
  for (const candidate of resolveUserIdCandidates(owner)) {
    if ("proposal" in by) {
      rows.push(...await ctx.db.query("swipeSeeds").withIndex("by_owner_proposal", (q) => q.eq("ownerUserId", candidate).eq("proposal", by.proposal)).take(take));
    } else {
      rows.push(...await ctx.db.query("swipeSeeds").withIndex("by_owner_world_group_open", (q) => {
        const range = q.eq("ownerUserId", candidate).eq("world", by.world);
        return by.group ? range.eq("group", by.group) : range;
      }).take(take));
    }
  }
  return rows;
};

/** Four neighbours from where the frame is proposed to live (or lives), so it is judged by looking. */
const looksLikeOf = async (ctx: Ctx, owner: string, asset: Doc<"assets">, seed: Seed | null, dests: Dest[]) => {
  const proposal = parseProposal(seed?.proposal, dests);
  if (proposal?.action === "drop") {
    const twin = /\b(j[0-9a-z]{31})\b/.exec(seed?.why ?? "")?.[1];
    const twinId = twin ? ctx.db.normalizeId("assets", twin) : null;
    const twinAsset = twinId ? await liveAsset(ctx, owner, twinId) : null;
    const url = twinAsset ? await smallUrlOf(ctx, twinAsset) : undefined;
    return url ? { label: "The one it repeats", thumbs: [url] } : undefined;
  }
  let rows: Seed[] = [];
  let label = "";
  if (proposal?.action === "grow" && seed?.proposal) {
    rows = await seedsWhere(ctx, owner, { proposal: seed.proposal }, 8);
    label = proposal.label;
  } else if (proposal?.action === "file") {
    rows = await seedsWhere(ctx, owner, { world: proposal.target, group: proposal.group }, 8);
    label = proposal.label;
  } else if (seed) {
    rows = await seedsWhere(ctx, owner, { world: seed.world, group: seed.group }, 8);
    const dest = dests.find((entry) => entry.key === seed.world);
    const group = dest?.groups.find((entry) => entry.key === seed.group);
    label = [dest?.name, group?.name].filter(Boolean).join(" · ");
  }
  const thumbs = await thumbsOfSeeds(ctx, owner, rows, asset._id);
  return thumbs.length ? { label: label || "Same look", thumbs } : undefined;
};

/** The chips under a frame: what a right swipe does first, then its home, then the nearest worlds by look. */
const railOf = async (
  ctx: Ctx, dests: Dest[], home: { key?: string; name: string }, proposalRaw: string | undefined, codes: LockCode[],
  options: { stray: boolean; count?: number },
): Promise<Rail[]> => {
  const byKey = new Map(dests.map((dest) => [dest.key, dest]));
  const rail: Rail[] = [];
  const shown = new Set<string>();
  const push = async (dest: Dest, role: Rail["role"], sub: string) => {
    if (shown.has(dest.key) || rail.length >= 3) return;
    shown.add(dest.key);
    rail.push({
      key: dest.key, name: dest.name, sub, kind: dest.kind, role,
      action: dest.kind === "world" ? "file" : "grow", cover: await coverOf(ctx, dest),
    });
  };
  const homeDest = home.key ? byKey.get(home.key) : undefined;
  const count = options.count && options.count > 1 ? ` ${options.count}` : "";
  const proposal = parseProposal(proposalRaw, dests);
  if (proposal?.action === "drop") {
    shown.add(ARCHIVE_KEY);
    rail.push({ key: ARCHIVE_KEY, name: "Archive", sub: proposal.label, kind: "archive", role: "proposed", action: "drop" });
  } else if (proposal && proposal.action !== "keep") {
    const dest = byKey.get(proposal.target);
    if (dest) await push(dest, "proposed", `${kindLabel(dest)}${dest.count ? ` · ${dest.count}` : ""}`);
  }
  if (homeDest) await push(homeDest, rail.length === 0 ? "proposed" : "now", rail.length === 0 ? `Now · keep${count}` : "Now");
  for (const near of nearestWorlds(codes, dests, shown)) {
    const dest = byKey.get(near.key);
    if (dest) await push(dest, "near", near.why);
  }
  if (options.stray) {
    for (const key of [SHELF_KEYS.cinematic, SHELF_KEYS.lookStudies, SHELF_KEYS.locations]) {
      const dest = byKey.get(key);
      if (dest) await push(dest, "near", "Shelf");
    }
  }
  return rail;
};

const frameCard = async (ctx: Ctx, owner: string, asset: Doc<"assets">, seed: Seed | null, dests: Dest[], memo: WorldMemo): Promise<Card | null> => {
  const frame = await frameOf(ctx, asset);
  if (!frame) return null;
  const byKey = new Map(dests.map((dest) => [dest.key, dest]));
  let home: { key?: string; name: string; group?: string };
  let codes: LockCode[];
  if (seed) {
    const dest = byKey.get(seed.world);
    const group = dest?.groups.find((entry) => entry.key === seed.group);
    home = { key: seed.world, name: dest?.name ?? seed.world, group: seed.stray ? undefined : group?.name };
    codes = group?.codes.length ? group.codes : codesOfMidjourney(asset.midjourneyMetadata);
  } else {
    const gallery = await galleryHomeOf(ctx, asset, dests, memo);
    home = gallery ? { key: gallery.key, name: gallery.name } : { name: "No world" };
    codes = codesOfMidjourney(asset.midjourneyMetadata);
  }
  const stray = seed ? seed.stray : !home.key;
  return {
    kind: "frame", id: asset._id, frames: [frame], home, why: seed?.why, stray,
    rail: await railOf(ctx, dests, home, seed?.proposal, codes, { stray }),
    looksLike: await looksLikeOf(ctx, owner, asset, seed, dests),
  };
};

const lookCard = async (ctx: Ctx, owner: string, seeds: Seed[], dests: Dest[]): Promise<Card | null> => {
  const frames: Frame[] = [];
  for (const seed of seeds) {
    const asset = await liveAsset(ctx, owner, seed.assetId);
    const frame = asset ? await frameOf(ctx, asset) : null;
    if (frame) frames.push(frame);
    if (frames.length >= LOOK_CARD_MAX) break;
  }
  if (frames.length < 2) return null;
  const first = seeds[0];
  const dest = dests.find((entry) => entry.key === first.world);
  const group = dest?.groups.find((entry) => entry.key === first.group);
  const home = { key: first.world, name: dest?.name ?? first.world, group: group?.name };
  return {
    kind: "look", id: `look:${first.world}/${first.group}:${frames.map((frame) => frame.assetId).join(",")}`,
    frames, home, stray: false,
    rail: await railOf(ctx, dests, home, undefined, group?.codes ?? [], { stray: false, count: frames.length }),
    look: { name: group?.name ?? "One look", count: group?.count ?? frames.length },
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

const openGroupSeeds = async (ctx: Ctx, owner: string, world: string, group: string, take: number) => {
  const rows: Seed[] = [];
  for (const candidate of resolveUserIdCandidates(owner)) {
    rows.push(...await ctx.db.query("swipeSeeds").withIndex("by_owner_world_group_open", (q) =>
      q.eq("ownerUserId", candidate).eq("world", world).eq("group", group).eq("open", true)).take(take));
  }
  return rows;
};

/** The newest live decision of an asset (not undone); "later" does not count as decided. */
const decidedAsset = async (ctx: Ctx, assetId: Id<"assets">) => {
  const rows = await ctx.db.query("swipeDecisions").withIndex("by_asset_at", (q) => q.eq("assetId", assetId)).order("desc").take(6);
  return rows.some((row) => !row.undoneAt && row.verb !== "later" && row.verb !== "character");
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
        if (seed ? !seed.open : await decidedAsset(ctx, asset._id)) continue;
        const card = await frameCard(ctx, owner, asset, seed, dests, memo);
        if (card) { cards.push(card); used.add(asset._id); }
      }
      return cards;
    }

    const scope = args.mode === "strays" ? { stray: true } : args.mode === "world" ? { world: args.world ?? "" } : args.mode === "looks" ? { stray: false } : {};
    const seeds = await sampleSeeds(ctx, owner, at, size * 3, scope);
    for (const seed of seeds) {
      if (cards.length >= size) break;
      if (used.has(seed.assetId)) continue;
      const wantsLook = !seed.stray && (args.mode === "looks" || (args.mode !== "strays" && unitHash(`${seed.assetId}${at}`) < LOOK_CARD_SHARE));
      if (wantsLook) {
        const group = (await openGroupSeeds(ctx, owner, seed.world, seed.group, LOOK_CARD_MAX + 6)).filter((row) => !used.has(row.assetId));
        const ordered = [seed, ...group.filter((row) => row.assetId !== seed.assetId)];
        if (ordered.length >= (args.mode === "looks" ? 2 : LOOK_CARD_MIN)) {
          const card = await lookCard(ctx, owner, ordered.slice(0, LOOK_CARD_MAX + 2), dests);
          if (card) {
            cards.push(card);
            for (const frame of card.frames) used.add(frame.assetId);
            continue;
          }
        }
        if (args.mode === "looks") continue;
      }
      const asset = await liveAsset(ctx, owner, seed.assetId);
      if (!asset) continue;
      const card = await frameCard(ctx, owner, asset, seed, dests, memo);
      if (card) { cards.push(card); used.add(seed.assetId); }
    }
    return cards;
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
    open: v.number(), strays: v.number(), today: v.number(), newCount: v.number(),
    worlds: v.array(v.object({ key: v.string(), name: v.string(), open: v.number(), cover: v.optional(v.string()) })),
    covers: v.object({ shuffle: v.array(v.string()), strays: v.array(v.string()), looks: v.array(v.string()), new: v.array(v.string()) }),
  }),
  handler: async (ctx, args) => {
    const owner = args.ownerUserId;
    const open: Seed[] = [];
    for (const candidate of resolveUserIdCandidates(owner)) {
      open.push(...await ctx.db.query("swipeSeeds").withIndex("by_owner_open_rand", (q) => q.eq("ownerUserId", candidate).eq("open", true)).collect());
    }
    const perWorld = new Map<string, number>();
    for (const seed of open) perWorld.set(seed.world, (perWorld.get(seed.world) ?? 0) + 1);
    const dests = await loadDestinations(ctx, owner);
    const worlds = [];
    for (const dest of dests) {
      if (dest.kind !== "world" || !perWorld.get(dest.key)) continue;
      worlds.push({ key: dest.key, name: dest.name, open: perWorld.get(dest.key)!, cover: await coverOf(ctx, dest) });
    }
    let today = 0;
    for (const candidate of resolveUserIdCandidates(owner)) {
      const rows = await ctx.db.query("swipeDecisions").withIndex("by_owner_at", (q) => q.eq("ownerUserId", candidate).gte("at", args.since)).take(2000);
      today += rows.filter((row) => !row.undoneAt && row.verb !== "later" && row.verb !== "character").length;
    }
    let newCount = 0;
    const newest: Doc<"assets">[] = [];
    for (const candidate of resolveUserIdCandidates(owner)) {
      const rows = await ctx.db.query("assets").withIndex("by_owner_createdAt", (q) => q.eq("ownerUserId", candidate).gte("createdAt", (args.now ?? Date.now()) - NEW_WINDOW_MS)).order("desc").take(1000);
      newCount += rows.length;
      newest.push(...rows.slice(0, 3));
    }
    // Mosaic covers for the deck tiles, from frames still to sort.
    const pick = async (seeds: Seed[], count: number) => {
      const urls: string[] = [];
      for (const seed of seeds) {
        if (urls.length >= count) break;
        const asset = await ctx.db.get(seed.assetId);
        const url = asset ? await smallUrlOf(ctx, asset) : undefined;
        if (url) urls.push(url);
      }
      return urls;
    };
    const spread = (seeds: Seed[], step: number) => seeds.filter((_, index) => index % step === 0);
    const sorted = [...open].sort((a, b) => a.rand - b.rand);
    const strays = sorted.filter((seed) => seed.stray);
    const styled = sorted.filter((seed) => !seed.stray);
    const newUrls: string[] = [];
    for (const asset of newest) {
      const url = await smallUrlOf(ctx, asset);
      if (url) newUrls.push(url);
    }
    return {
      open: open.length, strays: strays.length, today, newCount, worlds,
      covers: {
        shuffle: await pick(spread(sorted, Math.max(1, Math.floor(sorted.length / 7))), 5),
        strays: await pick(spread(strays, Math.max(1, Math.floor(strays.length / 5))), 3),
        looks: await pick(styled.slice(0, 3), 3),
        new: newUrls,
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
  const dest = await ensureDestination(ctx, owner, dests, decision);
  if ((decision.verb === "file" || decision.verb === "grow") && !dest) throw new ConvexError("Say where it goes.");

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
    case "later":
      break;
  }
  const memo: WorldMemo = new Map();
  const from = seed?.world ?? (await galleryHomeOf(ctx, asset, [...dests.values()], memo))?.key;
  await ctx.db.insert("swipeDecisions", {
    ...base, assetId: asset._id, target: decision.verb === "drop" ? undefined : dest?.key,
    targetName: decision.verb === "drop" ? undefined : dest?.name, from, before: JSON.stringify(before), changes,
  });
  if (seed && seed.open && decision.verb !== "later" && decision.verb !== "character") await ctx.db.patch(seed._id, { open: false });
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
      const decided = await decidedAsset(ctx, assetId) || Boolean(await archiveEntryOf(ctx, assetId));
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
