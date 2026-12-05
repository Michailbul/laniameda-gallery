import { NextResponse } from "next/server";
import {
  LOGIN_NONCE_COOKIE,
  LOGIN_START_PREFIX,
  createLoginNonce,
  loginNonceCookieOptions,
} from "@/lib/server/telegram-login-handoff";

export const runtime = "nodejs";

const noStore = { "Cache-Control": "no-store" };

// Starts a sign-in for this browser tab: keeps a one-time code in an httpOnly
// cookie and returns the bot link that carries it.
export async function POST() {
  const bot = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME?.trim().replace(/^@+/, "");
  if (!bot) {
    return NextResponse.json(
      { error: "NEXT_PUBLIC_TELEGRAM_BOT_USERNAME is not configured." },
      { status: 500, headers: noStore },
    );
  }
  const nonce = createLoginNonce();
  const response = NextResponse.json(
    { link: `https://t.me/${bot}?start=${LOGIN_START_PREFIX}${nonce}` },
    { headers: noStore },
  );
  response.cookies.set(LOGIN_NONCE_COOKIE, nonce, loginNonceCookieOptions());
  return response;
}
