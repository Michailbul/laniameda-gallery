# Cinematic frames Michael liked: the shot library

Michael screenshots film and series frames he likes. They become a reusable
shot library: each frame is cropped to the bare picture, described as a shot
card, tagged and filed on **CINEMATIC › CINEMATIC SHOTS**, and the batch is
gathered on a moodboard. Any agent, the Midjourney extension's writer and the
Midjourney prompt queue then reach a shot by its description, its base prompt
or its image.

He set this as a standing workflow on 2 Dec 2026 ("we collect cinematic frames
I liked, and we reuse it … I don't want to explain myself over and over"). Run
it without a brief whenever he says he screenshotted frames, shots or film
stills he likes. First runs: Better Call Saul (16–19 Nov 2026, moodboard
`cinematic-saul`) and The Gentlemen (2 Dec 2026, moodboard
`cinematic-gentlemen`).

## 1. Find the screenshots

- "Screenshotted today, in Documents" means the MacBook: its screenshots save
  to `~/Documents` as `Screenshot <date> at <time>.png`. From the iMac or a
  laptop, copy them over Tailscale (`michael@michaels-macbook-air…:Documents/`)
  into a scratch folder; never move or delete his originals.
- Look at every file. Keep the film frames; leave out app windows, canvases,
  dialogs and anything that is plainly not a film still, and say how many were
  left out and what they were.
- Name the film or series when the frames identify it (cast, subtitles, a
  title on screen). When they do not, say "unidentified film" and never guess.

## 2. Crop to the bare frame

The saved image is the picture and nothing else: no subtitles, player bar,
play button, preview thumbnail, site banner or letterbox bars.

- `scripts/crop-film-frames.py <in-dir> <out-dir> [--name <slug>]` does it for
  full-screen player screenshots: it finds the picture band between the black
  bars, cuts the bars with their subtitles and controls away, and trims the
  bottom rows when a preview thumbnail overlaps the corner. It writes
  `<slug>-NN.jpg` at full resolution and a check sheet of the corners.
- Crop only. Do not upscale. A subtitle or logo that sits **inside** the
  picture is first cropped away when that costs less than about a tenth of the
  frame; only when the crop would break the composition, patch it (Seedream,
  the Saul run did this for play buttons) and say so in the moodboard notes.
- Look at the check sheet and the cropped frames before uploading. A frame
  with a leftover line, bar or thumbnail is not ready.

## 3. Write the shot card (the asset's `description`)

The extension's writer parses this exact layout (`lib/cinematic-shots.ts`), so
keep the head line and the `Base prompt` paragraph as written here:

```
CINEMATIC SHOT · <plain title of the moment>
<shot label: size · angle or height · the one composition idea>

Size & lens: <shot size, lens feel, what the frame holds>
Camera: <static or moving, height, tilt, where it stands>
Composition: <where the weight sits, lines, symmetry, foreground, empty space>
Staging: <who is where, facing which way, doing what>
Light & colour: <sources, direction, hardness, palette>

Base prompt (style-neutral; put a world's style sentence in front and add its codes):
<one paragraph that draws this layout in any style>

Reference frame: attach this image in Midjourney V8.2 Edit to keep the layout while the look changes. Source: <film or series>, screenshot shared by Michael for shot study, <date>.
```

The base prompt describes what the camera sees and nothing else: shot size,
height and angle first, then where each thing sits in the frame, people by
their look (hair, clothes, pose), the place by its materials, the light. No
actor, character, film or brand names, no lettering, no style words. End with
the head count ("Only these two people.") so nobody is added. Keep it under
900 characters. Describe, never refer: Midjourney knows nothing of the film.

`agentDescription`: one sentence on what the frame shows and its shot type,
then "<Film> (<network>) film still, cinematic shot reference."

## 4. Tag and file

- Tags, in this order: `inspiration`, the film's slug (`the-gentlemen`),
  `cinematography`, `film-still`, `live-action` (or `animation`),
  `cinematic-shot`, then the shot types that apply: size (`extreme-wide`,
  `wide`, `medium-wide`, `medium`, `medium-close-up`, `close-up`), angle
  (`eye-level`, `low-angle`, `high-angle`, `top-down`), composition
  (`planimetric`, `symmetrical`, `over-the-shoulder`, `profile`, `two-shot`,
  `single`, `group`, `silhouette`, `frame-within-frame`, `dirty-foreground`,
  `deep-staging`, `negative-space`, `establishing`, `backlit`, `low-key`), and
  `interior` / `exterior`, `day` / `night` when clear. The shot-type tags are
  how a random draw gets one of each kind, so set them carefully.
- Collections, in this order: ART (primary, it is someone else's work),
  CINEMATIC, CINEMATIC SHOTS. Resolve the ids with
  `list_collections {search: "cinematic"}`.
- `assetRole: inspiration_capture`, `ingestSource: agent`, a stable
  `ingestKey` (`cinematic-shot:<film-slug>:<date>:<NN>`), file name
  `cinematic-<film-slug>-NN.jpg`. No world: these frames belong to no world
  until a world's own version is made from one.
- Upload with `prepare_uploads`, then `save_assets` (up to 50 per call). Read
  one frame back and check its card, tags and three collections.

## 5. Make the moodboard

One moodboard per film, in CINEMATIC, named `cinematic-<film-slug>`
(`save_moodboard`, then `add_moodboard_items` with every frame). Description:
the film, how many stills, the date and the look in one sentence. Notes: how
the stills were cleaned. It starts as a draft. The Midjourney moodboard is
built only after Michael has looked at the gallery board; then record its code
with `set_moodboard_midjourney` (references/moodboards.md). A later batch from
the same film is added to the same board.

## 6. Report

Show the cropped frames on a board in chat (never a file list), say how many
went in and what was left out, and link the moodboard and the CINEMATIC SHOTS
shelf.

## How the library is used

- **Find a shot:** `search_gallery` with `folderId` of CINEMATIC SHOTS (or
  `tagNames: ["cinematic-shot", "over-the-shoulder"]`) by meaning: "two people
  talking across a table, one soft in the foreground". `get_gallery_item`
  returns the whole card. `get_moodboard` returns a film's frames in order
  with `imageUrls`.
- **Use a shot in a world:** take the base prompt, replace the film's people,
  place, clothes, props and era with the world's own (the camera, the staging
  and the kind of moment stay), put the world style's opening sentence in
  front, add that style's codes, and attach the frame as the reference in
  Midjourney V8.2 Edit so the layout holds. Queue it with `queue_mj_prompts`
  (references/mj-queue.md); Michael sends each job himself.
- **The extension's writer** (Grow, quick edit, Make it ours) reads the shelf
  by itself when a request asks for shots, framing or a camera angle, or when
  its Shots switch is on Random; the "from" menu picks CINEMATIC SHOTS,
  CINEMATIC or any collection under them (references/mj-queue.md, "Cinematic
  shots shelf").
- **Any other image or video model:** the same base prompt plus the frame as
  the composition reference.
- The film's look is the moodboard's job (`--profile m<id>` once it is in
  Midjourney); the layout is the shot card's job. Keep them apart: a shot can
  be used without the film's look and the look without any one shot.
