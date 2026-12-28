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
- **Keys on the wall** act on the post under the pointer (else the focused one):
  1 or A approves it, 2 or D drops it, O opens, E edits on the card, I copies the ID, Z (or Cmd+Z) undoes, / finds.
- **Keys in the open post**: arrows (up/down post, left/right slide or 1 s), Space,
  M sound, F full screen, I copy ID, E edit, P phone view, 1 or A approve, 2 or D drop, Z undo, Esc
  close. Private-world posts still require opening and ticking clearance. Keys rest while he types.
- **Approve & Drop** (`use-drop.ts`): 1 approves for release and 2 archives. On the To review wall
  both keep their place (green Approved / greyed Dropped) until the page is left so the grid does not jump;
  pressing the key again, clicking Undo/Bring back, or Z returns the post to its previous status. In
  the open post both advance to the next post on To review. In the Archive tab 2 brings a post back
  (live if it was posted, approved if it was approved, else to review). A drop does
  not cancel a post already scheduled in the posting tool; the message says so.
  Posts keep their order while the page is open, though the server lists the last
  changed first.
- **Whole text on hover**: pointing at a cut caption lays the full text on top, on the
  wall and in the open post, and nothing moves.
- **Editing on the card** (`quick-edit.tsx`): clicking the text (or E, or "Edit text")
  turns it into the full text, ready to type, in the same place. Title too on YouTube,
  hashtags on Instagram, every part of a thread. Save or Cmd+Enter saves; Escape never
  throws words away. Unsaved words survive a tab change or search and block dropping and
  opening that post. If an agent changed the same text meanwhile, the first Save says so
  and the second keeps his.
- **Accounts**: a post without one shows `DEFAULT_ACCOUNT` (`shared.tsx`), on Instagram
  mbulbulby, and Plan post starts with it. "laniameda" is never an account name.
- **The open post has no boxes**: the words are plain text to click and type in.
- Release step, privacy badge, hand-off and mark published work as before.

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
`post-editor` (words, release, hand-off), `use-drop` (drop and undo), `quick-edit` (words on the card), `plan-dialog`, `shared`.
`lib/social-preview.ts` holds the pure rules, tested in `tests/social-preview.test.ts`.

## Speed
One subscription to the active posts; tabs and platforms filter in the page. The
archive is read only when opened. A film downloads only while pointed at or open.
The open post and Plan dialog are separate downloads.
