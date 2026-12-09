import { ConvexError, v } from "convex/values";
import { signedOwnerMutation as ownerMutation, signedOwnerQuery as ownerQuery } from "./actor";
import { canActorAccessOwnerUserId, resolveUserIdCandidates } from "./authz";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { editFrame, editMessage, editRef, imageEditFields } from "./mjImageEditValidators";
import { fastModelById } from "../lib/mj-fast-helper";
import { AGENT_ACTIONS_MAX, AGENT_CAP_MAX_USD, EDIT_REFS_MAX, editThreadTitle } from "../lib/mj-image-edit-contract";
import { toPublic } from "./mjQuickRuns";
import { buildR2PublicUrl } from "./r2_url";

const DEFAULT_TITLE = "Midjourney edit";
const threadOut = v.object({ _id: v.id("mjImageEditThreads"), _creationTime: v.number(), ...imageEditFields });
const owned = async (ctx: QueryCtx | MutationCtx, owner: string, id: string) => {
  const key = ctx.db.normalizeId("mjImageEditThreads", id);
  const row = key ? await ctx.db.get(key) : null;
  if (!row || !canActorAccessOwnerUserId(owner, row.ownerUserId)) throw new ConvexError("That edit thread is unavailable.");
  return row;
};

export const read = ownerQuery({
  args: { ownerUserId: v.string(), id: v.string() }, returns: threadOut,
  handler: (ctx, args) => owned(ctx, args.ownerUserId, args.id),
});
export const head = ownerQuery({
  args: { ownerUserId: v.string(), id: v.string() }, returns: v.object({ updatedAt: v.number() }),
  handler: async (ctx, args) => ({ updatedAt: (await owned(ctx, args.ownerUserId, args.id)).updatedAt }),
});

export const list = ownerQuery({
  args: { ownerUserId: v.string() },
  returns: v.array(v.object({ id: v.id("mjImageEditThreads"), title: v.string(), image: v.string(), updatedAt: v.number() })),
  handler: async (ctx, args) => {
    const pages = await Promise.all(resolveUserIdCandidates(args.ownerUserId).map(owner => ctx.db.query("mjImageEditThreads")
      .withIndex("by_owner_updated", q => q.eq("ownerUserId", owner)).order("desc").take(30)));
    return pages.flat().sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 30)
      .map(row => ({ id: row._id, title: editThreadTitle(row), image: row.activeSource.url, updatedAt: row.updatedAt }));
  },
});

// Every edit with its newest takes, for the extension's "All edits" view: what
// ran on which picture, what is still running, what was kept.
const overviewTake = v.object({ runId: v.string(), index: v.number(), status: v.string(), review: v.string(),
  url: v.optional(v.string()), thumbUrl: v.optional(v.string()), width: v.optional(v.number()), height: v.optional(v.number()),
  model: v.string(), instruction: v.string(), createdAt: v.number(), savedAssetId: v.optional(v.string()), fantasyProject: v.optional(v.string()) });
export const overview = ownerQuery({
  args: { ownerUserId: v.string(), limit: v.optional(v.number()) },
  returns: v.array(v.object({ id: v.id("mjImageEditThreads"), key: v.string(), title: v.string(), image: v.string(), world: v.optional(v.string()),
    updatedAt: v.number(), runCount: v.number(), running: v.number(), kept: v.number(), takes: v.array(overviewTake) })),
  handler: async (ctx, args) => {
    const limit = Math.min(40, Math.max(1, Math.floor(args.limit ?? 24)));
    const pages = await Promise.all(resolveUserIdCandidates(args.ownerUserId).map(owner => ctx.db.query("mjImageEditThreads")
      .withIndex("by_owner_updated", q => q.eq("ownerUserId", owner)).order("desc").take(limit)));
    const rows = pages.flat().sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit);
    return Promise.all(rows.map(async (row) => {
      const runs = (await Promise.all(row.runIds.slice(-6).map(id => ctx.db.get(id)))).filter((run): run is NonNullable<typeof run> => Boolean(run)).map(toPublic);
      const takes = runs.flatMap(run => run.takes.map(take => ({ runId: String(run._id), index: take.index, status: take.status, review: take.review,
        ...(take.url ? { url: take.url } : {}), ...(take.thumbUrl ? { thumbUrl: take.thumbUrl } : {}), ...(take.width ? { width: take.width } : {}), ...(take.height ? { height: take.height } : {}),
        model: run.modelName, instruction: run.instruction.slice(0, 200), createdAt: run.createdAt,
        ...(take.savedAssetId ? { savedAssetId: String(take.savedAssetId) } : {}), ...(take.fantasyProject ? { fantasyProject: take.fantasyProject } : {}) })))
        .sort((a, b) => b.createdAt - a.createdAt || a.index - b.index).slice(0, 12);
      return { id: row._id, key: row.key, title: editThreadTitle(row), image: row.source.url, ...(row.world ? { world: row.world } : {}), updatedAt: row.updatedAt,
        runCount: row.runIds.length, running: runs.filter(run => run.status === "queued" || run.status === "running").length,
        kept: takes.filter(take => take.review === "kept").length, takes };
    }));
  },
});

// The frame's thread, if it has one: opening a picture creates nothing.
export const find = ownerQuery({
  args: { ownerUserId: v.string(), key: v.string() }, returns: v.union(threadOut, v.null()),
  handler: async (ctx, args) => {
    for (const owner of resolveUserIdCandidates(args.ownerUserId)) {
      const row = await ctx.db.query("mjImageEditThreads").withIndex("by_owner_key", q => q.eq("ownerUserId", owner).eq("key", args.key)).unique();
      if (row) return row;
    }
    return null;
  },
});

// Forget a thread (its runs and kept takes stay in the gallery).
export const remove = ownerMutation({
  args: { ownerUserId: v.string(), id: v.string() }, returns: v.null(),
  handler: async (ctx, args) => {
    const row = await owned(ctx, args.ownerUserId, args.id);
    await ctx.db.delete(row._id);
    return null;
  },
});

export const create = ownerMutation({
  args: { ownerUserId: v.string(), key: v.string(), source: editFrame }, returns: threadOut,
  handler: async (ctx, args) => {
    if (!args.key || args.key.length > 160 || args.source.url.length > 2000 || !args.source.url.startsWith("https://")) throw new ConvexError("Invalid image.");
    for (const owner of resolveUserIdCandidates(args.ownerUserId)) {
      const old = await ctx.db.query("mjImageEditThreads").withIndex("by_owner_key", q => q.eq("ownerUserId", owner).eq("key", args.key)).unique();
      if (old) return old;
    }
    const now = Date.now();
    const source = { ...args.source, url: (args.source.r2Key ? buildR2PublicUrl(args.source.r2Key) : null) || args.source.url };
    const id = await ctx.db.insert("mjImageEditThreads", { ownerUserId: args.ownerUserId, key: args.key,
      title: (source.prompt || DEFAULT_TITLE).slice(0, 100), source, activeSource: source,
      model: "seedream-5.5", count: 1, draft: "", galleryEnabled: true, messages: [], runIds: [], createdAt: now, updatedAt: now });
    return (await ctx.db.get(id))!;
  },
});

export const update = ownerMutation({
  args: { ownerUserId: v.string(), id: v.string(), draft: v.optional(v.string()), model: v.optional(v.string()), count: v.optional(v.number()),
    galleryEnabled: v.optional(v.boolean()), world: v.optional(v.string()), activeSource: v.optional(editFrame),
    agentCapUsd: v.optional(v.number()), refs: v.optional(v.array(editRef)), message: v.optional(v.object(editMessage)) },
  returns: threadOut,
  handler: async (ctx, args) => {
    const row = await owned(ctx, args.ownerUserId, args.id);
    if (args.message && row.messages.some(m => m.id === args.message!.id)) return row;
    if (args.model && !fastModelById(args.model)) throw new ConvexError("Choose an edit model.");
    if (args.count !== undefined && (!Number.isInteger(args.count) || args.count < 1 || args.count > 4)) throw new ConvexError("Choose 1 to 4 takes.");
    if (args.agentCapUsd !== undefined && (!Number.isFinite(args.agentCapUsd) || args.agentCapUsd < 0 || args.agentCapUsd > AGENT_CAP_MAX_USD)) throw new ConvexError("That limit is out of range.");
    if (args.refs && (args.refs.length > EDIT_REFS_MAX || args.refs.some(ref => ref.url.length > 2000 || !ref.url.startsWith("https://")))) throw new ConvexError(`Up to ${EDIT_REFS_MAX} reference pictures.`);
    if ((args.message?.actions?.length ?? 0) > AGENT_ACTIONS_MAX) throw new ConvexError(`At most ${AGENT_ACTIONS_MAX} actions per answer.`);
    if ((args.draft?.length ?? 0) > 2000 || (args.message?.text.length ?? 0) > 6000) throw new ConvexError("That message is too long.");
    if (args.message && !row.messages.some(m => m.id === args.message!.id) && row.messages.length >= 200) throw new ConvexError("This thread is full. Start another edit to keep its history.");
    if (args.message && JSON.stringify(row.messages).length + JSON.stringify(args.message).length > 400_000) throw new ConvexError("This thread is full. Start another edit to keep its history.");
    if (args.activeSource?.parentRunId) {
      const id = ctx.db.normalizeId("mjQuickRuns", args.activeSource.parentRunId);
      const run = id ? await ctx.db.get(id) : null;
      const take = run?.takes[args.activeSource.parentIndex ?? -1];
      if (!run || !canActorAccessOwnerUserId(args.ownerUserId, run.ownerUserId) || take?.status !== "done") throw new ConvexError("Choose a finished take.");
      const url = (take.r2Key ? buildR2PublicUrl(take.r2Key) : undefined) || take.falUrl;
      if (!url || args.activeSource.url !== url) throw new ConvexError("That picture does not match the selected take.");
    }
    const { ownerUserId: _owner, id: _id, message, refs, ...rest } = args;
    void _owner; void _id;
    // A reference in the gallery's storage is read from its public address.
    const patch = { ...rest, ...(refs ? { refs: refs.map(ref => ({ ...ref, url: (ref.r2Key ? buildR2PublicUrl(ref.r2Key) : null) || ref.url, label: ref.label?.slice(0, 80) })) } : {}) };
    const messages = message && !row.messages.some(m => m.id === message.id)
      ? [...row.messages, { ...message, text: message.text.slice(0, 6000), prompt: message.prompt?.slice(0, 2000), reads: message.reads?.slice(0, 24), skipped: message.skipped?.slice(0, 300), createdAt: Date.now() }] : row.messages;
    // A thread is named after what it asks for, once it asks for something.
    const named = row.title === DEFAULT_TITLE && patch.draft?.trim() ? { title: patch.draft.trim().replace(/\s+/g, " ").slice(0, 100) } : {};
    await ctx.db.patch(row._id, { ...patch, ...named, messages, updatedAt: Date.now() });
    return (await ctx.db.get(row._id))!;
  },
});
