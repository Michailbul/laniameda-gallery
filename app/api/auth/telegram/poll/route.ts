import { NextRequest, NextResponse } from "next/server";
import { createSessionCookie } from "@/lib/telegram-auth";
import {
  LOGIN_NONCE_COOKIE,
  isLoginNonce,
  loginNonceCookieOptions,
  redeemLoginNonce,
} from "@/lib/server/telegram-login-handoff";

export const runtime = "nodejs";

const noStore = { "Cache-Control": "no-store" };

// The waiting tab asks here every few seconds. Once the bot's Approve button
// has been tapped, the code is redeemed and this browser gets its session.
export async function POST(request: NextRequest) {
  const nonce = request.cookies.get(LOGIN_NONCE_COOKIE)?.value;
  if (!isLoginNonce(nonce)) {
    return NextResponse.json({ status: "none" }, { headers: noStore });
  }

  try {
    const user = await redeemLoginNonce(nonce);
    if (!user) {
      return NextResponse.json({ status: "pending" }, { headers: noStore });
    }
    await createSessionCookie(user);
    const response = NextResponse.json({ status: "signed_in" }, { headers: noStore });
    response.cookies.set(LOGIN_NONCE_COOKIE, "", { ...loginNonceCookieOptions(), maxAge: 0 });
    return response;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Sign-in check failed.";
    return NextResponse.json({ status: "error", error: message }, { status: 500, headers: noStore });
  }
}
