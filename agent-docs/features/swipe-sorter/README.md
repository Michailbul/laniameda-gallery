# Swipe sorter (`/swipe`)

Michael sorts the gallery on the metro: one hand, often no signal, a few
seconds per frame. Every card asks one yes/no question and every swipe is
written to the gallery.

## Binary decks (6 Dec 2026)

Michael, on the first version: "the swipe logic should be almost binary. like
drop or not, or grow or not." So a card never offers a choice of worlds.

| Deck | Question | Right | Left |
|---|---|---|---|
| Shuffle, Clean up, New, One world, Bottom | Keep it? | Keep (no change) | Drop (archive, unpublish) |
| World seeds: a new look | New world? | Grow: a world seed named after the look | Keep it where it is |
| World seeds: a look that belongs | Into X? | Move into that world | Keep it where it is |
| World seeds: a stray for a shelf | Cinematic shelf? / Locations? | Move onto the shelf | Keep it where it is |

Down = later (back of the deck, once; nothing is sent). A look card covers
every open frame of that look (the strip under the card shows them). Hold opens
the sheet for the rarer moves: another world, grow, character, best work, note,
copy ID, open in the gallery. Tap = big view. Undo (top right, or the toast)
takes back the last card, all its frames at once.

## Battle (king of the hill)

Two frames, no text, as big as the screen allows. Tap the better one: the
winner stays, the loser is replaced by a new challenger. Six straight wins
retire the king and a fresh pair comes in. Skip swaps the challenger; undo
walks back any number of steps. Hold a frame to see it full screen.

Layout (`pairLayout` in `components/swipe/swipe-battle.tsx`): try the pair
stacked and side by side; in each, share the space so both frames get about
the same area, capped by the screen; pick the layout whose smaller frame is
bigger. Two landscapes stack, two portraits sit side by side, a mixed pair
gets whichever wastes less.

Scores are Elo (1000 start). The Ladder shows the best or the worst, overall
or per world; on Worst, "Keep or drop the bottom" opens the bottom deck.

## Daily run (Today)

One run a day, on top of /swipe, so nothing new gets lost and the backlog
shrinks a little every day:

1. **New saves**: every save since 6 Dec 2026 waits until it is answered.
   Keep or drop, 30 a day. Frames of a Midjourney job with two or more
   frames waiting are not dealt here; they wait for Pick one.
2. **Pick one**: the frames of one Midjourney job side by side, laid out to
   fill the phone (`gridLayout`). Tap the best: it is kept, the rest are
   dropped to the archive (public or featured frames always stay). Keep all,
   Drop all, Later. New grids first, then the backlog at random. 12 a day.
3. **Battle**: ten battles, with a 10-segment bar.

Then the **frame of the day**, full screen: the top of the ladder, or a frame
he loved and has not seen in a while. Prompt (copied with its codes), Grow it
(one draft in the Midjourney queue with the frame as image prompt; he sends
it) and Open. Finishing counts toward the streak. At 9:00 Prague a Telegram
message says what today holds; none once the run is done.

The run state is per day in `swipeDays`; the phone keeps which stop it is at
(`lm-swipe-run-v1`). A run deck never tops up, so the day's count is fixed.

## Data

`convex/swipe.ts`, `convex/swipeRun.ts`, `convex/swipeInboxCore.ts` and the
tables `swipeSeeds`, `swipeDestinations`, `swipeDecisions`, `swipeRatings`,
`swipeBattles`, `swipeInbox`, `swipeGrids`, `swipeDays` (see
`skills/laniameda-gallery/references/data-model.md`). Seeds come from the
portfolio sorter: `bun scripts/swipe-import-seeds.ts [data.js] [--dry]`.
Grids for saves before the run began: `bun scripts/swipe-import-grids.ts`
(safe to run again).

## Offline

`components/swipe/use-swipe-queue.ts` keeps every swipe and battle in
localStorage (`lm-swipe-ops-v1`) and sends them in order. A refusal is final;
a network failure retries every 15 s. The deck (`lm-swipe-deck-v2`) and the
arena (`lm-swipe-battle-v1`) are stored too, so a reload in a tunnel carries
on.

## Not done yet

- The public worlds on mishabuloichyk.com do not follow swipes until the
  portfolio export (`portfolio-2026-12-05/scripts/export_v2.py`) reads the
  ledger at `GET /api/agent/swipe`.
- Site-only worlds (HEEL, Art Deco City, Dusk Skyline 3D, Character
  Portraits) have no gallery world; swipes into them are ledger-only.
- Battle deals images only; videos are left out for now.
