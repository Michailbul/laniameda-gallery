import { query } from "./_generated/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  sectionKeyForTagName,
  type CollectionSectionKey,
} from "../lib/collection-sections";
import { collectAssetsForFolder, collectAssetsForFolderTree, folderTreeIds } from "./assets";
import {
  galleryAssetResultValidator,
  hydrateGalleryAssetResults,
} from "./galleryAssetResults";
import { resolveAssetThumbUrl, resolveAssetUrl } from "./r2_url";
import { resolveUserIdCandidates } from "./authz";

// ---------------------------------------------------------------------------
// Public "My Taste" showcase.
//
// Everything here is AUTHLESS by design — it powers the root page for
// anonymous visitors. Three curation surfaces feed it, all owner-controlled:
//   - assets with isPublic=true      -> the "selected works" grid
//   - folders (kind undefined) with showcased=true -> public collections
//   - folders (kind "storybook") with showcased=true -> public storybooks
//
// Showcasing publishes collection navigation; only members individually
// marked isPublic appear on the public page.
// ---------------------------------------------------------------------------

// The public showcase belongs to exactly one owner. Reads are scoped to it so
// a second authenticated user flagging their own folders can never place
// content on the public home. Unconfigured => the showcase renders empty.
const showcaseOwnerCandidates = () => {
  const owner = (
    process.env.SHOWCASE_OWNER_USER_ID ??
    process.env.KB_OWNER_USER_ID ??
    ""
  ).trim();
  return owner ? resolveUserIdCandidates(owner) : [];
};

export const isShowcaseOwner = (ownerUserId: string | undefined) => {
  if (!ownerUserId?.trim()) return false;
  return showcaseOwnerCandidates().includes(ownerUserId.trim());
};

// How many members feed a home card's preview stack.
const CARD_PREVIEW_LIMIT = 4;
// Ceiling on assets pulled into any single showcased set / the taste grid.
const SET_ASSET_LIMIT = 200;
const SELECTED_WORKS_LIMIT = 120;
// Membership reads over-fetch by this factor before the isPublic filter, so a
// set whose recent members are private still fills its limit.
const PUBLIC_OVERFETCH = 3;
// Ceiling on the featured reel, read straight from the featured index. Every
// piece the owner featured is on the page, in their order, up to this many.
const FEATURED_REEL_LIMIT = 500;

const previewAssetValidator = v.object({
  assetId: v.id("assets"),
  kind: v.union(v.literal("image"), v.literal("video")),
  contentType: v.optional(v.string()),
  url: v.optional(v.string()),
  thumbUrl: v.optional(v.string()),
  width: v.optional(v.number()),
  height: v.optional(v.number()),
  thumbWidth: v.optional(v.number()),
  thumbHeight: v.optional(v.number()),
});

// A "world" is a showcased collection with structure: a story universe whose
// pieces group into named sections (Characters, Locations, Stills, Beats).
const worldSectionValidator = v.object({
  key: v.union(
    v.literal("beats"),
    v.literal("episodes"),
    v.literal("characters"),
    v.literal("locations"),
    v.literal("stills"),
    v.literal("story"),
    v.literal("other"),
  ),
  label: v.string(),
  count: v.number(),
});

const worldSummaryValidator = v.object({
  folderId: v.id("folders"),
  slug: v.optional(v.string()),
  name: v.string(),
  logline: v.optional(v.string()),
  count: v.number(),
  featured: v.boolean(),
  cover: v.optional(previewAssetValidator),
  previewAssets: v.array(previewAssetValidator),
  sections: v.array(worldSectionValidator),
});

const showcaseSetSummaryValidator = v.object({
  folderId: v.id("folders"),
  name: v.string(),
  // Storybooks carry a story (folder.description); plain collections may too.
  story: v.optional(v.string()),
  kind: v.union(v.literal("collection"), v.literal("storybook")),
  count: v.number(),
  featured: v.boolean(),
  updatedAt: v.optional(v.number()),
  previewAssets: v.array(previewAssetValidator),
  // Sub-collections of a showcased parent ("Characters", "Locations", …) —
  // surfaced on the card and as chapters inside the opened set.
  chapters: v.array(
    v.object({
      folderId: v.id("folders"),
      name: v.string(),
      count: v.number(),
    }),
  ),
});

const buildPreviewAssets = async (
  ctx: Parameters<typeof resolveAssetUrl>[0],
  members: Doc<"assets">[],
) =>
  Promise.all(
    members.slice(0, CARD_PREVIEW_LIMIT).map(async (asset) => {
      const [url, thumbUrl] = await Promise.all([
        resolveAssetUrl(ctx, asset),
        resolveAssetThumbUrl(ctx, asset),
      ]);
      return {
        assetId: asset._id,
        kind: asset.kind,
        contentType: asset.contentType,
        url: url ?? undefined,
        thumbUrl: thumbUrl ?? undefined,
        width: asset.width,
        height: asset.height,
        thumbWidth: asset.thumbWidth,
        thumbHeight: asset.thumbHeight,
      };
    }),
  );

/**
 * Put the owner's chosen cover at the front of a set's preview stack.
 *
 * The pick wins even when the asset itself is not published: a cover is chrome
 * for the set, not a member of it, so choosing one exposes a thumbnail and
 * nothing else — no prompt, no metadata, no place in the grid. Without this an
 * unpublished pick silently did nothing, which reads as a broken button.
 */
const orderedWithCoverFirst = async (
  ctx: Parameters<typeof hydrateGalleryAssetResults>[0],
  folder: Doc<"folders">,
  members: Doc<"assets">[],
): Promise<Doc<"assets">[]> => {
  if (!folder.coverAssetId) return members;
  const ordered = [...members];
  const idx = ordered.findIndex((a) => a._id === folder.coverAssetId);
  if (idx > 0) {
    ordered.unshift(ordered.splice(idx, 1)[0]);
    return ordered;
  }
  if (idx === 0) return ordered;
  const cover = await ctx.db.get(folder.coverAssetId);
  // A dangling cover id (asset deleted) falls back to the public members.
  if (cover) ordered.unshift(cover);
  return ordered;
};

const orderShowcased = (a: Doc<"folders">, b: Doc<"folders">) => {
  const ao = a.showcaseOrder ?? Number.POSITIVE_INFINITY;
  const bo = b.showcaseOrder ?? Number.POSITIVE_INFINITY;
  if (ao !== bo) return ao - bo;
  return (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0);
};

// Starred assets lead every set they appear in, newest star first — the same
// promotion the owner sees in the vault, carried onto the public page. Ties
// (and everything unstarred) keep the existing newest-first order.
const starredFirst = (a: Doc<"assets">, b: Doc<"assets">) => {
  const as = a.starredAt ?? 0;
  const bs = b.starredAt ?? 0;
  if (as !== bs) return bs - as;
  return (b.createdAt ?? 0) - (a.createdAt ?? 0);
};

// Public membership of one folder: only assets the owner individually marked
// isPublic. Over-fetches before filtering so a set whose newest members are
// private still fills up to the limit.
const collectPublicAssetsForFolder = async (
  ctx: Parameters<typeof hydrateGalleryAssetResults>[0],
  ownerUserIds: string[],
  folderId: Id<"folders">,
) => {
  const members = await collectAssetsForFolder(
    ctx,
    ownerUserIds,
    folderId,
    SET_ASSET_LIMIT * PUBLIC_OVERFETCH,
  );
  return members
    .filter((asset) => asset.isPublic === true)
    .sort(starredFirst)
    .slice(0, SET_ASSET_LIMIT);
};

// A showcased set's public membership: the folder's own public assets plus
// every sub-collection's ("Characters", "Locations", …), deduped, cover-first.
const collectSetMembers = async (
  ctx: Parameters<typeof hydrateGalleryAssetResults>[0],
  folder: Doc<"folders">,
) => {
  const ownerUserIds = resolveUserIdCandidates(folder.ownerUserId ?? "");
  const own = await collectPublicAssetsForFolder(ctx, ownerUserIds, folder._id);

  // Only plain collections nest; storybooks never have chapters.
  const childFolders =
    folder.kind === undefined
      ? (
          await ctx.db
            .query("folders")
            .withIndex("by_parent", (q) => q.eq("parentFolderId", folder._id))
            .collect()
        )
          // Art-director shelves never become public chapters.
          .filter((f) => f.kind === undefined && f.scope !== "art_director")
          .sort((a, b) => a.name.localeCompare(b.name))
      : [];
  const chapters = await Promise.all(
    childFolders.map(async (child) => ({
      folder: child,
      members: await collectPublicAssetsForFolder(ctx, ownerUserIds, child._id),
    })),
  );

  const seen = new Set<string>();
  const all: Doc<"assets">[] = [];
  for (const asset of [...own, ...chapters.flatMap((c) => c.members)]) {
    if (seen.has(asset._id)) continue;
    seen.add(asset._id);
    all.push(asset);
  }
  // The chosen cover fronts the preview stack when set.
  if (folder.coverAssetId) {
    const idx = all.findIndex((a) => a._id === folder.coverAssetId);
    if (idx > 0) {
      const [cover] = all.splice(idx, 1);
      all.unshift(cover);
    }
  }
  return { own, chapters, all: all.slice(0, SET_ASSET_LIMIT) };
};

const SECTION_LABELS = {
  beats: "Beats",
  // Retired with the project tier; kept so older clients' section union
  // stays total. Nothing files into it.
  episodes: "Episodes",
  characters: "Characters",
  locations: "Locations",
  stills: "Stills",
  // A storybook's own frames — it has no sub-structure, the story IS the set.
  story: "Story",
  other: "More",
} as const;

type WorldSectionKey = keyof typeof SECTION_LABELS;

// A WORLD is the single public concept for "a story universe". Two vault
// shapes produce one:
//   - a plain collection with sub-collections ("Dear Annette" > "Dari"), where
//     a child NAMED for a section is that section and any other child's
//     members section by their statics tag
//   - a storybook (kind:"storybook"), whose own frames are its one "Story"
//     section — a storybook IS a world, just one without sub-structure
// A childless plain collection is a plain set, not a world.
const SECTION_BY_NAME: Array<[RegExp, WorldSectionKey]> = [
  [/^(scenes?|beats?|shots?|storyboard)$/i, "beats"],
  [/^(characters?|cast)$/i, "characters"],
  [/^(locations?|places?|environments?)$/i, "locations"],
  [/^(stills?|frames?|renders?)$/i, "stills"],
];

const sectionKeyForName = (name: string): WorldSectionKey => {
  const trimmed = name.trim();
  for (const [pattern, key] of SECTION_BY_NAME) {
    if (pattern.test(trimmed)) return key;
  }
  return "other";
};

// Which section a piece belongs to, read off its statics tag. Sections are
// tags now (a flat collection tagged character / location / scene reads
// exactly like the old Characters / Locations / Scenes sub-collections).
// Inspirations have no section of their own — they fall through to "More".
const SECTION_KEY_BY_TAG_SECTION: Record<CollectionSectionKey, WorldSectionKey> = {
  characters: "characters",
  locations: "locations",
  scenes: "beats",
  inspirations: "other",
};

const sectionKeysByTag = async (
  ctx: Parameters<typeof hydrateGalleryAssetResults>[0],
  assets: Doc<"assets">[],
) => {
  const tagNames = new Map<Id<"tags">, string | null>();
  const keys = new Map<Id<"assets">, WorldSectionKey>();
  for (const asset of assets) {
    for (const tagId of asset.tagIds) {
      let name = tagNames.get(tagId);
      if (name === undefined) {
        name = (await ctx.db.get(tagId))?.name ?? null;
        tagNames.set(tagId, name);
      }
      const section = sectionKeyForTagName(name);
      if (!section) continue;
      const key = SECTION_KEY_BY_TAG_SECTION[section];
      if (key === "other") continue;
      keys.set(asset._id, key);
      break;
    }
  }
  return keys;
};

// A world's children: its plain sub-collections.
const worldChildFolders = async (
  ctx: Parameters<typeof hydrateGalleryAssetResults>[0],
  world: Doc<"folders">,
) =>
  (
    await ctx.db
      .query("folders")
      .withIndex("by_parent", (q) => q.eq("parentFolderId", world._id))
      .collect()
  ).filter((child) => child.kind === undefined);

// A published root with a world address remains a world when its assets
// are organized with tags instead of sub-collections.
export const isWorldFolder = async (
  ctx: Parameters<typeof hydrateGalleryAssetResults>[0],
  folder: Doc<"folders">,
) => {
  if (folder.parentFolderId !== undefined) return false;
  if (folder.kind === "storybook") return true;
  if (folder.kind !== undefined) return false;
  if (folder.slug?.trim()) return true;
  return (await worldChildFolders(ctx, folder)).length > 0;
};

// A world's public content, grouped into sections and carrying only assets
// marked isPublic. An asset filed into more than one member collection is
// presented once, in the first section that claims it, so the world page never
// repeats a frame.
const collectWorldSections = async (
  ctx: Parameters<typeof hydrateGalleryAssetResults>[0],
  world: Doc<"folders">,
) => {
  const ownerUserIds = resolveUserIdCandidates(world.ownerUserId ?? "");

  const seen = new Set<string>();
  const byKey = new Map<
    WorldSectionKey,
    { key: WorldSectionKey; label: string; assets: Doc<"assets">[] }
  >();

  // Each asset lands in the first section that claims it.
  const place = (
    assets: Doc<"assets">[],
    keyFor: (asset: Doc<"assets">) => WorldSectionKey,
  ) => {
    for (const asset of assets) {
      if (seen.has(asset._id)) continue;
      seen.add(asset._id);
      const key = keyFor(asset);
      const bucket = byKey.get(key) ?? {
        key,
        label: SECTION_LABELS[key],
        assets: [],
      };
      bucket.assets.push(asset);
      byKey.set(key, bucket);
    }
  };

  // Sub-collections: a section-named child ("Characters") is that section
  // wholesale; any other child ("Dari", a beat) sections its members by
  // their statics tag, like the world's own members below.
  for (const child of await worldChildFolders(ctx, world)) {
    const assets = await collectPublicAssetsForFolder(ctx, ownerUserIds, child._id);
    const named = sectionKeyForName(child.name);
    if (named !== "other") {
      place(assets, () => named);
    } else {
      const keys = await sectionKeysByTag(ctx, assets);
      place(assets, (asset) => keys.get(asset._id) ?? "other");
    }
  }

  // Whatever sits directly on the folder itself. A storybook's frames ARE
  // its story. A plain collection's own
  // members are sectioned by their statics tag — character / location /
  // scene are tags, not sub-collections — and anything untagged goes under
  // "More" so nothing published goes missing.
  {
    const own = await collectPublicAssetsForFolder(ctx, ownerUserIds, world._id);
    if (world.kind === "storybook") {
      place(own, () => "story");
    } else {
      const keys = await sectionKeysByTag(ctx, own);
      place(own, (asset) => keys.get(asset._id) ?? "other");
    }
  }

  // Stable, narrative order regardless of how the collections were linked.
  const ORDER: WorldSectionKey[] = [
    "story",
    "episodes",
    "beats",
    "characters",
    "locations",
    "stills",
    "other",
  ];
  const sections = ORDER.map((key) => byKey.get(key)).filter(
    (section): section is NonNullable<typeof section> => section !== undefined,
  );
  const all = sections.flatMap((section) => section.assets);
  return { sections, all };
};

// A world's public identity, as stamped onto any asset that belongs to it.
const worldRefValidator = v.object({
  folderId: v.id("folders"),
  slug: v.optional(v.string()),
  name: v.string(),
});

const summarizeWorld = async (
  ctx: Parameters<typeof hydrateGalleryAssetResults>[0],
  world: Doc<"folders">,
) => {
  const { sections, all } = await collectWorldSections(ctx, world);
  const ordered = await orderedWithCoverFirst(ctx, world, all);
  const previewAssets = await buildPreviewAssets(ctx, ordered);
  return {
    // Not part of the card payload — lets the caller stamp each world's
    // members without walking the membership a second time.
    assetIds: all.map((asset) => asset._id),
    summary: {
      folderId: world._id,
      slug: world.slug,
      name: world.name,
      logline: world.description,
      count: all.length,
      featured: world.showcaseFeatured === true,
      cover: previewAssets[0],
      previewAssets,
      sections: sections.map((section) => ({
        key: section.key,
        label: section.label,
        count: section.assets.length,
      })),
    },
  };
};

// How many of a world's newest memberships a public world card scans for its
// cover and preview stack. The card needs a handful of public frames, not the
// whole world: Dear Annete alone has dozens of shelves and thousands of links.
const WORLD_CARD_SCAN = 240;
const WORLD_CARD_FALLBACK_SCAN = 3000;

// A world whose newest members are all private (CASSANDRA keeps its public
// pieces among its oldest) finds public ones through their main collection:
// one streamed index range per collection, stopping at the first few.
const publicByMainCollection = async (
  ctx: Parameters<typeof folderTreeIds>[0],
  world: Doc<"folders">,
  want: number,
) => {
  const found: Doc<"assets">[] = [];
  let scanned = 0;
  for (const folderId of await folderTreeIds(ctx, world._id)) {
    const rows = ctx.db
      .query("assets")
      .withIndex("by_folder_createdAt", (q) => q.eq("folderId", folderId))
      .order("desc");
    for await (const asset of rows) {
      scanned += 1;
      if (asset.isPublic === true) found.push(asset);
      if (found.length >= want || scanned >= WORLD_CARD_FALLBACK_SCAN) return found;
    }
  }
  return found;
};

// A world card for the public views: cover, preview stack, name and logline,
// in a bounded number of reads. Section counts need the whole membership, so
// the light card leaves them out (the world's own page shows the sections).
const summarizeWorldCard = async (
  ctx: Parameters<typeof hydrateGalleryAssetResults>[0],
  world: Doc<"folders">,
) => {
  const ownerUserIds = resolveUserIdCandidates(world.ownerUserId ?? "");
  const sampled = (
    await collectAssetsForFolderTree(ctx, ownerUserIds, world._id, WORLD_CARD_SCAN)
  ).filter((asset) => asset.isPublic === true);
  const members = sampled.length > 0
    ? sampled
    : await publicByMainCollection(ctx, world, CARD_PREVIEW_LIMIT);
  const ordered = await orderedWithCoverFirst(ctx, world, members);
  const previewAssets = await buildPreviewAssets(ctx, ordered);
  return {
    folderId: world._id,
    slug: world.slug,
    name: world.name,
    logline: world.description,
    count: members.length,
    featured: world.showcaseFeatured === true,
    cover: previewAssets[0],
    previewAssets,
    sections: [],
  };
};

/**
 * What the public Featured and Worlds views read: the featured reel and the
 * world cards, nothing else. getShowcaseHome walks every member of every
 * showcased world and set and went past Convex's 4,096-read limit once
 * thousands of frames were published (5 Dec 2026), which blanked the public
 * Featured page. Here every part is bounded: the reel is capped, each world
 * card scans WORLD_CARD_SCAN memberships, and a reel piece finds its world
 * through its own few collection links.
 */
export const getPublicHome = query({
  args: {},
  returns: v.object({
    featuredReel: v.array(
      v.object({
        asset: galleryAssetResultValidator,
        world: v.optional(worldRefValidator),
      }),
    ),
    worlds: v.array(worldSummaryValidator),
  }),
  handler: async (ctx) => {
    const tasteFolderId =
      (
        await ctx.db
          .query("folders")
          .withIndex("by_tasteCollection", (q) => q.eq("tasteCollection", true))
          .collect()
      ).find((f) => f.kind === undefined && isShowcaseOwner(f.ownerUserId))?._id ?? null;

    const showcasedRoots = (
      await ctx.db
        .query("folders")
        .withIndex("by_showcased", (q) => q.eq("showcased", true))
        .collect()
    ).filter(
      (f) =>
        isShowcaseOwner(f.ownerUserId) &&
        f.parentFolderId === undefined &&
        f._id !== tasteFolderId,
    );
    const worldFolders: Doc<"folders">[] = [];
    for (const folder of showcasedRoots) {
      if (await isWorldFolder(ctx, folder)) worldFolders.push(folder);
    }
    worldFolders.sort(orderShowcased);
    const worlds = await Promise.all(
      worldFolders.map((world) => summarizeWorldCard(ctx, world)),
    );
    const worldById = new Map(worlds.map((world) => [world.folderId as string, world]));

    const reelAssets = (
      await ctx.db
        .query("assets")
        .withIndex("by_isPublic_isFeatured_createdAt", (q) =>
          q.eq("isPublic", true).eq("isFeatured", true).gte("createdAt", 0),
        )
        .order("desc")
        .take(FEATURED_REEL_LIMIT)
    )
      .filter((a) => isShowcaseOwner(a.ownerUserId))
      .sort((a, b) => {
        // Same order as getShowcaseHome: owner priority (higher first), then
        // videos, then newest.
        const ao = a.orderPriority ?? Number.NEGATIVE_INFINITY;
        const bo = b.orderPriority ?? Number.NEGATIVE_INFINITY;
        if (ao !== bo) return bo - ao;
        const av = a.kind === "video" ? 0 : 1;
        const bv = b.kind === "video" ? 0 : 1;
        if (av !== bv) return av - bv;
        return (b.createdAt ?? 0) - (a.createdAt ?? 0);
      });

    // A reel piece's world: the first of its collections whose root is a
    // showcased world.
    const rootOf = new Map<string, string>();
    const worldOfAsset = async (assetId: Id<"assets">) => {
      if (worldById.size === 0) return undefined;
      const links = await ctx.db
        .query("assetFolders")
        .withIndex("by_asset", (q) => q.eq("assetId", assetId))
        .take(24);
      for (const link of links) {
        let root = rootOf.get(link.folderId);
        if (root === undefined) {
          const folder = await ctx.db.get(link.folderId);
          root = folder ? (folder.parentFolderId ?? folder._id) : "";
          rootOf.set(link.folderId, root);
        }
        const world = worldById.get(root);
        if (world) return { folderId: world.folderId, slug: world.slug, name: world.name };
      }
      return undefined;
    };

    const hydrated = await hydrateGalleryAssetResults(ctx, reelAssets);
    const featuredReel = [];
    for (const asset of hydrated) {
      featuredReel.push({ asset, world: await worldOfAsset(asset._id) });
    }
    return { featuredReel, worlds };
  },
});

/**
 * The whole public home in one shot:
 *   featured    — showcased sets flagged showcaseFeatured (hero treatment)
 *   storybooks  — remaining showcased storybooks (stack cards)
 *   collections — remaining showcased collections (stack cards)
 *   inspiration — when a taste collection exists (folders.tasteCollection),
 *                 exactly its members, newest first: the owner curates the
 *                 grid by filing assets into that one collection. Without
 *                 one, the legacy tail: individually public assets NOT
 *                 already inside a showcased set.
 * Returns empty arrays (never null) so the page renders a clean empty state
 * before anything is published.
 */
export const getShowcaseHome = query({
  args: {},
  returns: v.object({
    // Each featured piece carries the world it belongs to, when it belongs to
    // one — the card surfaces it on hover.
    featuredReel: v.array(
      v.object({
        asset: galleryAssetResultValidator,
        world: v.optional(worldRefValidator),
      }),
    ),
    worlds: v.array(worldSummaryValidator),
    featured: v.array(showcaseSetSummaryValidator),
    collections: v.array(showcaseSetSummaryValidator),
    storybooks: v.array(showcaseSetSummaryValidator),
    inspiration: v.array(galleryAssetResultValidator),
  }),
  handler: async (ctx) => {
    const tasteFolder =
      (
        await ctx.db
          .query("folders")
          .withIndex("by_tasteCollection", (q) => q.eq("tasteCollection", true))
          .collect()
      ).find((f) => f.kind === undefined && isShowcaseOwner(f.ownerUserId)) ??
      null;

    // --- Showcased sets: root-level collections + storybooks. The taste
    // collection never doubles as a stack — it IS the inspiration grid. ---
    const showcasedFolders = (
      await ctx.db
        .query("folders")
        .withIndex("by_showcased", (q) => q.eq("showcased", true))
        .collect()
    ).filter(
      (f) => isShowcaseOwner(f.ownerUserId) && f.parentFolderId === undefined,
    );

    // Published world addresses and older collections with sub-collections
    // share the world surface. Flattening filing must not remove a world.
    const worldFolders: Doc<"folders">[] = [];
    const setFolders: Doc<"folders">[] = [];
    for (const folder of showcasedFolders) {
      if (folder._id === tasteFolder?._id) continue;
      if (await isWorldFolder(ctx, folder)) worldFolders.push(folder);
      else if (folder.kind === undefined || folder.kind === "storybook") {
        setFolders.push(folder);
      }
    }

    const summarizedWorlds = await Promise.all(
      worldFolders.sort(orderShowcased).map((world) => summarizeWorld(ctx, world)),
    );
    const worlds = summarizedWorlds.map((entry) => entry.summary);

    // assetId -> the world it belongs to, so a featured piece can say where it
    // comes from. First world wins if an asset somehow sits in two.
    const worldByAssetId = new Map<string, (typeof worlds)[number]>();
    for (const entry of summarizedWorlds) {
      for (const assetId of entry.assetIds) {
        if (!worldByAssetId.has(assetId)) {
          worldByAssetId.set(assetId, entry.summary);
        }
      }
    }

    const showcasedSetFolders = setFolders;

    const showcasedAssetIds = new Set<string>();
    const summarize = async (folder: Doc<"folders">) => {
      const { chapters, all } = await collectSetMembers(ctx, folder);
      for (const asset of all) showcasedAssetIds.add(asset._id);
      return {
        folder,
        summary: {
          folderId: folder._id,
          name: folder.name,
          story: folder.description,
          kind: (folder.kind === "storybook" ? "storybook" : "collection") as
            | "collection"
            | "storybook",
          count: all.length,
          featured: folder.showcaseFeatured === true,
          updatedAt: folder.updatedAt ?? folder.createdAt,
          previewAssets: await buildPreviewAssets(ctx, all),
          chapters: chapters.map((c) => ({
            folderId: c.folder._id,
            name: c.folder.name,
            count: c.members.length,
          })),
        },
      };
    };

    const summarized = await Promise.all(
      [...showcasedSetFolders].sort(orderShowcased).map(summarize),
    );

    const featured = summarized
      .filter((s) => s.folder.showcaseFeatured === true)
      .map((s) => s.summary);
    const collections = summarized
      .filter(
        (s) => s.folder.showcaseFeatured !== true && s.folder.kind === undefined,
      )
      .map((s) => s.summary);
    const storybooks = summarized
      .filter(
        (s) =>
          s.folder.showcaseFeatured !== true && s.folder.kind === "storybook",
      )
      .map((s) => s.summary);

    // --- Featured reel: the pieces that lead the page. Public + flagged
    // featured, owner-ordered (orderPriority) with videos winning ties so the
    // reel opens on motion. ---
    const featuredReelAssets = (
      await ctx.db
        .query("assets")
        .withIndex("by_isPublic_isFeatured_createdAt", (q) =>
          q.eq("isPublic", true).eq("isFeatured", true).gte("createdAt", 0),
        )
        .order("desc")
        .take(FEATURED_REEL_LIMIT)
    )
      .filter((a) => isShowcaseOwner(a.ownerUserId))
      .sort((a, b) => {
        // HIGHER first — the same convention as the schema comment. This used to sort ascending, which silently
        // inverted the owner's intent: `setAssetOrderPriority("top")` writes
        // +Date.now(), so a piece sent to the top landed LAST out here. It went
        // unnoticed because nothing had a priority set, leaving every asset on
        // the videos-then-newest fallback below.
        const ao = a.orderPriority ?? Number.NEGATIVE_INFINITY;
        const bo = b.orderPriority ?? Number.NEGATIVE_INFINITY;
        if (ao !== bo) return bo - ao;
        const av = a.kind === "video" ? 0 : 1;
        const bv = b.kind === "video" ? 0 : 1;
        if (av !== bv) return av - bv;
        return (b.createdAt ?? 0) - (a.createdAt ?? 0);
      });
    const hydratedReel = await hydrateGalleryAssetResults(
      ctx,
      featuredReelAssets,
    );
    const featuredReel = hydratedReel.map((asset) => {
      const world = worldByAssetId.get(asset._id);
      return {
        asset,
        world: world
          ? { folderId: world.folderId, slug: world.slug, name: world.name }
          : undefined,
      };
    });

    // --- Inspiration ---
    let inspiration;
    if (tasteFolder) {
      // Exclusively the taste collection's members (whole set, same exposure
      // rule as showcased folders), newest first.
      const { all } = await collectSetMembers(ctx, tasteFolder);
      inspiration = await hydrateGalleryAssetResults(
        ctx,
        [...all].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)),
      );
    } else {
      // Legacy tail: public assets not already inside a showcased set.
      const publicAssets = await ctx.db
        .query("assets")
        .withIndex("by_isPublic_createdAt", (q) =>
          q.eq("isPublic", true).gte("createdAt", 0),
        )
        .order("desc")
        .take(SELECTED_WORKS_LIMIT);
      const unsorted = publicAssets
        .filter((a) => isShowcaseOwner(a.ownerUserId) && !showcasedAssetIds.has(a._id))
        .sort((a, b) => {
          const af = a.isFeatured ? 1 : 0;
          const bf = b.isFeatured ? 1 : 0;
          if (af !== bf) return bf - af;
          return (b.createdAt ?? 0) - (a.createdAt ?? 0);
        });
      inspiration = await hydrateGalleryAssetResults(ctx, unsorted);
    }

    return { featuredReel, worlds, featured, collections, storybooks, inspiration };
  },
});

const worldViewValidator = v.union(
  v.null(),
  v.object({
    folderId: v.id("folders"),
    slug: v.optional(v.string()),
    name: v.string(),
    logline: v.optional(v.string()),
    cover: v.optional(previewAssetValidator),
    /** The owner's explicit pick, so owner UI can mark the current cover. */
    coverAssetId: v.optional(v.id("assets")),
    sections: v.array(
      v.object({
        key: worldSectionValidator.fields.key,
        label: v.string(),
        assets: v.array(galleryAssetResultValidator),
      }),
    ),
  }),
);

/**
 * One world by slug (or raw folder id, for worlds published before slugs
 * existed). Returns null unless the collection is currently showcased — revoking
 * the flag closes the public door immediately. Only isPublic members are ever
 * returned.
 */
export const getWorld = query({
  args: { slug: v.string() },
  returns: worldViewValidator,
  handler: async (ctx, args) => {
    const key = args.slug.trim();
    if (!key) return null;

    const bySlug = await ctx.db
      .query("folders")
      .withIndex("by_slug", (q) => q.eq("slug", key))
      .first();
    // ctx.db.get throws on a malformed id, so only try the id path when the
    // slug lookup missed and the key could plausibly be one.
    const world =
      bySlug ??
      (await (async () => {
        try {
          return await ctx.db.get(key as Id<"folders">);
        } catch {
          return null;
        }
      })());

    if (!world) return null;
    if (world.showcased !== true) return null;
    if (!isShowcaseOwner(world.ownerUserId)) return null;
    if (!(await isWorldFolder(ctx, world))) return null;

    const { sections, all } = await collectWorldSections(ctx, world);
    const cover = (
      await buildPreviewAssets(ctx, await orderedWithCoverFirst(ctx, world, all))
    )[0];
    return {
      folderId: world._id,
      slug: world.slug,
      name: world.name,
      logline: world.description,
      cover,
      coverAssetId: world.coverAssetId,
      sections: await Promise.all(
        sections.map(async (section) => ({
          key: section.key,
          label: section.label,
          assets: await hydrateGalleryAssetResults(ctx, section.assets),
        })),
      ),
    };
  },
});

const showcaseSetValidator = v.union(
  v.null(),
  v.object({
    folderId: v.id("folders"),
    name: v.string(),
    story: v.optional(v.string()),
    kind: v.union(v.literal("collection"), v.literal("storybook")),
    updatedAt: v.optional(v.number()),
    // The set's own (unfiled) assets — chapter members are excluded so
    // nothing renders twice.
    assets: v.array(galleryAssetResultValidator),
    // Sub-collections rendered as named chapters ("Characters", …).
    chapters: v.array(
      v.object({
        folderId: v.id("folders"),
        name: v.string(),
        story: v.optional(v.string()),
        assets: v.array(galleryAssetResultValidator),
      }),
    ),
  }),
);

// Shared loader for a single showcased set. Returns null unless the folder is
// currently showcased AND matches the expected kind — a revoked showcase flag
// instantly closes the public door.
const loadShowcaseSet = async (
  ctx: Parameters<typeof hydrateGalleryAssetResults>[0],
  folderId: Id<"folders">,
  expected: "collection" | "storybook",
) => {
  const folder = await ctx.db.get(folderId);
  if (!folder || folder.showcased !== true) return null;
  if (!isShowcaseOwner(folder.ownerUserId)) return null;
  const folderKind = folder.kind === "storybook" ? "storybook" : "collection";
  if (folderKind !== expected) return null;
  // Guard: only plain collections and storybooks are ever public here.

  const { own, chapters } = await collectSetMembers(ctx, folder);
  const chapterAssetIds = new Set(
    chapters.flatMap((c) => c.members.map((m) => m._id as string)),
  );
  const assets = await hydrateGalleryAssetResults(
    ctx,
    own.filter((a) => !chapterAssetIds.has(a._id)),
  );
  const hydratedChapters = await Promise.all(
    chapters.map(async (chapter) => ({
      folderId: chapter.folder._id,
      name: chapter.folder.name,
      story: chapter.folder.description,
      assets: await hydrateGalleryAssetResults(ctx, chapter.members),
    })),
  );
  return {
    folderId: folder._id,
    name: folder.name,
    story: folder.description,
    kind: expected,
    updatedAt: folder.updatedAt ?? folder.createdAt,
    assets,
    chapters: hydratedChapters,
  };
};

export const getShowcaseCollection = query({
  args: { folderId: v.id("folders") },
  returns: showcaseSetValidator,
  handler: (ctx, args) => loadShowcaseSet(ctx, args.folderId, "collection"),
});

export const getShowcaseStorybook = query({
  args: { folderId: v.id("folders") },
  returns: showcaseSetValidator,
  handler: (ctx, args) => loadShowcaseSet(ctx, args.folderId, "storybook"),
});

/**
 * One public asset by id — backs the shareable deep link
 * `?asset=<id>` on the public surfaces, so a link opens straight onto the same
 * piece even when it sits deep past the visitor's first loaded page.
 *
 * Authless, so the guard is the whole point: an asset is only returned when it
 * is individually `isPublic` AND owned by the showcase owner. A private asset,
 * or someone else's, returns null exactly like a bad id — the caller can't tell
 * the difference, so this can't be used to probe for what exists.
 */
export const getPublicAsset = query({
  args: { assetId: v.string() },
  returns: v.union(galleryAssetResultValidator, v.null()),
  handler: async (ctx, args) => {
    const raw = args.assetId.trim();
    if (!raw) return null;

    // ctx.db.get throws on a malformed id, and a shared link is user input.
    let asset: Doc<"assets"> | null = null;
    try {
      asset = await ctx.db.get(raw as Id<"assets">);
    } catch {
      return null;
    }
    if (!asset) return null;
    if (asset.isPublic !== true) return null;
    if (!isShowcaseOwner(asset.ownerUserId)) return null;

    const [hydrated] = await hydrateGalleryAssetResults(ctx, [asset]);
    return hydrated ?? null;
  },
});

/**
 * Download payload for one public asset — the authless twin of
 * `assets.getAssetDownload`, so the download control on a public tile streams
 * through the same same-origin proxy instead of falling back to opening the
 * raw R2 URL in a tab.
 *
 * Same guard as getPublicAsset: individually `isPublic` and owned by the
 * showcase owner. Nothing is exposed that the public surface doesn't already
 * render.
 */
export const getPublicAssetDownload = query({
  args: { assetId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      url: v.string(),
      fileName: v.optional(v.string()),
      contentType: v.optional(v.string()),
      kind: v.union(v.literal("image"), v.literal("video")),
    }),
  ),
  handler: async (ctx, args) => {
    const raw = args.assetId.trim();
    if (!raw) return null;

    let asset: Doc<"assets"> | null = null;
    try {
      asset = await ctx.db.get(raw as Id<"assets">);
    } catch {
      return null;
    }
    if (!asset) return null;
    if (asset.isPublic !== true) return null;
    if (!isShowcaseOwner(asset.ownerUserId)) return null;

    const url = await resolveAssetUrl(ctx, asset);
    if (!url) return null;
    return {
      url,
      fileName: asset.fileName,
      contentType: asset.contentType,
      kind: asset.kind,
    };
  },
});
