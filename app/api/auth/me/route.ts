import { NextResponse } from "next/server";
import { getAppUser } from "@/lib/server/app-user";
import { renewSessionCookieIfStale } from "@/lib/telegram-auth";

const noStore = { "Cache-Control": "private, no-store" };

export async function GET() {
  try {
    const user = await getAppUser();
    if (user) {
      await renewSessionCookieIfStale();
    }
    return NextResponse.json({ user }, { headers: noStore });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to resolve user.";
    return NextResponse.json({ error: message }, { status: 500, headers: noStore });
  }
}
