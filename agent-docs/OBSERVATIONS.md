# Observations

Last updated: 2026-11-11

Technical notes and lessons learned. Update this when you hit a quirk.

---

## Convex

- Read bandwidth, not calls, is the Convex bill (16 Nov 2026: 137 GiB of
  database I/O and 96 GiB of action egress in a month, against 50 + 50
  included). A reactive query pays its whole read again every time anything it
  read changes, so a card list that reads full rows it does not show is paid
  per agent write. Stream with `for await` and break when a card is full
  instead of `.collect()`; read stored counts (`folders.memberCount`,
  `publicMemberCount`) instead of link rows; give a small flagged subset its
  own index (`by_isPublic_isFeatured_createdAt`). Tests can measure reads:
  `harness.db.reads` in `tests/helpers/mock-convex-context.ts`.
- Convex's query cache keys on the identity's subject, issuer and custom
  claims, not on `iat`/`jti`, so a freshly minted actor token per request still
  gets cache hits. Cache hits cost a function call but no database bandwidth.
- `semanticIndex:reindexAsset` downloads the original image for the pixel lane.
  Pass `textEdit: true` from any writer that leaves the picture alone (see
  `textEditDefersPixel` in `convex/semanticStorage.ts`).

- Local owner testing needs `CONVEX_AUTH_PRIVATE_KEY` (15 Nov 2026). It is a
  Vercel *sensitive* variable, so `vercel env pull` writes it empty and a
  local dev server can neither mint the owner's nor a reviewer's Convex token
  (the review page shows the sign-in card). Previews carry only the Convex
  URLs, and a production-env deployment on `*.vercel.app` redirects to the
  canonical host (proxy.ts). Without the key on the machine, review-page
  changes are exercised live after merge, writes on `cassandra-test` only.
- The R2 public bucket answers CORS only for `http://localhost:3317`; the
  review's addresses (gallery.laniameda.com, mishabuloichyk.com) get no
  `Access-Control-Allow-Origin`, so a canvas cannot read its images. The
  review page reads thumbnails through `api/download?thumb=<key>`.

- Convex CLI too old to push (15 Nov 2026): the repo pins `convex@1.37.0`,
  and `bun scripts/convex-dev.ts --once` now fails with "Unexpected Error …
  childComponents … args … Required" (the backend's analysis answer changed
  shape). The functions are fine. Push with a current CLI and the same
  sanitized env, codegen off so the committed `convex/_generated` stays:
  spawn `bunx convex@1.50.0 dev --once --codegen disable --env-file <file>`
  with `buildSanitizedConvexEnv` (as `scripts/convex-dev.ts` does). Upgrading
  the `convex` dependency removes the need.
- Slow home network (29 Dec 2026): Node gives each address 250 ms to connect,
  then fails with an ETIMEDOUT AggregateError. Locally that shows as
  `/api/auth/me` 500, `/_next/image` 500 or "Failed to fetch <font> from Google
  Fonts" in a build, while curl works. Run with
  `NODE_OPTIONS=--network-family-autoselection-attempt-timeout=6000`.
- Provider secrets (3 Nov 2026): `providerCredentials.sealed` is opened only in
  "use node" code (`convex/providerVault.ts`). The seal key derives from
  PROVIDER_KEYS_SECRET, falling back to AGENT_TOKEN_ISSUER_SECRET; rotating
  either makes saved keys unreadable (the runner then falls back to the env
  key, and Magnific needs reconnecting). Magnific's Keycloak accepts dynamic
  client registration and client-ID metadata documents; the gallery's public
  client id is in `lib/magnific-mcp.ts`. `folders_list` answers in an indented
  text list, not JSON. A fal key is checked with a status call on a made-up
  request id (404 good, 401 bad); fal's billing API needs an admin key.

- **Rebase onto origin/main right before every Convex push (2 Nov 2026).** The
  cloud deployment takes whatever the branch has. A push from a branch cut
  before #132/#133 deleted the Jev classifier's functions and indexes for 75
  seconds and killed its running backfill chain (resumed by hand from the
  failed call's cursor in `_scheduled_functions`). `git fetch && git rebase
  origin/main` first; read the "Deleted" lines of the push output.

- Adding new Convex tables/functions requires `bunx convex codegen` — otherwise `convex/_generated/*` drifts and breaks references.
- Plain `convex codegen` (with or without `--typecheck disable`) loads the
  selected deployment's credentials and starts a push to analyse the bundle,
  so with the live `.env.local` it talks to production. `--system-udfs` stays
  local but writes the system template, which drops the `components` (r2)
  declaration from `api.d.ts`/`api.js`. For a new module, adding its two lines
  to `convex/_generated/api.d.ts` by hand matches what codegen lists.
- Queries and mutations must NOT call external APIs; always use actions for that.
- Scheduled functions carry no signed actor, so they cannot call the owner
  wrappers (`ownerMutation`, `signedOwnerMutation`). Convex holds only the
  public JWKS, not the signing key. Share the definition object instead and
  register an internal twin (`assets:createAssetInternal`,
  `prompts:createPromptInternal`, `assets:addAssetFoldersInternal`), as the
  in-place edit runner does to file its results.
- A `"use node"` action that schedules or calls its own module through
  `internal.<module>` needs explicit handler return types (`Promise<null>`),
  or the generated `api` type turns circular and every route's Convex
  results degrade to `{}`.
- Convex fails a query past 4,096 reads ("Too many reads in a single function
  execution"): each newly read document (`db.get`) and each index range counts
  once, however many rows the range returns. Per-link `db.get` fan-outs and
  per-piece hydration (membership links + prompt) are what hit it, not range
  size. One-shot reads that can grow with a world or the vault must budget
  their reads (see `createReadBudget` in `convex/assets.ts`) or paginate.
- Card thumbnails come from one encoder, `encodeCardThumbnail` in `convex/thumbnails.ts`: sharp, WebP q78, fit inside 1440×960, never upscaled. `convex.json` lists sharp under `node.externalPackages`, so Convex installs the right platform binary on the server rather than bundling the Mac one. Jimp stays only as a JPEG fallback if sharp fails to load. The contract (box, WebP, when a thumb is sharp enough for a tile) lives in `lib/card-thumbnail.ts` and is shared by the grid and the backfill.
- Every server-side R2 write (`storeBlobToR2`) sets `Cache-Control: public, max-age=31536000, immutable`. Keys are fresh UUIDs and the R2 component refuses to store over an existing key, so this is safe. Objects uploaded straight from the browser via presigned PUT carry no Cache-Control.
- New image assets and generated thumbnails are stored in R2 (`r2Key` + `thumbR2Key`) with Convex `_storage` kept only as a fallback for legacy rows or temporary thumbnail uploads.
- `R2_PUBLIC_BASE_URL` is required for R2-backed assets to hydrate to public CDN URLs; without it, URL resolution intentionally falls back to legacy Convex storage or `sourceUrl`.
- Pillars are retired product taxonomy. Legacy columns remain compatible, but
  agents organize through collections and tags; Skills have a dedicated token contract.
- User tag customization lives in `userTags`, which points to canonical `tags` rows. Do not make the existing `tags` table owner-scoped without first removing global `by_normalized` uniqueness assumptions.
- `bunx convex dev` requires external network access (Convex hits Sentry ingest endpoint); run from a networked machine.
- Tightening Convex enum validators against live tables can block deploys if older rows still carry legacy literal values; migrate the data first or keep the validator backward-compatible until cleanup lands.
- For dynamic App Router API routes, use `params: Promise<{ ... }>` and `await params` to stay aligned with this repo's Next.js setup.
- Folders are owner-scoped in backend APIs; always pass `ownerUserId` to `folders.listFolders` and validate folder ownership before writing `folderId` to assets/prompts.
- Child collection cards should be read with `folders.listChildCollectionEntries`, which uses the `folders.by_parent` index and returns count + preview data without loading every collection in the vault.

- Database I/O counts whole documents, reads and writes: a patch rewrites the
  row, and any read of a legacy `semanticDocuments` row costs ~56 KB (two
  3,072-float vectors). Compare before patching, keep vectors in their own
  rows (split storage), and budget migrations/audits by rows × size before
  running them: one pass over semanticDocuments is ~357 MB, a third of the
  Free plan's month. Per-function figures: `DATABASE_IO.md`.
- Bun's `toMatchObject` with asymmetric matchers (`expect.any(String)`) can
  write the matcher objects into the received object. Never pass a mock
  database's stored row to it; assert field types instead.
- The mock Convex context orders every index read by `normalizedName` or
  creation time. A test that depends on a real index order (positions,
  updatedAt) declares it: `createMockConvexMutationCtx({ indexOrder:
  { "moodboardItems.by_moodboard_position": ["moodboardId", "position"] } })`.
  `withSearchIndex` matches any query term as a substring.

- Never store vectors of two kinds in one vector index (11 Nov 2026). Videos
  kept a text vector in the pixel lane; text scores ~0.5–0.8 against a text
  query, pictures ~0.3–0.45, so a few hundred of them took all 256 hits and
  hid every picture. `semanticSearch:inspectLanes` shows what a lane returns.
- A Convex vector index can keep serving vectors after the field is removed
  from the row, and even after the row is deleted (seen 11 Nov 2026 on rows
  older than about three weeks; newer rows left at once). Hits then resolve
  to rows without the vector, or to nothing. A rename of the index in
  `schema.ts` for one push rebuilds it from the current rows (15,600 rows of
  3,072 values took 1.4 minutes; search stayed up).
- A Convex push replaces every function with the pushing branch's. Two
  sessions pushing from different branches undo each other (11 Nov 2026: a
  push from another branch removed the search functions and renamed the index
  back). Merge to main quickly, and merge origin/main before every push.
- Lane blending is tuned on real queries, not on synthetic scores: dump lanes
  with `inspectLanes`, judge contact sheets by eye. Position-based fusion
  (RRF) buried a lone strong match under pieces that were mediocre in both
  lanes, and gave a noise lane half of every page.

- Similarity for grouping comes from `assetHashes` (dHash), not embeddings:
  with legacy semantic storage every vector read costs a ~56 KB row. Hash rows
  are ~100 bytes; the grid loads all of an owner's hashes in one query.

- Owner-only decisions (6 Nov 2026): Convex passes custom JWT claims through
  `ctx.auth.getUserIdentity()` for the customJwt provider. The browser token
  from `/api/auth/convex-token` carries `via: "session"`; agent, extension and
  script tokens do not. `ownerSessionMutation` (convex/actor.ts) checks it.
  Verified on a local backend. A token minted by hand with the private key and
  `via` can still pass: the key itself is the trust boundary.
- An isolated local backend for UI checks: a gitignored `.env.local` without
  CONVEX_DEPLOYMENT, `bun run convex:dev` (anonymous local deployment), a
  throwaway keypair from `scripts/generate-convex-auth-keys.ts` (private key in
  `.env.local`, JWKS set with `CONVEX_DEPLOYMENT=anonymous:<name> bunx convex
  env set`), `DEV_AUTH_BYPASS_ENABLED=true` with a fixture `DEV_AUTH_TELEGRAM_ID`.
  `R2_PUBLIC_BASE_URL=https://picsum.photos` with keys like `id/1040/1080/1350`
  gives fixture outputs real pictures.

## Gallery / UI

- Owner-only frame code goes in `components/frame-composer/owner-kit.ts`
  (the note box, the like key's press logic, the on-frame confirmation and
  their CSS): `asset-review-controls.tsx` and `world-owner.tsx` are in every
  visitor's first load, so anything imported there statically is paid by the
  public pages. Measured 11 Nov 2026 with a production build and
  `performance` byte counts per route.
- A new import can move modules into a shared chunk: importing one constant
  from `lib/asset-hotkeys` into the styles page split `review-promote` out of
  the home page's chunk (+1.7 KB and one more request on `/`). Compare the
  per-file script list of `/` before and after, not only the total.
- A Convex function the page cannot live without must not be read with
  `useQuery` when it is new: until the backend push lands (or after a push
  from an older branch) the read throws and takes the page down. Support
  reads go through `useQueries`, which hands back the Error
  (`lib/use-frame-marks.ts`).
- `/api/auth/dev-login` answers 403 on a production build. To measure a
  signed-in production build locally, sign in on the dev server (same
  SESSION_SECRET) and reuse its `tg_session` cookie: cookies on localhost are
  shared across ports. In `next dev` with the bypass on, a fresh browser
  context signs itself in, so "signed out" checks need the production build.

- A grid item defaults to `min-width: auto`: a horizontal snap strip inside a
  one-column grid widened the whole phone page to 961px. Use
  `grid-cols-[minmax(0,1fr)]` (or `min-w-0` on the item) and check
  `document.documentElement.scrollWidth` at 390px.
- `next dev` in a worktree under `.claude/worktrees/` missed a file edit made
  with `sed`; restart the dev server when served markup looks stale.

- Radix ScrollArea wraps its content in a `display: table; min-width: 100%`
  div, which grows to the widest row: `truncate` never applies and the list
  scrolls sideways under a trackpad. `components/ui/scroll-area.tsx` forces
  that wrapper to `block`.
- `.card-base::after` is the tile's ring overlay (`inset: 0`, z-index 35). Any
  rule that gives it content or a background covers the whole picture; put
  tile labels in a real element instead.
- `bun run typecheck` starts with `rm -rf .next`: running it while `next dev`
  serves the same checkout breaks the dev server (missing chunks, 500s).
  Restart dev after it, or check types with `bunx tsc --noEmit`.
- On the Intel iMac `bun install` leaves the nested sharp in
  `node_modules/sharp/node_modules/@img` without its libvips, so `bun run
  build` fails collecting /api/agent/ingest. A symlink to the top-level
  `@img/sharp-libvips-darwin-x64` fixes it locally; Vercel is unaffected.
- The world page's full-bleed hero poster never becomes an LCP candidate in
  Chrome (tested without its animation and smaller than the viewport); the
  mobile LCP is the top line's text, held by the root layout's render-blocking
  CSS. Measure the page with Lighthouse three times: a busy machine inflates
  simulated TBT by seconds.

- World page wall (6 Nov 2026): CSS columns leave a ragged bottom on every
  chunk, which reads as black holes above a full-screen insert. Pack in JS
  from known ratios and level each chunk (wall-layout.ts); the last two rows
  placed tallest-first plus a ±2 frame chunk end removed almost every filler
  on the real DEAR ANNETE wall. A chunk only closes once the frames after it
  are loaded, so a cut never moves under the reader.
- Scroll-driven animations (`animation-timeline: view()`, a named
  `view-timeline` on the hero) drive the hero push, the fade to black and the
  cuts' pull-back with no scroll listener; browsers without them show the
  frames still. The tagline is the mobile LCP element: a delayed fade
  (even from opacity 0.02) cost ~0.8 s of LCP on 6 Nov; it now paints at
  once and only moves.
- /w/<slug>/admin is not matched by proxy.ts's owner rewrite (only the bare
  /w/<slug> is). The page reads with `getServerConvexClient(ownerUserId)`;
  a refused or null read answers 404.

- Bulk asset deletion must run sequentially: cascades update shared tag usage,
  collection counts and pack membership, so parallel DELETE requests can exhaust
  Convex's conflict retries. Only retry a reported
  `OptimisticConcurrencyControlFailure`, with bounded backoff; network failures
  have an unknown commit outcome and must remain selected for manual retry.

- Skills are a complete query while gallery assets are cursor-paginated. A dated
  Skill insert must wait until the asset frontier passes its timestamp (strictly,
  since equal dates can span pages). Collection cursors use membership dates, so
  their Skills wait for exhaustion. Keep exposed entry order stable while pages
  append, and reset it when the view changes; sorting every mixed batch inserts
  late assets above already-read Skills. Prefetch at the data frontier separately
  from the locally mounted tile frontier.
- Gallery and pack video previews remain paused and scrub 24 sampled frames from
  horizontal pointer position after a 250 ms rest. Seeking is throttled to 10/s,
  coalesces to the latest target, and waits for any in-flight seek. Posters render
  without video requests by default; leaving, scrolling or hiding the page cancels
  preview work. Explicit lightbox/modal playback keeps its normal controls.

- Published world identity follows a root's slug, not whether it still has child folders. Compare the public world route, home world cards and featured-piece world labels after curation; preserving asset flags alone misses navigation regressions. Keep internal audit notes out of public world descriptions.

- A toolbar popup closes as soon as the browser loses focus, so local Finder/file-manager drag-and-drop must live in the extension's persistent Side Panel (`side_panel.default_path` + `openPanelOnActionClick`), not `action.default_popup`.
- Browser-reserved shortcuts such as `Command+L` cannot be claimed by an extension. Use a manifest `commands` binding such as `Command+Shift+L` and let users remap it from Chrome's extension shortcuts page if desired.
- Local extension files use a token-authenticated `/api/extension/upload` handshake for a signed browser-to-R2 PUT, then `/api/extension/save` receives only the R2 key, media metadata, content hash, and small preview. Keep large bytes out of Next.js/Convex action arguments.
- Folder/drop uploads may omit both collection and tags. When either an ingest-key retry or a content-hash twin is found, reuse the original asset and additively merge only the newly selected tags/collection; never create another asset or erase its prior organization.
- Piece type is a tag, not a folder. Legacy section-named destinations remain
  compatible, but agents must not create new Characters/Locations/Scenes folders.
  Exact animation tag selects Animation; the fallback Live action filter also
  includes photoreal rendered work.
- Legacy section-named child folders are recognized for compatibility; current
  piece-type navigation uses tags and owner-curated menuFilters.
- In an unfiltered parent collection view, assets assigned to a visible child collection are intentionally hidden from the flat tile stream and represented by the child stack card. Opening/filtering the child shows its members normally.
- Masonry layout uses CSS columns + aspect-ratio reservation to stabilize layout during image load.
- Midjourney codes (`88ji6bg`) are case-sensitive. Uppercase mono microcopy
  must not transform them: render a code inside a `text-transform: none` span.
- `MasonryGrid` mounts no tiles until it has measured its width; the server HTML shows the skeleton instead. Tiles laid out without a width would render as a full-width stack in server HTML, jump at hydration and fetch every image in it.
- Public pages hand their first screen to the client from the server (`app/misha.buloy/selected_work/first-screen.ts`) and hint its thumbnails with `preload()`. Next prefetches the sibling public pages, and their hints fire too, so Chrome logs "preloaded but not used" for them; that is expected and makes switching views instant.
- Modal preview uses progressive swap: thumbnail loads first, full-res swaps in when loaded.
- Folder filters are now scope-safe: treat `folderId` as `mine`-scope only and clear stale folder selections when switching to `public` or when folder IDs no longer exist.
- Midjourney's `/create` detail panel may not expose a stable `role="dialog"` or close-button signal. Extension save-widget suppression also checks visible detail-panel labels such as `Creation Actions` to avoid injecting save buttons across the dimmed background grid.
- Midjourney direct job routes (`/jobs/<id>?index=...`) render the same detail-view surface as Create and must also suppress background grid save widgets.
- Midjourney CDN media elements commonly render resized WebP/JPEG derivatives. Re-encoding those bytes as PNG changes the container but cannot restore the original pixels. On direct job pages, resolve `/jobs/<id>?index=<n>` to `https://cdn.midjourney.com/<id>/0_<n>.png`, require a valid PNG signature, and fail without saving if the original cannot be fetched.
- Sequential Midjourney curation must not hold the side-panel Add button for the network round trip. Snapshot the current job/index and selected settings at dispatch, release the control immediately, and surface eventual success/failure through the content-script toast so navigation can continue while the save runs.
- Original Midjourney PNGs can exceed Vercel's function request-body limit after base64 expansion. Fetch and signature-check them in the extension service worker, upload the Blob through the signed R2 handshake, and pass only the R2 key plus media metadata into `/api/extension/save`.
- Midjourney Create history is virtualized: rendered generation rows are absolutely positioned with inline `top`/`height` values, and only nearby rows exist in the DOM. Do not sort/reorder the feed; the extension's `Liked only` mode can only hide currently rendered unliked cards while preserving Midjourney's original spacing.
- "Saving doesn't work on Midjourney" (18 Nov 2026) was the side panel's "Pause on this site": `disabledHosts` in the extension's `chrome.storage.sync` held `midjourney.com`, which hides the viewer save widget and stops the "already saved" lookups while the moodboard dock (its own script, not gated by the pause) keeps working. Tell-tale in Vercel logs: `GET /api/extension/moodboards` during an MJ session but no `POST /api/extension/asset-status`. Read the setting from a copy of `<Chrome profile>/Sync Extension Settings/<extension id>/` (LevelDB; `strings` shows `disabledHosts`). Since 0.36.1 a paused Midjourney page shows a bottom-left "Gallery saving is paused here · Turn on" pill, and each install resumes Midjourney once.
- Extension z-order on midjourney.com: the moodboard dock and prompt packs keep themselves last in `<body>` so the grid cannot paint over them; the Midjourney queue panel (`.stg-q-root`) is the one element allowed after them. Anything new that "stays last" must insert itself before `body > .stg-q-root`. The bottom-right corner belongs to the Liked-only switch; the queue pill sits 62px up.
- Midjourney queue send: the Send button acts only on a trusted click (`event.isTrusted`) and presses Enter once; a send counts when Midjourney empties the bar within 5 s. Never add auto-advance that sends: inject is fine, send stays his click.
- Tailwind v4 scans the whole repo for class names and registers every scanned directory with webpack. A symlink inside one (`.claude/skills/laniameda-gallery`) makes `next dev --webpack` die on its first compile with `Cannot read properties of undefined (reading 'length')` in `WasmHash`, and the request hangs. `app/globals.css` keeps `.claude` and `skills` out with `@source not`; do the same for any new directory that holds symlinks.
- Tag filters and pill counts read the `assetTags` join rows, not `assets.tagIds`. Any mutation that adds a tag to an asset must insert the join row too (see `assets:addAssetTags`, `bookmarks:linkAssetsToBookmark`).
- `bun run build` may fail due to Turbopack font download issues (Nunito Sans) on restricted networks — run from a network-accessible machine.
- ESLint ignores `convex/_generated/**` — those are generated files; real lint signal comes from app code only.

## Auth

- Keep `/` as the gallery/login entry for both valid and missing/expired
  sessions. Redirecting a signed-out root visit to the public profile strands
  the owner and hides Telegram callback errors. Public previews use their own
  selected-work URLs; `/admin` remains a separate curation console/login.

- New `stories` and `galleryPresets` functions use `signedOwnerQuery` / `signedOwnerMutation`, which reject unsigned requests even if `LEGACY_OWNER_ARG_AUTH` is enabled for older functions. App and skill signing use key id `gallery-actor-20261006`; private key stays in ignored local and production environment configuration, public keys in Convex JWKS.
- Zod 4 `.partial()` retains nested defaults. Use the explicit no-default `storyPatchSchema` for partial updates so a body edit preserves kind, status, tags and source links.
- Sparse global tag filters must continue past a first batch of nonmatches even when no collections are hidden. Reuse the bounded older-owner scan; collection queries retain membership-index scoping.
- A later asset/collection deletion does not delete narrative text. `stories.getStoryLinkStatus` reports missing links; the editor lets the owner remove those links before saving, while prior revisions retain their source IDs.

- Current auth: Telegram login via `/api/auth/telegram`. No WorkOS, no third-party auth provider.
- Telegram auth now prefers `TELEGRAM_LOGIN_BOT_TOKEN` (with legacy fallback to `TELEGRAM_BOT_TOKEN` during migration).
- Telegram auth is origin-bound. `https://oauth.telegram.org/embed/<bot>?origin=...` should return the widget HTML for the canonical production host and `"Bot domain invalid"` for unregistered Vercel aliases; keep aliases redirected to a single approved host.
- Gallery is guest-visible; auth required only for protected actions (upload, save, edit).
- Local Claude/Codex agent access is token-scoped: logged-in users create agent tokens, MCP calls `/api/agent/*`, and the app derives `ownerUserId`. Do not deploy the current stdio MCP as a shared hosted process because it reads one local token from env. `KB_OWNER_USER_ID` is legacy/admin-only and must not be used for multi-user agents.
- For localhost work without tunnel domain churn, enable dev bypass (`NEXT_PUBLIC_DEV_AUTH_BYPASS_ENABLED=true` + `DEV_AUTH_BYPASS_ENABLED=true`) and use `/api/auth/dev-login` from the login card.

## Ingest

- Extension saves can send `collectionPillar` with root `folderIds`; `/api/extension/save` idempotently creates/reuses that nested child collection and attaches the asset to both root and child. Midjourney profile/personalization saves default to `inspirations`.
- Agent/MCP asset saves are collection-first: resolve requested names with `list_collections` and pass `folderIds` for multi-collection create/update. Do not translate "my gallery" into a legacy pillar such as `creators`.
- Ingest idempotency key (`ingestKey`) prevents duplicate records on retries — always pass a stable key when ingesting programmatically.
- `ingestKey` is not a patch key. Use `ingest:updateFromApi` or `ingest:deleteFromApi` for record changes after creation.
- Prefer available hosted Gallery MCP; local stdio uses the same token API.
  Direct local/admin scripts require signed Convex owner auth, not just owner args.
- Local MCP intentionally exposes one visual save/read path: `save_asset` + `list_assets`/`search_gallery`. UI/design references are assets classified by tags, not separate MCP tools.
- Agent customization should use MCP tools backed by `/api/agent/customize`; token auth derives the user for pillars, tags, and folders.
- Canonical public skill source is skills/laniameda-gallery. Local agent views
  are symlinked; packaged plugins are versioned release snapshots. Private worlds
  and maintenance content are owner agentInstructions data, fetched through the
  skill resource contract. Old ingest/query skill directories were merged/removed.
- Telegram ingest confirmations are sent by Convex using `TELEGRAM_NOTIFY_BOT_TOKEN` (legacy fallback `TELEGRAM_BOT_TOKEN`).
- The Next.js Telegram webhook route has been removed; ingest is OpenClaw -> Convex action.
- Prompt-only saves are explicit-only: use `allowPromptOnly=true` when intentionally storing text without media or design inspirations. Selected URLs alone do not count as persisted gallery records.
- Prompt-only persistence is now explicit: maintained ingest paths must set `allowPromptOnly=true` to keep text without a linked asset or design inspiration, and local/legacy ingest code should roll back newly created prompts on downstream asset failures.
- Pack sync now lives in the asset/prompt mutation layer, not just ingest orchestration. Shared-prompt multi-image records auto-normalize into `assetPacks`, and older rows can be backfilled with `assetPacks:consolidateOwnerPromptPacks`.

## YouTube frame previews

- Public seek-storyboard metadata is cached for one hour; auth cookies, owner research and saved-video membership are checked outside that cache. API responses are private/no-store. Only saved IDs and HTTPS i.ytimg.com sprite URLs are accepted.
- Timed storyboard levels use `M$M` sheet names. The final sheet can have fewer rows than its maximum grid; cropping must use its actual remaining row count. Saved hq1/2/3 stills have no guaranteed quarter/mid/end timestamps. Restricted sources or upstream network blocks fall back honestly.

## Dev workflow

- Test suite (5 Nov 2026): bun's `mock.module` is process-wide, not per file. A
  route test that mocks `@/lib/server/convex` or `@/lib/server/agent-auth`
  changes every test file that runs after it. Mock the seam your route uses and
  spread the real module (`...await import(...)`) when mocking only part of it.
  On a fresh `bun install` of an Intel Mac, `sharp` can fail to find
  `libvips-cpp.8.18.3.dylib`; symlink
  `node_modules/@img/sharp-libvips-darwin-x64` into
  `node_modules/sharp/node_modules/@img/` to run the thumbnail tests locally.
  `next build` needs `NEXT_PUBLIC_CONVEX_URL` in the shell.

- Worktree automation copies `.env.example` and runs `bun install` automatically via `scripts/worktree-create.sh`.
- Clearing `.next` before type checks avoids stale route validator files breaking `tsc`.
- Quality gates (`bun run lint` + `bun test`) are the reliable baseline; run before every commit.
- Local `vercel --prod` deploys can upload the root `.env` into the build context unless `.vercelignore` excludes it; keep `.env*` and `convex/.env*` out of Vercel uploads so builds use project-configured envs instead of local secrets.

## Agent contract audit corrections (7 October 2026)

- LEGACY_OWNER_ARG_AUTH is disabled; unsigned owner arguments cannot authorize
  private gallery reads. Native text/presets/instruction resources always require
  signed auth. OAuth codes are single-use; unknown scopes and wrong redirects reject.
- Complete unfiltered inventories come from the cached export (gallery.mjs
  all_assets, /api/agent/inventory); filtered or live ones page list_assets_page
  through isDone. list_assets is capped.
- create_skill supports markdown-only reusable recipes and optional real step media.
  Collections group ordinary assets; do not promote every prompt variation to a Skill.
- set_video_poster changes only the thumbnail. An asset update with image media
  replaces a video, so it is never a poster-only recipe.
- Prevalidated folder IDs can still race with deletion. Partial results carry
  persisted IDs/failedStep: repair that existing ID rather than create duplicates.
- No mandatory passes-filters qualification/evidence gate. Keep source facts and
  observed statistics separate from interpretations. Automatic YouTube frames are
  approximate source stills, not exact timestamps or evidence of the opening.
- Current human direction and fetched private world policy supersede old global
  maps/historical memory. Never publish private anchor IDs in a public plugin/repo.
- Review page read limit (7 Dec 2026): Convex caps a function at 4096 read
  calls (each db.get and each indexed query counts once, however many rows it
  returns). The CASSANDRA draft v0.4 reached 2048 frames; one asset read plus
  one archive lookup per frame broke the owner's page ("Application error",
  digest 2254774596). `archivedLookup` (convex/assetArchiveCore.ts) reads the
  owner's archive in one scan; the page now costs about one read per frame.
  A round past ~3500 frames needs a paginated items query.
