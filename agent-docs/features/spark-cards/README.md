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

## Remix: words, image and music

- The deck has three axes. Each has its own button and a lock; `Space` or REMIX
  changes everything that is not locked. An axis button always changes its own
  axis, locked or not. Locks start open on every visit.
- The deck deals the cards on the wall in random order from the opened one, so a
  step is a surprise, none repeats within a round, and `←` goes back.
- Songs: `sparkTracks`. Pasted links go through `importTracks`, which asks
  Spotify's public oEmbed for title and cover (no key; it gives no artist). When
  Spotify does not answer the song is saved as "Spotify track" and named on the
  next paste; a 404 counts as not a song.
- `drawSong` (`lib/spark-music.ts`) plays every song once before any repeats.
- Combos: `sparkCombos`. The same trio is kept once. REPLAY IN DECK brings back
  the exact picture through `Backdrop.show`, even when it is not in the pool.

## The player

- `components/cards/spotify-player.tsx`: Spotify's Embed IFrame API, loaded with
  the first song. One controller for the visit; a new song goes into the same
  frame with `loadUri`. The API's dark option is `theme: "dark"` (it writes
  `theme=0`). If the script is blocked or silent for 7 s, a plain embed.
- The player must never move in the document: a moved frame starts over. It is
  one fixed element that CSS places on the wall or in the deck.
- A click in the frame takes the keyboard; it comes back when the pointer leaves.
- Without a Spotify login in the browser, Spotify plays a 30 second preview.

## Keys (by physical position, so the Russian layout works)

Everywhere: `B` new photo · `M` new song (opens the paste box when there are no
songs) · `V` soft, vivid, off · `P` peek (tap or hold) · `1` keep · `2` hide ·
`O` full note · `C` comment · `R` shuffle · `Esc` back.
Wall: `F` deck · `/` search.
Deck: `Space` remix · `W` or `→` new words · `←` the words before · `S` save combo.
