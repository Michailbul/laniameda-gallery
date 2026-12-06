// The swipe sorter (/swipe): shared words, decks and the pure parts of a
// decision (what a proposal means, how a battle moves the score). The backend
// (convex/swipe.ts) and the phone screens both read these.

export const SWIPE_VERBS = [
  "keep", // right on "Keep it?": stays where it is, never asked again
  "file", // into a world the agents proposed (or one picked from the hold menu)
  "grow", // a world seed, Cinematic, Locations or Look Studies
  "drop", // archive (recoverable from the tray)
  "public", // public, in its world (hold menu, curator only)
  "best", // public and on the home wall (hold menu, curator only)
  "later", // not sure: back at the end of the deck
  "character", // tagged character, for the Characters tab
  "promote", // a whole world, onto the worlds site (Michael's call alone)
] as const;
export type SwipeVerb = (typeof SWIPE_VERBS)[number];

/**
 * Every deck asks one question; left is no, right is yes.
 *   shuffle, cleanup, new, world, bottom, inbox: "Keep it?" (left drops)
 *   seeds: "New world?" or "Into <world>?" (left leaves it where it is)
 */
export const SWIPE_DECKS = ["shuffle", "cleanup", "seeds", "new", "world", "bottom", "inbox"] as const;
export type SwipeDeckMode = (typeof SWIPE_DECKS)[number];

export const SWIPE_DECK_SIZE = 30;
/** Most frames one "New world?" card grows at once. */
export const SEED_CARD_MAX = 120;
/** "New" means saved in the last two weeks. */
export const NEW_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

/** Destinations that are not worlds: the shared shelves of free work. */
export const SHELF_KEYS = { cinematic: "cinematic", locations: "locations", lookStudies: "look-studies" } as const;
/** The pseudo destination of a drop proposal: right swipe takes it. */
export const ARCHIVE_KEY = "archive";

export type CodeKind = "moodboard" | "profile" | "sref" | "srefimg" | string;
export type LockCode = { code: string; kind: CodeKind };

export type DestinationLike = {
  key: string;
  name: string;
  kind: "world" | "seed" | "shelf";
  groups: { key: string; name: string; codes: LockCode[] }[];
};

export const seedKeyOf = (name: string) =>
  `seed:${name.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60)}`;

const DROP_LABEL: Record<string, string> = {
  "drop-dup": "Duplicate",
  "drop-text": "Has lettering",
  "drop-batman": "Batman look-alike",
  "drop-broken": "Broken",
  "drop-look": "Look-alike",
};

export type ParsedProposal =
  | { action: "keep"; label: string }
  | { action: "drop"; label: string }
  | { action: "file" | "grow"; target: string; group?: string; label: string };

/**
 * The agents' raw proposal for a stray (sorter data.js `home`) as a decision:
 * keep · cinematic · locations · new:<Name> · belongs:<World · Group> · drop-*.
 */
export const parseProposal = (raw: string | undefined | null, destinations: DestinationLike[]): ParsedProposal | null => {
  const value = raw?.trim();
  if (!value) return null;
  if (value === "keep") return { action: "keep", label: "Keep it here" };
  if (value.startsWith("drop")) return { action: "drop", label: DROP_LABEL[value] ?? "Drop" };
  if (value === "cinematic") return { action: "grow", target: SHELF_KEYS.cinematic, label: "Cinematic" };
  if (value === "locations") return { action: "grow", target: SHELF_KEYS.locations, label: "Locations" };
  if (value.startsWith("new:")) {
    const name = value.slice(4).trim();
    return name ? { action: "grow", target: seedKeyOf(name), label: name } : null;
  }
  if (value.startsWith("belongs:")) {
    const [worldName, groupName] = value.slice(8).split("·").map((part) => part.trim());
    const world = destinations.find((dest) => dest.name.toLowerCase() === worldName?.toLowerCase());
    if (!world) return null;
    const group = groupName ? world.groups.find((entry) => entry.name.toLowerCase().startsWith(groupName.toLowerCase())) : undefined;
    return { action: "file", target: world.key, group: group?.key, label: groupName ? `${world.name} · ${groupName}` : world.name };
  }
  return null;
};

/** Small deterministic 0..1 from a string, to shuffle a list the same way twice. */
export const unitHash = (value: string) => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash / 0xffffffff;
};

export const VERB_LABEL: Record<SwipeVerb, string> = {
  keep: "Kept",
  file: "Filed",
  grow: "Grown",
  drop: "Dropped",
  public: "Public",
  best: "Best work",
  later: "Later",
  character: "Character",
  promote: "Promoted",
};

/** Whether a proposal asks to grow or file (the World seeds deck) rather than keep or drop. */
export const isGrowProposal = (raw: string | undefined | null) => {
  const value = raw?.trim() ?? "";
  return value === "cinematic" || value === "locations" || value.startsWith("new:") || value.startsWith("belongs:");
};
/** A proposal that names a look (one card grows every frame of it). */
export const isLookProposal = (raw: string | undefined | null) => {
  const value = raw?.trim() ?? "";
  return value.startsWith("new:") || value.startsWith("belongs:");
};

/* ── Battle: king of the hill, scored like chess ─────────────────────────── */

/** Every frame starts here; a win takes points from the loser. */
export const RATING_START = 1000;
/** A king retires after this many wins in a row, so the field keeps moving. */
export const KING_RETIRES_AT = 6;
/** New frames move faster until their score settles. */
export const ratingK = (games: number) => (games < 8 ? 48 : 32);

/** Points the winner gains and the loser gives up (Elo). An upset moves more. */
export const battlePoints = (winner: { rating: number; games: number }, loser: { rating: number; games: number }) => {
  const expected = 1 / (1 + 10 ** ((loser.rating - winner.rating) / 400));
  return {
    winner: Math.max(1, Math.round(ratingK(winner.games) * (1 - expected))),
    loser: Math.max(1, Math.round(ratingK(loser.games) * (1 - expected))),
  };
};

/** Agents' notes can carry record ids; Michael reads only the words. */
export const plainWords = (text: string | undefined | null) => (text ?? "")
  .replace(/\b(?:asset:)?[a-z0-9]{24,}\b/g, "")
  .replace(/\s{2,}/g, " ")
  .replace(/[\s:;,·-]+$/, "")
  .trim();

/* ── The daily run: new saves, Pick one, ten battles, the frame of the day ── */

/** The inbox starts the day the daily run began: 6 Dec 2026, 00:00 in Prague. Nothing saved after it gets lost. */
export const INBOX_START = Date.UTC(2026, 11, 5, 23, 0, 0);
/** One day's run: up to this many new saves, grids and battles. More is always there for the keen. */
export const RUN_GOALS = { inbox: 30, grids: 12, battles: 10 } as const;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const lastSunday = (year: number, month: number) => {
  const last = new Date(Date.UTC(year, month + 1, 0));
  return last.getUTCDate() - last.getUTCDay();
};
/** Prague's offset from UTC in hours: 2 in summer time (last Sunday of March to last Sunday of October, 01:00 UTC), else 1. */
export const pragueOffset = (ms: number) => {
  const year = new Date(ms).getUTCFullYear();
  const start = Date.UTC(year, 2, lastSunday(year, 2), 1);
  const end = Date.UTC(year, 9, lastSunday(year, 9), 1);
  return ms >= start && ms < end ? 2 : 1;
};
/** The Prague calendar day of a moment, as 2026-12-06. */
export const pragueDay = (ms: number) => new Date(ms + pragueOffset(ms) * HOUR).toISOString().slice(0, 10);
export const pragueHour = (ms: number) => new Date(ms + pragueOffset(ms) * HOUR).getUTCHours();
/** When a Prague day begins, in ms. */
export const pragueDayStart = (day: string) => Date.parse(`${day}T00:00:00Z`) - pragueOffset(Date.parse(`${day}T12:00:00Z`)) * HOUR;
export const shiftDay = (day: string, by: number) => new Date(Date.parse(`${day}T12:00:00Z`) + by * DAY).toISOString().slice(0, 10);
export const isDayKey = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T12:00:00Z`));

/** Days in a row with a finished run, counting back from today (or yesterday, while today is still open). */
export const streakOf = (done: Set<string>, today: string) => {
  let day = done.has(today) ? today : shiftDay(today, -1);
  let streak = 0;
  while (done.has(day)) { streak += 1; day = shiftDay(day, -1); }
  return streak;
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const monthOf = (ms: number) => { const date = new Date(ms); return `${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`; };

const MJ_UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const MJ_FILE = new RegExp(`^mj-(${MJ_UUID})-\\d+(?:\\.|$)`, "i");
const MJ_JOB_URL = new RegExp(`midjourney\\.com/jobs/(${MJ_UUID})`, "i");
const MJ_CDN_URL = new RegExp(`cdn\\.midjourney\\.com/(?:video/)?(${MJ_UUID})/`, "i");

/**
 * The Midjourney job a saved frame came from, so the frames of one grid can be
 * judged together (Pick one). Explore pages are other people's grids: none.
 */
export const mjJobOf = (fileName?: string | null, sourceUrl?: string | null) => {
  const name = fileName?.trim() ?? "";
  if (/^mj-explore-/i.test(name)) return null;
  const match = MJ_FILE.exec(name) ?? MJ_JOB_URL.exec(sourceUrl ?? "") ?? MJ_CDN_URL.exec(sourceUrl ?? "");
  return match ? match[1].toLowerCase() : null;
};

/** A saved Midjourney prompt split into its words and its --params, for a queue draft. */
export const splitMjPrompt = (text: string) => {
  const at = text.search(/\s--[a-z]/i);
  return at < 0 ? { prose: text.trim(), params: "" } : { prose: text.slice(0, at).trim(), params: text.slice(at).trim() };
};
