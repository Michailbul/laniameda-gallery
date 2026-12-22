import { ConvexError, v, type Infer } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { signedOwnerMutation as ownerMutation, signedOwnerQuery as ownerQuery } from "./actor";
import { canActorAccessOwnerUserId, resolveUserIdCandidates } from "./authz";
import { resolveAssetThumbUrl, resolveAssetUrl } from "./r2_url";
import { listWorldRoots, resolveWorld } from "./worldCore";
import { mjQueueDescribeValidator, mjQueueItemFields, mjQueueRefValidator, mjQueueStatusValidator } from "./mjQueueValidators";
import { MJ_QUEUE_LIMITS, MJ_THREAD_ID, batchKeyOf, composeMjCommand, mjFolderUrl, parseMjFolderId, pinnedVersion, threadIdOf } from "../lib/mj-queue";
import { versionedParams } from "../lib/mj-version";

// Midjourney prompt queue. Agents queue prompts with their references set;
// Michael reviews each one in the Imagine bar (extension Queue panel) and
// sends it himself. Nothing here submits anything to Midjourney.

type Item = Doc<"mjQueueItems">;
type Ctx = QueryCtx | MutationCtx;

const refInput = v.object({
  url: v.optional(v.string()),
  code: v.optional(v.string()),
  assetId: v.optional(v.string()),
  weight: v.optional(v.number()),
  label: v.optional(v.string()),
});
type RefInput = Infer<typeof refInput>;
type Ref = Infer<typeof mjQueueRefValidator>;

const itemInput = v.object({
  ingestKey: v.optional(v.string()),
  title: v.optional(v.string()),
  prompt: v.string(),
  imagePrompts: v.optional(v.array(refInput)),
  styleRefs: v.optional(v.array(refInput)),
  omniRef: v.optional(refInput),
  characterRef: v.optional(refInput),
  profileCodes: v.optional(v.array(v.string())),
  params: v.optional(v.string()),
  note: v.optional(v.string()),
  order: v.optional(v.number()),
  sourceShotAssetId: v.optional(v.string()),
  packSlot: v.optional(v.union(v.literal("character"), v.literal("object"), v.literal("location"), v.literal("scene"))),
  describe: v.optional(mjQueueDescribeValidator),
});

const { ownerUserId: _owner, ...publicFields } = mjQueueItemFields;
void _owner;
export const mjQueueItemOutValidator = v.object({
  id: v.id("mjQueueItems"),
  ...publicFields,
  command: v.string(),
  warnings: v.array(v.string()),
  // On --niji items only: Michael's personal profile codes, which the composer leaves out (V8-only).
  v8OnlyCodes: v.optional(v.array(v.string())),
});

export const mjFolderSourceValidator = v.union(v.literal("thread"), v.literal("style"), v.literal("world"));

const batchOutValidator = v.object({
  batch: v.string(),
  batchKey: v.string(),
  worldKey: v.optional(v.string()),
  total: v.number(),
  queued: v.number(),
  injected: v.number(),
  sent: v.number(),
  skipped: v.number(),
  createdAt: v.number(),
  updatedAt: v.number(),
  archivedAt: v.optional(v.number()),
  // The thread's newest run (1 until a rerun).
  runs: v.optional(v.number()),
  // Target Midjourney folder (/folders/<id>) resolved from thread → style → world.
  mjFolderId: v.optional(v.string()),
  mjFolderName: v.optional(v.string()),
  mjFolderUrl: v.optional(v.string()),
  mjFolderSource: v.optional(mjFolderSourceValidator),
});

export const text = (value: string | null | undefined, max: number, label: string) => {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > max) throw new ConvexError(`${label} is limited to ${max} characters.`);
  return trimmed;
};

const NIJI_PARAM = /(^|\s)(?:--|[–—])niji\b/i;

/** Michael's trained personal profile codes (current and earlier): Midjourney takes them with V8 only. */
export async function personalProfileCodes(ctx: Ctx, owner: string) {
  const codes = new Set<string>();
  for (const candidate of resolveUserIdCandidates(owner)) {
    const rows = await ctx.db.query("mjProfiles").withIndex("by_owner_normalizedName", (q) => q.eq("ownerUserId", candidate)).collect();
    for (const row of rows) {
      codes.add(row.code);
      for (const old of row.codeHistory) codes.add(old.code);
    }
  }
  return [...codes].filter(Boolean);
}

const nijiCodes = (row: { params?: string }, v8Only: readonly string[]) =>
  v8Only.length && NIJI_PARAM.test(row.params ?? "") ? [...v8Only] : undefined;

/** The command for a stored row, with personal profiles left out of a Niji job. */
export const composeOwned = (row: Parameters<typeof composeMjCommand>[0], v8Only: readonly string[]) =>
  composeMjCommand({ ...row, v8OnlyCodes: nijiCodes(row, v8Only) });

export const toOut = (row: Item, v8Only: readonly string[] = []) => {
  const { _id, _creationTime, ownerUserId, ...rest } = row;
  void _creationTime;
  void ownerUserId;
  const v8OnlyCodes = nijiCodes(row, v8Only);
  return { id: _id, ...rest, ...(v8OnlyCodes ? { v8OnlyCodes } : {}), ...composeMjCommand({ ...row, v8OnlyCodes }) };
};

const assetRefPattern = /^asset:/;

export async function resolveRef(ctx: Ctx, owner: string, input: RefInput, label: string): Promise<Ref> {
  const weight = typeof input.weight === "number" && Number.isFinite(input.weight) ? input.weight : undefined;
  const refLabel = text(input.label, 120, "A reference label");
  const rawUrl = input.url?.trim();
  const assetRef = input.assetId?.trim() || (rawUrl && assetRefPattern.test(rawUrl) ? rawUrl : undefined);
  if (assetRef) {
    const bare = assetRef.replace(assetRefPattern, "");
    const assetId = ctx.db.normalizeId("assets", bare);
    const asset = assetId ? await ctx.db.get(assetId) : null;
    if (!asset || !canActorAccessOwnerUserId(owner, asset.ownerUserId)) {
      throw new ConvexError(`${label}: no gallery image ${assetRef}.`);
    }
    if (asset.kind !== "image") throw new ConvexError(`${label}: ${assetRef} is a video; Midjourney references are images.`);
    const url = await resolveAssetUrl(ctx, asset);
    if (!url || !/^https:\/\//.test(url)) {
      throw new ConvexError(`${label}: ${assetRef} has no public image URL Midjourney can fetch.`);
    }
    const thumbUrl = (await resolveAssetThumbUrl(ctx, asset)) ?? url;
    return { url, assetId: asset._id, thumbUrl, weight, label: refLabel };
  }
  if (rawUrl) {
    if (rawUrl.length > MJ_QUEUE_LIMITS.url || !/^https?:\/\/\S+$/.test(rawUrl)) {
      throw new ConvexError(`${label}: "${rawUrl.slice(0, 80)}" is not a public image URL.`);
    }
    return { url: rawUrl, thumbUrl: rawUrl, weight, label: refLabel };
  }
  const code = input.code?.trim();
  if (code) {
    if (!/^[A-Za-z0-9-]{1,40}$/.test(code)) throw new ConvexError(`${label}: "${code}" is not an sref code.`);
    return { code, weight, label: refLabel };
  }
  throw new ConvexError(`${label}: give a url, an asset:<id> or a code.`);
}

export async function resolveRefs(ctx: Ctx, owner: string, inputs: RefInput[] | undefined, max: number, label: string) {
  const list = inputs ?? [];
  if (list.length > max) throw new ConvexError(`At most ${max} ${label.toLowerCase()}s per prompt.`);
  const out: Ref[] = [];
  for (const [index, input] of list.entries()) out.push(await resolveRef(ctx, owner, input, `${label} ${index + 1}`));
  return out;
}

export const cleanCodes = (codes: string[] | undefined) => {
  const out = [...new Set((codes ?? []).map((code) => code.trim().replace(/^--?p(?:rofile)?\s+/, "")).filter(Boolean))];
  if (out.length > MJ_QUEUE_LIMITS.profileCodes) throw new ConvexError(`At most ${MJ_QUEUE_LIMITS.profileCodes} profile codes.`);
  for (const code of out) {
    if (!/^[A-Za-z0-9]{1,40}$/.test(code)) throw new ConvexError(`"${code}" is not a Midjourney profile code (e.g. vtrctg9, m7510337594627371941).`);
  }
  return out;
};

export async function ownedRows(ctx: Ctx, owner: string) {
  const rows: Item[] = [];
  for (const candidate of resolveUserIdCandidates(owner)) {
    rows.push(...await ctx.db.query("mjQueueItems")
      .withIndex("by_owner_updatedAt", (q) => q.eq("ownerUserId", candidate))
      .order("desc").take(MJ_QUEUE_LIMITS.listRows));
  }
  return rows;
}

export async function batchRows(ctx: Ctx, owner: string, batchKey: string) {
  const rows: Item[] = [];
  for (const candidate of resolveUserIdCandidates(owner)) {
    rows.push(...await ctx.db.query("mjQueueItems")
      .withIndex("by_owner_batchKey_order", (q) => q.eq("ownerUserId", candidate).eq("batchKey", batchKey))
      .take(MJ_QUEUE_LIMITS.itemsPerBatch + 1));
  }
  return rows.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
}

export async function itemFor(ctx: Ctx, owner: string, ref: string) {
  const id = ctx.db.normalizeId("mjQueueItems", ref.trim().replace(/^mjq(?:ueue)?:/, ""));
  const row = id ? await ctx.db.get(id) : null;
  if (!row || !canActorAccessOwnerUserId(owner, row.ownerUserId)) throw new ConvexError(`No queued prompt ${ref}.`);
  return row;
}

// A label no thread uses yet: "Test · a fox" or else "Test · a fox · 2", "· 3" …
export async function freshBatch(ctx: Ctx, owner: string, label: string) {
  const base = label.slice(0, MJ_QUEUE_LIMITS.batch - 5).trim();
  for (let n = 1; n <= 50; n += 1) {
    const candidate = n === 1 ? base : `${base} · ${n}`;
    if ((await batchRows(ctx, owner, batchKeyOf(candidate))).length === 0) return candidate;
  }
  throw new ConvexError(`Too many threads named "${base}".`);
}

const isOpenRow = (row: Item) => row.status === "queued" || row.status === "injected";

type ResolvedMjFolder = {
  mjFolderId: string;
  mjFolderName?: string;
  mjFolderUrl: string;
  mjFolderSource: "thread" | "style" | "world";
};

type BatchFolderHints = {
  mjFolderId?: string;
  mjFolderName?: string;
  styleId?: Id<"worldStyles">;
  worldFolderId?: Id<"folders">;
  worldKey?: string;
};

/** Resolves effective Midjourney folder per batch (thread → style → world) in one batched lookup. */
export async function resolveBatchFolders(
  ctx: Ctx,
  owner: string,
  hintsByKey: Map<string, BatchFolderHints>,
): Promise<Map<string, ResolvedMjFolder>> {
  const out = new Map<string, ResolvedMjFolder>();
  const styleIds = new Set<Id<"worldStyles">>();
  const worldFolderIds = new Set<Id<"folders">>();
  let needWorldRoots = false;

  for (const [key, hint] of hintsByKey) {
    const id = parseMjFolderId(hint.mjFolderId);
    if (id) {
      out.set(key, { mjFolderId: id, mjFolderName: hint.mjFolderName, mjFolderUrl: mjFolderUrl(id)!, mjFolderSource: "thread" });
      continue;
    }
    if (hint.styleId) styleIds.add(hint.styleId);
    if (hint.worldFolderId) worldFolderIds.add(hint.worldFolderId);
    else if (hint.worldKey) needWorldRoots = true;
  }

  const styleMap = new Map<string, Doc<"worldStyles">>();
  if (styleIds.size) {
    const docs = await Promise.all([...styleIds].map((id) => ctx.db.get(id)));
    for (const doc of docs) {
      if (doc && canActorAccessOwnerUserId(owner, doc.ownerUserId)) styleMap.set(doc._id, doc);
    }
  }
  const folderMap = new Map<string, Doc<"folders">>();
  if (worldFolderIds.size) {
    const docs = await Promise.all([...worldFolderIds].map((id) => ctx.db.get(id)));
    for (const doc of docs) {
      if (doc && canActorAccessOwnerUserId(owner, doc.ownerUserId ?? "")) folderMap.set(doc._id, doc);
    }
  }
  const worldByKey = new Map<string, Doc<"folders">>();
  if (needWorldRoots) {
    for (const root of await listWorldRoots(ctx, owner)) {
      if (root.worldKey) worldByKey.set(root.worldKey, root);
    }
  }

  for (const [key, hint] of hintsByKey) {
    if (out.has(key)) continue;
    const style = hint.styleId ? styleMap.get(hint.styleId) : undefined;
    const styleFolderId = parseMjFolderId(style?.mjFolderId);
    if (styleFolderId) {
      out.set(key, {
        mjFolderId: styleFolderId,
        mjFolderName: style?.mjFolderName,
        mjFolderUrl: mjFolderUrl(styleFolderId)!,
        mjFolderSource: "style",
      });
      continue;
    }
    const worldDoc = (hint.worldFolderId ? folderMap.get(hint.worldFolderId) : undefined)
      ?? (hint.worldKey ? worldByKey.get(hint.worldKey) : undefined);
    const worldMjId = parseMjFolderId(worldDoc?.mjFolderId);
    if (worldMjId) {
      out.set(key, {
        mjFolderId: worldMjId,
        mjFolderName: worldDoc?.mjFolderName,
        mjFolderUrl: mjFolderUrl(worldMjId)!,
        mjFolderSource: "world",
      });
    }
  }
  return out;
}

export async function resolveThreadFolder(ctx: Ctx, owner: string, rows: readonly Item[]): Promise<ResolvedMjFolder | undefined> {
  const hint: BatchFolderHints = {};
  for (const row of rows) {
    if (!hint.mjFolderId && row.mjFolderId) {
      hint.mjFolderId = row.mjFolderId;
      hint.mjFolderName = row.mjFolderName;
    }
    if (!hint.styleId && row.styleId) hint.styleId = row.styleId;
    if (!hint.worldFolderId && row.worldFolderId) hint.worldFolderId = row.worldFolderId;
    if (!hint.worldKey && row.worldKey) hint.worldKey = row.worldKey;
  }
  const resolved = await resolveBatchFolders(ctx, owner, new Map([["_", hint]]));
  return resolved.get("_");
}

export const queueHead = ownerQuery({
  args: {
    ownerUserId: v.string(),
    batch: v.optional(v.string()),
  },
  returns: v.string(),
  handler: async (ctx, args) => {
    let latestItem = 0;
    let latestItemId = "";
    for (const candidate of resolveUserIdCandidates(args.ownerUserId)) {
      const top = await ctx.db
        .query("mjQueueItems")
        .withIndex("by_owner_updatedAt", (q) => q.eq("ownerUserId", candidate))
        .order("desc")
        .first();
      if (top && top.updatedAt >= latestItem) {
        latestItem = top.updatedAt;
        latestItemId = top._id;
      }
    }
    let latestMsg = 0;
    let latestMsgId = "";
    let latestRun = 0;
    const batchKey = args.batch?.trim() ? batchKeyOf(args.batch) : undefined;
    if (batchKey) {
      for (const candidate of resolveUserIdCandidates(args.ownerUserId)) {
        const msg = await ctx.db
          .query("mjThreadMessages")
          .withIndex("by_owner_batchKey_updatedAt", (q) => q.eq("ownerUserId", candidate).eq("batchKey", batchKey))
          .order("desc")
          .first();
        if (msg && (msg.updatedAt ?? msg.createdAt) >= latestMsg) {
          latestMsg = msg.updatedAt ?? msg.createdAt;
          latestMsgId = msg._id;
        }
        const run = await ctx.db
          .query("mjThreadRuns")
          .withIndex("by_owner_batchKey_run", (q) => q.eq("ownerUserId", candidate).eq("batchKey", batchKey))
          .order("desc")
          .first();
        if (run && run.createdAt > latestRun) latestRun = run.createdAt;
      }
    }
    return `${latestItem}:${latestItemId}:${latestMsg}:${latestMsgId}:${latestRun}`;
  },
});

export const listQueue = ownerQuery({
  args: {
    ownerUserId: v.string(),
    batch: v.optional(v.string()),
    world: v.optional(v.string()),
    status: v.optional(mjQueueStatusValidator),
    includeDone: v.optional(v.boolean()),
    // true: only archived threads (the panel's Archive); default: only live ones.
    archived: v.optional(v.boolean()),
    // true with `batch`: skip reading the full owner list (up to 2,500 rows) when
    // the caller only needs this single thread's prompts.
    omitBatches: v.optional(v.boolean()),
  },
  returns: v.object({ batches: v.array(batchOutValidator), items: v.array(mjQueueItemOutValidator) }),
  handler: async (ctx, args) => {
    const worldKey = args.world?.trim() ? (await resolveWorld(ctx, args.ownerUserId, args.world)).worldKey : undefined;
    const inShelf = (row: Item) => (args.archived === true ? row.archivedAt !== undefined : row.archivedAt === undefined);
    const batchKey = args.batch?.trim() ? batchKeyOf(args.batch) : undefined;

    const batches = new Map<string, Infer<typeof batchOutValidator>>();
    const folderHints = new Map<string, BatchFolderHints>();
    let rows: Item[] = [];
    if (!(batchKey && args.omitBatches === true)) {
      rows = (await ownedRows(ctx, args.ownerUserId)).filter((row) => inShelf(row) && (!worldKey || row.worldKey === worldKey));
      for (const row of rows) {
        const entry = batches.get(row.batchKey) ?? {
          batch: row.batch, batchKey: row.batchKey, worldKey: row.worldKey,
          total: 0, queued: 0, injected: 0, sent: 0, skipped: 0, createdAt: row.createdAt, updatedAt: row.updatedAt,
        };
        entry.total += 1;
        entry[row.status] += 1;
        entry.runs = Math.max(entry.runs ?? 1, row.run ?? 1);
        entry.createdAt = Math.min(entry.createdAt, row.createdAt);
        entry.updatedAt = Math.max(entry.updatedAt, row.updatedAt);
        if (row.archivedAt !== undefined) entry.archivedAt = Math.max(entry.archivedAt ?? 0, row.archivedAt);
        batches.set(row.batchKey, entry);

        const hint = folderHints.get(row.batchKey) ?? {};
        if (!hint.mjFolderId && row.mjFolderId) {
          hint.mjFolderId = row.mjFolderId;
          hint.mjFolderName = row.mjFolderName;
        }
        if (!hint.styleId && row.styleId) hint.styleId = row.styleId;
        if (!hint.worldFolderId && row.worldFolderId) hint.worldFolderId = row.worldFolderId;
        if (!hint.worldKey && row.worldKey) hint.worldKey = row.worldKey;
        folderHints.set(row.batchKey, hint);
      }
      const resolvedFolders = await resolveBatchFolders(ctx, args.ownerUserId, folderHints);
      for (const [key, folder] of resolvedFolders) {
        const entry = batches.get(key);
        if (entry) Object.assign(entry, folder);
      }
    }

    // One thread: read all of its rows, not only the newest owner rows.
    const source = batchKey
      ? (await batchRows(ctx, args.ownerUserId, batchKey)).filter((row) => inShelf(row) && (!worldKey || row.worldKey === worldKey))
      : rows;
    const isOpen = (row: Item) => row.status === "queued" || row.status === "injected";
    const wanted = source
      .filter((row) => !batchKey || row.batchKey === batchKey)
      .filter((row) => (args.status ? row.status === args.status : args.includeDone !== false || isOpen(row)));
    // Prompts still to send always come back; finished ones (newest first) fill the rest,
    // so a thread late in the alphabet never loses its open prompts to old sent ones.
    const open = wanted.filter(isOpen).slice(0, MJ_QUEUE_LIMITS.listOpenItems);
    const done = wanted.filter((row) => !isOpen(row)).slice(0, Math.max(0, MJ_QUEUE_LIMITS.listItems - open.length));
    const v8Only = await personalProfileCodes(ctx, args.ownerUserId);
    const items = [...open, ...done]
      .sort((a, b) => a.batchKey.localeCompare(b.batchKey) || a.order - b.order || a.createdAt - b.createdAt)
      .map((row) => toOut(row, v8Only));
    // Batches with prompts still to send first, then the newest.
    const batchList = [...batches.values()].sort((a, b) =>
      Number(b.queued + b.injected > 0) - Number(a.queued + a.injected > 0) || b.updatedAt - a.updatedAt);
    return { batches: batchList, items };
  },
});

export const queueItems = ownerMutation({
  args: {
    ownerUserId: v.string(),
    batch: v.string(),
    world: v.optional(v.string()),
    styleId: v.optional(v.string()),
    strictStyle: v.optional(v.boolean()),
    mjFolderId: v.optional(v.string()),
    mjFolderName: v.optional(v.string()),
    createdBy: v.optional(v.string()),
    // true: never join an existing thread; a taken label gets " · 2", " · 3" …
    fresh: v.optional(v.boolean()),
    items: v.array(itemInput),
  },
  returns: v.object({
    batch: v.string(),
    batchKey: v.string(),
    worldKey: v.optional(v.string()),
    mjFolderId: v.optional(v.string()),
    mjFolderName: v.optional(v.string()),
    mjFolderUrl: v.optional(v.string()),
    items: v.array(v.object({
      id: v.id("mjQueueItems"), ingestKey: v.optional(v.string()), created: v.boolean(), order: v.number(),
      command: v.string(), warnings: v.array(v.string()),
    })),
  }),
  handler: async (ctx, args) => {
    const owner = args.ownerUserId;
    const label = text(args.batch, MJ_QUEUE_LIMITS.batch, "A batch label")?.replace(/\s+/g, " ");
    if (!label) throw new ConvexError("Name the batch (e.g. Dear Annete · name lettering studies).");
    if (args.items.length === 0 || args.items.length > MJ_QUEUE_LIMITS.itemsPerCall) {
      throw new ConvexError(`Queue 1 to ${MJ_QUEUE_LIMITS.itemsPerCall} prompts per call.`);
    }
    const batch = args.fresh ? await freshBatch(ctx, owner, label) : label;
    const batchKey = batchKeyOf(batch);
    const world = args.world?.trim() ? await resolveWorld(ctx, owner, args.world) : null;
    let lockedStyle: Doc<"worldStyles"> | null = null;
    if (args.styleId?.trim()) {
      const bare = args.styleId.trim().replace(/^style:/, "");
      const id = ctx.db.normalizeId("worldStyles", bare);
      const row = id ? await ctx.db.get(id) : null;
      if (!row || !canActorAccessOwnerUserId(owner, row.ownerUserId)) {
        throw new ConvexError(`No style "${args.styleId}" found.`);
      }
      lockedStyle = row;
    }
    const existing = await batchRows(ctx, owner, batchKey);
    let explicitMjFolderId: string | undefined;
    let explicitMjFolderName: string | undefined;
    if (args.mjFolderId?.trim()) {
      explicitMjFolderId = parseMjFolderId(args.mjFolderId);
      if (!explicitMjFolderId) {
        throw new ConvexError(`"${args.mjFolderId}" is not a Midjourney folder id or https://www.midjourney.com/folders/<id> URL.`);
      }
      explicitMjFolderName = text(args.mjFolderName, 120, "mjFolderName");
      // Keep one consistent folder binding across all existing rows of this thread.
      const patchAt = Date.now();
      for (const row of existing) {
        if (row.mjFolderId !== explicitMjFolderId || row.mjFolderName !== explicitMjFolderName) {
          await ctx.db.patch(row._id, { mjFolderId: explicitMjFolderId, mjFolderName: explicitMjFolderName, updatedAt: patchAt });
        }
      }
    } else {
      const inherited = existing.find((row) => row.mjFolderId);
      if (inherited?.mjFolderId) {
        explicitMjFolderId = inherited.mjFolderId;
        explicitMjFolderName = text(args.mjFolderName, 120, "mjFolderName") ?? inherited.mjFolderName;
      }
    }
    // Track Building Block / CINEMATIC SHOTS asset ids already queued in this batch or style.
    const usedShots = new Set<string>(
      existing.map((row) => row.sourceShotAssetId).filter((id): id is Id<"assets"> => Boolean(id)),
    );
    if (lockedStyle) {
      for (const row of await ownedRows(ctx, owner)) {
        if (row.styleId === lockedStyle._id && row.sourceShotAssetId && row.status !== "skipped") {
          usedShots.add(row.sourceShotAssetId);
        }
      }
    }
    // Strict style validation: every prompt in this call shares one normalized recipe signature.
    if (args.strictStyle) {
      const sigOf = (item: Infer<typeof itemInput>) => {
        const codes = cleanCodes(item.profileCodes).map((c) => c.toLowerCase()).sort().join(",");
        const srefs = (item.styleRefs ?? []).map((r) => (r.code ?? r.url ?? r.assetId ?? "").trim().toLowerCase()).filter(Boolean).sort().join(",");
        const version = pinnedVersion(versionedParams(item.params).params ?? "");
        return `${version}|p:${codes}|s:${srefs}`;
      };
      const firstSig = sigOf(args.items[0]!);
      for (const [idx, item] of args.items.entries()) {
        const sig = sigOf(item);
        if (sig !== firstSig) {
          throw new ConvexError(
            `strictStyle mismatch on Prompt ${idx + 1}: expected recipe signature (${firstSig}) but got (${sig}). Keep one locked style per thread.`,
          );
        }
      }
    }
    // New prompts in an archived thread bring the whole thread back.
    for (const row of existing) if (row.archivedAt !== undefined) await ctx.db.patch(row._id, { archivedAt: undefined });
    let maxOrder = existing.reduce((max, row) => Math.max(max, row.order), 0);
    let count = existing.length;
    const createdBy = text(args.createdBy, 80, "createdBy") ?? "agent";
    const now = Date.now();
    const v8Only = await personalProfileCodes(ctx, owner);
    const out = [];

    for (const [index, input] of args.items.entries()) {
      const ingestKey = text(input.ingestKey, 200, "An ingestKey");
      if (ingestKey) {
        let found: Item | null = null;
        for (const candidate of resolveUserIdCandidates(owner)) {
          found ??= await ctx.db.query("mjQueueItems")
            .withIndex("by_owner_ingestKey", (q) => q.eq("ownerUserId", candidate).eq("ingestKey", ingestKey)).first();
        }
        if (found) {
          out.push({ id: found._id, ingestKey, created: false, order: found.order, ...composeOwned(found, v8Only) });
          continue;
        }
      }
      if (count >= MJ_QUEUE_LIMITS.itemsPerBatch) throw new ConvexError(`A batch holds at most ${MJ_QUEUE_LIMITS.itemsPerBatch} prompts.`);
      const label = `Prompt ${index + 1}`;
      const prompt = text(input.prompt, MJ_QUEUE_LIMITS.prompt, `${label} text`) ?? "";
      const imagePrompts = await resolveRefs(ctx, owner, input.imagePrompts, MJ_QUEUE_LIMITS.imagePrompts, "Image prompt");
      if (!prompt && imagePrompts.length === 0) throw new ConvexError(`${label} needs words or an image prompt.`);
      let sourceShotAssetId: Id<"assets"> | undefined;
      if (input.sourceShotAssetId?.trim()) {
        const bare = input.sourceShotAssetId.trim().replace(/^asset:/, "");
        const assetId = ctx.db.normalizeId("assets", bare);
        const shot = assetId ? await ctx.db.get(assetId) : null;
        if (!shot || !canActorAccessOwnerUserId(owner, shot.ownerUserId)) {
          throw new ConvexError(`${label}: no Building Block / shot asset ${input.sourceShotAssetId}.`);
        }
        sourceShotAssetId = shot._id;
      }
      const order = typeof input.order === "number" && Number.isFinite(input.order) ? input.order : maxOrder + 1;
      maxOrder = Math.max(maxOrder, order);
      count += 1;
      const versioned = versionedParams(text(input.params, MJ_QUEUE_LIMITS.params, `${label} params`));
      const doc = {
        ownerUserId: owner,
        worldFolderId: world?._id,
        worldKey: world?.worldKey,
        ...(lockedStyle ? { styleId: lockedStyle._id, styleLabel: lockedStyle.name } : {}),
        ...(sourceShotAssetId ? { sourceShotAssetId } : {}),
        ...(input.packSlot ? { packSlot: input.packSlot } : {}),
        ...(explicitMjFolderId ? { mjFolderId: explicitMjFolderId } : {}),
        ...(explicitMjFolderName ? { mjFolderName: explicitMjFolderName } : {}),
        batch, batchKey, order,
        title: text(input.title, MJ_QUEUE_LIMITS.title, `${label} title`),
        prompt,
        imagePrompts,
        styleRefs: await resolveRefs(ctx, owner, input.styleRefs, MJ_QUEUE_LIMITS.styleRefs, "Style reference"),
        omniRef: input.omniRef ? await resolveRef(ctx, owner, input.omniRef, "Omni reference") : undefined,
        characterRef: input.characterRef ? await resolveRef(ctx, owner, input.characterRef, "Character reference") : undefined,
        profileCodes: cleanCodes(input.profileCodes),
        params: versioned.params,
        replacedVersion: versioned.replacedVersion,
        note: text(input.note, MJ_QUEUE_LIMITS.note, `${label} note`),
        describe: input.describe ? {
          sourceUrl: /^https:\/\//i.test(input.describe.sourceUrl ?? "") ? input.describe.sourceUrl!.slice(0, MJ_QUEUE_LIMITS.url) : undefined,
          pageUrl: /^https?:\/\//i.test(input.describe.pageUrl ?? "") ? input.describe.pageUrl!.slice(0, MJ_QUEUE_LIMITS.url) : undefined,
          descriptions: input.describe.descriptions.map((line) => line.trim().slice(0, 1500)).filter(Boolean).slice(0, 4),
          mode: input.describe.mode,
        } : undefined,
        status: "queued" as const,
        ingestKey,
        createdBy,
        createdAt: now,
        updatedAt: now,
      };
      const id = await ctx.db.insert("mjQueueItems", doc);
      const composed = composeOwned(doc, v8Only);
      const warnings = [...composed.warnings];
      if (sourceShotAssetId && usedShots.has(sourceShotAssetId)) {
        warnings.push("Source shot was already queued for this style or thread.");
      }
      if (sourceShotAssetId) usedShots.add(sourceShotAssetId);
      out.push({ id, ingestKey, created: true, order, command: composed.command, warnings });
    }
    const resolvedFolder = (await resolveBatchFolders(ctx, owner, new Map([[batchKey, {
      mjFolderId: explicitMjFolderId,
      mjFolderName: explicitMjFolderName,
      styleId: lockedStyle?._id,
      worldFolderId: world?._id,
      worldKey: world?.worldKey,
    }]]))).get(batchKey);
    return {
      batch, batchKey, worldKey: world?.worldKey,
      ...(resolvedFolder ? {
        mjFolderId: resolvedFolder.mjFolderId,
        mjFolderName: resolvedFolder.mjFolderName,
        mjFolderUrl: resolvedFolder.mjFolderUrl,
      } : {}),
      items: out,
    };
  },
});

/**
 * Sets or clears the target Midjourney folder (/folders/<id>) for a queue thread,
 * a Gallery style, and/or a world root. The extension auto-navigates Midjourney
 * to this folder when the thread is active so generated jobs land organized.
 */
export const setTargetFolder = ownerMutation({
  args: {
    ownerUserId: v.string(),
    batch: v.optional(v.string()),
    styleId: v.optional(v.string()),
    world: v.optional(v.string()),
    mjFolderId: v.union(v.string(), v.null()),
    mjFolderName: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.object({
    mjFolderId: v.optional(v.string()),
    mjFolderName: v.optional(v.string()),
    mjFolderUrl: v.optional(v.string()),
    batchKey: v.optional(v.string()),
    worldKey: v.optional(v.string()),
    styleId: v.optional(v.id("worldStyles")),
    changed: v.number(),
  }),
  handler: async (ctx, args) => {
    const owner = args.ownerUserId;
    if (!args.batch?.trim() && !args.styleId?.trim() && !args.world?.trim()) {
      throw new ConvexError("Pass batch, styleId, or world to set a Midjourney folder.");
    }
    let folderId: string | undefined;
    let folderName: string | undefined;
    if (args.mjFolderId !== null) {
      folderId = parseMjFolderId(args.mjFolderId);
      if (!folderId) {
        throw new ConvexError(`"${args.mjFolderId}" is not a Midjourney folder id or https://www.midjourney.com/folders/<id> URL.`);
      }
      folderName = args.mjFolderName === null ? undefined : text(args.mjFolderName, 120, "mjFolderName");
    }
    const now = Date.now();
    let changed = 0;
    let batchKey: string | undefined;
    let worldKey: string | undefined;
    let resolvedStyleId: Id<"worldStyles"> | undefined;

    if (args.batch?.trim()) {
      const raw = args.batch.trim();
      batchKey = batchKeyOf(raw);
      if (MJ_THREAD_ID.test(raw.toLowerCase())) {
        const match = (await ownedRows(ctx, owner)).find((row) => threadIdOf(row.batchKey) === raw.toLowerCase());
        if (!match) throw new ConvexError(`No Midjourney queue thread ${raw}.`);
        batchKey = match.batchKey;
      }
      const rows = await batchRows(ctx, owner, batchKey);
      if (!rows.length) throw new ConvexError(`No Midjourney queue thread ${raw}.`);
      for (const row of rows) {
        if (row.mjFolderId === folderId && row.mjFolderName === folderName) continue;
        await ctx.db.patch(row._id, { mjFolderId: folderId, mjFolderName: folderName, updatedAt: now });
        changed += 1;
      }
    }

    if (args.styleId?.trim()) {
      const bare = args.styleId.trim().replace(/^style:/, "");
      const id = ctx.db.normalizeId("worldStyles", bare);
      const style = id ? await ctx.db.get(id) : null;
      if (!style || !canActorAccessOwnerUserId(owner, style.ownerUserId)) {
        throw new ConvexError(`No style "${args.styleId}" found.`);
      }
      resolvedStyleId = style._id;
      if (style.mjFolderId !== folderId || style.mjFolderName !== folderName) {
        await ctx.db.patch(style._id, { mjFolderId: folderId, mjFolderName: folderName, updatedAt: now });
        changed += 1;
      }
    }

    if (args.world?.trim()) {
      const worldDoc = await resolveWorld(ctx, owner, args.world);
      worldKey = worldDoc.worldKey;
      if (worldDoc.mjFolderId !== folderId || worldDoc.mjFolderName !== folderName) {
        await ctx.db.patch(worldDoc._id, { mjFolderId: folderId, mjFolderName: folderName });
        changed += 1;
      }
    }

    // Invalidate queueHead when only style/world defaults changed so open extension
    // panels refresh on their next quiet head check without adding extra reads to queueHead.
    if (changed > 0 && !args.batch?.trim()) {
      let latestRow: Item | null = null;
      for (const candidate of resolveUserIdCandidates(owner)) {
        const top = await ctx.db
          .query("mjQueueItems")
          .withIndex("by_owner_updatedAt", (q) => q.eq("ownerUserId", candidate))
          .order("desc")
          .first();
        if (top && (!latestRow || top.updatedAt >= latestRow.updatedAt)) latestRow = top;
      }
      if (latestRow) await ctx.db.patch(latestRow._id, { updatedAt: Math.max(now, latestRow.updatedAt + 1) });
    }

    return {
      mjFolderId: folderId,
      mjFolderName: folderName,
      mjFolderUrl: mjFolderUrl(folderId),
      batchKey,
      worldKey,
      styleId: resolvedStyleId,
      changed,
    };
  },
});

const clearableText = v.optional(v.union(v.string(), v.null()));

export const updateItem = ownerMutation({
  args: {
    ownerUserId: v.string(),
    itemId: v.string(),
    title: clearableText,
    prompt: v.optional(v.string()),
    imagePrompts: v.optional(v.array(refInput)),
    styleRefs: v.optional(v.array(refInput)),
    omniRef: v.optional(v.union(refInput, v.null())),
    characterRef: v.optional(v.union(refInput, v.null())),
    profileCodes: v.optional(v.array(v.string())),
    params: clearableText,
    note: clearableText,
    status: v.optional(mjQueueStatusValidator),
    jobId: clearableText,
    sentCommand: v.optional(v.string()),
    // 0-based place inside its batch; the others shift around it.
    position: v.optional(v.number()),
  },
  returns: mjQueueItemOutValidator,
  handler: async (ctx, args) => {
    const owner = args.ownerUserId;
    const row = await itemFor(ctx, owner, args.itemId);
    const now = Date.now();
    const patch: Partial<Item> = { updatedAt: now };
    const clear = <K extends keyof Item>(key: K, value: string | null | undefined, max: number, label: string) => {
      if (value === undefined) return;
      patch[key] = (value === null ? undefined : text(value, max, label)) as Item[K];
    };
    clear("title", args.title, MJ_QUEUE_LIMITS.title, "A title");
    clear("params", args.params, MJ_QUEUE_LIMITS.params, "Params");
    // Rewrite a retired version; params sent back unchanged keep their warning.
    if (args.params !== undefined && patch.params !== row.params) {
      const versioned = versionedParams(patch.params);
      patch.params = versioned.params;
      patch.replacedVersion = versioned.replacedVersion;
    }
    clear("note", args.note, MJ_QUEUE_LIMITS.note, "A note");
    if (args.jobId !== undefined) {
      const jobId = args.jobId === null ? undefined : text(args.jobId, 80, "A job id");
      if (jobId && !/^[0-9a-f-]{8,80}$/i.test(jobId)) throw new ConvexError(`"${jobId}" is not a Midjourney job id.`);
      patch.jobId = jobId;
    }
    if (args.prompt !== undefined) patch.prompt = text(args.prompt, MJ_QUEUE_LIMITS.prompt, "Prompt text") ?? "";
    if (args.imagePrompts) patch.imagePrompts = await resolveRefs(ctx, owner, args.imagePrompts, MJ_QUEUE_LIMITS.imagePrompts, "Image prompt");
    if (args.styleRefs) patch.styleRefs = await resolveRefs(ctx, owner, args.styleRefs, MJ_QUEUE_LIMITS.styleRefs, "Style reference");
    if (args.omniRef !== undefined) patch.omniRef = args.omniRef ? await resolveRef(ctx, owner, args.omniRef, "Omni reference") : undefined;
    if (args.characterRef !== undefined) {
      patch.characterRef = args.characterRef ? await resolveRef(ctx, owner, args.characterRef, "Character reference") : undefined;
    }
    if (args.profileCodes) patch.profileCodes = cleanCodes(args.profileCodes);
    if (args.sentCommand !== undefined) patch.sentCommand = text(args.sentCommand, MJ_QUEUE_LIMITS.prompt + 2000, "The sent command");
    if (args.status && args.status !== row.status) {
      patch.status = args.status;
      if (args.status === "injected") patch.injectedAt = now;
      if (args.status === "sent") patch.sentAt = now;
    } else if (args.status === "sent" && !row.sentAt) {
      patch.sentAt = now;
    }
    const next = { ...row, ...patch };
    if (!next.prompt && next.imagePrompts.length === 0) throw new ConvexError("A prompt needs words or an image prompt.");

    if (typeof args.position === "number" && Number.isFinite(args.position)) {
      const siblings = (await batchRows(ctx, owner, row.batchKey)).filter((other) => other._id !== row._id);
      const at = Math.max(0, Math.min(siblings.length, Math.round(args.position)));
      siblings.splice(at, 0, row);
      for (const [index, sibling] of siblings.entries()) {
        const order = index + 1;
        if (sibling._id === row._id) patch.order = order;
        else if (sibling.order !== order) await ctx.db.patch(sibling._id, { order });
      }
    }
    await ctx.db.patch(row._id, patch);
    const saved = await ctx.db.get(row._id);
    return toOut(saved!, await personalProfileCodes(ctx, args.ownerUserId));
  },
});

/**
 * Queue prompts again: each becomes a new queued copy at the end of its thread
 * (same words, references, codes, params and seed), so a sent round can be
 * rerun, e.g. at another stylize. The original keeps its status, job and frames.
 */
export const requeueItems = ownerMutation({
  args: { ownerUserId: v.string(), itemIds: v.array(v.string()) },
  returns: v.object({ items: v.array(mjQueueItemOutValidator) }),
  handler: async (ctx, args) => {
    const owner = args.ownerUserId;
    if (args.itemIds.length === 0 || args.itemIds.length > MJ_QUEUE_LIMITS.itemsPerCall) {
      throw new ConvexError(`Queue 1 to ${MJ_QUEUE_LIMITS.itemsPerCall} prompts again per call.`);
    }
    const sources: Item[] = [];
    for (const ref of args.itemIds) {
      const row = await itemFor(ctx, owner, ref);
      if (!sources.some((other) => other._id === row._id)) sources.push(row);
    }
    sources.sort((a, b) => a.batchKey.localeCompare(b.batchKey) || a.order - b.order || a.createdAt - b.createdAt);
    const threads = new Map<string, { maxOrder: number; count: number; run: number }>();
    const now = Date.now();
    const out = [];
    for (const source of sources) {
      let thread = threads.get(source.batchKey);
      if (!thread) {
        const rows = await batchRows(ctx, owner, source.batchKey);
        thread = {
          maxOrder: rows.reduce((max, row) => Math.max(max, row.order), 0), count: rows.length,
          run: rows.reduce((max, row) => Math.max(max, row.run ?? 1), 1),
        };
        threads.set(source.batchKey, thread);
      }
      if (thread.count >= MJ_QUEUE_LIMITS.itemsPerBatch) {
        throw new ConvexError(`A thread holds at most ${MJ_QUEUE_LIMITS.itemsPerBatch} prompts; "${source.batch}" is full.`);
      }
      thread.maxOrder += 1;
      thread.count += 1;
      const {
        _id, _creationTime, status: _status, injectedAt: _injectedAt, sentAt: _sentAt, sentCommand: _sentCommand,
        jobId: _jobId, ingestKey: _ingestKey, ...fields
      } = source;
      void _creationTime; void _status; void _injectedAt; void _sentAt; void _sentCommand; void _jobId; void _ingestKey;
      const doc = {
        ...fields,
        order: thread.maxOrder,
        run: thread.run > 1 ? thread.run : undefined,
        requeuedFrom: source.requeuedFrom ?? _id,
        status: "queued" as const,
        createdBy: "extension · queued again",
        createdAt: now,
        updatedAt: now,
      };
      const id = await ctx.db.insert("mjQueueItems", doc);
      out.push(toOut((await ctx.db.get(id))!, await personalProfileCodes(ctx, args.ownerUserId)));
    }
    return { items: out };
  },
});

/**
 * Test and Random: one queued prompt copied into a new thread once per
 * variant, each with its own profile codes (and params when given) and the
 * variant's label as its title. The copies keep the words, references,
 * attached frames, seed and world; nothing is sent.
 */
export const forkItem = ownerMutation({
  args: {
    ownerUserId: v.string(),
    itemId: v.string(),
    batch: v.string(),
    createdBy: v.optional(v.string()),
    variants: v.array(v.object({ title: v.string(), profileCodes: v.array(v.string()), params: v.optional(v.string()) })),
  },
  returns: v.object({ batch: v.string(), batchKey: v.string(), items: v.array(mjQueueItemOutValidator) }),
  handler: async (ctx, args) => {
    const owner = args.ownerUserId;
    if (args.variants.length === 0 || args.variants.length > MJ_QUEUE_LIMITS.itemsPerCall) {
      throw new ConvexError(`Make 1 to ${MJ_QUEUE_LIMITS.itemsPerCall} variants per call.`);
    }
    const source = await itemFor(ctx, owner, args.itemId);
    const label = text(args.batch, MJ_QUEUE_LIMITS.batch, "A thread name")?.replace(/\s+/g, " ");
    if (!label) throw new ConvexError("Name the new thread.");
    const batch = await freshBatch(ctx, owner, label);
    const batchKey = batchKeyOf(batch);
    const createdBy = text(args.createdBy, 80, "createdBy") ?? "extension · test";
    const {
      _id, _creationTime, status: _s, injectedAt: _i, sentAt: _t, sentCommand: _c, jobId: _j, ingestKey: _k,
      requeuedFrom: _r, runId: _run, presetId: _p, presetLabel: _pl, variantKey: _vk, variantLabel: _vl, screen: _sc,
      styleId: _st, styleLabel: _stl, title: _title, note: _note, ...fields
    } = source;
    void _id; void _creationTime; void _s; void _i; void _t; void _c; void _j; void _k; void _r; void _run; void _p;
    void _pl; void _vk; void _vl; void _sc; void _st; void _stl; void _title; void _note;
    const now = Date.now();
    const out = [];
    for (const [index, variant] of args.variants.entries()) {
      const versioned = variant.params === undefined
        ? { params: fields.params, replacedVersion: fields.replacedVersion }
        : versionedParams(text(variant.params, MJ_QUEUE_LIMITS.params, "Params"));
      const id = await ctx.db.insert("mjQueueItems", {
        ...fields,
        batch, batchKey,
        order: index + 1,
        title: text(variant.title, MJ_QUEUE_LIMITS.title, "A title"),
        profileCodes: cleanCodes(variant.profileCodes),
        params: versioned.params,
        replacedVersion: versioned.replacedVersion,
        status: "queued" as const,
        createdBy,
        createdAt: now,
        updatedAt: now,
      });
      out.push(toOut((await ctx.db.get(id))!, await personalProfileCodes(ctx, args.ownerUserId)));
    }
    return { batch, batchKey, items: out };
  },
});

/**
 * Params for many prompts in one call (the thread's stylize, Raw/Standard and
 * params editor). Only prompts still to send change; sent and skipped ones
 * keep theirs and are counted as left alone.
 */
export const setItemsParams = ownerMutation({
  args: {
    ownerUserId: v.string(),
    items: v.array(v.object({ itemId: v.string(), params: v.string() })),
  },
  returns: v.object({ items: v.array(mjQueueItemOutValidator), leftAlone: v.number() }),
  handler: async (ctx, args) => {
    const owner = args.ownerUserId;
    if (args.items.length === 0 || args.items.length > MJ_QUEUE_LIMITS.itemsPerBatch) {
      throw new ConvexError(`Change 1 to ${MJ_QUEUE_LIMITS.itemsPerBatch} prompts per call.`);
    }
    const now = Date.now();
    const out = [];
    let leftAlone = 0;
    for (const entry of args.items) {
      const row = await itemFor(ctx, owner, entry.itemId);
      if (!isOpenRow(row)) {
        leftAlone += 1;
        continue;
      }
      const versioned = versionedParams(text(entry.params, MJ_QUEUE_LIMITS.params, "Params"));
      if (versioned.params !== row.params) {
        await ctx.db.patch(row._id, { params: versioned.params, replacedVersion: versioned.replacedVersion, updatedAt: now });
      }
      out.push(toOut((await ctx.db.get(row._id))!, await personalProfileCodes(ctx, args.ownerUserId)));
    }
    return { items: out, leftAlone };
  },
});

/**
 * Delete a thread: every prompt in it, sent ones too (Michael, 17 Nov 2026).
 * Deletes at most `limit` rows per call; `more` says to call again.
 */
export const deleteThread = ownerMutation({
  args: { ownerUserId: v.string(), batch: v.string(), limit: v.optional(v.number()) },
  returns: v.object({ batchKey: v.string(), deleted: v.number(), more: v.boolean() }),
  handler: async (ctx, args) => {
    const owner = args.ownerUserId;
    const raw = args.batch.trim();
    if (!raw) throw new ConvexError("Name the thread to delete.");
    const limit = Math.max(1, Math.min(400, Math.round(args.limit ?? 250)));
    let batchKey = batchKeyOf(raw);
    // A thread id thr-xxxxxxxx stands for its batch key.
    if (MJ_THREAD_ID.test(raw)) {
      const match = (await ownedRows(ctx, owner)).find((row) => threadIdOf(row.batchKey) === raw);
      if (!match) return { batchKey: raw, deleted: 0, more: false };
      batchKey = match.batchKey;
    }
    let deleted = 0;
    let more = false;
    for (const candidate of resolveUserIdCandidates(owner)) {
      const room = limit - deleted;
      if (room <= 0) {
        more = true;
        break;
      }
      const rows = await ctx.db.query("mjQueueItems")
        .withIndex("by_owner_batchKey_order", (q) => q.eq("ownerUserId", candidate).eq("batchKey", batchKey))
        .take(room + 1);
      for (const row of rows.slice(0, room)) await ctx.db.delete(row._id);
      deleted += Math.min(rows.length, room);
      if (rows.length > room) more = true;
    }
    return { batchKey, deleted, more };
  },
});

/**
 * Archive a thread (the panel's Delete, 20 Nov 2026) or bring it back
 * (restore: true). Nothing is erased: the prompts, sent commands and job ids
 * stay, hidden from the queue; list with archived: true to see them.
 */
export const archiveThread = ownerMutation({
  args: { ownerUserId: v.string(), batch: v.string(), restore: v.optional(v.boolean()) },
  returns: v.object({ batchKey: v.string(), batch: v.optional(v.string()), changed: v.number(), archived: v.boolean() }),
  handler: async (ctx, args) => {
    const owner = args.ownerUserId;
    const raw = args.batch.trim();
    if (!raw) throw new ConvexError("Name the thread to archive.");
    const restore = args.restore === true;
    let batchKey = batchKeyOf(raw);
    if (MJ_THREAD_ID.test(raw.toLowerCase())) {
      const match = (await ownedRows(ctx, owner)).find((row) => threadIdOf(row.batchKey) === raw.toLowerCase());
      if (!match) throw new ConvexError(`No Midjourney queue thread ${raw}.`);
      batchKey = match.batchKey;
    }
    const rows = await batchRows(ctx, owner, batchKey);
    if (!rows.length) throw new ConvexError(`No Midjourney queue thread ${raw}.`);
    const now = Date.now();
    let changed = 0;
    for (const row of rows) {
      if (restore ? row.archivedAt === undefined : row.archivedAt !== undefined) continue;
      await ctx.db.patch(row._id, { archivedAt: restore ? undefined : now });
      changed += 1;
    }
    return { batchKey, batch: rows[0]?.batch, changed, archived: !restore };
  },
});

export type MjQueueItemId = Id<"mjQueueItems">;
