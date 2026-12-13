import { NextRequest, NextResponse } from "next/server";
import { createHmac, createHash } from "crypto";
import {
  APPROVE_CALLBACK_PREFIX,
  LOGIN_START_PREFIX,
  approveLoginNonce,
  isLoginNonce,
} from "@/lib/server/telegram-login-handoff";
import { isConvexPlanLimitError } from "@/lib/auth-errors";

const TELEGRAM_API = "https://api.telegram.org/bot";

function getBotToken(): string | null {
  return (
    process.env.TELEGRAM_LOGIN_BOT_TOKEN?.trim() ||
    process.env.TELEGRAM_BOT_TOKEN?.trim() ||
    null
  );
}

function getWebhookSecret(): string | null {
  return process.env.TELEGRAM_WEBHOOK_SECRET?.trim() || null;
}

function getHost(): string {
  return (
    process.env.APP_CANONICAL_HOST?.trim() ||
    "gallery.laniameda.com"
  );
}

interface TelegramUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
}

/**
 * Build a pre-signed auth URL. The bot knows the user from the /start message,
 * so we sign the data with the same HMAC that verifyTelegramAuth expects.
 * This bypasses Telegram's login_url (which silently downgrades to a plain URL).
 */
function buildSignedAuthUrl(user: TelegramUser, botToken: string): string {
  const authDate = Math.floor(Date.now() / 1000);

  const pairs: Array<[string, string]> = [
    ["auth_date", String(authDate)],
    ["first_name", user.first_name],
    ["id", String(user.id)],
    ...(user.last_name ? [["last_name", user.last_name] as [string, string]] : []),
    ...(user.photo_url ? [["photo_url", user.photo_url] as [string, string]] : []),
    ...(user.username ? [["username", user.username] as [string, string]] : []),
  ];

  const checkString = pairs
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");

  const secretKey = createHash("sha256").update(botToken).digest();
  const hash = createHmac("sha256", secretKey)
    .update(checkString)
    .digest("hex");

  const params = new URLSearchParams();
  for (const [key, value] of pairs) {
    params.set(key, value);
  }
  params.set("hash", hash);
  params.set("returnTo", "/");

  return `https://${getHost()}/api/auth/telegram?${params.toString()}`;
}

async function sendLoginButton(
  user: TelegramUser,
  chatId: number,
  botToken: string,
) {
  const authUrl = buildSignedAuthUrl(user, botToken);

  const body = {
    chat_id: chatId,
    text: "Tap the button below to open your gallery vault.",
    reply_markup: {
      inline_keyboard: [
        [
          {
            text: "Open Gallery",
            url: authUrl,
          },
        ],
      ],
    },
  };

  await callTelegram(botToken, "sendMessage", body);
}

async function callTelegram(botToken: string, method: string, body: unknown) {
  const res = await fetch(`${TELEGRAM_API}${botToken}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => "unknown");
    console.error(`[telegram-webhook] ${method} failed:`, err);
  }
}

// The browser tab that clicked "Log in with Telegram" is waiting on this code.
// Approval is an explicit tap, so a link forwarded by someone else cannot sign
// their browser in as you without you pressing the button.
async function sendApproveButton(nonce: string, chatId: number, botToken: string) {
  await callTelegram(botToken, "sendMessage", {
    chat_id: chatId,
    text:
      "Sign in to laniameda.gallery in the browser tab that is waiting?\n" +
      "Tap Approve only if you just clicked Log in. The tab signs in by itself.",
    reply_markup: {
      inline_keyboard: [
        [{ text: "Approve sign-in", callback_data: `${APPROVE_CALLBACK_PREFIX}${nonce}` }],
      ],
    },
  });
}

type CallbackQuery = {
  id?: string;
  data?: string;
  from?: { id?: number; first_name?: string; last_name?: string; username?: string };
  message?: { chat?: { id?: number }; message_id?: number };
};

async function handleApproveCallback(query: CallbackQuery, botToken: string) {
  const nonce = query.data?.startsWith(APPROVE_CALLBACK_PREFIX)
    ? query.data.slice(APPROVE_CALLBACK_PREFIX.length)
    : null;
  if (!query.id || !query.from?.id || !isLoginNonce(nonce)) return;

  let text = "Signed in. Go back to your browser.";
  try {
    await approveLoginNonce(nonce, {
      telegramId: String(query.from.id),
      firstName: query.from.first_name || "User",
      ...(query.from.last_name ? { lastName: query.from.last_name } : {}),
      ...(query.from.username ? { username: query.from.username } : {}),
    });
  } catch (error) {
    console.error("[telegram-webhook] approve failed:", error);
    text = isConvexPlanLimitError(error)
      ? "The gallery database is paused because Convex reached its free plan limit. Upgrade Convex, then try again."
      : "Could not approve this sign-in. Click Log in again in the browser.";
  }

  await callTelegram(botToken, "answerCallbackQuery", { callback_query_id: query.id, text });
  if (query.message?.chat?.id && query.message.message_id) {
    await callTelegram(botToken, "editMessageText", {
      chat_id: query.message.chat.id,
      message_id: query.message.message_id,
      text,
    });
  }
}

export async function POST(request: NextRequest) {
  // Validate secret token header. Fail closed: an unconfigured secret means
  // the webhook is off, not open to forged updates.
  const secret = getWebhookSecret();
  if (!secret) {
    return NextResponse.json(
      { error: "Webhook secret is not configured." },
      { status: 403 },
    );
  }
  const headerSecret = request.headers.get("x-telegram-bot-api-secret-token");
  if (headerSecret !== secret) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const botToken = getBotToken();
  if (!botToken) {
    console.error("[telegram-webhook] No bot token configured");
    return NextResponse.json({ ok: true });
  }

  let update: Record<string, unknown>;
  try {
    update = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  // Handle /start and /login commands
  const message = update.message as
    | {
        chat?: { id?: number };
        from?: {
          id?: number;
          first_name?: string;
          last_name?: string;
          username?: string;
        };
        text?: string;
      }
    | undefined;

  const callbackQuery = update.callback_query as CallbackQuery | undefined;
  if (callbackQuery) {
    await handleApproveCallback(callbackQuery, botToken);
    return NextResponse.json({ ok: true });
  }

  if (message?.chat?.id && message?.from?.id && typeof message.text === "string") {
    const startParam = /^\/start\s+(\S+)$/.exec(message.text.trim())?.[1] ?? "";
    const nonce = startParam.startsWith(LOGIN_START_PREFIX)
      ? startParam.slice(LOGIN_START_PREFIX.length)
      : null;
    if (isLoginNonce(nonce)) {
      await sendApproveButton(nonce, message.chat.id, botToken);
      return NextResponse.json({ ok: true });
    }

    const text = message.text.trim().toLowerCase();
    if (
      text === "/start" ||
      text.startsWith("/start ") ||
      text === "/login"
    ) {
      const user: TelegramUser = {
        id: message.from.id,
        first_name: message.from.first_name || "User",
        ...(message.from.last_name ? { last_name: message.from.last_name } : {}),
        ...(message.from.username ? { username: message.from.username } : {}),
      };
      await sendLoginButton(user, message.chat.id, botToken);
    }
  }

  // Telegram expects 200 OK for all webhook updates
  return NextResponse.json({ ok: true });
}
