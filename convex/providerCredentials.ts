import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type QueryCtx } from "./_generated/server";
import { signedOwnerMutation as ownerMutation, signedOwnerQuery as ownerQuery } from "./actor";
import { resolveUserIdCandidates } from "./authz";

// Settings → keys and connections. The secrets themselves are sealed and
// opened in convex/providerVault.ts ("use node"); this file only stores rows
// and tells the Settings page, the extension's Keys tab and the edit panel what
// is set, never the secret.
//
// Several keys per provider (Michael, 1 Dec 2026: "add api keys to the
// extension settings to rotate between"): every fal or Pika key and every
// Magnific sign-in is its own row. A job runs on the first usable one in
// `rank` order; one that runs out of credit or is refused is left out for a
// while (`blockedUntil`) and the next one takes the job. Saved keys win over
// the deployment's FAL_KEY / PIKA_API_KEY, which is tried last.

export const credentialProviderValidator = v.union(v.literal("fal"), v.literal("pika"), v.literal("magnific"));
export type CredentialProvider = Doc<"providerCredentials">["provider"];
export const CREDENTIAL_PROVIDERS: readonly CredentialProvider[] = ["magnific", "fal", "pika"];
type Row = Doc<"providerCredentials">;

const serverKey = (provider: CredentialProvider) =>
  provider === "fal" ? Boolean(process.env.FAL_KEY?.trim())
    : provider === "pika" ? Boolean(process.env.PIKA_API_KEY?.trim())
    : false;

const byRank = (a: Row, b: Row) => (a.rank ?? a.createdAt) - (b.rank ?? b.createdAt) || a.createdAt - b.createdAt;

/** Every saved key or sign-in of one provider, in the order jobs try them. */
export const providerRows = async (ctx: QueryCtx, owner: string, provider: CredentialProvider) => {
  const rows: Row[] = [];
  const seen = new Set<string>();
  for (const candidate of resolveUserIdCandidates(owner)) {
    const found = await ctx.db.query("providerCredentials")
      .withIndex("by_owner_provider", (q) => q.eq("ownerUserId", candidate).eq("provider", provider))
      .collect();
    for (const row of found) {
      if (seen.has(row._id)) continue;
      seen.add(row._id);
      rows.push(row);
    }
  }
  return rows.sort(byRank);
};

const usable = (row: Row, now = Date.now()) => !row.paused && !(row.blockedUntil && row.blockedUntil > now);

/** The row a job would pick now for each provider (the first usable, else the first). */
export const credentialRows = async (ctx: QueryCtx, owner: string) => {
  const rows = new Map<CredentialProvider, Row>();
  for (const provider of CREDENTIAL_PROVIDERS) {
    const all = await providerRows(ctx, owner, provider);
    const pick = all.find((row) => usable(row)) ?? all.find((row) => !row.paused);
    if (pick) rows.set(provider, pick);
  }
  return rows;
};

/** Whether each provider can take a job now, and since when its credential is set. */
export const credentialPresence = async (ctx: QueryCtx, owner: string) => {
  const rows = await credentialRows(ctx, owner);
  return Object.fromEntries(CREDENTIAL_PROVIDERS.map((provider) => {
    const row = rows.get(provider);
    return [provider, { key: Boolean(row) || serverKey(provider), since: row?.updatedAt }];
  })) as Record<CredentialProvider, { key: boolean; since?: number }>;
};

const statusValidator = v.object({
  provider: credentialProviderValidator,
  /** app = saved in Settings, server = the deployment's environment, none = missing. */
  source: v.union(v.literal("app"), v.literal("server"), v.literal("none")),
  hint: v.optional(v.string()),
  account: v.optional(v.string()),
  updatedAt: v.optional(v.number()),
  checkedAt: v.optional(v.number()),
  serverKey: v.boolean(),
  /** How many keys or sign-ins are saved for this provider. */
  count: v.number(),
});

/** One line per provider: the key or sign-in a job would use now. */
export const listProviderCredentials = ownerQuery({
  args: { ownerUserId: v.string() },
  returns: v.array(statusValidator),
  handler: async (ctx, args) => {
    const out = [];
    for (const provider of CREDENTIAL_PROVIDERS) {
      const all = await providerRows(ctx, args.ownerUserId, provider);
      const row = all.find((entry) => usable(entry)) ?? all.find((entry) => !entry.paused);
      const server = serverKey(provider);
      out.push({
        provider,
        source: row ? "app" as const : server ? "server" as const : "none" as const,
        ...(row?.hint ? { hint: row.hint } : {}),
        ...(row?.account ? { account: row.account } : {}),
        ...(row ? { updatedAt: row.updatedAt } : {}),
        ...(row?.checkedAt ? { checkedAt: row.checkedAt } : {}),
        serverKey: server,
        count: all.length,
      });
    }
    return out;
  },
});

const keyRowValidator = v.object({
  id: v.id("providerCredentials"),
  provider: credentialProviderValidator,
  label: v.optional(v.string()),
  hint: v.optional(v.string()),
  account: v.optional(v.string()),
  paused: v.boolean(),
  blockedUntil: v.optional(v.number()),
  blockedReason: v.optional(v.string()),
  lastUsedAt: v.optional(v.number()),
  checkedAt: v.optional(v.number()),
  createdAt: v.number(),
  /** The one a job would use now. */
  active: v.boolean(),
});

/** Every saved key and sign-in, in the order jobs try them (the extension's Keys tab). */
export const listProviderKeys = ownerQuery({
  args: { ownerUserId: v.string() },
  returns: v.object({
    keys: v.array(keyRowValidator),
    serverKeys: v.object({ fal: v.boolean(), pika: v.boolean() }),
  }),
  handler: async (ctx, args) => {
    const now = Date.now();
    const keys = [];
    for (const provider of CREDENTIAL_PROVIDERS) {
      const all = await providerRows(ctx, args.ownerUserId, provider);
      const active = all.find((row) => usable(row, now));
      for (const row of all) {
        keys.push({
          id: row._id,
          provider,
          ...(row.label ? { label: row.label } : {}),
          ...(row.hint ? { hint: row.hint } : {}),
          ...(row.account ? { account: row.account } : {}),
          paused: Boolean(row.paused),
          ...(row.blockedUntil && row.blockedUntil > now ? { blockedUntil: row.blockedUntil, blockedReason: row.blockedReason } : {}),
          ...(row.lastUsedAt ? { lastUsedAt: row.lastUsedAt } : {}),
          ...(row.checkedAt ? { checkedAt: row.checkedAt } : {}),
          createdAt: row.createdAt,
          active: active?._id === row._id,
        });
      }
    }
    return { keys, serverKeys: { fal: serverKey("fal"), pika: serverKey("pika") } };
  },
});

const ownedRow = async (ctx: QueryCtx, owner: string, id: Id<"providerCredentials">) => {
  const row = await ctx.db.get(id);
  if (!row) return null;
  return resolveUserIdCandidates(owner).includes(row.ownerUserId) ? row : null;
};

/** Forget the key or sign-in a job would use now; the next one (or a server key) takes over. */
export const removeProviderCredential = ownerMutation({
  args: { ownerUserId: v.string(), provider: credentialProviderValidator },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = (await credentialRows(ctx, args.ownerUserId)).get(args.provider);
    if (row) await ctx.db.delete(row._id);
    return null;
  },
});

/** Forget one saved key or sign-in. */
export const removeProviderKey = ownerMutation({
  args: { ownerUserId: v.string(), id: v.id("providerCredentials") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ownedRow(ctx, args.ownerUserId, args.id);
    if (row) await ctx.db.delete(row._id);
    return null;
  },
});

/** Rename, pause or resume, clear a block, or move one place up or down. */
export const updateProviderKey = ownerMutation({
  args: {
    ownerUserId: v.string(),
    id: v.id("providerCredentials"),
    label: v.optional(v.string()),
    paused: v.optional(v.boolean()),
    unblock: v.optional(v.boolean()),
    move: v.optional(v.union(v.literal("up"), v.literal("down"), v.literal("top"))),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ownedRow(ctx, args.ownerUserId, args.id);
    if (!row) return null;
    const patch: Partial<Row> = {};
    if (args.label !== undefined) patch.label = args.label.trim().slice(0, 40) || undefined;
    if (args.paused !== undefined) patch.paused = args.paused || undefined;
    if (args.unblock) { patch.blockedUntil = undefined; patch.blockedReason = undefined; }
    if (Object.keys(patch).length) await ctx.db.patch(row._id, patch);
    if (args.move) {
      const all = await providerRows(ctx, args.ownerUserId, row.provider);
      const from = all.findIndex((entry) => entry._id === row._id);
      const to = args.move === "top" ? 0 : args.move === "up" ? Math.max(0, from - 1) : Math.min(all.length - 1, from + 1);
      if (from >= 0 && to !== from) {
        const [moved] = all.splice(from, 1);
        all.splice(to, 0, moved!);
        for (const [index, entry] of all.entries()) {
          if (entry.rank !== index) await ctx.db.patch(entry._id, { rank: index });
        }
      }
    }
    return null;
  },
});

const sealedValidator = v.object({
  id: v.id("providerCredentials"),
  sealed: v.string(),
  hint: v.optional(v.string()),
  account: v.optional(v.string()),
  updatedAt: v.number(),
  paused: v.boolean(),
  blockedUntil: v.optional(v.number()),
});

/** Every sealed key or sign-in of a provider, in order (paused ones included, marked). */
export const getSealedAll = internalQuery({
  args: { ownerUserId: v.string(), provider: credentialProviderValidator },
  returns: v.array(sealedValidator),
  handler: async (ctx, args) => {
    const rows = await providerRows(ctx, args.ownerUserId, args.provider);
    return rows.map((row) => ({
      id: row._id, sealed: row.sealed, updatedAt: row.updatedAt, paused: Boolean(row.paused),
      ...(row.hint ? { hint: row.hint } : {}),
      ...(row.account ? { account: row.account } : {}),
      ...(row.blockedUntil ? { blockedUntil: row.blockedUntil } : {}),
    }));
  },
});

export const getSealedById = internalQuery({
  args: { ownerUserId: v.string(), id: v.id("providerCredentials") },
  returns: v.union(v.null(), sealedValidator),
  handler: async (ctx, args) => {
    const row = await ownedRow(ctx, args.ownerUserId, args.id);
    if (!row) return null;
    return {
      id: row._id, sealed: row.sealed, updatedAt: row.updatedAt, paused: Boolean(row.paused),
      ...(row.hint ? { hint: row.hint } : {}),
      ...(row.account ? { account: row.account } : {}),
      ...(row.blockedUntil ? { blockedUntil: row.blockedUntil } : {}),
    };
  },
});

/**
 * Save a key or sign-in. With `id`: replace that row's secret (a token
 * refresh keeps its identity). Without: a new row at the end of the order.
 */
export const putSealed = internalMutation({
  args: {
    ownerUserId: v.string(),
    provider: credentialProviderValidator,
    sealed: v.string(),
    id: v.optional(v.id("providerCredentials")),
    hint: v.optional(v.string()),
    account: v.optional(v.string()),
    label: v.optional(v.string()),
    /** A token refresh: keep the row's identity and do not count it as a new credential. */
    refresh: v.optional(v.boolean()),
  },
  returns: v.id("providerCredentials"),
  handler: async (ctx, args) => {
    const now = Date.now();
    const row = args.id ? await ownedRow(ctx, args.ownerUserId, args.id) : null;
    if (row) {
      await ctx.db.patch(row._id, {
        sealed: args.sealed,
        ...(args.refresh ? {} : {
          hint: args.hint, account: args.account ?? row.account, updatedAt: now,
          blockedUntil: undefined, blockedReason: undefined,
          ...(args.label !== undefined ? { label: args.label.trim().slice(0, 40) || undefined } : {}),
        }),
        checkedAt: now,
      });
      return row._id;
    }
    if (args.refresh && args.id) return args.id; // disconnected meanwhile: do not bring it back
    const all = await providerRows(ctx, args.ownerUserId, args.provider);
    const rank = all.reduce((max, entry) => Math.max(max, entry.rank ?? -1), -1) + 1;
    return await ctx.db.insert("providerCredentials", {
      ownerUserId: args.ownerUserId,
      provider: args.provider,
      sealed: args.sealed,
      ...(args.hint ? { hint: args.hint } : {}),
      ...(args.account ? { account: args.account } : {}),
      ...(args.label?.trim() ? { label: args.label.trim().slice(0, 40) } : {}),
      rank: Math.max(rank, all.length),
      checkedAt: now,
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const markChecked = internalMutation({
  args: { id: v.id("providerCredentials"), ok: v.optional(v.boolean()), reason: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id);
    if (!row) return null;
    await ctx.db.patch(row._id, {
      checkedAt: Date.now(),
      // A check that passes clears an earlier block; one that finds no credit sets it.
      ...(args.ok === true ? { blockedUntil: undefined, blockedReason: undefined } : {}),
      ...(args.ok === false ? { blockedUntil: Date.now() + 6 * 3600_000, blockedReason: args.reason?.slice(0, 200) } : {}),
    });
    return null;
  },
});

/** A job ran on this key: remember when, so the Keys tab can show which one is working. */
export const markUsed = internalMutation({
  args: { id: v.id("providerCredentials") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id);
    if (row) await ctx.db.patch(row._id, { lastUsedAt: Date.now() });
    return null;
  },
});

/** The provider refused this key (no credit, key refused): the next one takes jobs for a while. */
export const markBlocked = internalMutation({
  args: { id: v.id("providerCredentials"), reason: v.string(), forMs: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id);
    if (!row) return null;
    await ctx.db.patch(row._id, {
      blockedUntil: Date.now() + Math.min(Math.max(args.forMs ?? 6 * 3600_000, 60_000), 7 * 24 * 3600_000),
      blockedReason: args.reason.slice(0, 200),
    });
    return null;
  },
});

export const providerOf = internalQuery({
  args: { id: v.id("providerCredentials") },
  returns: v.union(v.null(), credentialProviderValidator),
  handler: async (ctx, args) => (await ctx.db.get(args.id))?.provider ?? null,
});
