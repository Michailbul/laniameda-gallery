# Environment Matrix

Updated 16 December 2026

This is the canonical env map for running `laniameda.gallery` locally and in production.

## 1) Local dev (`.env.local`)

Required to boot app:

```bash
NEXT_PUBLIC_CONVEX_URL=https://perfect-buffalo-375.convex.cloud
CONVEX_URL=https://perfect-buffalo-375.convex.cloud
CONVEX_AUTH_PRIVATE_KEY=... # server/local-admin only
SESSION_SECRET=... # min 32 chars
```

Recommended for local daily workflow (no Telegram widget domain dependency):

```bash
NEXT_PUBLIC_DEV_AUTH_BYPASS_ENABLED=true
DEV_AUTH_BYPASS_ENABLED=true
DEV_AUTH_TELEGRAM_ID=<your_telegram_id>
DEV_AUTH_FIRST_NAME=<your_first_name>
NEXT_PUBLIC_DEV_OWNER_USER_ID=<your_telegram_id>
```

Required for curation controls in dev:

```bash
CURATION_ADMIN_SECRET=<any_secret_string>
CURATION_ADMIN_USER_IDS=<your_telegram_id>,telegram:<your_telegram_id>
NEXT_PUBLIC_CURATION_ADMIN_USER_IDS=<your_telegram_id>,telegram:<your_telegram_id>
AGENT_TOKEN_ISSUER_SECRET=<same_secret_in_next_and_convex>
```

Optional local simulator:

```bash
DEV_TELEGRAM_SIM_ENABLED=true
DEV_TELEGRAM_SIM_AUTH_BYPASS=true
DEV_TELEGRAM_SIM_ALLOW_NON_LOCAL=false
```

## 2) Vercel project env (Production)

Set these in Vercel for the Next.js app:

```bash
NEXT_PUBLIC_CONVEX_URL=https://perfect-buffalo-375.convex.cloud
CONVEX_URL=https://perfect-buffalo-375.convex.cloud
CONVEX_AUTH_PRIVATE_KEY=... # server/local-admin only
SESSION_SECRET=... # min 32 chars
TELEGRAM_LOGIN_BOT_TOKEN=...
NEXT_PUBLIC_TELEGRAM_BOT_USERNAME=...
AGENT_TOKEN_ISSUER_SECRET=<same_secret_in_next_and_convex>
CURATION_ADMIN_SECRET=...
CURATION_ADMIN_USER_IDS=<your_telegram_id>,telegram:<your_telegram_id>
NEXT_PUBLIC_CURATION_ADMIN_USER_IDS=<your_telegram_id>,telegram:<your_telegram_id>
AI_GATEWAY_API_KEY=... # required for /api/ai/* features
AI_RUNTIME_DEFAULT=ai_sdk
AI_TEXT_MODEL=anthropic/claude-sonnet-4.5
AI_IMAGE_MODEL_NANO_BANANA=google/gemini-3-pro-image
AI_IMAGE_MODEL_NANO_BANANA_FAST=google/gemini-2.5-flash-image
```

Production hardening:

```bash
NEXT_PUBLIC_DEV_AUTH_BYPASS_ENABLED=false
DEV_AUTH_BYPASS_ENABLED=false
DEV_TELEGRAM_SIM_ENABLED=false
DEV_TELEGRAM_SIM_AUTH_BYPASS=false
DEV_TELEGRAM_SIM_ALLOW_NON_LOCAL=false
APP_ENV_PROFILE=prod-telegram
```

## 3) Convex deployment env (Production)

Set these in Convex dashboard env vars:

```bash
TELEGRAM_NOTIFY_BOT_TOKEN=... # needed by convex/notifications.ts
AGENT_TOKEN_ISSUER_SECRET=... # must match the Next.js app env
CURATION_ADMIN_SECRET=...
CURATION_ADMIN_USER_IDS=<your_telegram_id>,telegram:<your_telegram_id>
KB_OWNER_USER_ID=<your_telegram_id>
```

Notes:
- `convex/notifications.ts` sends Telegram "Saved" notifications after ingest.
- `convex/newspaper.ts` compiles the morning newspaper for `KB_OWNER_USER_ID` (or the comma-separated `NEWSPAPER_OWNER_USER_IDS`, optional) at 05:30 UTC and sends "Morning newspaper <date>: N done, M need you — <link>" through the same `TELEGRAM_NOTIFY_BOT_TOKEN`. Without the token it logs one line and skips the message; without an owner it compiles nothing.
- Curation authorization in `convex/assets.ts` depends on Convex-side `CURATION_ADMIN_*` vars.

### Decision models and indexing

These settings belong on the Convex deployment. Changing a local Next.js
environment file alone cannot change a running cloud action.

- `GEMINI_API_KEY_AIPRO` supplies Decision 2, agent descriptions and
  embeddings. `GEMINI_DECISIONS_ENABLED=false` disables the Gemini decision
  calls independently of descriptions and embeddings.
- `TAG_CLASSIFY_ENABLED=true` enables the Decision 2 tagger for new media.
  The independent description and embedding switches are
  `AGENT_DESCRIPTIONS_ENABLED` and `SEMANTIC_EMBEDDINGS_ENABLED`.
- `SHELF_CLASSIFY_ENABLED=true` and `TYPESAFE_API_KEY` enable Jev shelf
  filing. The key also supplies the search fallback independently of filing.
- `OPENAI_API_KEY` enables Luna for interactive exclusion phrases. Agent
  relevance checks use Decision 2 first. See [the evaluation](SEARCH_EVAL.md).

## 4) Agent MCP env

Preferred production agent path:

```bash
LANIAMEDA_GALLERY_API_URL=https://<your-app-host>
LANIAMEDA_GALLERY_AGENT_TOKEN=lgat_...
```

Clients of the hosted MCP (`/api/mcp`) that cannot do OAuth (cloud sessions, Codex,
`.mcp.json`, `skills/laniameda-gallery/scripts/gallery.mjs`) need only
`LANIAMEDA_GALLERY_AGENT_TOKEN`; the API URL defaults to production.

The hosted MCP itself needs no extra server env. Optional:

```bash
MCP_ALLOWED_USER_IDS=<configured_owner_id>   # who may approve; defaults to KB_OWNER_USER_ID
MCP_OAUTH_SECRET=...             # signs OAuth clients/codes; defaults to SESSION_SECRET
```

Important:
- Users create agent tokens while logged in through `/api/agent/tokens`.
- The MCP server runs with `bun run mcp:gallery` and calls `/api/agent/*`.
- Agents must not receive `CONVEX_URL` or `KB_OWNER_USER_ID` for production multi-user access.
- The single skills/laniameda-gallery package includes local/admin compatibility
  scripts; retired separate ingest/query directories are absent.
- Convex requires CONVEX_AUTH_JWKS; LEGACY_OWNER_ARG_AUTH is false. Detailed world
  and maintenance policies live as private agentInstructions data, not public Git.

## 5) Telegram integration boundaries

- Web login widget domain allowlist is configured in BotFather via `/setdomain`.
- Ingestion is expected via OpenClaw skill -> Convex ingest action.
- This app does not expose a Telegram ingestion webhook route.
- Use separate bots/tokens:
  - Login bot: `TELEGRAM_LOGIN_BOT_TOKEN` + `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME`
  - Notification bot: `TELEGRAM_NOTIFY_BOT_TOKEN` (Convex env)
- Legacy fallback during migration: `TELEGRAM_BOT_TOKEN` is still accepted by code for both paths, but should be phased out.

## 6) Smoke tests after env setup

1. Login test:
   - Open production URL.
   - Verify Telegram login succeeds (no `Bot domain invalid`).
2. Ingest test:
   - Send one prompt/image through OpenClaw.
   - Verify item appears in gallery.
   - Verify Telegram "✅ Saved" message arrives.
3. Curation test:
   - As admin, mark item public + featured.
   - Verify item appears in `Public` scope.
4. Security test:
   - Non-admin account cannot call curation route.
