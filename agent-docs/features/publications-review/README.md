# Publications: the social review wall

`/publications` shows every planned post big, laid out the way its platform
shows it. Asked for on 28 Dec 2026. No backend, API or MCP change.

## What it does
- **Wall**: tabs (To review, Approved, Posted, All, Archive), platform buttons,
  group by platform, project or status, three sizes. Pointing at a film plays
  it muted; leaving drops the download. Carousels turn on the wall.
- **Open post** (`?pub=<id>`, unchanged links): the post on the left, its words
  on the right. Typing changes the preview; Save writes only changed fields.
  Unsaved words block closing, moving on, Back and closing the tab. A change an
  agent makes meanwhile is merged field by field.
- **Reels and Shorts** sit inside an iPhone, in the app's own screen, on the wall
  and in the open post. Three views: on a phone, what is covered, film only.
  `PhoneCover` in `post-preview.tsx` draws it in points of a 393 x 852 screen.
  The Instagram positions come from a screenshot of one of Michael's reels: the
  film gets everything above the bottom bar, centred. That a 9:16 film fills that
  space (about 4.5% trimmed off each side) follows from it but was not seen on a
  9:16 reel. The Shorts screen uses the same trim and is not measured.
- **Keys**: arrows (up/down post, left/right slide or 1 s), Space, M sound,
  F full screen, I copy ID, E edit, P phone view, Esc close.
- Release step, privacy badge, hand-off, mark published and archive work as before.

## The preview tells the truth about posting
It follows what the posting tool sends, not what would look nice:
- Instagram: caption plus hashtags.
- YouTube: title, description; hashtags are hidden tags.
- X, LinkedIn, Threads, Bluesky, Mastodon (Typefully): caption only. When a
  thread has parts, only the parts go out and the caption is left out.
- First comment goes out only for Instagram; elsewhere it says "added by hand".
- Files that exist only on the Mac (`localMediaPaths`) show "Only on your Mac".

## Files
`components/publications/`: `publications-page` (wall), `post-stage` (open post),
`post-preview` (platform layouts), `post-video` (hover film and player),
`post-editor` (words, release, hand-off), `plan-dialog`, `shared`.
`lib/social-preview.ts` holds the pure rules, tested in `tests/social-preview.test.ts`.

## Speed
One subscription to the active posts; tabs and platforms filter in the page. The
archive is read only when opened. A film downloads only while pointed at or open.
The open post and Plan dialog are separate downloads.
