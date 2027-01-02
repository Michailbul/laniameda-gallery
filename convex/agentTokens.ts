import { ConvexError, v, type Infer } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx } from "./_generated/server";
import { agentTokenScopeValidator } from "./validators";

type AgentTokenScope = Infer<typeof agentTokenScopeValidator>;

const agentTokenPublicValidator = v.object({
  _id: v.id("agentTokens"),
  _creationTime: v.number(),
  ownerUserId: v.string(),
  tokenPrefix: v.string(),
  label: v.string(),
  scopes: v.array(agentTokenScopeValidator),
  worldIds: v.optional(v.array(v.id("folders"))),
  allowedRootIds: v.optional(v.array(v.id("folders"))),
  canEditScopes: v.boolean(),
  expiresAt: v.optional(v.number()),
  revokedAt: v.optional(v.number()),
  lastUsedAt: v.optional(v.number()),
  createdAt: v.number(),
  updatedAt: v.number(),
});

const authenticatedTokenValidator = v.object({
  tokenId: v.id("agentTokens"),
  ownerUserId: v.string(),
  tokenPrefix: v.string(),
  label: v.string(),
  scopes: v.array(agentTokenScopeValidator),
  worldIds: v.optional(v.array(v.id("folders"))),
  allowedRootIds: v.optional(v.array(v.id("folders"))),
});

const resolveIssuerSecret = () =>
  (
    process.env.AGENT_TOKEN_ISSUER_SECRET ??
    process.env.CURATION_ADMIN_SECRET ??
    ""
  ).trim();

const assertServerSecret = (serverSecret: string) => {
  const expected = resolveIssuerSecret();
  if (!expected) {
    throw new ConvexError("AGENT_TOKEN_ISSUER_SECRET is not configured.");
  }
  if (serverSecret !== expected) {
    throw new ConvexError("Invalid agent token issuer secret.");
  }
};

const normalizeLabel = (label: string | undefined) => {
  const trimmed = label?.trim();
  return trimmed || "Agent token";
};

const normalizeScopes = (scopes: AgentTokenScope[] | undefined) => {
  const values: AgentTokenScope[] =
    scopes && scopes.length > 0 ? scopes : ["gallery:read", "gallery:write"];
  return Array.from(new Set(values));
};

// inspiration:adapt is world-scoped: it needs at least one of the owner's
// world roots, and only that scope carries worlds.
const normalizeWorlds = async (
  ctx: MutationCtx,
  ownerUserId: string,
  scopes: AgentTokenScope[],
  worldIds: Id<"folders">[] | undefined,
) => {
  if (!scopes.includes("inspiration:adapt")) return undefined;
  const unique = Array.from(new Set(worldIds ?? [])).slice(0, 20);
  if (unique.length === 0) {
    throw new ConvexError("Pick at least one project for a token that makes takes.");
  }
  for (const id of unique) {
    const folder = await ctx.db.get(id);
    if (!folder || folder.ownerUserId !== ownerUserId || folder.parentFolderId !== undefined || folder.kind !== undefined) {
      throw new ConvexError("A takes token works on your own projects (root collections) only.");
    }
  }
  return unique;
};

// guest:read is a token on its own: read-only and limited to allowed root
// collections. It never combines with another scope, needs at least one
// root, and a world root (or a project or universe member) is never allowed.
const isGuestScopes = (scopes: AgentTokenScope[]) => scopes.includes("guest:read");

const normalizeGuestRoots = async (
  ctx: MutationCtx,
  ownerUserId: string,
  scopes: AgentTokenScope[],
  allowedRootIds: Id<"folders">[] | undefined,
) => {
  if (!isGuestScopes(scopes)) {
    if (allowedRootIds?.length) throw new ConvexError("allowedRootIds belong to a guest:read token only.");
    return undefined;
  }
  if (scopes.length !== 1) throw new ConvexError("A guest token reads only: guest:read cannot be combined with other permissions.");
  const unique = Array.from(new Set(allowedRootIds ?? [])).slice(0, 50);
  if (unique.length === 0) throw new ConvexError("A guest token needs at least one allowed root collection.");
  for (const id of unique) {
    const folder = await ctx.db.get(id);
    if (!folder || folder.ownerUserId !== ownerUserId || folder.parentFolderId !== undefined) {
      throw new ConvexError("A guest token opens your own root collections only.");
    }
    if (folder.worldKey || folder.universeRootId || folder.project) {
      throw new ConvexError(`${folder.name} is a world; worlds are never open to a guest token.`);
    }
  }
  return unique;
};

// The label check conservatively protects older OAuth tokens minted before
// durable oauthCodeHash storage. Neither kind of OAuth grant is editable here.
const isOAuthToken = (token: Doc<"agentTokens">) =>
  Boolean(token.oauthCodeHash) || token.label.startsWith("MCP · ");

const toPublicToken = (token: Doc<"agentTokens">) => ({
  _id: token._id,
  _creationTime: token._creationTime,
  ownerUserId: token.ownerUserId,
  tokenPrefix: token.tokenPrefix,
  label: token.label,
  scopes: token.scopes,
  ...(token.worldIds ? { worldIds: token.worldIds } : {}),
  ...(token.allowedRootIds ? { allowedRootIds: token.allowedRootIds } : {}),
  canEditScopes:
    !isOAuthToken(token) &&
    !isGuestScopes(token.scopes) &&
    !token.revokedAt &&
    !(token.expiresAt && token.expiresAt <= Date.now()),
  expiresAt: token.expiresAt,
  revokedAt: token.revokedAt,
  lastUsedAt: token.lastUsedAt,
  createdAt: token.createdAt,
  updatedAt: token.updatedAt,
});

export const createAgentToken = mutation({
  args: {
    serverSecret: v.string(),
    ownerUserId: v.string(),
    tokenHash: v.string(),
    oauthCodeHash: v.optional(v.string()),
    tokenPrefix: v.string(),
    label: v.optional(v.string()),
    scopes: v.optional(v.array(agentTokenScopeValidator)),
    worldIds: v.optional(v.array(v.id("folders"))),
    allowedRootIds: v.optional(v.array(v.id("folders"))),
    expiresAt: v.optional(v.number()),
  },
  returns: agentTokenPublicValidator,
  handler: async (ctx, args) => {
    assertServerSecret(args.serverSecret);

    const ownerUserId = args.ownerUserId.trim();
    const tokenHash = args.tokenHash.trim();
    const tokenPrefix = args.tokenPrefix.trim();
    if (!ownerUserId) {
      throw new ConvexError("ownerUserId is required.");
    }
    if (!tokenHash || !tokenPrefix) {
      throw new ConvexError("tokenHash and tokenPrefix are required.");
    }

    const existing = await ctx.db
      .query("agentTokens")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
      .unique();
    if (existing) {
      throw new ConvexError("Agent token already exists.");
    }

    // Convex serializes this indexed read and insert atomically: concurrent
    // exchanges of one authorization code cannot mint two access tokens.
    const oauthCodeHash = args.oauthCodeHash?.trim();
    if (oauthCodeHash) {
      const redeemed = await ctx.db.query("agentTokens")
        .withIndex("by_oauthCodeHash", (q) => q.eq("oauthCodeHash", oauthCodeHash)).unique();
      if (redeemed) throw new ConvexError("OAuth authorization code already used.");
    }

    const now = Date.now();
    const scopes = normalizeScopes(args.scopes);
    const worldIds = await normalizeWorlds(ctx, ownerUserId, scopes, args.worldIds);
    const allowedRootIds = await normalizeGuestRoots(ctx, ownerUserId, scopes, args.allowedRootIds);
    if (oauthCodeHash && allowedRootIds) throw new ConvexError("OAuth never grants a guest token.");
    const tokenId = await ctx.db.insert("agentTokens", {
      ownerUserId,
      tokenHash,
      ...(oauthCodeHash ? { oauthCodeHash } : {}),
      tokenPrefix,
      label: normalizeLabel(args.label),
      scopes,
      ...(worldIds ? { worldIds } : {}),
      ...(allowedRootIds ? { allowedRootIds } : {}),
      expiresAt: args.expiresAt,
      createdAt: now,
      updatedAt: now,
    });

    const token = await ctx.db.get(tokenId);
    if (!token) {
      throw new ConvexError("Failed to create agent token.");
    }
    return toPublicToken(token);
  },
});

export const listAgentTokens = query({
  args: {
    serverSecret: v.string(),
    ownerUserId: v.string(),
    includeRevoked: v.optional(v.boolean()),
  },
  returns: v.array(agentTokenPublicValidator),
  handler: async (ctx, args) => {
    assertServerSecret(args.serverSecret);

    const ownerUserId = args.ownerUserId.trim();
    if (!ownerUserId) {
      throw new ConvexError("ownerUserId is required.");
    }

    const rows = await ctx.db
      .query("agentTokens")
      .withIndex("by_owner_createdAt", (q) => q.eq("ownerUserId", ownerUserId))
      .order("desc")
      .collect();

    return rows
      .filter((row) => args.includeRevoked || !row.revokedAt)
      .map(toPublicToken);
  },
});

export const revokeAgentToken = mutation({
  args: {
    serverSecret: v.string(),
    ownerUserId: v.string(),
    tokenId: v.id("agentTokens"),
  },
  returns: v.object({
    tokenId: v.id("agentTokens"),
    revoked: v.boolean(),
  }),
  handler: async (ctx, args) => {
    assertServerSecret(args.serverSecret);

    const ownerUserId = args.ownerUserId.trim();
    if (!ownerUserId) {
      throw new ConvexError("ownerUserId is required.");
    }

    const token = await ctx.db.get(args.tokenId);
    if (!token || token.ownerUserId !== ownerUserId) {
      throw new ConvexError("Agent token not found.");
    }

    if (token.revokedAt) {
      return { tokenId: args.tokenId, revoked: false };
    }

    await ctx.db.patch(args.tokenId, {
      revokedAt: Date.now(),
      updatedAt: Date.now(),
    });
    return { tokenId: args.tokenId, revoked: true };
  },
});

// Only the owner-session API supplies the issuer secret and derives the owner.
// Agent bearer tokens cannot call this operation to grant themselves scopes.
export const updateAgentTokenScopes = mutation({
  args: {
    serverSecret: v.string(),
    ownerUserId: v.string(),
    tokenId: v.id("agentTokens"),
    scopes: v.array(agentTokenScopeValidator),
    worldIds: v.optional(v.array(v.id("folders"))),
  },
  returns: agentTokenPublicValidator,
  handler: async (ctx, args) => {
    assertServerSecret(args.serverSecret);

    const ownerUserId = args.ownerUserId.trim();
    if (!ownerUserId) {
      throw new ConvexError("ownerUserId is required.");
    }
    const scopes = Array.from(new Set(args.scopes));
    if (scopes.length === 0) {
      throw new ConvexError("Select at least one permission.");
    }

    const token = await ctx.db.get(args.tokenId);
    if (!token || token.ownerUserId !== ownerUserId) {
      throw new ConvexError("Agent token not found.");
    }
    if (isOAuthToken(token)) {
      throw new ConvexError("Reconnect this OAuth connection to approve different permissions.");
    }
    if (isGuestScopes(token.scopes) || isGuestScopes(scopes)) {
      throw new ConvexError("A guest token's reach is fixed. Revoke it and mint a new one instead.");
    }
    const now = Date.now();
    if (token.revokedAt || (token.expiresAt && token.expiresAt <= now)) {
      throw new ConvexError("Only an active token's permissions can be changed.");
    }
    const worldIds = await normalizeWorlds(ctx, ownerUserId, scopes, args.worldIds ?? token.worldIds);
    const sameWorlds = (worldIds ?? []).join() === (token.worldIds ?? []).join();
    if (
      sameWorlds &&
      scopes.length === token.scopes.length &&
      scopes.every((scope) => token.scopes.includes(scope))
    ) {
      return toPublicToken(token);
    }

    await ctx.db.patch(token._id, { scopes, worldIds, updatedAt: now });
    return toPublicToken({ ...token, scopes, worldIds, updatedAt: now });
  },
});

// Throttle lastUsedAt writes so concurrent agent/MCP requests don't cause
// OCC write conflicts on the shared agentTokens document on every call.
const AGENT_TOKEN_LAST_USED_THROTTLE_MS = 15 * 60_000;

export const authenticateAgentToken = mutation({
  args: {
    tokenHash: v.string(),
    requiredScope: v.optional(agentTokenScopeValidator),
  },
  returns: v.union(v.null(), authenticatedTokenValidator),
  handler: async (ctx, args) => {
    const tokenHash = args.tokenHash.trim();
    if (!tokenHash) {
      return null;
    }

    const token = await ctx.db
      .query("agentTokens")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
      .unique();
    if (!token) {
      return null;
    }

    const now = Date.now();
    if (token.revokedAt || (token.expiresAt && token.expiresAt <= now)) {
      return null;
    }
    if (args.requiredScope && !token.scopes.includes(args.requiredScope)) {
      return null;
    }

    if (
      !token.lastUsedAt ||
      now - token.lastUsedAt >= AGENT_TOKEN_LAST_USED_THROTTLE_MS
    ) {
      await ctx.db.patch(token._id, {
        lastUsedAt: now,
        updatedAt: now,
      });
    }

    return {
      tokenId: token._id,
      ownerUserId: token.ownerUserId,
      tokenPrefix: token.tokenPrefix,
      label: token.label,
      scopes: token.scopes,
      ...(token.worldIds ? { worldIds: token.worldIds } : {}),
      ...(token.allowedRootIds ? { allowedRootIds: token.allowedRootIds } : {}),
    };
  },
});
