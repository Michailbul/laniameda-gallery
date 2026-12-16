# Query: browse, search, fetch, download


The read path for `laniameda.gallery`. For how to search for Michael's taste (tags, piece types, medium, liked and starred), start with the query recipes in `SKILL.md`.

It covers two read surfaces:

- asset-centric reads: browse assets, semantic search, fetch one asset, download media
- pack reads: fetch a saved asset pack and its member assets from a copied gallery ID

Counterpart to `references/ingest.md` (which writes).

## Runtime env

Prefer the available hosted Gallery MCP. A local stdio client uses:

- `LANIAMEDA_GALLERY_API_URL`
- `LANIAMEDA_GALLERY_AGENT_TOKEN`

When MCP tools are available, use:

- `list_assets`, `search_gallery`, `get_gallery_item`
- `list_tags`, `list_collections` for the authenticated user's taxonomy

Collections are owner-scoped groupings (the `folders` table; "collection" is the product-facing name). Filter `list_assets` / `search_gallery` to one by passing its `folderId` (`scope: "mine"` only), or to a whole world with `world`.

## Read sizes and knobs

Every MCP result is read by a language model, so the list tools return
projections and are bounded. Reach for the filter before the list.

| Tool | Default / max | Row | Narrow with |
|---|---|---|---|
| `list_collections` | whole tree (~220 rows) unless filtered | `_id` (the bare folderId), name, parentFolderId, group, sortOrder, kind, worldKey, isWorld, memberCount, description excerpt, slug, hidden, url; result has `count`, `total` | `world`, `parentFolderId`, `rootsOnly`, `kind`, `search` |
| `list_tags` | 100 / 500 per page, `cursor` until `isDone`; most used first | slim: name, label (when it differs), category, description, usageCount, customized, archived; `fields: "full"` for ids, colour, sort order, times | `search`, `category`, `minUsage`, `includeArchived` |
| `list_stories` | 200 / 500; `truncated` + `next.updatedBefore` | record without searchText, owner, creation time; `excerpt` (300 chars) + `bodyChars`; `includeBody: true` for the text | `world` / `folderId`, `kind`, `status`, `search`, `updatedBefore` |
| `search_gallery`, `find_similar` | 24 / 96 (hybrid: blended lanes, see below) | asset projection: ids, kind, size, url, thumbUrl, description, agentDescription, tagNames, folderIds, modelName, flags, `promptText` cut to 300 chars (`promptTruncated`, `promptChars`), score, visualScore, textScore | tags, pieceType, medium, liked, starred, folderId, `world` |
| `list_assets`, `preview_assets` | bounded (24 / 48 for previews) | the same asset projection | the same filters plus `search` |
| `list_assets_page` | 100 / 200 per page, `cursor` until `isDone` | full rows (inventory use) | the same filters |
| `list_styles` | every style of the world's universe | id, name, line, family, status, world, frames, main recipe in names, 2 cover thumbs, url; `unrecordedShelves` | `universe: false` (one world), `covers: 0`, `includeArchived` |
| `get_style` | one style | recipes with boards (code, items, other world) and profiles (code, role), covers, shelf, lock, raises/lowers | `frames: N` (≤ 60) adds the newest frames with 300-char prompts |
| `find_assets` | 500 items per call | per item: `found`, matches with asset id, job, tile, file name, source, worlds, styles, thumbUrl | — |

Storage keys, owner ids, tag ids and pack slots are not on the projected rows;
`get_gallery_item` returns the full asset record and prompt, `get_story` the
full text. A world's shelves also come back from `open_world`, which is the
cheapest way to resolve a shelf name.

The script below is direct-Convex access for this local single-owner workspace
and admin migrations when MCP is unavailable:

- `CONVEX_URL` or `NEXT_PUBLIC_CONVEX_URL` — required
- `KB_OWNER_USER_ID` and `CONVEX_AUTH_PRIVATE_KEY` — required for signed owner-scoped reads (`scope: "mine"`)

Best practice:

- do not use `KB_OWNER_USER_ID` for multi-user agents
- do not hardcode Michael's Telegram ID into wrappers or prompts
- use `scope: "public"` only for public asset discovery

## Script

```bash
cd ~/work/laniameda/laniameda.gallery
bun run skills/laniameda-gallery/scripts/query.ts '<JSON>'
```

## Actions

### `list`

Browse assets with structured filters.

Supported filters:

- `scope`: `mine` or `public` (`mine` default)
- `kind`
- `modelName`
- `folderId` (`mine` only)
- `assetRole`
- `search` (text filter on hydrated asset content)
- `limit`

Example:

```json
{
  "action": "list",
  "scope": "mine",  "assetRole": "reference",
  "folderId": "<raw-folder-id>",
  "limit": 10
}
```

### `search`

Semantic asset search via `semanticSearch:searchAssets`.

Supported filters:

- `scope`
- `query`
- `kind`
- `modelName`
- `folderId` (`mine` only)
- `assetRole`
- `limit`

Example:

```json
{
  "action": "search",
  "query": "dark moody editorial portrait with film grain",
  "scope": "mine",  "assetRole": "generated_output",
  "limit": 5
}
```

### Filters shared by `list`, `search`, `similar` and `refs`

| Field | Meaning |
|---|---|
| `tagNames` | every tag must be present |
| `anyTagNames` | at least one must be present |
| `excludeTagNames` | none may be present |
| `pieceType` | `character` / `location` / `scene` / `inspiration` (plural and `still` spellings count) |
| `medium` | `animation` (tagged animation) or `live-action` (everything else) |
| `onlyLiked` | `isLiked` pieces only |
| `onlySuperLiked` | pieces Michael super liked: **ready to use**. The set to pull when he asks for his ready or approved images. Owner reads only. |
| `onlyStarred` | starred pieces; Michael's curator stars are public/featured |
| `folderId` | one collection; `list` also takes `includeDescendants` |

Tag names match canonically: case, `-`, `_` and punctuation fold, plurals
don't (except piece types). On `list`, a `tagNames` entry that isn't a tag at
all returns nothing.

### Checked results (`search_gallery`, since 12 Nov 2026)

Every candidate, best ranked first, is asked by a decision model (Gemini
Decision 2, else Jev) whether it is a good result for the whole request, and
whether each `mustShow` statement holds. A match needs whole × weakest part
of at least 0.6 for Decision 2 with required parts, 0.7 for Jev or a
whole-request check alone. With `includeNear`, weaker results with a whole
score of at least 0.5 follow the matches as `tier: "near"`. The check
reads 60–120 candidates a wave and stops once `limit` pieces match (240
for a typical request, up to six times the requested limit for larger pages)
or, with `exhaustive`, reads every ranked candidate. The reply is
`{count, summary, results}`; `summary.mode` is `verified`, `ranked`
(`verify: false`, or no model available) or `keyword` (search by meaning
unavailable). Check `summary.checked`, `unchecked` and `note` even in keyword
mode. An unreadable or refused picture has no verdict and stays unchecked.
A video is evaluated from its poster and text. Verify motion separately.
Relevance measures the match to your request. Only the owner's choices
and comments establish artistic preferences. See agent-docs/SEARCH_EVAL.md
for the model-specific evaluation.

Good `mustShow`: one fact a picture can show, each on its own. "castle on a
hill" → `["a castle is a main subject", "the castle stands on a hill, cliff or
mountain"]`. "city street at night with no cars" → `["the scene is a city
street", "it is night", "no cars or other vehicles are visible"]`. Names go in
as they are: `["the piece shows the character named Dari"]`.

### `search` modes

`mode`: `hybrid` (default) runs the pixel lane and the text lane with a query
embedding from each lane's model and blends them; `visual` is pixels only (looks alike);
`text` is words only (agent description, caption, prompt, tags, source).
Each lane returns its 256 best hits. A hit's strength is its place between
its lane's best and worst hit, and `score` (0–1) blends the two: words lead,
and the pixel lane counts in proportion to how many of its best hits the text
lane also found. For a name the pixel model does not know (a character, a
world) that share is near zero and the pixel lane is dropped, so names rank
by their words alone. No cutoff by default; `minRelativeScore` (0–1) keeps
only hits within that fraction of the best `score`.

Videos have no pixels, so they live in the text lane only and rank by their
words. `mode: "visual"` therefore returns images only. To look at videos,
pass `kind: "video"`.

### `similar`

More like one asset. `mode` defaults to `visual`; `hybrid` also weighs what the
pieces are about.

```json
{ "action": "similar", "assetId": "asset:abc123", "medium": "animation", "limit": 8 }
```

### `refs`

Search (with `query`) or list (without), download each match and write
`refs.json` and `refs.md` into `outDir` (default
`/tmp/laniameda-gallery/refs/<query-slug>`). `download: false` skips the bytes.

```json
{ "action": "refs", "query": "rainy neon alley at night", "pieceType": "location", "limit": 6, "outDir": "<scratchpad>/refs" }
```

### `preview`

Look before you pick. Search (with `query`), list (filters only) or take
explicit `ids`, then have the gallery compose the hits into numbered
contact-sheet JPEGs (thumbs, not originals) and write them to `outDir`
(default `/tmp/laniameda-gallery/previews/<query-slug>`). Open each
`sheets[].path` with your image reader: one read shows up to 48 pieces.

- Cells are numbered left to right, top to bottom, and the numbers restart on
  every sheet. `sheets[].cells[]` maps each number to its `asset:<id>`,
  `kind`, size, `score` (search only), tags and `agentDescription`.
- A ▶ badge is a video; the cell shows its poster frame. A crossed-out cell
  has no preview (`previewError` says why, e.g. a video with no poster).
- `limit`: default 24, max 96. `perSheet`: default 24, max 48. A sheet's long
  edge stays at 1568px (`maxEdge` up to 2400), so 24 per sheet keeps cells
  around 250px; drop to 6–12 per sheet when details matter.
- `ids` with 1–4 assets renders them large, for a closer look at a shortlist.
- Takes the same filters as `search` / `list`, plus `columns`.

```json
{ "action": "preview", "query": "rainy neon alley at night", "pieceType": "location", "limit": 24, "outDir": "<scratchpad>/previews" }
```

```json
{ "action": "preview", "ids": ["asset:abc123", "asset:def456"], "outDir": "<scratchpad>/previews" }
```

### `sources`

Which source URLs are already saved. Run it before an extraction pass.

```json
{ "action": "sources", "sourceUrls": ["https://x.com/a/status/1", "https://x.com/a/status/2"] }
```

Returns `alreadySaved`, `saved` (with asset IDs) and `notSaved`.

### `tags`

The tag vocabulary, most used first, with aliases. `search` narrows by name.
(MCP: `list_tags {search, category, minUsage, limit, cursor, fields}`, slim and
paged; see the table above.)

```json
{ "action": "tags", "search": "light" }
```

### `get`

Fetch one owner-scoped asset with hydrated prompt/tag metadata.

```json
{
  "action": "get",
  "assetId": "asset:abc123"
}
```

Raw Convex asset IDs are also accepted for `assetId`, but copied gallery IDs use the typed `asset:<id>` form.

### `getPack`

Fetch one owner-scoped asset pack and its hydrated member assets.

```json
{
  "action": "getPack",
  "packId": "pack:abc123"
}
```

### `getById`

Resolve a copied gallery ID without first deciding which table to query.

Supported copied ID formats:

- `asset:<id>`
- `skill:<id>` (old `workflow:<id>` resolves too)
- `pack:<id>` (a legacy asset pack or duplicates stack)

Any other prefix (`moodboard:`, `story:`, `character:`, `stack:`, `task:`,
`video:`) is refused with the name of the tool that reads it; the full
typed-ID table (prefix, tool, argument name, whether a bare id is accepted)
is in `references/data-model.md`.

These tokens are produced by the gallery UI when the user clicks:

- The corner copy button on any asset card (hover on desktop)
- The persistent `asset:<id>` chip in the detail panel metadata strip
- "Copy asset / pack ID" items inside the detail panel Copy dropdown

Accept the pasted token verbatim — do not strip the prefix. Raw Convex IDs are also accepted, but the typed form lets the skill resolve the correct table automatically.

Example:

```json
{
  "action": "getById",
  "id": "pack:abc123"
}
```

### `download`

Download one owner-scoped asset to local disk.

```json
{
  "action": "download",
  "assetId": "asset:abc123",
  "outDir": "/tmp/laniameda-gallery"
}
```

### Skills: `searchSkills`, `skills`, `getSkill`

Skills (text knowledge with optional ordered prompt/media steps, table `skills`) are searched on their own, not
through `search`. Each is embedded on its words: title, description, tags,
models, step labels and markdown body.

```json
{ "action": "searchSkills", "query": "composition-first seedance control", "tagNames": ["seedance"], "limit": 5 }
```

```json
{ "action": "skills", "tagNames": ["cinematography"], "folderId": "<folderId>", "search": "dolly" }
```

```json
{ "action": "getSkill", "id": "skill:<id>" }
```

`searchSkills` ranks by meaning, then appends keyword matches the embedding
missed. `skills` lists newest first; every `tagNames` entry must match
(canonically). `getSkill` returns the full document: `body` (markdown),
`agentInstructions`, `tagNames`, `collections`, `modelNames` and every step
with its prompt sections and media URLs. `getById` accepts `skill:<id>` and the
old `workflow:<id>` and retired pack IDs through owner aliases. New copies use `skill:<native-id>`.

Packs tagged `cinematography` (camera moves, own tab) are left out of both lists
unless `tagNames` includes `cinematography`; see `references/cinematography.md`.

### Video references: `scripts/video-refs.ts`

YouTube videos saved as research live in their own table and are not returned
by `list` or `search`. Query them with the MCP tool `list_video_refs` or:

```json
{"action":"list","collection":"youtube-cars-competitors","sort":"views","limit":20}
```

Filters, sorting and fields: `references/video-refs.md`.

## Typical workflows

### Pick references by eye

1. `preview` with the brief as `query` (wide net: `limit` 24–48)
2. Read the sheet(s); shortlist by number and map numbers to `asset:<id>`s
   with `sheets[].cells`
3. Optional: `preview` the shortlist `ids` for a larger look, or `similar` on
   the best pick and `preview` again
4. `getById` / `download` / `refs` only the chosen assets

### Find and reuse an image prompt

1. `search` to find the best asset
2. `download` to save the asset locally
3. use `savedPath` and `promptText` in the current task

### Resolve a copied gallery item

1. Use `getById` with the exact copied ID from the gallery UI
2. If the ID starts with `pack:`, inspect the returned `assets` array and choose the needed member asset
3. If media bytes are needed, run `download` with the chosen `asset:<id>`

### Find a saved UI/design reference

1. `search` for the visual/content cue and filter with tags such as `design`, `ui`, `website`, `component`, or `reference`
2. `getById` to inspect the chosen asset or pack

## Response highlights

Asset actions return compact asset objects with fields like:

- `id`
- `kind`
- `agentDescription` / `agentDescriptionSource` (`agent` or `auto`) — read this first
- `description` (Michael's caption)
- `folderIds`, `isLiked`, `starred`
- `score`, `visualScore`, `textScore` (search and similar)
- `pillar`
- `modelName`
- `promptText`
- `tagNames`
- `url`
- `thumbUrl`
- `folderId`
- `assetRole`
- `assetPackId`
- `packSlotIndex`
- `score` (semantic search only)

Pack actions return:

- `pack.id`
- `pack.title`
- `pack.description`
- `pack.pillar`
- `pack.modelName`
- `pack.coverAssetId`
- `pack.itemCount`
- `assets` hydrated like asset results

Design actions return compact design objects with fields like:

- `id`
- `title`
- `summary`
- `sourceUrl`
- `sourceTitle`
- `userNote`
- `inspirationType`
- `platform`
- `workflowType`
- `captureKind`
- `saveIntent`
- `templateKey`
- `sourceFingerprint`
- `previewUrl`
- `previewThumbUrl`
- `assetId`
- `promptId`

## Notes

- Semantic asset search requires `SEMANTIC_EMBEDDINGS_ENABLED=true` on the Convex deployment.
- The embedding model in this repo is `gemini-embedding-2-preview`.
- `download` saves raw bytes; video assets are not transcoded.
- Convex storage URLs are temporary. Download promptly after retrieval.

## Semantic search

Assets use separate pixel and text embeddings. The pixel lane uses image bytes
with Gemini multimodal embeddings; the text lane uses agent descriptions,
captions, prompts, tags and source metadata with its own text model. Hybrid
search merges both lanes and applies the requested filters. A missing pixel
embedding does not prevent text search. See `references/data-model.md` for
model names and `references/maintenance.md` for paced backfill commands.


## Complete inventories and the importable client

list_assets is bounded. For an audit use list_assets_page with pageSize (1–200),
its opaque cursor and the desired filters. Continue until isDone: true. Each page
returns assets, cursor, isDone, scannedCount and order; an empty matching page
can still have a continuation. Keep the same filters while following a cursor.
Use includeDescendants when reading an organized world root. Do not infer totals
from the first page or call a capped read a complete export.

For a complete unfiltered inventory, prefer gallery.mjs all_assets: it reads
the cached export (rebuilt at most daily, assets saved since appended, folders
included) instead of re-reading every asset, which costs the gallery's
database ~15 MB a time. Pass {"refresh":true} when the snapshot must be newer
than 15 minutes; the snapshot does not show later edits or deletions.

The dependency-free scripts/gallery-client.mjs exports createGalleryClient. Its
assets.pages()/assets.all() helpers follow the live paged surface; gallery.mjs
all_assets with filters (or {"live":true}) does the same. Read
references/web-access.md for current usage and schema discovery.

The cursor order is owner-candidate-createdAt-desc, not a global chronological
merge. With `onlySuperLiked` the page runs newest super like first
(owner-candidate-superLikedAt-desc) and reads only those frames, so one or
two pages return every ready image. Default inventory includes hidden collection members but not Skill
step media, which belongs to its Skill. includeSkillExamples:true adds those
step assets; assetRole can explicitly select them. Semantic search follows the
same rule. Only immediate child collections are included by
includeDescendants. YouTube research has its own list_video_refs_page cursor surface. Ranked
list_video_refs still caps at 2000; Skill/Story/bookmark lists cap at 200/500/500.
Complete asset pagination does not make those other bounded lists complete. list_menu_filters returns the owner-curated IDs/labels/resolved tags
and counts used by filter presets. Discover strict schemas: misspelled filters
and owner override fields are rejected rather than silently ignored.

Complete inventory helpers start at the beginning and reject a supplied starting
cursor: a suffix traversal cannot claim complete:true. Use page/pages with a
cursor to resume a suffix explicitly. Budget exhaustion or a repeated cursor
throws an incomplete error rather than returning a false complete result.
