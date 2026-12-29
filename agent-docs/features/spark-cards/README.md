# Spark Cards (`/cards`)

Michael's own notes, cut into cards: lines, stories, lyrics and monologues to
flip through for a spark, over pictures from his own gallery.

## Privacy

- The cards and notes are strictly his. Every function in `convex/sparkCards.ts`
  is `signedOwnerQuery` / `signedOwnerMutation`; a visitor gets the Telegram
  sign-in and nothing else. The route is `noindex, nofollow`.
- No card or note text in git, in the page's JavaScript, in tests or in logs.
  The seed file stays outside the repo and the seed script prints counts only.
- The browser stores the look only (columns, photo mode, last 16 photo ids).

## Data flow

- `listDeck` (all cards, about 250 KB) is read **once** per visit. Subscribing
  to it would resend every word on each keep.
- `listMarks` (kept, hidden, commented) stays subscribed, so a pick on the phone
  shows on the desk. The three mutations update it optimistically.
- `getSourceNote` is read when a note is opened, once per note.
- `listBackdropPool` is read once per visit with the hour as seed.

## The wall

- Cards are measured, dealt left to right into the shortest column and placed
  absolutely (`components/cards/wall.tsx`, `masonry` in `lib/spark-cards.ts`).
  DOM order is reading order. A mark never moves a card; a comment moves only
  the cards under it. What is visible is decided when a filter changes.
- Standouts first with the four kinds woven through; a Linen poster never lands
  right under another while there is another place for it.
- Shapes: Linen poster, flash line, story slab, boxless lyric, outlined monologue.

## The photo

- `components/cards/backdrop.ts`: two plates, 750 ms dissolve, weighted draw
  that skips the last 16, next one loaded ahead.
- The blurred wall uses the 960 px grid copy. Vivid, deck and peek load a
  right-sized WebP through `/_next/image` (originals run to many megabytes).
- Each photo is graded by its own highlights (93rd percentile of luminance, from
  a 64 px copy through our own origin; R2 sends no CORS headers) so words read
  on a sunlit frame as on a dark one. Baked-in black bars are zoomed past.

## Keys (by physical position, so the Russian layout works)

`1` keep · `2` hide · `O` full note · `C` comment · `F` deck · `R` shuffle ·
`/` search · `B` new photo · `V` soft, vivid, off · `P` peek (tap or hold) ·
`Space` `→` `←` flip · `Esc` back.
