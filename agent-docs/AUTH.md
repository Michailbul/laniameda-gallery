# Auth — laniameda.gallery

Last updated: 2026-10-08

## Current model

- Human login uses Telegram; agents use scoped bearer tokens or hosted MCP OAuth.
- The main address, `https://gallery.laniameda.com/`, renders Telegram login
  when signed out and the private gallery when signed in. It does not redirect
  signed-out owners to the public profile.
- Public selected-work pages have a visible **My gallery** link back to `/`.
- Telegram opens in a separate tab/app; returning to a signed-out login tab
  refreshes its session so the newly authenticated gallery opens there too.
- Next.js owns the session via an HttpOnly `tg_session` cookie.
- Convex user rows are resolved or created on the server from the Telegram session.
- Private gallery access goes through Next API routes, not direct client-side Convex calls.

## Runtime flow

1. **Log in with Telegram** calls `POST /api/auth/telegram/start`, which keeps a
   one-time code in the httpOnly `tg_login_nonce` cookie (10 min, path
   `/api/auth/telegram`) and opens `t.me/<bot>?start=login_<code>`. The bot
   answers with an **Approve sign-in** button; its tap (`callback_query`)
   stores the approval in Convex `telegramLoginRequests` (hashed code, 10 min,
   one use), and the waiting tab's `POST /api/auth/telegram/poll` redeems it
   and gets its own `tg_session`. Telegram opens links in the computer's
   default browser, so before this (5 Dec 2026) a sign-in landed there and the
   tab that asked, in Comet or another Chrome profile, kept asking for login.
   The webhook must list `callback_query` in `allowed_updates`.
   A plain `/start` or `/login` still gets the signed **Open Gallery** link,
   which returns to `/api/auth/telegram?returnTo=/` with the Telegram payload.
2. The server verifies the Telegram payload hash with `TELEGRAM_LOGIN_BOT_TOKEN`.
3. On success, the server writes the signed session cookie and redirects back to the requested page.
4. The client calls `GET /api/auth/me`.
5. `/api/auth/me` resolves or creates the matching Convex `users` row and returns the app user.
6. Protected routes derive ownerUserId from the session/token and sign a
   short-lived RS256 actor token for Convex customJwt. Convex rejects unsigned or
   mismatched ownership; the legacy owner-argument bridge is disabled.

## Visibility rules

- Guests can browse public gallery content.
- Signed-in users can browse their own gallery and perform protected actions.
- Protected actions include ingest, delete, folder assignment, canvas position sync, and private semantic search.

## Required env vars

```bash
NEXT_PUBLIC_CONVEX_URL=...
CONVEX_AUTH_PRIVATE_KEY=...           # server/local-admin signing key, never public
CONVEX_URL=...
SESSION_SECRET=...                    # 32+ chars
TELEGRAM_LOGIN_BOT_TOKEN=...
NEXT_PUBLIC_TELEGRAM_BOT_USERNAME=...
```

Convex-only runtime:

```bash
TELEGRAM_NOTIFY_BOT_TOKEN=...         # "saved" notifications
CONVEX_AUTH_JWKS=...                  # public verification keys
LEGACY_OWNER_ARG_AUTH=false
```

Agent clients:

```bash
LANIAMEDA_GALLERY_AGENT_TOKEN=...    # owner-issued scoped token
LANIAMEDA_GALLERY_API_URL=https://gallery.laniameda.com
```

Direct local/admin compatibility scripts additionally need the repository owner
env and signing key. Those credentials are not a cloud multi-user agent contract.

## Local dev bypass

Use the built-in bypass when you do not want to rotate BotFather domains for temporary tunnels:

```bash
NEXT_PUBLIC_DEV_AUTH_BYPASS_ENABLED=true
DEV_AUTH_BYPASS_ENABLED=true
DEV_AUTH_TELEGRAM_ID=<your_telegram_id>
DEV_AUTH_FIRST_NAME=Michael
```

- This enables `POST /api/auth/dev-login`.
- It is blocked in production.
- It is blocked for non-local hosts unless `DEV_AUTH_BYPASS_ALLOW_NON_LOCAL=true`.

## Production checklist

- Set the production app domain in BotFather with `/setdomain`.
- Keep a single Telegram-approved production host and redirect other Vercel aliases to it.
- Keep `SESSION_SECRET` at 32+ chars.
- Use HTTPS so the auth cookie stays secure.
- Keep `NEXT_PUBLIC_TELEGRAM_REQUEST_ACCESS` unset unless the login bot must DM the user.
- Keep `TELEGRAM_LOGIN_BOT_TOKEN` and `TELEGRAM_NOTIFY_BOT_TOKEN` server-only.

Optional host config:

```bash
APP_CANONICAL_HOST=gallery.laniameda.com
```

- Use this when production can be reached from multiple Vercel aliases. Telegram auth is origin-bound, so unregistered aliases should 308-redirect to the canonical host before rendering the widget.
- The domain registered in BotFather (`/setdomain`) must match this host exactly. A bot accepts only one login domain, so changing the canonical host means changing both together — the old host keeps serving via the 308 in `proxy.ts`, but login only works on the canonical one.

## Key files

| File | Purpose |
|---|---|
| `lib/telegram-auth.ts` | Telegram payload verification and session cookie helpers |
| `lib/server/app-user.ts` | Resolve current session to Convex `users` row |
| `components/TelegramAuthProvider.tsx` | Client auth state sourced from `/api/auth/me` |
| `app/api/auth/telegram/route.ts` | Telegram login callback |
| `app/api/auth/me/route.ts` | Current authenticated app user |
| `app/api/auth/logout/route.ts` | Session teardown |
| `convex/users.ts` | Convex user lookup and creation |

## Hosted MCP OAuth

Authorization codes are short-lived/single-use and bound to the client, redirect
URI and PKCE verifier. Token exchange must provide the original redirect URI;
unknown scopes reject with invalid_scope. Codes are consumed atomically when
the scoped agent token is minted. Raw credentials/codes never enter metadata
exports. Owner-only instruction resources use the same authenticated owner/scopes.
