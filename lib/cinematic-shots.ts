// The art director's library of shot layouts for the extension's writer.
//
// Frames saved on the gallery shelf CINEMATIC SHOTS (a child of CINEMATIC)
// each carry a shot card in their description: a plain title, the
// cinematography label, a breakdown and a style-neutral base prompt. When a
// quick edit or a Grow request asks for cinematic shots or a camera layout,
// the gallery hands the closest cards to the writer, which builds its prompts
// on them in the frame's own world and look (convex/cinematicShots.ts reads
// the shelf, this file is pure and client-safe).

export const CINEMATIC_SHOTS_SHELF = "CINEMATIC SHOTS";
/** The root collection the shelf sits under (a child's stored name carries its parent's id). */
export const CINEMATIC_SHOTS_PARENT = "CINEMATIC";

export const CINEMATIC_SHOT_LIMITS = {
  /** Cards scanned on the shelf (paginated past the old 300 ceiling). */
  scan: 2000,
  /** Cards given whole to the writer (a 10-prompt Grow gets one each). */
  picked: 10,
  /** Characters of one base prompt. */
  basePrompt: 900,
  /** The whole block, in characters. */
  block: 12000,
} as const;

/** A request that asks for shots, framing or a camera layout. */
export const CINEMATIC_SHOT_ASK = /\b(?:cinematic|cinematography|shots?|framing|framed|camera|angles?|composition|layouts?|over[- ]the[- ]shoulder|close[- ]?ups?|medium[- ](?:wide|close)|extreme[- ]wide|wides?|establishing|planimetric|symmetrical|top[- ]down|overhead|bird'?s[- ]eye|worm'?s[- ]eye|low[- ]angle|high[- ]angle|dutch|telephoto|long[- ]lens|wide[- ]lens|two[- ]shot|reverse|tableau|staging)\b/i;

export const asksForShots = (...texts: Array<string | undefined>) => texts.some((text) => Boolean(text && CINEMATIC_SHOT_ASK.test(text)));

/**
 * How the writer uses the library (the Shots switch on the Grow card and the
 * quick edit): off; auto, the closest shots when a request asks for shots or a
 * camera layout; random, layouts drawn at random from the chosen collection,
 * one per prompt (every Grow run, and quick edits that ask for a layout).
 */
export const SHOT_MODES = ["off", "auto", "random"] as const;
export type ShotMode = (typeof SHOT_MODES)[number];
export const shotModeOf = (value: unknown): ShotMode => (SHOT_MODES as readonly unknown[]).includes(value) ? value as ShotMode : "auto";
/** What the extension sends: the mode and the collection the shots come from (empty = the CINEMATIC SHOTS shelf). */
export type ShotSettings = { mode?: string; from?: string };

export type ShotBlockKind = "scene" | "location" | "character" | "object";

export type ShotCard = {
  id: string;
  title: string;
  shotName: string;
  blockKind?: ShotBlockKind;
  basePrompt: string;
  tags: string[];
};

const HEAD = /^\s*CINEMATIC SHOT\s*[·•\-–—:]\s*(.+)$/im;
const BASE = /Base prompt[^\n]*:\s*\n([\s\S]+?)(?:\n\s*\n|$)/i;

/** The shot card a frame's description carries, or null when it has none. */
export function parseShotCard(id: string, description: string | undefined, tags: string[] = []): ShotCard | null {
  const text = (description ?? "").replace(/\r/g, "");
  const head = HEAD.exec(text);
  const base = BASE.exec(text);
  if (!head || !base) return null;
  const after = text.slice((head.index ?? 0) + head[0].length).replace(/^\n+/, "");
  const shotName = (after.split("\n")[0] ?? "").trim();
  const basePrompt = base[1]!.replace(/\s+/g, " ").trim().slice(0, CINEMATIC_SHOT_LIMITS.basePrompt);
  if (!basePrompt) return null;
  return { id, title: head[1]!.trim(), shotName: /^size & lens:/i.test(shotName) ? "" : shotName, basePrompt, tags };
}

/** Strip trailing Midjourney parameters and image URLs so a fallback card never leaks recipe flags. */
export function scrubShotProse(raw: string): string {
  return raw
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/(?:^|\s)(?:--|[–—])(?:v|version|niji|profile|p|sref|stylize|s|ar|chaos|c|weird|w|iw|sw|ow|cw|seed|raw|hd|draft|relax|fast|turbo|tile|repeat|r|sv|oref|cref|edit|no)\b(?:\s+(?!--|[–—])\S+)*/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * A frame without a shot card (any other cinematic collection): its own
 * words stand in for the base prompt, so a collection works before its cards
 * are written. Null when the frame has no words at all.
 */
export function looseShotCard(id: string, words: { title?: string; agentDescription?: string; description?: string; prompt?: string }, tags: string[] = []): ShotCard | null {
  const text = [words.agentDescription, words.prompt, words.description]
    .map((entry) => scrubShotProse(entry ?? ""))
    .find((entry) => entry.length >= 24);
  if (!text) return null;
  const title = (words.title ?? "").replace(/\.(png|jpe?g|webp|gif|mp4|mov)$/i, "").replace(/[-_]+/g, " ").trim()
    || text.split(/[.;:]/)[0]!.split(" ").slice(0, 8).join(" ");
  return { id, title: title.slice(0, 80), shotName: "", basePrompt: text.slice(0, CINEMATIC_SHOT_LIMITS.basePrompt), tags };
}

/** A repeatable shuffle (mulberry32): the same seed draws the same shots. */
export function shuffleShots<T>(items: T[], seed: number) {
  let state = (Math.floor(seed) >>> 0) || 1;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

// Tags that only say where a frame came from or its broad bucket; they never decide a shot-type match.
const SOURCE_TAGS = new Set([
  "inspiration", "cinematography", "film-still", "live-action", "cinematic-shot", "better-call-saul",
  "scene", "animation", "generated", "midjourney", "pinterest", "character", "location", "object",
]);

// Explicit framing/shot-type vocabulary used first when bucketing for diversity.
export const SHOT_TYPE_TAGS = new Set([
  "extreme-wide", "wide", "medium-wide", "medium", "medium-close-up", "close-up", "extreme-close-up",
  "over-the-shoulder", "two-shot", "top-down", "overhead", "bird-eye", "low-angle", "high-angle",
  "planimetric", "symmetrical", "silhouette", "profile", "establishing", "tracking", "dutch", "insert", "pov",
]);

const shotBucketOf = (card: ShotCard) =>
  card.tags.find((tag) => SHOT_TYPE_TAGS.has(tag))
  ?? card.tags.find((tag) => !SOURCE_TAGS.has(tag))
  ?? (card.blockKind || card.shotName.toLowerCase() || card.id);

/**
 * Random layouts: `count` different shots drawn from the collection, as a
 * varied set (23 Nov 2026): one of each shot type first (wide, close-up,
 * over-the-shoulder …, by the card's shot-type tag or blockKind), in random
 * order, then more at random once every type is in.
 */
export function randomShots(cards: ShotCard[], count: number, seed: number) {
  const want = Math.max(1, Math.min(CINEMATIC_SHOT_LIMITS.picked, Math.round(count)));
  const shuffled = shuffleShots(cards, seed);
  const seen = new Set<string>();
  const first: ShotCard[] = [];
  const rest: ShotCard[] = [];
  for (const card of shuffled) {
    const kind = shotBucketOf(card);
    if (seen.has(kind)) rest.push(card);
    else {
      seen.add(kind);
      first.push(card);
    }
  }
  return [...first, ...rest].slice(0, want);
}

const STOP = new Set(["a", "an", "the", "of", "in", "on", "at", "and", "or", "to", "for", "with", "from", "by", "is", "it", "this", "that", "me", "my", "some", "pls", "please", "make", "give", "write", "prompt", "prompts", "shot", "shots", "cinematic", "frame", "like", "more", "new", "one", "two"]);

const words = (text: string) => text.toLowerCase().replace(/[’']/g, "").split(/[^a-z0-9-]+/).flatMap((word) => word.includes("-") ? [word, ...word.split("-")] : [word])
  .filter((word) => word.length > 1 && !STOP.has(word));

/** How well a card answers the request: its shot tags and label count most, then its title and base prompt. */
export function shotScore(card: ShotCard, request: string) {
  const asked = new Set(words(request));
  const flat = request.toLowerCase().replace(/\s+/g, "-");
  let score = 0;
  for (const tag of card.tags) {
    if (SOURCE_TAGS.has(tag)) continue;
    if (flat.includes(tag) || asked.has(tag)) score += 6;
  }
  for (const word of new Set(words(card.shotName))) if (asked.has(word)) score += 3;
  for (const word of new Set(words(card.title))) if (asked.has(word)) score += 2;
  for (const word of new Set(words(card.basePrompt))) if (asked.has(word)) score += 1;
  return score;
}

/** The cards to hand over: the best matches first; with no match, a spread of different shot types. */
export function pickShots(cards: ShotCard[], request: string, limit: number = CINEMATIC_SHOT_LIMITS.picked) {
  const ranked = cards.map((card, index) => ({ card, index, score: shotScore(card, request) }))
    .sort((a, b) => b.score - a.score || a.index - b.index);
  if (ranked[0]?.score) return ranked.filter((entry) => entry.score > 0).slice(0, limit).map((entry) => entry.card);
  // Nothing named: one card per leading shot type, so the writer sees range.
  const seen = new Set<string>();
  const spread: ShotCard[] = [];
  for (const { card } of ranked) {
    const kind = shotBucketOf(card);
    if (seen.has(kind)) continue;
    seen.add(kind);
    spread.push(card);
    if (spread.length >= limit) break;
  }
  return spread;
}

/** The block the writer reads: how to use the library, the picked cards whole and the other titles. */
export function shotsBlock(picked: ShotCard[], all: ShotCard[], options: { random?: boolean; from?: string } = {}) {
  if (!picked.length) return "";
  const where = options.from ? ` from the collection "${options.from}"` : "";
  const head = options.random
    ? [
      `CINEMATIC SHOTS LIBRARY: the art director asked for random shot layouts${where} (${all.length} there). ${picked.length === 1 ? "This one was" : `These ${picked.length} were`} drawn for this run, one per prompt:`,
      "- Give each prompt one of these shots, in order: prompt 1 takes shot 1, prompt 2 takes shot 2, and start again at shot 1 when there are more prompts than shots. A single rewrite takes shot 1.",
      "- Keep that shot's camera: shot size, lens feel, camera height and angle, where things sit in the frame, the staging in depth and the direction of the light.",
      "- The move says what each prompt shows; the shot says how the camera frames it. Where they disagree, keep the move's subject and borrow the shot's composition, angle, lens and staging.",
    ]
    : [
      `CINEMATIC SHOTS LIBRARY: the art director's saved shot layouts${where} (${all.length} there). The request asks for cinematic shots or a camera layout, so build on these:`,
      "- Pick the saved shot that fits each prompt (or the one the request names) and keep its camera: shot size, lens feel, camera height and angle, where things sit in the frame, the staging in depth and the direction of the light.",
    ];
  const lines = [
    ...head,
    "- Adapt each shot to this world: keep its kind of moment (someone waiting at a window, two people across a table, a figure crossing a square) and play it with this world's own people, places, costumes, props and vehicles, from the world's files and this frame. Never keep the film's people, places, clothes, cars, signs or era: they become this world's.",
    "- Write each prompt in this frame's look: its style words and opening, word for word. The base prompts are layouts, never a look or a story to copy.",
    "- Never write a card's title, the words \"cinematic shot\", a show name or an id into a prompt.",
    "",
    ...picked.map((card, index) => `${index + 1}. ${card.title}${card.shotName ? ` · ${card.shotName}` : ""}${card.tags.some((tag) => !SOURCE_TAGS.has(tag)) ? ` [${card.tags.filter((tag) => !SOURCE_TAGS.has(tag)).join(", ")}]` : ""}\n   ${card.basePrompt}`),
  ];
  const others = options.random ? [] : all.filter((card) => !picked.includes(card)).map((card) => card.title);
  if (others.length) lines.push("", `Also on the shelf (ask for one by name): ${others.join(" · ")}.`);
  const text = lines.join("\n");
  return text.length > CINEMATIC_SHOT_LIMITS.block ? `${text.slice(0, CINEMATIC_SHOT_LIMITS.block - 30).trimEnd()}\n[… more on the shelf]` : text;
}
