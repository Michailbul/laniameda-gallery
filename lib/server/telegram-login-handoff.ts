import { createHash, randomBytes } from "crypto";
import { api } from "@/convex/_generated/api";
import { getServerConvexClient } from "@/lib/server/convex";

// The browser half of the Telegram sign-in handoff (see convex/telegramLogin.ts).
// The tab that clicks "Log in with Telegram" gets a one-time code in an
// httpOnly cookie and opens t.me/<bot>?start=login_<code>. The bot's Approve
// button records the approval; this tab then redeems the code for its own
// session, whichever browser Telegram happens to open links in.

export const LOGIN_NONCE_COOKIE = "tg_login_nonce";
export const LOGIN_NONCE_MAX_AGE = 10 * 60;
export const LOGIN_START_PREFIX = "login_";
export const APPROVE_CALLBACK_PREFIX = "approve_login:";

// 32 random bytes as base64url: 43 characters, inside Telegram's 64-character
// limit for both the /start parameter and callback_data with their prefixes.
const NONCE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export const createLoginNonce = () => randomBytes(32).toString("base64url");

export const isLoginNonce = (value: string | undefined | null): value is string =>
  typeof value === "string" && NONCE_PATTERN.test(value);

export const hashLoginNonce = (nonce: string) =>
  createHash("sha256").update(nonce).digest("hex");

export const loginNonceCookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  maxAge: LOGIN_NONCE_MAX_AGE,
  path: "/api/auth/telegram",
});

const serverSecret = () => {
  const secret = process.env.CURATION_ADMIN_SECRET?.trim();
  if (!secret) throw new Error("CURATION_ADMIN_SECRET is not configured.");
  return secret;
};

export type HandoffUser = {
  telegramId: string;
  firstName: string;
  lastName?: string;
  username?: string;
};

export async function approveLoginNonce(nonce: string, user: HandoffUser): Promise<void> {
  await getServerConvexClient().mutation(api.telegramLogin.approve, {
    serverSecret: serverSecret(),
    nonceHash: hashLoginNonce(nonce),
    user,
  });
}

export async function redeemLoginNonce(nonce: string): Promise<HandoffUser | null> {
  return await getServerConvexClient().mutation(api.telegramLogin.redeem, {
    serverSecret: serverSecret(),
    nonceHash: hashLoginNonce(nonce),
  });
}
