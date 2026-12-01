"use node";

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { ConvexError, v } from "convex/values";
import type { ActionCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { signedOwnerAction as ownerAction } from "./actor";
import {
  MAGNIFIC_CLIENT_ID, MagnificAuthError, exchangeMagnificToken, openMagnificSession, refreshMagnificTokens,
  type MagnificTokens,
} from "../lib/magnific-mcp";

// Settings → keys and connections, the secret half. A key or sign-in is sealed
// with AES-256-GCM under a key derived from PROVIDER_KEYS_SECRET (or, until
// that is set, AGENT_TOKEN_ISSUER_SECRET) and stored in providerCredentials.
// The edit runner opens it here; nothing returns a secret to a client.

const keyProviderValidator = v.union(v.literal("fal"), v.literal("pika"));
type KeyProvider = "fal" | "pika";

const vaultKey = () => {
  const secret = process.env.PROVIDER_KEYS_SECRET?.trim() || process.env.AGENT_TOKEN_ISSUER_SECRET?.trim();
  if (!secret) throw new ConvexError("The deployment has no PROVIDER_KEYS_SECRET to seal keys with.");
  return createHash("sha256").update(`laniameda-provider-credentials:${secret}`).digest();
};

const seal = (plain: string) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", vaultKey(), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), body.toString("base64")].join(".");
};

const open = (sealed: string) => {
  const [version, iv, tag, body] = sealed.split(".");
  if (version !== "v1" || !iv || !tag || !body) throw new Error("Unreadable sealed credential.");
  const decipher = createDecipheriv("aes-256-gcm", vaultKey(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(body, "base64")), decipher.final()]).toString("utf8");
};

const envKey = (provider: KeyProvider) =>
  (provider === "fal" ? process.env.FAL_KEY : process.env.PIKA_API_KEY)?.trim() || undefined;

type CheckResult = { ok: boolean; message: string; balanceUsd?: number; credits?: number; account?: string };
type SealedRow = {
  id: Id<"providerCredentials">; sealed: string; hint?: string; account?: string; updatedAt: number; paused: boolean; blockedUntil?: number;
};
const sealedAll = (ctx: ActionCtx, owner: string, provider: "fal" | "pika" | "magnific"): Promise<SealedRow[]> =>
  ctx.runQuery(internal.providerCredentials.getSealedAll, { ownerUserId: owner, provider });
const sealedById = (ctx: ActionCtx, owner: string, id: Id<"providerCredentials">): Promise<SealedRow | null> =>
  ctx.runQuery(internal.providerCredentials.getSealedById, { ownerUserId: owner, id });

/** A key a job can run on, and which one it is: a saved row's id, or "env" for the deployment's. */
export type ProviderKey = { ref: string; key: string; hint?: string };

const openRow = (sealed: string) => {
  try { return open(sealed); } catch { return undefined; } // re-sealed under another secret
};

/**
 * Every key a job may try, in order (Michael, 1 Dec 2026: rotate between
 * keys): the saved ones that are not paused or blocked, then the
 * deployment's, then the blocked ones as a last resort (a key topped up since
 * it was blocked works again).
 */
export async function providerKeyChain(ctx: ActionCtx, owner: string, provider: KeyProvider): Promise<ProviderKey[]> {
  const rows = await sealedAll(ctx, owner, provider);
  const now = Date.now();
  const ready: ProviderKey[] = [];
  const blocked: ProviderKey[] = [];
  for (const row of rows) {
    if (row.paused) continue;
    const key = openRow(row.sealed);
    if (!key) continue;
    (row.blockedUntil && row.blockedUntil > now ? blocked : ready).push({ ref: row.id, key, ...(row.hint ? { hint: row.hint } : {}) });
  }
  const env = envKey(provider);
  return [...ready, ...(env ? [{ ref: "env", key: env }] : []), ...blocked];
}

/** The key a job runs on: the first saved one in order, else the deployment's. */
export async function resolveProviderKey(ctx: ActionCtx, owner: string, provider: KeyProvider) {
  return (await providerKeyChain(ctx, owner, provider))[0]?.key;
}

/** The key that submitted a request (polls must use the same account). No ref: the first in order. */
export async function providerKeyByRef(ctx: ActionCtx, owner: string, provider: KeyProvider, ref?: string) {
  if (!ref) return await resolveProviderKey(ctx, owner, provider);
  if (ref === "env") return envKey(provider);
  const row = await sealedById(ctx, owner, ref as Id<"providerCredentials">).catch(() => null);
  return row ? openRow(row.sealed) : undefined;
}

/** Note how a key did: a refusal (no credit, key refused) moves jobs to the next key for a while. */
export async function noteKey(ctx: ActionCtx, ref: string, outcome: { used: true } | { refused: string; outOfCredit?: boolean }) {
  if (ref === "env") return;
  const id = ref as Id<"providerCredentials">;
  if ("used" in outcome) {
    await ctx.runMutation(internal.providerCredentials.markUsed, { id }).catch(() => null);
    return;
  }
  // Out of credit: six hours (a top-up and a Check bring it back sooner). Refused: a day.
  await ctx.runMutation(internal.providerCredentials.markBlocked, {
    id, reason: outcome.refused, forMs: outcome.outOfCredit ? 6 * 3600_000 : 24 * 3600_000,
  }).catch(() => null);
}

type MagnificRow = { id: Id<"providerCredentials">; tokens: MagnificTokens; account?: string; blocked: boolean };

const magnificRows = async (ctx: ActionCtx, owner: string): Promise<MagnificRow[]> => {
  const rows = await sealedAll(ctx, owner, "magnific");
  const now = Date.now();
  const out: MagnificRow[] = [];
  for (const row of rows) {
    if (row.paused) continue;
    const plain = openRow(row.sealed);
    if (!plain) continue;
    try {
      out.push({ id: row.id, tokens: JSON.parse(plain) as MagnificTokens, account: row.account, blocked: Boolean(row.blockedUntil && row.blockedUntil > now) });
    } catch { /* unreadable: skip */ }
  }
  return [...out.filter((row) => !row.blocked), ...out.filter((row) => row.blocked)];
};

/** The Magnific sign-ins a job may try, in order (blocked ones last). */
export async function magnificAccountRefs(ctx: ActionCtx, owner: string) {
  return (await magnificRows(ctx, owner)).map((row) => ({ ref: row.id as string, account: row.account }));
}

/**
 * A live Magnific access token, refreshed when it is about to expire. With
 * `ref`, that sign-in; without, the first in order. Undefined when Magnific
 * is not connected. Two jobs refreshing at once: the loser re-reads the
 * winner's tokens.
 */
export async function magnificAccessToken(ctx: ActionCtx, owner: string, force = false, ref?: string): Promise<string | undefined> {
  const rows = await magnificRows(ctx, owner);
  const row = ref ? rows.find((entry) => entry.id === ref) : rows[0];
  if (!row) return undefined;
  const tokens = row.tokens;
  if (!force && tokens.expiresAt - Date.now() > 60 * 1000) return tokens.accessToken;
  try {
    const next = await refreshMagnificTokens(tokens);
    await ctx.runMutation(internal.providerCredentials.putSealed, {
      ownerUserId: owner, provider: "magnific", id: row.id, sealed: seal(JSON.stringify(next)), refresh: true,
    });
    return next.accessToken;
  } catch (error) {
    const latest = (await magnificRows(ctx, owner)).find((entry) => entry.id === row.id)?.tokens;
    if (latest && latest.accessToken !== tokens.accessToken && latest.expiresAt - Date.now() > 60 * 1000) return latest.accessToken;
    throw error;
  }
}

const checkKey = async (provider: KeyProvider, key: string) => {
  if (provider === "fal") {
    // A made-up request id: 404 means the key is good, 401 that it is not. Costs nothing.
    const response = await fetch("https://queue.fal.run/fal-ai/flux/requests/00000000-0000-0000-0000-000000000000/status", {
      headers: { Authorization: `Key ${key}` }, signal: AbortSignal.timeout(20000),
    });
    if (response.status === 401 || response.status === 403) return { ok: false, message: "fal refused this key." };
    // The balance in dollars (a bare number). A key with nothing left would
    // only fail later, in the writer, with "fal needs a top-up".
    const balance = await fetch("https://rest.alpha.fal.ai/billing/user_balance", {
      headers: { Authorization: `Key ${key}` }, signal: AbortSignal.timeout(20000),
    }).then(async (res) => (res.ok ? Number(await res.text()) : NaN)).catch(() => NaN);
    if (!Number.isFinite(balance)) return { ok: true, message: "fal accepts this key." };
    if (balance <= 0) {
      return { ok: false, message: `This fal key has no credit ($${balance.toFixed(2)}). Top it up or use another key.`, balanceUsd: balance };
    }
    return { ok: true, message: `fal accepts this key · $${balance.toFixed(2)} left.`, balanceUsd: balance };
  }
  const response = await fetch("https://api.dev.pika.art/billing/balance", {
    headers: { "X-API-Key": key }, signal: AbortSignal.timeout(20000),
  });
  if (response.status === 401 || response.status === 403) return { ok: false, message: "Pika refused this key." };
  const body = await response.json().catch(() => null) as { balance_micro_usd?: number } | null;
  const balanceUsd = typeof body?.balance_micro_usd === "number" ? body.balance_micro_usd / 1e6 : undefined;
  return {
    ok: true,
    message: balanceUsd === undefined ? "Pika accepts this key." : `Pika accepts this key · $${balanceUsd.toFixed(2)} left.`,
    ...(balanceUsd === undefined ? {} : { balanceUsd }),
  };
};

const checkResult = v.object({
  ok: v.boolean(),
  message: v.string(),
  balanceUsd: v.optional(v.number()),
  credits: v.optional(v.number()),
  account: v.optional(v.string()),
});

const blockReason = (provider: KeyProvider, check: { ok: boolean; message: string; balanceUsd?: number }) =>
  check.ok ? undefined : check.message.slice(0, 200);

/** Save a fal or Pika key (Settings, or the extension's Keys tab) once the provider accepts it. */
export const saveProviderKey = ownerAction({
  args: { ownerUserId: v.string(), provider: keyProviderValidator, key: v.string(), label: v.optional(v.string()) },
  returns: checkResult,
  handler: async (ctx, args): Promise<CheckResult> => {
    const key = args.key.trim();
    if (key.length < 12 || key.length > 400 || /\s/.test(key)) throw new ConvexError("That does not look like an API key.");
    const rows = await sealedAll(ctx, args.ownerUserId, args.provider);
    const same = rows.find((row) => openRow(row.sealed) === key);
    const check = await checkKey(args.provider, key);
    if (!check.ok) return check;
    await ctx.runMutation(internal.providerCredentials.putSealed, {
      ownerUserId: args.ownerUserId, provider: args.provider, sealed: seal(key), hint: key.slice(-4),
      ...(same ? { id: same.id } : {}),
      ...(args.label !== undefined ? { label: args.label } : {}),
    });
    const count = rows.length + (same ? 0 : 1);
    return { ...check, message: `${same ? "Already saved, updated" : "Saved"}. ${check.message}${count > 1 ? ` ${count} ${args.provider === "fal" ? "fal" : "Pika"} keys rotate.` : ""}` };
  },
});

const magnificAccount = async (accessToken: string) => {
  const session = await openMagnificSession(accessToken);
  const profile = await session.call("account_profile", {}).catch(() => ({} as Record<string, unknown>));
  const balance = await session.call("account_balance", {}).catch(() => ({} as Record<string, unknown>));
  const account = [profile.email, profile.displayName, profile.name].find((value) => typeof value === "string" && value) as string | undefined;
  const credits = (balance.credits as { available?: number } | undefined)?.available;
  return { account, credits: typeof credits === "number" ? credits : undefined };
};

const checkMagnific = async (ctx: ActionCtx, owner: string, ref?: string): Promise<CheckResult> => {
  try {
    const token = await magnificAccessToken(ctx, owner, false, ref);
    if (!token) return { ok: false, message: "Magnific is not connected." };
    const { account, credits } = await magnificAccount(token);
    // The cheapest Magnific edit is 65 credits; below that every edit falls through to the next sign-in, then fal / Pika.
    const short = credits !== undefined && credits < 65;
    return {
      ok: !short,
      message: `Connected${account ? ` as ${account}` : ""}${credits === undefined ? "" : ` · ${credits.toLocaleString("en")} credits`}`
        + (short ? " left, too few for an edit: edits go to the next sign-in or fal and Pika until you top up." : "."),
      ...(account ? { account } : {}),
      ...(credits === undefined ? {} : { credits }),
    };
  } catch (error) {
    return { ok: false, message: error instanceof MagnificAuthError ? "The Magnific sign-in expired. Connect it again." : `Magnific: ${error instanceof Error ? error.message : String(error)}`.slice(0, 300) };
  }
};

/** Test the key or sign-in in effect now (Settings → Check). */
export const checkProvider = ownerAction({
  args: { ownerUserId: v.string(), provider: v.union(keyProviderValidator, v.literal("magnific")) },
  returns: checkResult,
  handler: async (ctx, args): Promise<CheckResult> => {
    if (args.provider === "magnific") {
      const first = (await magnificAccountRefs(ctx, args.ownerUserId))[0];
      const check = await checkMagnific(ctx, args.ownerUserId, first?.ref);
      if (first) await ctx.runMutation(internal.providerCredentials.markChecked, { id: first.ref as Id<"providerCredentials"> });
      return check;
    }
    const first = (await providerKeyChain(ctx, args.ownerUserId, args.provider))[0];
    if (!first) return { ok: false, message: "No key set." };
    const check = await checkKey(args.provider, first.key);
    if (first.ref !== "env") {
      await ctx.runMutation(internal.providerCredentials.markChecked, {
        id: first.ref as Id<"providerCredentials">, ok: check.ok, ...(check.ok ? {} : { reason: blockReason(args.provider, check) }),
      });
    }
    return check;
  },
});

/** Test one saved key or sign-in (the extension's Keys tab). A pass clears its block, no credit sets one. */
export const checkProviderKey = ownerAction({
  args: { ownerUserId: v.string(), id: v.id("providerCredentials") },
  returns: checkResult,
  handler: async (ctx, args): Promise<CheckResult> => {
    const row = await sealedById(ctx, args.ownerUserId, args.id);
    if (!row) return { ok: false, message: "That key is gone." };
    const provider: "fal" | "pika" | "magnific" | null = await ctx.runQuery(internal.providerCredentials.providerOf, { id: args.id });
    if (provider === "magnific") {
      const check = await checkMagnific(ctx, args.ownerUserId, args.id);
      await ctx.runMutation(internal.providerCredentials.markChecked, {
        id: args.id, ok: check.ok, ...(check.ok ? {} : { reason: check.message }),
      });
      return check;
    }
    if (provider !== "fal" && provider !== "pika") return { ok: false, message: "Unknown provider." };
    const key = openRow(row.sealed);
    if (!key) return { ok: false, message: "This key was sealed under another secret: paste it again." };
    const check = await checkKey(provider, key);
    await ctx.runMutation(internal.providerCredentials.markChecked, {
      id: args.id, ok: check.ok, ...(check.ok ? {} : { reason: blockReason(provider, check) }),
    });
    return check;
  },
});

/** The balance of the deployment's own key (shown under the saved ones). */
export const checkServerKey = ownerAction({
  args: { ownerUserId: v.string(), provider: keyProviderValidator },
  returns: checkResult,
  handler: async (_ctx, args): Promise<CheckResult> => {
    const key = envKey(args.provider);
    if (!key) return { ok: false, message: "The gallery has no key of its own here." };
    return await checkKey(args.provider, key);
  },
});

/** Finish Settings → Connect Magnific: trade the code for tokens and keep them sealed. Another account adds a sign-in. */
export const connectMagnific = ownerAction({
  args: { ownerUserId: v.string(), code: v.string(), codeVerifier: v.string(), redirectUri: v.string() },
  returns: v.object({ account: v.optional(v.string()), credits: v.optional(v.number()) }),
  handler: async (ctx, args): Promise<{ account?: string; credits?: number }> => {
    const tokens = await exchangeMagnificToken({
      grant_type: "authorization_code",
      code: args.code,
      code_verifier: args.codeVerifier,
      redirect_uri: args.redirectUri,
      client_id: MAGNIFIC_CLIENT_ID,
    });
    const { account, credits } = await magnificAccount(tokens.accessToken).catch(() => ({ account: undefined, credits: undefined }));
    const rows = await sealedAll(ctx, args.ownerUserId, "magnific");
    // The same account signed in again replaces its tokens; an unnamed one replaces the only unnamed row.
    const same = rows.find((row) => (account ? row.account === account : !row.account));
    await ctx.runMutation(internal.providerCredentials.putSealed, {
      ownerUserId: args.ownerUserId, provider: "magnific", sealed: seal(JSON.stringify(tokens)), account,
      ...(same ? { id: same.id } : {}),
    });
    return { ...(account ? { account } : {}), ...(credits === undefined ? {} : { credits }) };
  },
});
