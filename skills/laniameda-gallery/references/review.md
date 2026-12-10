# Director review: rounds of frames an outside director reviews

A review project shows frames to someone outside the studio and collects what
they think. The first one is CASSANDRA, the animated feature: its director
opens `https://www.mishabuloichyk.com/cassandra` (the gallery serves it at
`/review/cassandra`), signs in with Google and likes, dislikes and comments on
frames. Michael opens the same page as the owner: through his gallery session
on `gallery.laniameda.com`, or on the public address with a Google account
listed in the project's `ownerEmails`. He also sees the draft round and each
frame's making-of.

Agents prepare rounds, read what the director said and answer. Publishing,
rolling back and choosing who may look stay Michael's calls.

## The objects

- **Project** (`slug`, e.g. `cassandra`): title, subtitle, the gallery world
  the frames come from, its public address (`publicUrl`), reviewers, owner
  emails and the style carousel. `cassandra-test` is the test project; try
  things there, never on the real one.
- **Reviewer**: a Google account (email) with a role. `director` likes,
  dislikes and comments; `viewer` only looks. The sign-in card has one door
  per person (Michael · Art director, Alejandro · Director, Lukáš · Producer)
  and a Guest door (looks only, no account; `openSignIn` false turns guests
  off). A person's door signs in with Google: their own address or a linked
  account (`aliases`) opens it. Until the person has signed in once, the
  first Google account through their door or their personal link
  (`<address>/i/<code>`, `inviteCode`) becomes theirs; after that the name is
  locked and only their own accounts work. Michael's door takes only
  `ownerEmails`. "Reset sign-in" in Who can open it (`resetSignIn`) unlocks a
  person; "Unlink" removes one account. Personal links come from Michael's
  "Copy invite link" or `review_setup invite`; he sends them himself.
- **Folder**: where frames sit in the left nav, in one of four sections:
  `locations`, `characters`, `scenes` and `fantasies`. Fantasies are a film's
  imagined worlds (CASSANDRA's robbery, pirate crabs, Lorenzo & Jade, sea cave,
  mermaid, magic forest, bored stars): they are their own tab, never inside the
  real places, and carry their own looks (Michael, 10 Dec 2026: "the fantasies
  I need it to be a separate tab in the left, because they are separate").
  The styles a tab shows are the ones with frames in it, so fantasy-only looks
  appear in Fantasies and nowhere else. `review_setup {op: "folders",
  folders: [{folder, section}]}` moves a folder, with its frames in every
  round, to another section. A folder has a name, a slug, an
  area that groups it ("San Pancho", "Mexico City", "Main cast"), one plain
  note for the director and the script scene numbers it appears in. Archiving
  hides a folder; only a folder with no frames in any round can be deleted.
- **Style**: a world style (`style:<id>`, see references/styles.md) offered in
  the carousel. The director sees only its label ("Night storybook") and a
  cover; the recipe (moodboards, profiles, prompts) stays on the world style
  and only Michael and agents read it. A hidden style stays in the project
  but the director does not see it.
- **Round**: a version, `v0.1`, `v0.2` … Each round holds its own items, so an
  older round stays exactly as it was shown. A round is a `draft` (being
  prepared, only Michael sees it) or `published`. One published round is
  `current`: what the director sees by default. There is at most one draft.
- **Waiting for Michael's approval** (`held` in the data): a draft item an
  agent promoted waits for Michael. He sees it in its folder with no mark at
  all; the director and producers never see it. On the review page he
  decides per frame (Michael, 15 Nov 2026: "clicking to approve or
  discard"): **Approve** (key 1, the APPROVE pill on hover, or a selection's
  Approve all) puts it into the round (`held` false) and it carries one quiet
  APPROVED pill; 1 again puts it back to waiting. **Discard** (2 or D) is the
  archive below. The draft's top strip counts approved frames not sent yet
  ("24 approved · not sent yet") next to "Send round to producers".
  Publishing sends only approved frames: waiting and discarded ones leave
  the published round and wait, held, in the next draft. Agent promotions
  wait by default (`review_promote` `held`, default true for agents);
  `review_organize {op: "move", held: false}` approves, only on Michael's
  word. Michael's own promotions from the gallery are approved at once.
  (Michael, 9 Nov 2026: art-director scope first.)
- **Item**: a frame in a round: the asset, its folder, its style, an optional
  caption the director reads, and earlier takes it replaced. One frame may sit
  in two folders (a place and a person).
- **Stage: concept or final** (`stage` on the item; Michael, 8 Dec 2026): a
  **concept** is the composition and structure of a shot, made in Seedream
  5.5; a **final** is the finished look, made through Midjourney from that
  concept. Inside every location folder (and every style group of the
  Locations section) the page shows the frames in two bands, Concept first,
  then Final; frames that are neither sit under Other. A frame with no stage
  set takes it from its model (Seedream = concept, Midjourney and Niji =
  final). Set it by hand with `review_promote` / `review_organize {op:
  "move"}` `stage: "concept" | "final"` (null goes back to the model's
  stage); `review_items` returns each frame's `stage` (`stageSet` when it was
  set by hand) and filters by it.
- **Stylistic and References** (Michael, 10 Dec 2026): the page names the two
  stages in plain words. **Stylistic** = `final` (the Midjourney / Niji look);
  **References** = `concept` (Seedream compositions, camera angles, item and
  location details). Every folder and style group, in every section, shows
  them in two bands, and the bar's switch (All · Stylistic · References)
  shows one kind (`?k=stylistic`, `?k=references`). Michael reclassifies
  selected frames with "Stylistic or reference" in the selection bar.
- **References hidden** (`referencesHidden` on the project, the eye at the end
  of that switch, Michael only): the director, producers and guests see only
  stylistic frames, in every round, the teaser and downloads; Michael keeps
  seeing them in a band marked "Only you see these". Turning the eye back on
  shows them again; nothing is removed from any round. Never change it for
  him.
- **Organising on the page (Michael only)**: drag a frame (or the selection)
  onto a folder in the left nav to move it in the draft round (Undo in the
  toast); "+ New location" (or character, scene, fantasy) at the end of the
  folder list (`review.upsertFolder`); "+ New style" at the end of the style
  carousel makes a world style with its shelf and adds it to the review,
  hidden by default (`review.createStyle`); "Add frames" (or dropping files on
  the page) adds pictures from his computer (saved to the gallery on the
  style's shelf, then promoted) or from the gallery's shelves, into a folder,
  a style and a kind, approved, in the draft round.
- **Discarded (2 or D)**: on the review page Michael's 2 (and D) discards a
  frame instead of disliking it: the gallery's soft archive (`assetArchive`,
  the same as D on a board). It grays out in place for him, leaves the
  director's, producers' and guests' view, teaser, downloads and bell, is
  left out when the round is published, and sits in the gallery's Archive
  tray; 2 again, Approve, or Restore there brings it back (into the draft as
  waiting, once a round was sent without it). The Discarded filter lists
  them. Never discard or approve for him; it is his call. (Michael, 9 Nov
  2026: "for me as art director the dislike doesn't matter.")
- **Verdict**: one like or dislike per frame per person. It belongs to the
  frame (the asset), not the round, so a like carries into the next round.
- **Style verdict**: one like or dislike per style per person, on the look as
  a whole ("Like style" on the style's header or chip). It belongs to the
  style, not to any frame, and records the round it was given in.
- **Style comment**: text on a whole style ("the look in general"), written
  from "Comment" next to "Like style · Dislike style" on a style card or a
  style's heading (Michael, 17 Nov 2026). It belongs to the style, never to a
  frame. `review_feedback` lists them under `styleComments` (style, body, by,
  round) and counts them in `counts.styleComments`. Michael resolves or
  deletes them on the page.
- **Comment**: text on a frame by the director, a viewer, Michael or an agent
  ("Studio agent"). One comment written on several frames at once is one row
  per frame. A comment can be resolved (handled) and reopened.

Every frame has a short code, `CA-` and the last six characters of its asset
id (`CA-8HQF6Z`). The director quotes these codes. The tools accept a code
wherever they take a frame; when one code names two frames they say so, and
you use `asset:<id>` instead.

## Tools

| Tool | What it does |
|---|---|
| `review_open` | Every project, or one: settings, reviewers, styles with recipes, folders with frame counts, rounds. |
| `review_items` | The frames of a round (default: the draft, else the current one), by folder, section or style; with `frame`, its making-of. |
| `review_feedback` | Likes, dislikes and comments, newest first, with code, folder and style; a per-frame summary; style likes and dislikes; one frame's thread. |
| `review_setup` | `op` project, folders, reorder_folders, delete_folder, invite. |
| `review_promote` | Gallery frames into the draft round, by folder and style; `dryRun` suggests. Held by default. |
| `save_asset` / `save_assets` with `project` | New pieces into the gallery and the draft round (held) in one call: references/projects.md. |
| `review_organize` | `op` move, remove, reorder, replace in the draft round. |
| `review_round` | `op` draft, publish, set_current, discard_draft. |
| `review_comment` | `op` add (reply as the studio agent), resolve, reopen, delete, mark_seen. |

All of them call `POST /api/agent/review` with an `action`. Reads need
`gallery:read`; changes and invite links `gallery:write`; deleting a draft
round, an empty folder or a comment `gallery:delete`.

Names resolve for you: a folder by id, slug or name (add `section` when a
slug is in two sections); a style by `style:<id>`, its review label or the
world style's name, any case; a round as `"draft"`, `"current"`, `"v0.2"` or
`2`.

## The round lifecycle

1. **Draft.** The first promote starts a draft as a copy of the current round
   (or `review_round {op: "draft"}` starts it now; `round` copies an older
   one instead). Everything an agent changes lands in the draft. The director
   sees nothing of it. Michael approves or discards the frames that wait.
2. **Publish.** On the page Michael's "Send round to producers" offers three
   ticks, all on by default (Michael, 17 Nov 2026: "promote to the version
   public that producers can see when I'm done with discardings"): send the
   frames still waiting too (everything he did not discard, approved as they
   go out; `includeWaiting`), show the hidden styles those frames are in
   (`showStyles`), and email the reviewers (`notify`). The email goes from
   Michael's Gmail through ClawLink (Convex env `CLAWLINK_API_KEY` and
   `REVIEW_MAIL_CONNECTION`), one plain-text note per reviewer with a link to the
   project's public address (an HTML card went to Spam in the test); `convex/reviewMail.ts`. Agents pass the same
   three flags only on his word. A fourth choice at the top of the dialog
   (Michael, 17 Nov 2026) is "Update v0.x", the default, or "New round":
   updating puts the frames into the round the director sees now, which
   keeps its label, comments and likes (`intoCurrent`); waiting and
   discarded frames still stay with him in the next draft.
   `review_round {op: "publish", title, note, confirmed: true}`
   makes the draft the current round (on the page: "Send round to
   producers"). Only approved frames go out; the answer's `held` and
   `discarded` count the frames that stayed with Michael in the next draft.
   The title and note tell the director what changed, in plain words. Frames
   not in the round before show as new.
3. **Roll back.** `review_round {op: "set_current", round: "v0.1",
   confirmed: true}` shows an earlier published round instead; the same call
   goes forward again. Nothing is lost.
4. **Discard.** `review_round {op: "discard_draft", confirmed: true}` throws
   the draft and its items away. Published rounds are untouched.

`confirmed: true` means Michael said to do it in this session. Without it the
call is refused. Never publish, roll back or discard on your own judgement,
and never on the real project to test something.

## Prepare a round from a world

1. `review_open {project}`: the styles in the carousel, the folders, the
   draft if there is one. `open_world` and `list_styles` give the world's
   own styles and shelves.
2. A style the round needs but the carousel lacks: add it with
   `review_setup {op: "project", styles: [...]}`, every style in carousel
   order, with the label Michael chose. Missing folders:
   `review_setup {op: "folders", folders: [{section, name, area, note}]}`.
   Repeating a folder's name updates it, never doubles it.
3. Find the frames: a style's frames with `get_style {style, frames}`,
   frames of a place or person with `search_gallery` / `list_assets_page`
   inside the world. Only frames Michael kept go in.
4. `review_promote {project, frames, dryRun: true}` shows each frame's
   suggested folder (a folder named like one of its shelves) and style (the
   review style whose shelf holds it) and whether it is already in a round.
5. Promote: `review_promote {project, frames, folder, style}` per folder.
   Leave `folder` out to use the suggestions; frames with none come back as
   `unplaced`. Leave `style` out to use the shelf's style. A frame already in
   that folder of the draft is updated, never doubled.
6. Check with `review_items {project, round: "draft"}` and look at the
   pictures with `preview_assets`. Arrange with `review_organize` (move,
   remove, reorder).
7. Show Michael what the draft holds (pictures, plain words) and wait for his
   go. Then publish with a title and a note.

## Styles are gallery styles

A review style is a world style (`list_styles`, `get_style`), never a label
of its own. Promoting a frame into a style, or moving it to another style in
the draft, files it onto that style's shelf in the gallery (and off the
style shelf it left), journaled under the session `review-<project>`, so the
styles page, `get_style` and the review always agree. `world_undo` reverts
it. Frames of another world are skipped, never moved. A style is one exact Midjourney recipe: the same moodboards, profiles and
--sref (Michael, 6 Nov 2026). Frames made with a different moodboard or
profile are a different style even when they look alike: read each frame's
prompt, group by its codes, and give every group its own `save_style`
record (recipe, template, covers) before promoting. A style needs at least 8
frames; a recipe with fewer is not a style yet and stays out of the review. Its
own frames wait until there are 8. Edits (Midjourney --edit inpaint, clean-up
edits) keep their source frame's style. A mislabelled frame in a published
round is corrected with `review.restyleInRound`. Director labels are
plain words ("Bright day", "Painted panorama"); recipes and codes stay with
the owner and agents. On the owner's page a style shows one quiet line (its
`line`, else its template) with a copy control for the full prompt; the
parameters, moodboards, codes and the other recipes ("near:", exceptions)
sit behind a closed Details toggle (Michael, 15 Nov 2026: the recipe cards
cluttered the page).

## Two ways to read a round: Styles and Locations

The top bar's switch, "Locations · Styles", regroups the same frames in the
same layout (Michael, 17 Nov 2026: "styles should be default now ... I don't
want to change the layout"). The folder list stays on the left, the style
carousel on top, the filter, size and rounds where they are.

- **Styles** is the default view. It puts one section per style in carousel
  order, across the places on screen. Pick a place in the folder list to see
  only that place in every style. Inside a style the frames run in folder
  order (script order of the places), so every style reads in the same place
  sequence. A frame in two folders shows once per style. For the owner, each
  heading carries the style's one-line look and a "hidden" tag on hidden
  styles.
- **Locations** (`?mode=locations`) is the folder view: one section per
  place, or one per style inside a single place. Old `?mode=styles` links
  open Styles.

The heading names the grouping (Michael, 17 Nov 2026): in Styles it reads
"By style · N looks / All styles", a place's name with "All styles · N
looks", or a style's name with "Style · <place>"; in Locations it reads
"Locations / All locations" or the place.

The carousel: arrows and a soft fade on a side with more styles, the mouse
wheel scrolls it sideways, the chosen style slides into view, and the keys
`,` and `.` step to the previous or next style (`−` / `+` change the frame
size).

**PDF** in the header saves what is on screen, in the same order (Michael,
17 Nov 2026: "make sure that the pdf packages in the same view as we have on
the app, in the same sorting way"). In Styles it is the style book: one
section per style. In Locations it is one section per place (or per style
inside a place), honoring the folder, style and filter on screen. Options:
all sections or only the first, and 1 / 4 / 9 frames per page (default 4).
Each section starts on a new page. Pages are full bleed: an even grid of
16:9 frames edge to edge fills the width and 90 % of the height (a 16:10
page), and a 10 % strip on top carries the section's name, frame count and
page number, plus the owner's one-line look for a style. Obsidian ground,
Linen type. Frames are JPEG-compressed at their cell's size. It never holds
discarded frames. Files are `<project>-style-book-<round>.pdf` or
`<project>-<view>-<round>.pdf`. Thumbnails come through the page's own
`api/download?thumb=<key>`.

In the Locations view, where frames of several styles share the screen,
hovering a frame shows its style bottom-left: the world style's name for
the owner, the review label for a reviewer.

## The tour

A producer, the director or a guest opening the review for the first time
gets a short tour (Michael, 17 Nov 2026): the page dims and one part at a
time is lit, with a card saying what it is and what to do there: locations
in the left list, the Locations · Styles switch, the style cards, Like style
and Dislike style, comments on a whole style, one frame and its keys, the
rounds, and where help lives. Next, Back, Skip, arrows and Esc work. Steps
whose part this person does not have (no voting for a guest) are left out;
on a phone the folder button stands in for the folder list. "How it works"
plays it again from the "?" menu of the top bar. Michael gets it only from
there. It is
remembered per browser (`rv-tour:<slug>:1`). `components/review/Tour.tsx`.

## People

Reviewers carry a name and a `title` ("Director · Sula Entertainment",
"Producer · Fantasy Studios"); the page shows their avatars on the frames
they liked or commented on. Add one with
`review_setup {op: "project", addReviewers: [{email, name, title}]}`; a
person with two Google accounts is listed once per email.

## Read the director's feedback and act on it

1. `review_feedback {project, onlyNew: true}` reads what came in since
   Michael last marked it read; `since: <cursor>` reads what is new since your
   own last call. `who: "reviewers"` keeps only the director and viewers.
   `frames` sums it per frame: who liked, who disliked, open comments.
   `styles` sums the style verdicts (style label, who liked, who disliked) and
   `styleVerdicts` lists them with role and round. A liked style is a look to
   keep developing; a disliked one is a look to stop putting in rounds (ask
   Michael before dropping it).
2. A dislike or a comment asking for a change is work: a targeted edit
   (`edit_asset`) or a new generation in the frame's style, saved in the
   world as usual. A like is a keep: do not regenerate it.
3. Put the new take in the draft with
   `review_organize {op: "replace", items: [code], with: "asset:<new>"}`. The
   old take stays as the frame's earlier version; its likes and comments stay
   on the old asset.
4. Reply under the frame with `review_comment {op: "add", frames, body}` in
   plain words ("New take with the warmer window light, in the next round"),
   and resolve the comment once it is handled. Tell Michael what you did.
5. Leave `mark_seen` to Michael: it clears his unread count.

## Rules

- Art-director scope first (Michael, 9 Nov 2026): frames on a project's
  art-director shelf (references/projects.md) go into a round only on his
  word; `review_promote` needs `confirmed: true` for them. Briefs and recipes
  never reach the director.

- Publishing, rolling back, discarding a draft, changing reviewers, owner
  emails, the address or the labels: only on Michael's word.
- Never like or dislike, frames or styles. Verdicts are the director's and Michael's.
- Invite links go to Michael; he sends them. Never email or post one.
- Everything the director reads is plain words: labels, captions, folder
  notes, round titles and notes, agent replies. No ids, tool names, prompts,
  model names, flags or codes other than the frame codes he already sees.
- Test on `cassandra-test`. Read the real project freely; change it only for
  Michael's actual round.
