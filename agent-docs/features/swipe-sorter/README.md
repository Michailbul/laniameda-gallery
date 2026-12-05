# Swipe sorter (`/swipe`)

Michael sorts the gallery on the metro: one hand, often no signal, a few
seconds per frame. The deck pulls frames mostly at random and every swipe is
written to the gallery.

## Gestures (design C, "Throw it")

| Throw | What happens |
|---|---|
| Right | Yes: into the agents' proposed world; when the agents say drop, or the frame is already home, it stays where it is |
| Left | Drop: archive (recoverable in the Archive tray), unpublish |
| Up | Public: into its world on public (curator only) |
| Down | Later: back of the deck, once |
| Top corners | The two nearest other worlds by look |
| Bottom-left | Grow: a world seed (pick one or name a new one) |
| Tap | Big view (on a look card: leave that frame out) |
| Hold | Character, Best work, Note, Copy ID, Open in the gallery |

Targets show only while dragging. The round glass buttons under the card do
the same calls. Undo (top right, or the toast) takes back the last swipe.

## Data

`convex/swipe.ts` and the tables `swipeSeeds`, `swipeDestinations`,
`swipeDecisions` (see `skills/laniameda-gallery/references/data-model.md`).
Seeds come from the portfolio sorter: `bun scripts/swipe-import-seeds.ts
[data.js] [--dry]`.

## Offline

`components/swipe/use-swipe-queue.ts` keeps every swipe in localStorage
(`lm-swipe-ops-v1`) and sends batches of 24 in order. A refusal is final; a
network failure retries every 15 s. The deck itself is stored too
(`lm-swipe-deck-v1`), so a reload in a tunnel carries on.

## Not done yet

- The public worlds on mishabuloichyk.com do not follow swipes until the
  portfolio export (`portfolio-2026-12-05/scripts/export_v2.py`) reads the
  ledger at `GET /api/agent/swipe`.
- Site-only worlds (HEEL, Art Deco City, Dusk Skyline 3D, Character
  Portraits) have no gallery world; swipes into them are ledger-only.
