# Gallery home redesign

Status: released 25 Dec 2026 on Michael's word ("commit push integrate into our
main app"). Frontend only: no Convex schema, function or ingest contract changed.

## What Michael asked for (23 Dec 2026)
- A fresher main page and side panel; worlds and collections must be the thing
  you see and open, drawn as the cover wall of the Worlds page.
- Three versions to choose from, fully working. No merge before the choice.
- Tasks, Decisions, Newspaper, Storybooks and YouTube are archived. Settings
  and pages like it live behind the profile picture.
- Search is the most important control, on Cmd F.
- One gallery view for everything: Inspiration is a filter, not a second gallery.
- Taste: 21st.dev and the T3 Code app.

## How it is built
- `components/gallery/dashboard.tsx` still owns the data and the handlers. When
  the owner is signed in (`shellOn`) it builds a `HomeModel`
  (`components/home/types.ts`) and renders `HomeShell` around the same `<main>`.
- `components/home/home-page.tsx` draws the page; everything it uses sits beside
  it: the cover wall, search palette, menus, filter bar, phone page. It was
  version two of three; the others and their switch are gone.
- Visitors, the community gallery and admin mode keep the older chrome.

## Inside a world (`components/home/world-wall.tsx`)
Michael's words: "too much tags looks overwhelming", "dont like that a lot of
empty space". So:
- `WorldWall`: every folder in one wall whose rows all close at the right edge
  (`layoutClosed` in `cover-wall.tsx`). The groups are one line of names above
  it that narrows the wall in place. Archive-like, one-folder and empty groups
  wait under More.
- `StylePicker`: the row of style chips is one button that opens a searchable
  sheet of covers (`CoverSheet`, drawn on the page root).
- `FilterRow`: the kinds are one Filter menu; only what is on shows as a chip.
- Up to `FEW_PIECES` (24) pieces a style opens on its pieces, not on folders
  holding one each, and its neighbours follow: `FoldersBeside` fills the space
  next to a short last row (the grid's `beside` prop), `MoreFolders` goes on
  below. Neither shows while a search or filter is on.

## Places and addresses
| Address | Shows |
|---|---|
| `/` | Worlds, collections, then the newest pieces |
| `/pieces` | Every piece in one grid |
| `/pieces?show=inspirations` | Inspiration (`/inspiration` leads here) |
| `/w/<world>` | The world's folders as covers, then its loose pieces |
| `/w/<world>/pieces` | Every piece of the world |
| `?q=…&q=…` | A search, one step per `q` |
| `?show=videos,liked,not-<filter>` | Filters |
| `/inspiration/takes` | The old reference library with its project takes |

Search and filters are part of the address, so back undoes them and a reload or
a copied link keeps them.

## Archived pages
Tasks, Decisions, Newspaper, Storybooks, YouTube and Reference takes keep their
addresses and data. They left every menu and are listed only under the profile
picture, Archived pages. The home page no longer asks for their counts.

## Fixed on the way
- Search inside a world missed every piece filed in the world's folders.
- One slow connection between the server and the database showed "Gallery
  unavailable" to a signed-in owner. The session check now tries again first.
- Closing a piece added a step to the history, so back opened it again.
- A link to a world loaded the whole gallery's first page before the world.
- Publishing switches ask before they make something public.
- An empty folder could not be reached from its world, and the world's folder
  count did not match its list. Empty folders now stand last, under "Empty".
- A search with no matches read the whole gallery for minutes before it said so.
- On a phone the filter chips ran underneath the order and options buttons.
- A picture's "Add to collection" menu opens on hover; the click that followed
  closed it again. The click now keeps it open.
- "only videos foggy forest" showed one chip and hid the other half.
- Skill cards lost their coloured left stripe; the older Library pages lost
  their spaced-out capitals inside the new page.

## Checking it
The signed-in pages need the dev server: the local test sign-in is off in a
production build on purpose. `bun run typecheck` deletes `.next`, so with a dev
server running use `bunx tsc --noEmit`.

On a slow connection Node gives up on the database after 250 ms per address and
the sign-in check answers 500. Start the dev server with
`NODE_OPTIONS=--network-family-autoselection-attempt-timeout=3000`.

## Small parts over the page (24 Dec 2026)

`components/home/surfaces.css` restyles everything shared with the classic page that opens on or over the new one: picture buttons, comment box (`components/frame-composer/`), selection bar, toasts, promote window, opened piece, archive tray, dialogs. Every rule is scoped to `html[data-home]` or `.home`, so the classic page and public pages keep their look. The promote window shows four styles and "N more"; an arrow key opens the full list.

## Director review (24 Dec 2026)

Styles are off for everyone since 25 Dec 2026 (`STYLES_ON` in `ReviewApp.tsx`): no picker, headings, recipes, votes or labels; frames are grouped by place only. Style data, and a frame's own prompt in the open view, stay. Rows are planned in `components/review/rows.ts` so every row fills the page and small groups share a line.

`/review/<slug>` wears the same `--h-*` tokens. Rules worth knowing:

- Every section opens on "All": a wall of living covers (`Covers.tsx`), one per
  place, with a small motion on hover. No bar there, it would repeat the covers.
- Everywhere else, and once the covers have scrolled away, `PlaceRow`
  (`Places.tsx`) keeps every place by name at the top. Names wrap; no dropdown,
  no sideways scrolling except on a phone, no strip of pictures.
- Places without pictures and "New ..." sit in one line under the covers.
- Changing folder or section is a browser step (Back returns to the covers); size, style and filter still replace.
- A database read that fails on the way is retried (`lib/server/retry-read.ts`); after that `error.tsx` keeps trying on its own. It never reads as "signed out".
- The director sees the same page at the public address, so this look reaches them on release.

## The owner's separate pages (24 Dec 2026)

Settings, Publications, Agent keys, Midjourney queue, Swipe, Tasks and Decisions are wrapped in `components/home/owner-page.tsx` (`html[data-home="page"]`, styles in `owner-pages.css`). Checked in a browser on 24 Dec 2026 at 2560, 1512 and 390 wide, plus light mode at 2560. A Queue picture that Midjourney refuses to serve outside its site (403) shows a plain "No preview" tile.

