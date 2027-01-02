import { internalMutation, query, type MutationCtx } from "./_generated/server";
import { authedMutation } from "./actor";
import { v } from "convex/values";
import { canonicalTagKey, normalizeTagName } from "./helpers";
import { Id } from "./_generated/dataModel";
import {
  optionalPillarValidator,
  tagCategoryValidator,
  tagSourceValidator,
  typedTagInputValidator,
} from "./validators";

type TagDocLike = {
  _id: Id<"tags">;
  name: string;
  normalized: string;
  usageCount: number;
  category?: string;
  pillar?: string;
  source?: "user" | "agent" | "system";
  aliases?: string[];
};

const findByName = (
  byNormalized: Map<string, TagDocLike>,
  byCanonical: Map<string, TagDocLike>,
  name: string,
) => {
  const normalized = normalizeTagName(name);
  if (!normalized) {
    return null;
  }
  const canonical = canonicalTagKey(name);
  const match =
    byNormalized.get(normalized) ||
    (canonical ? byCanonical.get(canonical) : undefined);
  return match ?? null;
};

// Index tags for name lookup: exact normalized name, then canonical key, then
// aliases (tags.aliases). A real tag name always wins over an alias, so an
// alias can only redirect spellings that aren't tags in their own right.
const indexTagsForLookup = (allTags: TagDocLike[]) => {
  const byNormalized = new Map<string, TagDocLike>();
  const byCanonical = new Map<string, TagDocLike>();
  for (const tag of allTags) {
    byNormalized.set(tag.normalized, tag);
    const canonical = canonicalTagKey(tag.name);
    if (canonical) byCanonical.set(canonical, tag);
  }
  for (const tag of allTags) {
    for (const alias of tag.aliases ?? []) {
      const key = canonicalTagKey(alias);
      if (key && !byCanonical.has(key)) byCanonical.set(key, tag);
    }
  }
  return { byNormalized, byCanonical };
};

// Look up tags one by one via `by_normalized` / `by_canonicalKey` instead of
// scanning the entire `tags` table (~2,300+ rows) on every asset/prompt save.
// Falls back to loading the full table lazily ONLY if an input tag misses both
// indexes (so tag aliases still match without paying a full scan on hits).
const createLazyTagFinder = (ctx: MutationCtx) => {
  const byNormalized = new Map<string, TagDocLike>();
  const byCanonical = new Map<string, TagDocLike>();
  let fullScanLoaded = false;

  const remember = (tag: TagDocLike) => {
    byNormalized.set(tag.normalized, tag);
    const canonical = canonicalTagKey(tag.name);
    if (canonical) byCanonical.set(canonical, tag);
  };

  const ensureAliasScan = async () => {
    if (fullScanLoaded) return;
    fullScanLoaded = true;
    const allTags = await ctx.db
      .query("tags")
      .withIndex("by_normalized", (q) => q.gte("normalized", ""))
      .collect();
    const indexed = indexTagsForLookup(allTags);
    for (const [k, v] of indexed.byNormalized) {
      if (!byNormalized.has(k)) byNormalized.set(k, v);
    }
    for (const [k, v] of indexed.byCanonical) {
      if (!byCanonical.has(k)) byCanonical.set(k, v);
    }
  };

  const find = async (rawName: string): Promise<TagDocLike | null> => {
    const normalized = normalizeTagName(rawName);
    if (!normalized) return null;
    const canonical = canonicalTagKey(rawName);

    const cached = findByName(byNormalized, byCanonical, rawName);
    if (cached) return cached;

    if (!fullScanLoaded) {
      const exact = await ctx.db
        .query("tags")
        .withIndex("by_normalized", (q) => q.eq("normalized", normalized))
        .first();
      if (exact) {
        remember(exact);
        return exact;
      }
      if (canonical) {
        const byKey = await ctx.db
          .query("tags")
          .withIndex("by_canonicalKey", (q) => q.eq("canonicalKey", canonical))
          .first();
        if (byKey) {
          remember(byKey);
          return byKey;
        }
      }
      await ensureAliasScan();
    }

    return findByName(byNormalized, byCanonical, rawName);
  };

  return { find, remember };
};

export const getOrCreateTags = authedMutation({
  args: { names: v.array(v.string()) },
  returns: v.array(v.id("tags")),
  handler: async (ctx, args) => {
    const ids: Id<"tags">[] = [];
    const finder = createLazyTagFinder(ctx);

    for (const raw of args.names) {
      const normalized = normalizeTagName(raw);
      if (!normalized) continue;

      const existing = await finder.find(raw);
      if (existing) {
        ids.push(existing._id);
        continue;
      }

      const id = await ctx.db.insert("tags", {
        name: raw.trim(),
        normalized,
        canonicalKey: canonicalTagKey(raw),
        usageCount: 0,
      });
      finder.remember({
        _id: id,
        name: raw.trim(),
        normalized,
        usageCount: 0,
      });
      ids.push(id);
    }

    return ids;
  },
});

export const getOrCreateTagsWithMetadata = authedMutation({
  args: {
    tags: v.array(typedTagInputValidator),
  },
  returns: v.array(v.id("tags")),
  handler: async (ctx, args) => {
    const ids: Id<"tags">[] = [];
    const finder = createLazyTagFinder(ctx);

    for (const input of args.tags) {
      const normalized = normalizeTagName(input.name);
      if (!normalized) continue;

      const existing = await finder.find(input.name);
      if (existing) {
        const patch: {
          category?: typeof input.category;
          pillar?: typeof input.pillar;
          source?: typeof input.source;
        } = {};
        if (input.category && !existing.category) patch.category = input.category;
        if (input.pillar && !existing.pillar) patch.pillar = input.pillar;
        if (input.source && !existing.source) patch.source = input.source;
        if (Object.keys(patch).length > 0) {
          await ctx.db.patch(existing._id, patch);
          Object.assign(existing, patch);
        }
        ids.push(existing._id);
        continue;
      }

      const id = await ctx.db.insert("tags", {
        name: input.name.trim(),
        normalized,
        canonicalKey: canonicalTagKey(input.name),
        usageCount: 0,
        category: input.category,
        pillar: input.pillar,
        source: input.source,
      });
      finder.remember({
        _id: id,
        name: input.name.trim(),
        normalized,
        usageCount: 0,
        category: input.category ?? undefined,
        pillar: input.pillar ?? undefined,
        source: input.source ?? undefined,
      });
      ids.push(id);
    }

    return ids;
  },
});

// Point alternate spellings at one canonical tag ("filmic" -> "cinematic"),
// so future saves reuse it instead of minting a synonym. Aliases that are
// already real tags are reported and ignored: merging two live tags is a
// separate, deliberate operation.
export const addTagAliases = authedMutation({
  args: {
    name: v.string(),
    aliases: v.array(v.string()),
  },
  returns: v.object({
    tagId: v.optional(v.id("tags")),
    aliases: v.array(v.string()),
    ignoredExistingTags: v.array(v.string()),
  }),
  handler: async (ctx, args) => {
    const key = canonicalTagKey(args.name);
    const tag = key
      ? await ctx.db
          .query("tags")
          .withIndex("by_canonicalKey", (q) => q.eq("canonicalKey", key))
          .first()
      : null;
    if (!tag) {
      return { aliases: [], ignoredExistingTags: [] };
    }

    const current = tag.aliases ?? [];
    const seen = new Set([key, ...current.map((alias) => canonicalTagKey(alias))]);
    const added: string[] = [];
    const ignored: string[] = [];
    for (const raw of args.aliases) {
      const alias = raw.trim();
      const aliasKey = canonicalTagKey(alias);
      if (!aliasKey || seen.has(aliasKey)) continue;
      const clash = await ctx.db
        .query("tags")
        .withIndex("by_canonicalKey", (q) => q.eq("canonicalKey", aliasKey))
        .first();
      if (clash) {
        ignored.push(alias);
        continue;
      }
      seen.add(aliasKey);
      added.push(alias);
    }
    const aliases = [...current, ...added];
    if (added.length > 0) {
      await ctx.db.patch(tag._id, { aliases });
    }
    return { tagId: tag._id, aliases, ignoredExistingTags: ignored };
  },
});

export const listTags = query({
  args: {},
  returns: v.array(
    v.object({
      _id: v.id("tags"),
      _creationTime: v.number(),
      name: v.string(),
      normalized: v.string(),
      canonicalKey: v.optional(v.string()),
      usageCount: v.number(),
      category: tagCategoryValidator,
      pillar: optionalPillarValidator,
      source: tagSourceValidator,
      aliases: v.optional(v.array(v.string())),
    }),
  ),
  handler: async (ctx) => {
    return await ctx.db
      .query("tags")
      .withIndex("by_normalized", (q) => q.gte("normalized", ""))
      .collect();
  },
});

// The vocabulary the gallery UI keeps subscribed (upload tag list, bookmark
// and workflow tag ids, motion facets): id, name and category only. It leaves
// out usageCount on purpose. bumpTagUsage patches tag docs on every save,
// retag and delete, which re-runs any query over this table; Convex only pushes
// a re-run whose result hash changed, so without the counts an agent's save
// burst no longer re-sends the whole list to every open phone (it did for
// listTags: 1,365 tags, 276 KB per save). It is also about a third of the size
// on first load. listTags stays as it was for the agent scripts.
export const listTagVocabulary = query({
  args: {},
  returns: v.array(
    v.object({
      _id: v.id("tags"),
      name: v.string(),
      category: tagCategoryValidator,
    }),
  ),
  handler: async (ctx) => {
    const tags = await ctx.db
      .query("tags")
      .withIndex("by_normalized", (q) => q.gte("normalized", ""))
      .collect();
    return tags.map((tag) =>
      tag.category === undefined
        ? { _id: tag._id, name: tag.name }
        : { _id: tag._id, name: tag.name, category: tag.category },
    );
  },
});

// Backfill/repair for tags.canonicalKey (see schema comment). Safe to re-run:
//   bunx convex run tags:backfillCanonicalKeys
export const backfillCanonicalKeys = internalMutation({
  args: {},
  returns: v.object({ scanned: v.number(), patched: v.number() }),
  handler: async (ctx) => {
    const tags = await ctx.db.query("tags").collect();
    let patched = 0;
    for (const tag of tags) {
      const canonicalKey = canonicalTagKey(tag.name);
      if (tag.canonicalKey === canonicalKey) continue;
      await ctx.db.patch(tag._id, { canonicalKey });
      patched += 1;
    }
    return { scanned: tags.length, patched };
  },
});
