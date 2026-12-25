# Changelog

## 0.55.1 (25 Dec 2026)

- **Daily Style Spotlight layout & link fix:** Positioned the card and collapsed `Daily style` pill cleanly above the `ALL EDITS` dock (`bottom: 74px`) so they never overlap, and fixed Gallery link URLs to use the bare gallery origin instead of appending onto `/api/extension/save`.

## 0.55.0 (25 Dec 2026)

- **Daily Style & Collection Spotlight on Midjourney:** Once per Prague calendar day, surfaces a random style, moodboard, or collection card in the bottom-right corner of `midjourney.com` drawn from the last **45 days (1.5 months)**, with a **10% chance** to resurface an archived or older (>45-day) look when available. Includes cover thumbnails, one-click **Use in bar** (appends `--profile` / `--sref` flags without submitting), **Open gallery / folder**, **Another** reroll, and **Hide for today** (collapses to a compact `Daily style` pill).

## 0.54.9 (25 Dec 2026)

- **Stop unexpected Midjourney folder redirects:** **Auto-open folder** is now opt-in (off by default) and never pulls you out of a Midjourney folder you are already working in when browsing threads or on auto-next after sending a prompt. The `↗ MJ: <Folder>` pill still jumps on click whenever you want.
- **Grow (`⌥X`) preserves your active Midjourney folder:** Queuing prompts from Grow binds the new thread to the Midjourney folder you are currently in (instead of falling back to another world's folder such as Cars), and clicking **Open queue** opens that new thread directly.
- **Writer models updated (Fable 5.2, Opus 5.6, Gemini 4 Neon):** Added **Gemini 4 Neon** (`google/gemini-4-neon`, vision-capable) on Cloud · fal and Cloud · Pika across Grow, Describe, Quick Edit, MJ Queue chat and Image Edit, and upgraded Cloud · Pika's Fable to **Fable 5.2** and Haiku to **Haiku 5.5** alongside Opus 5.6 / Fable 5.2 on This Mac and Cloud · fal.

## 0.54.8.4 (24 Dec 2026, local)

- **Default all-random mode (`RND`):** Random now defaults to `RND` (any profile, any moodboard, any combination across all worlds), weighted toward 1–2 profiles + 1 moodboard (~64%) with smaller odds for single-kind mixes and bigger profile+moodboard stacks.
- **All worlds pool:** Rerun random and Queue `Random mix` can draw across all active profiles and synced moodboards without requiring a single world first.

## 0.54.8.3 (24 Dec 2026, local)

- **MJ Queue chat writer picker:** Replaced the static writer label in the MJ Queue thread chat header with an interactive dropdown (`This Mac`, `Cloud · fal`, `Cloud · Pika`, all models), synced with Grow, Describe, Quick Edit and MJ settings.
- **Local Mac agent one-click fallback:** When Cloud · Pika or Cloud · fal fails in MJ Queue chat, Grow, Describe, or Quick Edit, the error bar now offers **This Mac** (local agent) alongside the other cloud provider.

## 0.54.8.2 (23 Dec 2026, local)

- Random recognizes AIZEK as The End of Eternity. When a world has no synced board of its own, Random can use its matching “World · MB+P” gallery preset with a registered profile.

## 0.54.8.1 (23 Dec 2026, local)

- Includes the Comet and Midjourney folder fixes for random moodboards, current parameter chips, keyboard shortcuts and duplicate installs alongside the 0.54.8 writer update.

## 0.54.8 (22 Dec 2026)

- Writer (Grow, Describe, quick edit): Opus and Sonnet are now Opus 5.6 and Sonnet 5.6 on this Mac and on Cloud · fal. Cloud · Pika stays on 5.5 until Pika lists 5.6. The writer bridge is 1.7.0.

## 0.54.7 (22 Dec 2026)

- **MJ Queue auto-folder navigation:** Threads now resolve their target Midjourney folder (`thread → style → world`, set via `queue_mj_prompts`, `set_mj_folder`, or the new inline folder bar). When **Auto-open folder** is enabled (on by default), opening a thread or clicking **Next** / **Put in bar** automatically navigates the Midjourney tab to `https://www.midjourney.com/folders/<id>` before placing the prompt in the Imagine bar, so generated jobs land organized in the right project/style folder from click one.
- **One-click folder binding:** Added a folder status pill (`✓ MJ: <Folder>` / `↗ MJ: <Folder>`), a one-click **Use open folder** button when viewing any Midjourney folder, and an inline **Set / Change** form to link a thread or set a world default.

## 0.54.6 (21 Dec 2026)

- **Rerun random fixed after moodboard dock removal:** Added an inline World picker right inside the Midjourney Create Rerun random bar, synced with the active MJ Queue thread's world so Random works out of the box without the old dock.
- **Rerun random reliability:** Added a DOM prompt+chips fallback when Midjourney job metadata is unavailable, kept floating status/error feedback visible even if the hover row closes mid-request, fixed stale hover-close timers, and surfaced runtime errors instead of failing silently.
- **Requeue / Adjust:** Added a one-click **Random mix** button in the Profiles row to roll a fresh moodboard + profile combination from the world.

## 0.54.5 (21 Dec 2026)

- MJ Queue composer: block `nhwnqau` (`CINEMATIC`) alongside `n9iqix8` (`AndromedaCartoon`) and omit `--edit` attachments on `--v 9` with a clear warning.

## 0.54.4 (21 Dec 2026)

- Removed the Midjourney moodboard/profiles dock panel under the Imagine prompt bar (and its Dock keys editor in MJ settings). Open Midjourney tabs retire any previously injected dock automatically on update.

## 0.54.3 (21 Dec 2026)

- Grow (`Story` move and system prompt): writes separate, unconnected standalone story scenes instead of trying to stretch one continuous multi-shot story across prompts (Midjourney drifts characters and locations across jobs).

## 0.54.2 (21 Dec 2026)

- MJ Queue: added a prominent "Hide done · N" toggle in the Threads header (and a compact "N done threads hidden · Show" bar at the bottom of the list when active) so finished threads can be hidden out of the way and brought back in one click.

## 0.54.1 (16 Dec 2026)

- The dock passes the selected world to Quick Edit. Grow and Describe read local notes by the exact world key. Film notes stay out of 3D and Art Deco.

## 0.54.0 (16 Dec 2026)

- Random now uses the selected level in the queue and supports worlds with moodboards alone. Boards saved by Midjourney ID are available alongside short codes.
- Use + Params to vary existing creative settings with a mix. Params only keeps the current look.

## 0.53.1 (15 Dec 2026)

- The queue checks for changes every 30 seconds. Failed refreshes retry, and writer errors appear in the open thread.
- Combined edits keep the new aspect ratio and other settings. Removing a Gallery style reference leaves the others in place.
- Manual image edits use the proposed original or take and the requested references, including an empty list.

## 0.53.0 (12 Dec 2026)

- MJ Queue: mass-drop any parameter, a specific style ref (`--sref`), all style
  refs, or a specific profile from every prompt still to send, right from the
  thread's params bar (with one-click Undo). Removing one specific style ref
  keeps every prompt's other style refs intact.
- MJ Queue: upgraded Requeue / Adjust flow (`Requeue / Adjust…` at the top and
  `Requeue with adjusted params…` beside `Requeue all N`). Pick `Sent`,
  `Whole thread`, a specific run, or `Pick some`; drop or add individual style
  refs, drop specific or all parameters, toggle Raw/HD, clear or change aspect
  ratio (including `4:3` and custom ratios), stylize, chaos, weird, exp, and
  extra flags before queueing the new run.

## 0.52.2 (10 Dec 2026)

- MJ Queue: one-click "Requeue all N" button in the Sent tab and when a
  thread's "To send" tab is finished. Deduplicates repeated runs so each
  prompt is queued once in original order, keeps sent jobs and frames intact,
  and moves "Change look…" beside it (scrolling the rerun form into view).

## 0.52.1 (9 Dec 2026)

- Rerun keeps Midjourney V9. A rerun turned every version other than 8.2,
  --v 9 included, into --v 8.2; now only older versions (8.1, 7 and below)
  become 8.2.

## 0.52.0 (9 Dec 2026)

- Image agent works on several pictures at once. Give one picture a task,
  open the next with ⌥Z and give it another: the first keeps running. Each
  picture is busy only for itself, and the box clears as soon as you send.
- A dock in the bottom-right corner of midjourney.com shows every picture
  with something going: a spinner while the agent thinks or a run works,
  then a coral count of the takes that came back. Click one to open it.
- All edits (⌥⇧Z, the dock's ALL EDITS button, or "All edits with their
  pictures" in the card's menu): every edit with its original, what is
  running, what was kept and its newest takes. Click an edit or a take to
  open it there.
- Nano Banana 3 is an edit model (key 4 in the card; Nano 2.1 moves to the
  list). It runs on fal at about $0.06 a take, 2K.
- The agent decides the work itself: as many runs as the request needs (up
  to six per answer), 1–4 takes each, the model per run, which picture each
  run edits and which references it gets (the original, any take, the
  edit's references, or pictures it read in the gallery). A step can wait
  for another ("fix the window, then the reverse view of the fixed room").
  The default limit is $2 a send (up to $10), all of it run by itself.
- Keeps also land in the Laniameda Studio project named like the picked
  world (the NOVEMBER world → Studio's November), unless you pick another
  project or No under "Keeps go to".
- Up to 4 takes a run (⇧1–⇧4).


## 0.51.8 (7 Dec 2026)

- Fixed: the dock under Midjourney's prompt (worlds, profiles, Save preset,
  Random, Lock) covered Midjourney's own row under the prompt box (Image,
  Attachments, Styles, Personalization, Settings). In Midjourney's newer
  composer that row sits outside the box the dock measured, so the dock
  started right on top of it. The dock now measures the whole composer, box
  and row, sits just below the row and lines up with the box's edges.

## 0.51.7 (6 Dec 2026)

- Fixed: after Michael sent a prompt he had picked from the middle of a MJ
  Queue thread, Enter put the thread's first open prompt in the bar (an
  earlier one) instead of the next one. The prompt just sent was taken out of
  the list before the next was looked up, so its place was lost and the
  search started from the top. Now the next one is the one after it, on the
  page and in the side panel; only when nothing is left below does it wrap to
  the top.

## 0.51.6 (6 Dec 2026)

- The dock under Midjourney's prompt (worlds, profiles, Random, Lock) shows
  only while the caret is in the prompt. It opens when Michael clicks or types
  in the prompt (Midjourney focusing the prompt by itself no longer counts)
  and folds away as soon as focus goes anywhere else. Hovering the dock no
  longer holds it open, and it hides while one of Midjourney's own popups
  (Attachments, Styles, Personalization, Settings) is open, so it never
  covers them.

## 0.51.5 (5 Dec 2026)

- MJ Queue shows every thread by default, finished ones below the open ones.
  Before, it showed only threads with prompts left to send, so a thread
  vanished from the list the moment its last prompt was sent and looked
  deleted. The toggle now reads "All threads" / "Open only"; everyone starts
  on All once (new setting key).

## 0.51.4 (5 Dec 2026)

- Fixed: a Rerun random dice on every tile of Midjourney's Organize grid.
  Rerun random now shows on Create only, and only beside a job's prompt or
  settings; going from Create to Organize takes the buttons away.

## 0.51.3 (5 Dec 2026)

- Rerun random on Midjourney's newer feed joins Midjourney's own hover row
  (Rerun · Use · Trash · More) as one more button, so it takes no room: a
  dense prompt keeps all its lines, and Midjourney's row is never covered.
  One click reruns at the saved level. The level, lock and sref open in a
  small panel floating above the button while the pointer is on it, and it
  stays open while its note shows. When the row is full, the button shows
  the dice alone. The older feed (no such row) keeps the bar under the chips.

## 0.51.2 (5 Dec 2026)

- Fixed: Enter in Midjourney sent the prompt, but the MJ Queue neither marked
  it sent nor put the next one in the bar. The page still remembered an older
  prompt (from another thread, or one put in the bar some other way) and
  dropped the one he sent as "another prompt". Now his Enter, or a click on
  Midjourney's send button, finds the prompt in the bar among the queued ones:
  the panel's open thread first, then every live thread. Among the variants
  of one shot (1, 1.1, 1.2) the pictures decide which one it is. It is marked
  sent and the next one of its thread goes in the bar.
- Fixed: prompts were marked sent that never went to Midjourney (bursts of
  3 to 10 a second apart on 4 Dec). A prompt now counts as sent only when
  Midjourney empties the bar; a bar still holding it, edited or not, does not.
- Fixed: one Midjourney job was recorded on several queued prompts (1, 1.1
  and 1.2 all carried the job of 1). A job now goes to one prompt only.

## 0.51.1 (4 Dec 2026)

- Fixed: on Midjourney's newer Create page the Rerun bar sat in the toolbar
  under the prompt box, and dice buttons covered a job's settings chips. The
  newer page draws tiny pictures inside those chips and in that toolbar (style
  pictures, profiles, attachments), and each one was taken for a job. Now only
  a job's own pictures get a bar, and nothing inside Midjourney's prompt block
  does. Every job has its bar under its own settings again.
- Fixed: the "Next prompt" pill sat on top of Midjourney's own bar for
  selected pictures ("Selected: 293 … More"). It now rises just above
  whatever Midjourney pins at the bottom of the page, and stays hidden on
  pages with no prompt box.

## 0.51.0 (4 Dec 2026)

- Image agent (⌥Z or ⌥F on a frame). The card opens with the cursor in the
  field. Write what you want in your own words and press Enter: the agent
  writes the edit prompt and runs it on Seedream 5.5 with the frame and the
  references you dropped in. It runs edits up to $0.20 a send without asking
  (the gear changes that); above it you get a Run button with the price. Tab
  switches to Direct, where your text goes to the model as written.
- The writer falls back by itself: this Mac first, then fal, then Pika. The
  answer says who wrote it when the first choice did not answer.
- To Midjourney (M) on a take. The card describes the take, adds the original
  frame's own codes (--sref, --profile, --stylize, --ar, --v) and writes the
  command into the Imagine bar. It never presses Enter. A switch decides how
  the take goes along: as an image prompt, as a style reference, or not at
  all. Edit the words or the codes and the bar follows without moving your
  cursor. Q holds the command in the MJ Queue, C copies it, W writes the
  description again.
- Drag a take from the card into Midjourney's prompt box.
- Keep (1) saves the take to the gallery in the world or collection named on
  the "Keeps go to" line, and into a Laniameda Studio project when you pick
  one there. 1 on the original keeps the Midjourney frame itself.
- G grows a set from the take, R runs again, F sends it to Fantasy. Every take
  has a name (r1t2) and the original has its frame id; N copies it.
- The bottom line of the card shows the keys that work right now, and says so
  when the cursor is in Midjourney's box.
- Fixed: every message to the agent failed while Gallery reading was on.
- Fixed: the queue dock at the bottom of the page no longer covers the card.
## 0.50.2 (4 Dec 2026)

- Fixed: nothing reached the Imagine bar on Midjourney's newer prompt box.
  Midjourney took the "What would you like to imagine?" hint off the box
  itself, and the extension found the bar by that hint. So Enter no longer
  brought the next queued prompt, and Next, Skip, Test, Random, Rerun, Grow,
  Describe, quick edit and the presets dock all saw no bar. The bar is now
  found by its own id, then by the older hint, then by its label.

## 0.50.1 (4 Dec 2026)

- Rerun random works on Midjourney's newer Create feed too. Midjourney shows
  some sessions a new layout and others the old one, so the bar handles both.
  The new layout writes its settings value first ("25 chaos", "3:2 AR",
  "450 strength"), and the bar now reads those as well as the old
  "chaos 25" form.
- The bar never lands in the toolbar under the Imagine bar any more. It only
  takes the words and settings beside the job's own pictures, and stops
  looking before it reaches the Imagine bar.
- When a job shows no prompt or settings beside it (prompts only on hover),
  the bar turns into the dice button in the corner of the job's pictures. It
  opens into the full bar on hover.

## 0.50.0 (4 Dec 2026)

- MJ Queue: build a command from pieces. Click any picture on a queued prompt
  and it goes into the Imagine bar next to what is already there: a style ref
  as `--sref`, every other picture as an image prompt. Shift-click uses the
  other role. Click it again to take it out. Pictures already in the bar get
  a coral ring.
- The same for profile codes: click `-p code` to add it to the bar or take it
  out.
- Each prompt has an "Into the bar" row: Prompt puts only the words in the
  bar, Settings puts only the flags (a flag already there takes the new
  value). Nothing is sent; Put in bar still puts the whole command.

## 0.49.0 (4 Dec 2026)

- MJ Queue: Duplicate on a thread copies every prompt into a new thread,
  "<name> · copy", in the same world, all queued and ready to send. The
  thread you copied stays as it was. The copy opens right away.
- MJ Queue: Clear profiles on a thread takes every profile and moodboard off
  the prompts not sent yet, after one confirm. Sent ones keep theirs. Undo puts
  them back. Each prompt not sent yet has its own No profiles button too.
- The Run again card has Clear all next to the moodboard and profile chips.

## 0.48.1 (2 Dec 2026)

- The gallery moved to gallery.laniameda.com after laniameda.space lapsed.
  A saved API URL on the old address rewrites itself to the new one on the
  next call, so nothing needs re-entering. The extension stays off both
  addresses.

## 0.48.0 (1 Dec 2026)

- New Keys tab in the side panel. Add as many fal and Pika keys as you like,
  name them, put them in order, pause one or remove it. Each shows its last four
  characters, its balance and which one is in use now.
- Keys rotate. A job takes the first working key. When fal or Pika says a key
  is out of credit or refuses it, that key is skipped for a few hours and the
  same job goes to the next key. This covers in-place edits, the fast helper and
  the cloud writer. Polls and bills always use the key that sent the job.
- Magnific: connect more than one account. Edits move to the next account when
  one runs low on credits.
- Dreamina: the tab shows whether the Dreamina CLI on this Mac is installed and
  signed in. Sign in opens Dreamina's approval page, and the writer bridge
  finishes the sign-in by itself. This needs writer bridge 1.6.0: run
  `extension-writer/install.sh` again.
- Keys are sealed in the gallery, so every copy of the extension (MacBook,
  iMac) shares them. The Dreamina sign-in belongs to each Mac.

## 0.47.0 (30 Nov 2026)

- Character sheets come out the same way from every writer: Grow, quick edit,
  Make it ours / describe, the Queue chat and the image edit chat. Each one
  writes your locked sheet: the whole figure in three-quarter view on the left,
  a large head-and-collar close-up on the right, one plain dark charcoal
  backdrop, one character, no lettering, never a turnaround. This holds even
  when you have saved your own writer prompt.
- Grow has a new move, Sheet (key S): six sheets of the people in the frame
  (three each when there are two), always landscape 3:2, keeping the frame's
  sref, profiles and settings.

## 0.46.3 (26 Nov 2026)

- A Niji 8 prompt leaves your personal profiles out (CAS Main 1, GLOBAL and the
  rest), because Midjourney accepts them only with V8. Moodboard codes stay. The
  prompt shows a note saying which profile was left out.

## 0.46.2 (25 Nov 2026)

- Niji 8 works in the Queue: a prompt with `--niji 8` goes out as Niji 8
  instead of being switched to `--v 8.2`. Niji 6 and 7 are still switched.

## 0.46.1 (25 Nov 2026)

- A run the agent starts shows right under its answer, not above it.

## 0.46.0 (25 Nov 2026)

- The image edit card's conversation shows every run with its takes, in the
  order they happened. Click a take to look at it and talk about it: your
  next message is about that picture.
- The agent sees the whole conversation (every run, which takes you kept or
  dropped, your notes) and answers with buttons: run the next edit, add a
  Midjourney prompt to your Queue, or save a take to the gallery.
- The agent runs its next edit by itself when it costs no more than its limit
  (Runs ≤ $0.20 by default; pick another limit or Suggests only in the agent
  box). Queue and save always wait for your click.

## 0.45.2 (25 Nov 2026)

- The MJ Queue rail groups threads into projects: threads whose label starts
  with the same name ("HEEL · the kitchen", "HEEL · the drive") sit in their
  own HEEL group beside the world's other threads. Two threads make a project;
  a world's own name never does.

## 0.45.1 (25 Nov 2026)

- Opening the image edit card (⌥Z) puts Grow (⌥X) away again. After the
  extension updated itself, a second copy of each card script replaced the
  hooks the cards use to close each other, so Grow stayed open underneath.

## 0.45.0 (25 Nov 2026)

- Image edit (⌥Z) works again: every gallery read with a query in its address
  (the frame's thread, the model list, run progress, Recent) answered 404,
  so threads never loaded, Run stayed off and takes never came back.
- Opening a frame no longer creates an empty thread; the first Run or Ask
  does. Threads are named after their prompt, with their age, and Forget
  removes one. Typing is never replaced by a thread that loads late.
- A cleaner card: the picture keeps its size (the card scrolls), the prompt
  and Run come first, the agent sits in its own box below, and the drop zone
  shows only in the side panel before a picture is open.
- Grow's Recent pictures and the caught describes are the same in every
  browser: each list is merged with the gallery's copy (new extensionHistory
  table and /api/extension/history).

Requires the matching Convex functions and frontend route.

## 0.44.0 (24 Nov 2026)

- Option-Z on a Midjourney image opens its editing conversation. Option-F
  still works. The new Edit image tab accepts a dragged Midjourney image.
- Ask the agent for a prompt, review or edit the draft, then Run with
  Seedream 5.5 (default), Krea 3, GPT Image 2.6 Flare or Nano Banana 2.1.
  Choose 1, 2 or 3 takes. Chat uses the existing Mac/fal/Pika writer choice.
- Threads keep the original, selected source, chat, prompts and every run
  in the Gallery backend, available on both Macs and through Gallery MCP.
  Editing a take continues the conversation; Original returns to its source.
- Gallery access starts off. Enable the switch or say "Use my gallery".
  The agent uses the live MCP reading tools and records its reads in chat.
  Writing, stars and publishing are not included. Images still require Run.
- Local writer 1.5.0 omits Midjourney version rules for image-edit requests.

Requires matching frontend routes and Convex functions before installation.

## 0.43.4 (23 Nov 2026)

Every prompt is its own picture; only your world
- Grow, quick edit and the thread chat never write words that point at
  another view ("reverse", "looking back", "the same", "this frame"):
  Midjourney starts each job from nothing. Each view is described as the
  camera sees it. Such words belong only to edit prompts for a model given
  the image (Seedream 5.5 Pro). If one slips through, the Grow card says
  which prompt.
- Grow's world picker has its own row, WORLD, and starts on No world. A
  world is used only when you pick it; the world the frame's codes point
  at shows as "fits this frame" and a "Use …?" button, never loaded by
  itself. Quick edit reads only the world on its chip (none by default).

## 0.43.3 (23 Nov 2026)

Grow writes more, and shots fit the world
- Every Grow move writes at least six prompts: Angles, Close-ups, Wides,
  Cast and Props 6; Story, Cinematic scene, Cinematic location and Location
  7; World kit 8; Replay 10. A typed idea writes 6. Each move lists more
  distinct shots, so the extra prompts are new views, not repeats.
- Shots on Random draw a varied set (one of each shot type first), one shot
  per prompt, up to 10. With a collection picked under "from", Grow draws a
  random set from it on Auto too.
- The writer keeps each shot's camera and kind of moment and plays it with
  the world's own people, places, costumes and props; the film's people,
  places, clothes, cars and era never come through.

## 0.43.2 (23 Nov 2026)

Run again, in plain words
- "Rerun…" is now **Run again…**, and its card says what will happen in one
  sentence: "Makes a copy of all 20 prompts from Run 1 and changes only what
  you set below. Run 1 stays as it is." Under it, live: "Run 2: 20 prompts.
  Adds ANDROMEDA · Chiseled Golden. Stylize 400 → 750."
- Moodboards and profiles show by name with their cover picture; × takes
  one out, "+ Add" lists the world's others by name. No codes to type.
- Stylize is a slider, aspect a row of presets, Raw and HD switches. Sref,
  chaos, the opening words and a note wait under "More".
- Codes in the runs line read as names too.

## 0.43.1 (23 Nov 2026)

- Thread chat without boxes: your messages are the only bubbles; the
  agent's answers sit on the ground as plain text with their change lines,
  and the chat has hairlines instead of a card around it.

## 0.43.0 (23 Nov 2026)

MJ Queue: a chat per thread, and reruns as runs
- **Chat** under every thread's title: write to the agent ("make the next
  ten darker", "add a reverse shot of the patio", "swap the profile to CAS
  Main 1", "rerun all at stylize 750") and it changes the thread: edits,
  adds, skips, moves, sets a recipe on the prompts to send, or queues a
  rerun. Each answer lists what it changed. The writer runs where the
  writer pick says (This Mac, Cloud · fal, Cloud · Pika); when it fails, the
  message stays waiting and the card offers the other place. Agents on MCP
  read and answer the same chat; the history stays with the thread.
- **Runs**: a timeline of runs under the title (All · Run 1 · Run 2 …); a
  click shows one run, hovering shows what it carries and what changed.
  Cards show R1, R2 … once a thread has more than one run.
- **Rerun…** opens the next run's recipe, filled from the run you rerun:
  profiles and moodboards, sref, keyword opening, stylize, chaos, aspect,
  Raw / Standard, HD, and why. Queue all of a run or only ticked prompts.
  The earlier runs stay as they were, with their jobs and frames.
  "Change N to send" puts the same changes on the prompts still to send
  instead. The sent tab's "Queue all again" became "Rerun as a new run…".
- Nothing is ever sent by itself: every job is still your own click.

## 0.42.0 (22 Nov 2026)

Random: levels and locks, one click each
- **Random level**, one pill that cycles on click: **MB** (only the
  moodboard changes, profiles stay), **P** (only the profiles change,
  moodboards stay), **MB+P** (1–2 profiles + one moodboard) and **WILD**
  (1–3 profiles + 0–2 moodboards). The same level drives the dock's ⌥R and
  every Rerun bar; ⌥⇧R and Extreme are always WILD.
- **LOCK**: one click locks the profiles and moodboards in the prompt (in
  the dock) or in that job (on the Rerun bar); they ride in every reroll at
  every level, and the random part fills around them. Another click
  unlocks. Locks are kept per world; locked chips in the dock wear a LOCK
  tag. Lock CINEMATIC, set MB, press ⌥R a few times: each roll shows the
  same profile under another moodboard.
- The queue's Random and Extreme keep the world's locked codes in every
  variant.
- The Rerun bar's Moodboard switch is replaced by the level pill (an old
  "off" reads as P).

## 0.41.0 (22 Nov 2026)

Writer: pick This Mac, Cloud · fal or Cloud · Pika
- **One writer pick for Grow, Describe and the quick edit**: Haiku · Mac,
  Sonnet · Mac (Opus and Fable too), Cloud · fal · Haiku 5.5 … and
  Cloud · Pika · Haiku 4.5 … Each cloud choice names the model that
  provider runs, in plain words. The single "Cloud" (fal, then Pika behind
  your back) and "Auto" are gone; an old "Cloud" pick reads as Cloud · fal,
  an old "Auto" as This Mac.
- The **Grow card** and **Describe** have one list grouped This Mac /
  Cloud · fal / Cloud · Pika. The **quick edit** has a place chip next to
  the model chip: MAC → FAL → PIKA.
- The writer never moves somewhere else by itself. When the chosen place
  fails (the Mac's writer is not running, fal or Pika is out of credit or
  refuses the key), the card says so and shows **Try Cloud · Pika …** (or
  fal) as one click, which switches the pick and writes again.
- MJ settings → Writer: **Runs on** is This Mac · Cloud · fal · Cloud · Pika,
  and the key row shows and saves the key of the cloud picked (fal or Pika).
- The pick is kept per Chrome user (synced).

## 0.40.0 (21 Nov 2026)

Writer: pick where the cinematic shots come from, or draw them at random
- **Grow card → Shots: Off · Auto · Random**, and a **from** list beside it.
  Auto is how it worked before: ask for shots, framing or an angle and the
  writer gets the closest saved shots. Random draws new shot layouts on every
  run, one per prompt, so a set comes back in different framings.
- **from** lists CINEMATIC SHOTS (the default), CINEMATIC and every
  collection under them, with how many frames each holds. A collection
  includes the ones under it. Frames that have no shot card yet are used by
  their description.
- The quick edit has a **SHOTS** chip with the same switch (one click steps
  Off → Auto → Random). It follows the collection picked on the Grow card.
- The status line under the card says what was read, for example
  "cinematic shots (4 random · NERVY — Night Rooftop Plates)".

## 0.39.3 (21 Nov 2026)

Midjourney: the Rerun bar never covers the prompt or the settings
- On short rows (wide pictures, four to a row) the bar was pinned over the
  bottom of the row, on top of the prompt, the settings chips and the
  moodboard link, so they could not be clicked. Now the bar stays on one
  line under the settings, goes compact in a narrow column (dice icon, MB,
  sref), and the prompt is shortened to whole lines to make room. Only on a
  very short row does it shrink to a dice button at the row's right edge,
  which opens into the full bar on hover.
- The "In the bar: …" note shows as a small card above the bar, so it never
  pushes the row's layout.

## 0.39.2 (20 Nov 2026)

Writer: your own fal key, and the Pika route works again
- **MJ settings → Writer → Cloud key · fal.** Paste a fal key and Save: the
  gallery checks it with fal and keeps it (sealed; only its last four letters
  show). A key with no credit is refused with its balance instead of failing
  later. The line above the field says which key the cloud writer uses now
  and how much is left on it.
- The cloud writer no longer sends a temperature, which newer models on Pika
  refused ("temperature is deprecated for this model").

## 0.39.1 (20 Nov 2026)

Midjourney: settings always readable on short rows
- Rows of square or tall pictures with a long prompt hid the job's settings
  (chaos, ar, raw, profile) and pinned the Rerun bar over the bottom. The
  prompt is now shortened to the lines that fit, so the settings and the bar
  sit under it in every row. Open the job to read the whole prompt.

## 0.39.0 (20 Nov 2026)

Rerun random on every Midjourney job
- Under each job's settings chips on the Create feed: **Rerun random**. One
  click puts that job's prompt back in the Imagine bar with 1–2 random
  profiles of the dock's world, plus one of its moodboards (**Moodboard**
  switch). **Sref** picks the style reference: the job's own, none, a random
  one of the world's styles, or one named sref from the world's styles and
  presets (`/api/extension/srefs`). Images, words and settings stay; an old
  `--v` becomes `--v 8.2`. Nothing is sent: your Enter runs it.
- The bar is always on screen: when a long prompt pushes it out of the row,
  it docks to the bottom of the row.

## 0.38.0 (20 Nov 2026)

MJ Queue: Enter always sends, deleted threads go to the Archive
- **Enter sends, every time.** Your Enter in the Imagine bar is now heard
  even after Midjourney redraws the bar, and even after the extension reloaded
  itself on an update (it finds the prompt in the bar among the thread's
  prompts still to send). The next prompt then goes in the bar as before.
  A slow send (the bar empties late) is waited for 12 s instead of 5 s.
- A prompt already sent from this page is never put in the bar again.
- **Delete thread** now archives it: the thread leaves the queue with every
  prompt, sent command and job id kept. **Archive** (top of the threads
  list) shows deleted threads; **Restore** puts one back. Agents read the
  archive with `list_mj_queue {archived: true}` and restore with
  `archive_mj_thread {restore: true}`.
- Grow: the writer button is now a model picker (Haiku, Sonnet, Opus,
  Fable). The pick is the default writer for Grow, Describe and the quick
  edit, same as MJ settings → Writer.

## 0.37.1 (20 Nov 2026)

MJ Queue always loads
- "Could not load the queue. Receiving end does not exist" came when the
  extension's background worker was asleep, restarting or reloading after a
  pull. The queue panel now waits for it twice and then reads and saves the
  queue straight from the gallery itself. A save is only re-sent when it
  never reached the worker, so nothing is written twice.

## 0.37.0 (19 Nov 2026)

Writer: pick the model, see the system prompt
- MJ settings → **Writer** sets one default model for all prompt writing:
  Grow, Describe and the quick edit. Haiku 5.5 (default), Sonnet 5.5,
  Opus 5.5, Fable 5.2 or DeepSeek V4.1. DeepSeek cannot see pictures, so
  Grow and Describe hand it to Haiku and say so.
- **Runs on**: Auto, This Mac or Cloud. The panel says whether the local
  writer is running and whether it can run the picked model. Opus and Fable
  on the Mac need the writer bridge 1.3.0 (`extension-writer/install.sh`).
- **System prompt**: each tool's own system prompt is shown as the gallery
  builds it today. Edit it there (saved as you type, sent with every call);
  Reset brings the gallery's version back. **World notes** are the per-world
  notes added after it, as before.
- **Show last sent**: the whole system prompt the tool's last answer was
  written with, world files included, with Copy.
- The model chip on the quick edit and the writer button on the Grow card
  step through the same models and change the same default.

## 0.36.1 (18 Nov 2026)

Saving on Midjourney
- Saving works on Midjourney again. It had been paused on midjourney.com from
  the side panel ("Pause on this site"), which hides every save button there
  while the moodboard bar keeps working, so it looked broken. This update turns
  saving back on there once.
- If saving is paused on Midjourney again, a small pill at the bottom left says
  "Gallery saving is paused here" with a Turn on button.

## 0.36.0 (17 Nov 2026)

Midjourney bar
- Presets no longer add themselves to your prompts. A preset goes in only when
  you click it or press its key, and only into the prompt in the bar. Picked on
  an empty bar it shows NEXT and goes into the next prompt you type, once.
  Saving a preset no longer turns it on.
- Pasted prompts and prompts from the queue, Grow or quick edit stay exactly as
  they came. Only what you type yourself gets the remembered moodboard and
  profiles.
- Bar keys no longer fire while you type in another box; holding a key runs it
  once.
- Esc, a click elsewhere, a page change or leaving the window closes the world
  list, hover pictures, Other worlds and the name box. After the extension
  reloads, the old bar and its leftovers are removed.
- New: ⌥R gives the prompt a random mix of this world's profiles and moodboard
  (1–2 profiles, up to 1 moodboard); ⌥⇧R a bigger one (up to 3 and 2). The
  ⟳ Random button does the same.

MJ Queue
- Sending with the mouse works: your click on Midjourney's send button marks
  the prompt sent, like Enter.
- Keyboard flow: ⌥⇧N puts the next prompt in the bar; after your Enter the
  next prompt of the thread goes in by itself, unsent. ⌥⇧S skips to the next.
  The extension never presses, clicks or submits anything on Midjourney.
- Test (⌥⇧T): one prompt once per profile plus once with none, as a new
  thread. Random ×N and Extreme ×N make N profile mixes of one prompt.
- Raw/Standard, stylize, aspect, chaos, weird and exp for a whole thread.
- Delete thread removes its prompts from the gallery.
- `--niji` goes out as `--v 8.2`; the AndromedaCartoon profile is stripped.

Grow (⌥X) and the describer
- Make it ours is gone.
- Describe takes a picture apart like a cinematographer (subject, shot, lens,
  composition, light, palette, materials, setting, mood) and builds a V8.2
  prompt from it.
- Use the picture as nothing, style ref, image ref or Edit. Each result varies
  one moodboard of the world and says which; your profiles stay.
- New moves: Location (L, six wide views of the same place), Cinematic scene
  (8), Cinematic location (9), Replay (0).
- "Replay previous prompts" gives the writer your last 10 Midjourney prompts to
  rewrite in this picture's look.
- The card stays open while you work in the bar; a click elsewhere folds it to
  a pill, and ⌥X on the same picture brings its runs back. Recent lists the
  pictures you grew before.
- The writer frames shots like a real film: one lens and one real light,
  locations always wide, close-ups part of the world. Dear Annete is half real,
  half new, with no brass, crystal lamps, mechanical hands or clocks.

Fast edit (⌥F), new
- Edit a Midjourney picture without leaving the page: Seedream 5.5, Krea 3,
  GPT Flare or Nano 2.1 on fal, 1–4 takes, price shown first. Keep saves to the
  gallery with its source; F sends a take to Fantasy Studio as a Seedance 2.5
  draft.

Phrase packs
- Twelve Dear Annete packs no longer carry brass, gilt, filigree, crystal lamps,
  armour or a mechanical arm. "Tower salon" is now "High room".

## 0.35.0 (15 Nov 2026)

- MJ Queue: never Midjourney v8.1 (Michael: "never use mj v8.1, do not let it
  happen"), nor V7 or older. A queued prompt that pins `--v 8.1`,
  `--version 8.1`, `--v 7` or older goes into the Imagine bar as `--v 8.2`,
  and the item says "v8.1 is not used: switched to v8.2". The omni reference
  warning no longer suggests pinning V7.
- Midjourney dock: a preset that pins `--v 8.1` or older sets `--v 8.2`, and
  a preset saved from the bar never stores an older version.

## 0.34.9 (15 Nov 2026)

- MJ Queue: the side panel reads the queue every 15 s instead of every 4 s
  (focusing the window or the panel still reads at once), and the gallery
  answers an unchanged queue with an empty 304. Each poll used to send the
  whole 1.2 MB queue again and used up the Vercel plan's transfer.

## 0.34.8 (14 Nov 2026)

- Midjourney dock: the key badges on the moodboard, profile and preset chips
  no longer pop up during everyday shortcuts. They show only while ⌥ is held
  on its own for 0.7 s; ⌘ and Ctrl alone never show them, and any other key, a
  click or a scroll hides them at once. The keys themselves still work.

## 0.34.5 (14 Nov 2026)

- MJ Queue: queue sent prompts again. On a thread's Sent tab, "Queue all again"
  copies every sent prompt back into the queue at the end of the thread (same
  words, codes and seeds), and each sent card has "Queue again". Set the
  stylize and send the round again to compare. The sent originals stay sent,
  with their jobs and filed frames; the copies carry an "Again" tag.
- MJ Queue: prompts left "In the bar" (put in the bar in an earlier session and
  never sent) count as still to send everywhere. Before, a thread holding only
  those showed "To send 2" while Next · Send stayed grey and the stylize slider
  said nothing was left.
- MJ Queue: a click on the stylize slider that changes nothing no longer
  freezes the panel until you click elsewhere.

## 0.34.4 (13 Nov 2026)

- MJ Queue: a thread never opens empty. Opening a thread loads its own
  prompts, and the gallery now sends every prompt still to send. Before, the
  list stopped at 500 prompts sorted by thread name, so the 21 Cassandra
  "Style · CAS …" threads showed in the list with nothing inside.

## 0.34.3 (12 Nov 2026)

- MJ Queue: one stylize for a whole thread. Under the send bar a Stylize
  slider shows the thread's value (or "mixed"); drag it and let go, and every
  prompt still to send gets that --stylize. Sent prompts keep theirs.
- The writer describes, never refers. Grow, quick edit and Make it ours never
  put a character's name, a place name, "the other country" or "our city" into
  a prompt (Midjourney knows none of them): a person is written by their look,
  a place by its architecture in style words (late Gothic, Brick Gothic, lancet
  windows, stepped gables), materials, land and light.
- Dear Annete's second country stays medieval fantasy: a richer, stricter,
  smoother Gothic (pale limestone towers with long lancet windows, or dark red
  brick Gothic with stepped gables), never glass skyscrapers. The default world
  prompt is updated; a saved copy that is still the old default switches by
  itself.

## 0.34.2 (12 Nov 2026)

- Attached images stay visible on Midjourney. When you attach an image, a
  style reference or a starting frame, Midjourney shows a strip of thumbnails
  under the prompt box. The moodboard and profile bar sat right on top of it.
  The bar now measures the whole prompt block (the box, the strip of attached
  images and the row of queued jobs) and docks below it, so nothing is covered.
  With the bar docked on top, it clears the block the same way.

## 0.34.1 (11 Nov 2026)

- The writer sizes world details to the shot. Grow, quick edit and Make it
  ours keep the picture's camera distance and add only what can be seen from
  there: a far city behind a person gets skyline-size things (a cathedral,
  colossal statues fused into it, spires, airships moored at masts), never
  lamps or signs along streets nobody can see. Lamps, emblems and garment
  detail stay for near shots.
- Dear Annete's default world prompt is rewritten: mechanisms and a quiet
  magic with cyberpunk at about one part in ten, no clocks, monsters and
  vampires, world details listed by distance, and a second, corporate country
  kept apart. The old default had "gilded clock faces, crystal-column lamps".
  A saved prompt that is still exactly the old default switches to the new one
  by itself; a prompt you edited stays yours (Reset brings the new default).
- Prompt packs: new **Far city** pack; Upper towers drops the retired basalt.

## 0.34.0 (11 Nov 2026)

- The writer reads the world's own files. Grow, quick edit (⌥E) and Make it
  ours are now given the rule file, the learnings, the named cast with their
  costumes, the character directory, the World Bible, the storybooks already
  told and the world's notes on places and vehicles, straight from the
  gallery. Before, Grow got a cut-off copy of the rule file and nothing else.
  A named character keeps their canonical look, wardrobe stays inside the
  world, and a story agrees with the bible.
- The world is found by itself. The Grow card's world menu starts on **Auto**
  and shows the world it read from the frame's codes (its moodboards, profiles
  and style codes), for example "Auto · DEAR ANNETE". Pick a world to set it
  yourself, or "No world" to write from the picture alone. When two unrelated
  worlds fit the codes equally, nothing is guessed: the menu says so.
- After writing, the status line says what was read: "DEAR ANNETE: rules,
  style, learnings, cast, bible, stories, world notes".
- Quick edit reads the world from the prompt in the bar and falls back to the
  world on its chip. It gets the shorter brief (rules, learnings, cast) so it
  stays fast.
- Make it ours reads the files of the world its chosen style belongs to.

## 0.33.2 (11 Nov 2026)

- Midjourney bar: **Other worlds** at the end of the profile row opens one
  line per world with that world's profiles (and a last line of profiles no
  world uses, such as GLOBAL). A click adds the profile to this prompt while
  the dock stays on its world; the world's name on the left opens that world
  in the dock. Open or closed is remembered.
- Switching worlds is instant for any world opened before in the tab: the
  dock shows what it had and refreshes behind it.
- Profiles deleted in Midjourney ("… (deleted in MJ)") no longer show.

## 0.33.1 (11 Nov 2026)

- MJ Queue: your own clicks are never held back. Next · Send and the card
  Send buttons no longer stop at 30 jobs in the last hour or wait while two
  jobs are still running. Those limits are for agents and scripts that send
  by themselves. The counter still shows the account's jobs in the last hour,
  and from 150 on it shows a heads-up without blocking.

## 0.33.0 (11 Nov 2026)

- The writer can run on your own Mac. Grow, quick edit (⌥E) and Make it ours
  now write through the laniameda writer bridge when it is running: a small
  local service that runs Claude Code (`claude -p`) on Haiku 5.5 or Sonnet 5.5
  with your Claude sign-in, so no fal or Pika credit is needed. A picture and
  its prompt come back in about three seconds.
- The Grow card has a switch next to the world: Haiku · Mac, Sonnet · Mac or
  Cloud. One click changes it, and quick edit and Make it ours follow the same
  choice. Quick edit on DeepSeek still goes through the gallery.
- With no bridge on the machine nothing changes: the writer goes through the
  gallery's providers as before.
- The gallery still builds the writer's instructions and reads its answer, so
  the Midjourney rules, the world's rule file and the kept codes are the same
  on either path. Install the bridge once per Mac: `extension-writer/install.sh`.

## 0.32.0 (10 Nov 2026)

- Grow. Point at any generated picture on midjourney.com and press ⌥X: a
  card opens beside that picture and the picture gets a coral ring, so it is
  clear which frame the writer sees. Press 1–7 for a move, or type an idea and
  press Enter: New angles ×3, Close-ups ×3, Wides ×3, Cast ×3, Props ×4, a
  Story in six beats, a World kit of eight frames. ⌃1–⌃7 runs a move with the
  idea you typed as its steer.
- The writer (Haiku 5.5) looks at the picture and the prompt that made it and
  writes new prompts in the same look. The frame's own codes and params
  (--sref, --profile, --ar, --stylize, --v …) are put back on every prompt
  unchanged; a seed is left out. The card shows what rides along. "+ this
  frame as sref" adds the picture itself as a style reference, for frames
  with no codes; an image prompt in the source is left out unless you keep it.
- A world can be picked in the card: its WORLD.md and LEARNINGS.md from the
  gallery steer the writer, and queued prompts land in that world's threads.
- Results by keys: ↑↓ pick, ↵ puts one in the Imagine bar to edit and send by
  hand, Q queues it, A queues the whole set as one MJ Queue thread named
  "<World> · <set>", C copies, E edits the text, D drops, R runs the move
  again, / goes back to the idea. Esc closes; the set stays with its picture
  and comes back on the next ⌥X.
- Holding ⌥ over a picture shows a small GROW tag on it (a click opens the
  card). Nothing is sent to Midjourney: every job is still your own Enter.

## 0.31.3 (9 Nov 2026)

- A folded prompt shows exactly two lines (a cut third line peeked out
  under them).

## 0.31.2 (9 Nov 2026)

- MJ Queue cards are calmer: the agent's note is gone (you read the prompt
  in Midjourney), the prompt shows two lines and opens on a click, reference
  thumbs are smaller.
- Next · Send no longer waits 20 s between clicks. The 30-jobs-an-hour stop
  stays. The last-hour count tries again after 5 s when it misses, and shows
  … while reading and ? with the reason on hover when it cannot read.

## 0.31.1 (9 Nov 2026)

- MJ Queue: a world's name stays on one line in the threads list; its
  counts shorten instead.

## 0.31.0 (9 Nov 2026)

- MJ Queue: one button, Next · Send. It puts the next queued prompt (or the
  one already waiting in the bar) in the Imagine bar and presses Enter once,
  so a thread goes out by clicking it again and again (⌥⇧S). One job per
  click, never a timer or a loop. Put next in bar (⌥⇧N) stays for editing
  first.
- Pacing on the button: after each send it counts down at least 20 s (from
  the last send or the account's newest job), and a live "N / 30" shows the
  account's jobs in the last hour from Midjourney's own history (finished
  plus running). At 30, or with two jobs still running, it stops and says
  why. Card Send buttons follow the same gate.
- The queue tab is dark and follows the panel's width: narrow is one column
  with readable contrast; wide (680 px and up) shows the threads on the left
  and the open thread on the right, with bigger reference thumbs and cards in
  a grid when there is room. Every prompt shows in full. Geist, bold
  uppercase titles, mono badges; the selected thread is a soft neutral pill.
- Threads grouped by world (DEAR ANNETE, CASSANDRA, ANDROMEDA …) under
  collapsible headers with thread and prompt counts. Pin a world or a thread
  and it sits on top; pins follow you across your Chromes.
- A prompt made by the describer shows its source picture as a SOURCE thumb.

## 0.30.1 (9 Nov 2026)

- Describer style tiles name their world only when the style comes from a
  sister world (3D, ART DECO …); the side panel shows every style without a
  scroll of its own.
- (0.29.1) The describer's style list loads: its world was cut from the
  request, so "Our style" showed HTTP 404.

## 0.30.0 (9 Nov 2026)

- Dock presets are copied to the gallery as style presets of the world, so
  the gallery's prompt runs (prompts × presets × locked seeds) can use them.
- The gallery's own style presets that a chip can set (moodboard, profiles,
  settings) show in the dock with a dashed edge; they cannot be deleted
  there.
- The MJ Queue shows a run's labels (place, preset, wording, seed) like any
  restyle item.

## 0.29.0 (9 Nov 2026)

- Make it ours. When you run Describe on midjourney.com (drop an image to
  describe, or Describe on a picture), the extension reads Midjourney's four
  descriptions as they arrive (read-only: no extra request, nothing sent) and
  a MAKE IT OURS pill appears bottom-right. Its card writes our prompt from
  the picture, Midjourney's reading and the world's rules: the look's opening
  sentence, the subject as the subject, forms, materials, light, shot and
  lens, no real places, artists or brands, no negatives, the right params.
- Style lock: choose where the style words come from. Keep its look (the
  prompt describes the image's own style, to recreate it), Our style (the
  image's style words out, a gallery world style in: its lock, line,
  template and recipe codes), or Both side by side. Styles are the world's
  styles from the gallery, with their cover pictures.
- Each prompt: Put in bar, Queue (an MJ Queue item, thread "<world> ·
  Described", keeps the source picture and Midjourney's descriptions), Copy,
  Save to gallery (the picture as inspiration in the world, with the prompt
  and Midjourney's reading; only on that click).
- Our own describer: a Describe tab in the side panel. Drop a file or an
  image dragged from any page, paste one, pick one of the last Midjourney
  describes, or right-click any image → Describe to a prompt. Works without
  Midjourney's Describe (Haiku sees the picture) and uses its descriptions
  when the extension caught them for that image.
- Runs through the gallery's quick-edit agent (/api/extension/prompt-describe,
  Haiku 5.5 on fal, Pika when fal is blocked), with the world's system prompt
  from the MJ settings tab.

## 0.28.0 (9 Nov 2026)

- Restyles of locked location prompts show what they are: the place, the
  style ("in CAS STORYBOOK") and the mode (same prompt and seed, or same
  layout from the locked frame). An attached frame shows as a FRAME thumb.
- The command adds `--edit <frame>` (Midjourney's Edit model, V8.2) when an
  item restyles a locked frame. Still one job per click; nothing is sent by
  itself.

## 0.27.1 (9 Nov 2026)

- The MJ Queue tab reads the gallery every 4 seconds while it is open (was
  every minute), and at once when you come back to the window. Prompts an
  agent queues through MCP show up within seconds. The list redraws only
  when something changed, so it never flickers.

## 0.27.0 (8 Nov 2026)

- Keys for the Midjourney dock. While a prompt is being written: ⌥1–⌥9 add
  or remove the moodboard in that place, ⌥⇧1–⌥⇧9 the profile, ⌃⌥1–⌃⌥9 the
  preset; ⌥[ and ⌥] step through worlds, ⌥W opens the world list, ⌥S saves a
  preset. Hold ⌥ to see each chip's key on it.
- Every key is set in the side panel's new MJ settings tab (was Prompt edit):
  click a key, press the new one; Backspace clears it, Reset brings the
  defaults back, a key taken from another slot says so, ⌥E stays the quick
  edit's. Synced; open Midjourney tabs follow at once.
- The world picker no longer closes as it opens. It is the dock's own list
  now (arrows, Enter, Esc work), and picking a world keeps the prompt focused.
  The native list closed whenever the dock moved itself to stay on top.

## 0.26.2 (8 Nov 2026)

- A copy with no sign-in takes it from a local-config.json file next to the
  extension's files (git-ignored, left alone by the sync). Two copies loaded
  from one folder, or a reinstall, are signed in without pasting the token.
  A token saved in the popup still wins.

## 0.26.1 (8 Nov 2026)

- With the extension loaded twice in one browser, the quick edit box shows
  once instead of not at all: both copies share one hiding rule and the
  newest copy's box wins, as the dock already did.

## 0.26.0 (8 Nov 2026)

- The dock reads in labelled lines: a world with many boards shows them by
  family (FILM, HALLOWEEN, then MORE), each board with its cover picture; a
  small world is one MOODBOARDS line. PROFILES has its own line under them.
- A world's main profiles come first, the rest follow quieter after a
  hairline. Dear Annete: DA4, DA 5, DA V3, DA v8.2, DEAR ANNETTE 2, CINEMATIC,
  LOCATIONS. Shift-click a profile to move it into or out of the main group
  (saved per world, synced).
- An update now reaches open Midjourney tabs without a page reload: the new
  copy brings the dock, queue, quick edit and packs, and an older copy's dock
  and quick edit box hide. A copy whose extension was reloaded takes its
  dock away instead of fighting the new one.
- A world without moodboard codes says so on the moodboards line and still
  shows its profiles.

## 0.25.1 (8 Nov 2026)

- A preset carried into the next prompt only fills in settings the prompt
  does not have: a prompt arriving with its own --ar keeps it. Pasted or
  dropped prompts get no packs. Checked with the Midjourney queue: a queued
  prompt goes into the bar exactly as written, Send works, and the next
  prompt of your own gets the preset back.

## 0.25.0 (8 Nov 2026)

- Moodboards and profiles have the dock's first line to themselves, next to
  the prompt. A smaller second line holds the world, presets, Save, the flag
  and a quiet Packs button (closed by default).
- Presets: "+ Save preset" keeps the moodboard, profiles, settings (--ar,
  --s, --c, --w, --v, --raw, --style …) and packs in the prompt under a name,
  per world, synced across your Chromes (chrome.storage.sync). One click sets
  them all; a second click on the lit preset takes them out. An active preset
  sticks: every next prompt gets it after a submit. Hover shows the board's
  pictures and what the preset holds; × deletes, with Undo.

## 0.24.1 (8 Nov 2026)

- Packs sits next to the world, so the line never breaks around it; world
  names shorten in the dock ("DA — ART DECO", full name on hover) and chips
  are a touch tighter, so a full Dear Annete line fits on one row.

## 0.24.0 (8 Nov 2026)

- The Midjourney dock is one slim line (34 px, was about 230 px with the
  packs): world, moodboards, profiles, the flag and a Packs button. The packs
  open under the line on demand (over it when the prompt sits at the bottom),
  with a count of the packs in the prompt. Same obsidian, linen, coral and
  mono look as the quick edit.
- Packs show only in Dear Annete worlds (they are its lexicon).
- Switching the dock's world also switches the quick edit's system prompt
  (Dear Annete worlds → Dear Annete, Andromeda → Andromeda).
- Faster: one page watcher instead of two, no work on page changes while no
  prompt is being written, the settings-panel check cached, styles written
  only when they change, no 45-second polling (codes refresh when a prompt
  starts and they are older than 45 s, on a world switch and on ↻), and the
  world menu is no longer rebuilt (and closed) by a refresh. About 45% less
  script time while typing on a busy page.
- Hover sheet shows the thumb at once and swaps in the full picture; a failed
  thumb falls back to the full picture.
- The remembered flag is no longer lost when typing very fast after a submit.

## 0.23.0 (7 Nov 2026)

- Quick edit on midjourney.com: select words in the Imagine bar (or prompt
  text on the page) and a small ✎ Edit pill appears; click it or press ⌥E,
  type what to change, Enter. Haiku 5.5 (or DeepSeek V4.1) rewrites the
  selection, or the whole prompt when nothing is selected, and the bar gets
  the new text, still selected, with Undo (or ⌘Z in the box). Image links and
  parameters are kept. Page selections are copied, with Put in bar.
- World chip (DA / AN / —) and model chip (H / DS) on the box; a fourth side
  panel tab, Prompt edit, holds the world, the model and each world's system
  prompt (edit and it saves; Reset brings the default back).
- Runs through the gallery (/api/extension/prompt-edit): fal first, Pika when
  fal is blocked. Nothing is sent to Midjourney.

## 0.22.0 (7 Nov 2026)

- The Midjourney queue moved into the side panel: a third tab, MJ Queue,
  next to Add to gallery and Bookmark, in the panel's own look. Threads
  first (grouped by world, progress, left to send, copyable id); a thread
  opens with its prompts, To send / Sent / Skipped / All, ‹ › to step
  threads, Esc back. A strip on top says whether the tab is Midjourney
  Create and offers Open Create or Reload. Put in bar, Send (your click),
  Edit, Skip and the bar readback work as before; your own Enter in the bar
  still counts as Send. The floating box on midjourney.com is gone: the page
  script only does the bar work for the panel. ⌥⇧N on the page puts the
  next prompt in the bar while the panel is open.

## 0.21.0 (7 Nov 2026)

- Every thread has an id (thr-xxxxxxxx) with a copy chip in the thread
  header and the id in its rail row. Paste it to an agent: the gallery tools
  take it wherever a thread name goes.

## 0.20.0 (7 Nov 2026)

- Queue threads: each batch is a thread in a rail on the left of the queue
  panel, grouped by world, with a progress bar, how many prompts are left to
  send and when it last changed. Open threads come first; finished ones fold
  away (Open / All). The chosen thread fills the right side with To send /
  Sent / Skipped / All tabs and bigger reference pictures. A send shows in
  the rail at once. ⌥⇧↑ / ⌥⇧↓ step through threads; the rail hides with the
  button top left and remembers that.

## 0.19.1 (6 Nov 2026)

- Queue reference thumbnails show the whole image (wide lettering no longer
  crops to black) and load at once.

## 0.19.0 (6 Nov 2026)

- Midjourney prompt queue: a QUEUE panel on midjourney.com reads the prompts
  agents queued in the gallery. Inject fills the Imagine bar with the composed
  command and reads it back; Send presses Enter once on your click (or your
  own Enter counts); Edit saves changes to the gallery; Skip, Restore, move up;
  Next → / ⌥⇧N injects the next one; ⌥⇧Q toggles the panel. A sent item records
  its exact command and the job id seen in the feed.
- The moodboard dock no longer adds its remembered `-p` flag to an injected
  queue command. The dock and packs bars sit under an open queue panel.

## 0.18.2

- Midjourney saves carry no source tags (midjourney, midjourney-web/-explore/
  -profile/-teach, personalize).

## 0.18.1

- The moodboard dock retries when Chrome closes the message port and then
  asks the gallery directly.

## 0.18.0

- Type and medium pickers sit behind "set type or medium by hand"; the badge
  shows the manifest version.
