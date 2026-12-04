# Midjourney image editing conversations

Requested 24 November 2026. Extension 0.44.0, writer bridge 1.5.0.

Michael opens a frame with Option-Z (Option-F stays), or drops a Midjourney
image into Edit image in the extension side panel. He can ask the existing
writer to create/refine a prompt, edit the draft directly, pick Seedream 5.5
(default), Krea 3, GPT Image 2.6 Flare or Nano Banana 2.1, and explicitly Run
1/2/3 takes. Editing an output preserves its run/take lineage and all earlier
results. The original remains one click away.

Conversations live in the cloud, shared by both Macs. The owner can enable
Gallery reading with a switch or an explicit current chat instruction. Denial
wins; questions and quoted suggestions do not enable it. The writer requests
actual live MCP tools through a bounded reading loop. The server checks the
thread consent each call. An authenticated, isolated gallery:read delegation
reuses existing owner routes and cannot grant write/delete scopes. External
agents can list/read/reply through native Gallery MCP. Replies refresh while
the editor is open and idle. The existing Mac/fal/Pika writer selection is
reused without provider fallback or paid image runs from chat.

Cloud changes: one owner-indexed conversation table, optional idempotency key
and index on existing quick runs, native read/reply tools, writer action and
extension routes. Bounded history fails with a clear message instead of
silently deleting earlier messages or runs. No migration of existing data.
The existing Keep/review/Fantasy flows and publication flags are preserved.

Rollout order: publish matching Convex functions/schema, publish Next routes
and MCP, then install extension 0.44.0 and writer 1.5.0 on both Macs. The
existing main-branch updaters can distribute extension/writer after release.
Keep earlier extension copies until the cloud release has been read back.
Rollback frontend/extension first; the additive table/index need not be removed.

Validation: existing model/run/thread tests; consent, structured answers,
MCP schema discovery and isolated read-only delegation tests; TypeScript,
ESLint and Python compilation; offline browser fixture for drag, chat, no
generation on chat, three-take Run and continuing from take 2. The fixture
uses mocked services and does not establish live cloud persistence or provider
generation. No paid image test has been authorized or run.

GPT 2.6 endpoint and input contract verified against fal's official API page:
https://fal.ai/models/openai/gpt-image-2.6/flare/edit/api
Its price uses the existing conservative fallback estimate until a live quote
is available; the UI labels this approximate.

## The agent runs the edit and hands the take to Midjourney (4 December 2026, extension 0.51.0)

Michael's workflow: Seedream is the thinking model, Midjourney the artistic
one. He edits a frame until the picture is right, then re-creates that take
in Midjourney with the original frame's style.

What changed from 0.44:

- The card opens in Agent mode with the cursor in the field. A send may run
  the edit by itself, up to the thread's `agentCapUsd` (default $0.20, 0 = it
  only suggests). Above the cap the answer carries a Run button with the price.
- Gallery reading is on for new threads. The tool list handed to the writer is
  reduced to name, description and a cleaned input schema (`storable` in
  `lib/server/image-edit-gallery.ts`): Convex refuses argument fields that
  start with `$`, and MCP schemas carry `$schema`. Before the fix every agent
  message failed while the switch was on.
- The writer rotates by itself (this Mac, then fal, then Pika) and the answer
  names who wrote it.
- To Midjourney: `/api/extension/image-edit-recreate` describes the take and
  `lib/mj-recreate.ts` builds the command from the description, the original
  job's parameters (`--ar`, `--stylize`, `--v`, `--sref`, `--profile`) and the
  take as an image prompt, a style reference or nothing. The extension writes
  it into the Imagine bar and never submits. It can also be held in the MJ
  Queue (`queue.now`). Actions `recreate` and `grow` are recorded on the
  thread.
- A refill after an edit in the panel never moves the cursor; only the first
  fill places it in Midjourney's box.
- Keep files the take in the gallery (world or collection picked on the card)
  and imports it into the picked Laniameda Studio project.
- Convex changes are additive: optional `refs`, action types `recreate` and
  `grow`, `queue.now`, `galleryEnabled: true` on create.

Checked with the real extension in a test browser against the live backend on
a stand-in Midjourney page: agent answer 14 s, Seedream take at 46 s, command
written 18 s after M, both attach modes, panel edits, thread restored in a
fresh browser, keep into the gallery and Studio, hold in the queue. Not
checked there: the drop onto Midjourney's real page (only the drag payload),
the Mac writer from Michael's own Chrome (the test browser's id is refused by
the bridge, which is what proved the fallback), the side-panel path, and a
keep into a named world.
