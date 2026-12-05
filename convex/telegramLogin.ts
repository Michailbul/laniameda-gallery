import { ConvexError, v } from "convex/values";
import { mutation } from "./_generated/server";

// Sign-in handoff for the Telegram bot login. Telegram opens its links in the
// computer's default browser, so a session set by the bot's link lands there
// and not in the tab that asked. Instead the asking tab keeps a one-time code
// in an httpOnly cookie, the bot's Approve button stores who approved it, and
// the tab redeems it for its own session. Only the gallery server calls these
// (it holds CURATION_ADMIN_SECRET); codes are stored as SHA-256 hashes.

const APPROVAL_TTL_MS = 10 * 60 * 1000;

const assertServer = (serverSecret: string) => {
  const expected = process.env.CURATION_ADMIN_SECRET;
  if (!expected || serverSecret !== expected) {
    throw new ConvexError("Unauthorized.");
  }
};

const loginUserValidator = v.object({
  telegramId: v.string(),
  firstName: v.string(),
  lastName: v.optional(v.string()),
  username: v.optional(v.string()),
});

export const approve = mutation({
  args: {
    serverSecret: v.string(),
    nonceHash: v.string(),
    user: loginUserValidator,
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    assertServer(args.serverSecret);
    const now = Date.now();

    const stale = await ctx.db
      .query("telegramLoginRequests")
      .withIndex("by_expiresAt", (q) => q.lt("expiresAt", now))
      .take(20);
    for (const row of stale) await ctx.db.delete(row._id);

    const existing = await ctx.db
      .query("telegramLoginRequests")
      .withIndex("by_nonceHash", (q) => q.eq("nonceHash", args.nonceHash))
      .unique();
    const fields = {
      nonceHash: args.nonceHash,
      ...args.user,
      approvedAt: now,
      expiresAt: now + APPROVAL_TTL_MS,
    };
    if (existing) {
      // A code approved by one Telegram account is never re-pointed at another.
      if (existing.telegramId !== args.user.telegramId) {
        throw new ConvexError("This sign-in request was already approved.");
      }
      await ctx.db.patch(existing._id, fields);
    } else {
      await ctx.db.insert("telegramLoginRequests", fields);
    }
    return null;
  },
});

// One use: the row is deleted when redeemed, so a code signs in one tab once.
export const redeem = mutation({
  args: { serverSecret: v.string(), nonceHash: v.string() },
  returns: v.union(v.null(), loginUserValidator),
  handler: async (ctx, args) => {
    assertServer(args.serverSecret);
    const row = await ctx.db
      .query("telegramLoginRequests")
      .withIndex("by_nonceHash", (q) => q.eq("nonceHash", args.nonceHash))
      .unique();
    if (!row) return null;
    await ctx.db.delete(row._id);
    if (row.expiresAt < Date.now()) return null;
    return {
      telegramId: row.telegramId,
      firstName: row.firstName,
      ...(row.lastName ? { lastName: row.lastName } : {}),
      ...(row.username ? { username: row.username } : {}),
    };
  },
});
