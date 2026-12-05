// The swipe sorter (/swipe): shared words, decks and the pure parts of a
// decision (what a proposal means, which worlds sit nearest by look). The
// backend (convex/swipe.ts) and the phone screens both read these.

export const SWIPE_VERBS = [
  "file", // yes, or a tap on a world: it lives there
  "grow", // a world seed, Cinematic, Locations or Look Studies
  "drop", // archive (recoverable from the tray)
  "public", // super like: public, in its world
  "best", // public and on the home wall (featured)
  "later", // not sure: back at the end of the deck
  "character", // tagged character, for the Characters tab
  "promote", // a whole world, onto the worlds site (Michael's call alone)
] as const;
export type SwipeVerb = (typeof SWIPE_VERBS)[number];

export const SWIPE_DECKS = ["shuffle", "strays", "new", "looks", "world"] as const;
export type SwipeDeckMode = (typeof SWIPE_DECKS)[number];

export const SWIPE_DECK_SIZE = 30;
/** Most frames one look card holds. */
export const LOOK_CARD_MAX = 6;
/** A look needs this many open frames before it becomes a look card. */
export const LOOK_CARD_MIN = 3;
/** Share of single cards that become look cards in mixed decks. */
export const LOOK_CARD_SHARE = 0.25;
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

const CODE_WEIGHT: Record<string, number> = { moodboard: 3, sref: 3, srefimg: 3, profile: 2 };
const weightOf = (kind: CodeKind) => CODE_WEIGHT[kind] ?? 1;
const WHY_OF: Record<string, string> = {
  moodboard: "Same moodboard",
  sref: "Same style code",
  srefimg: "Same style picture",
  profile: "Same profile",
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

export type NearWorld = { key: string; name: string; score: number; why: string };

/**
 * Worlds nearest to a frame by its Midjourney codes: every code it shares with
 * a world's looks counts (moodboards and style codes most, profiles less).
 */
export const nearestWorlds = (codes: LockCode[], destinations: DestinationLike[], exclude: Set<string>, limit = 3): NearWorld[] => {
  if (codes.length === 0) return [];
  const wanted = new Map(codes.map((entry) => [entry.code, entry.kind]));
  const ranked: NearWorld[] = [];
  for (const dest of destinations) {
    if (dest.kind !== "world" || exclude.has(dest.key)) continue;
    const shared = new Map<string, CodeKind>();
    for (const group of dest.groups) {
      for (const entry of group.codes) if (wanted.has(entry.code)) shared.set(entry.code, wanted.get(entry.code)!);
    }
    if (shared.size === 0) continue;
    let score = 0;
    let best: CodeKind = "profile";
    for (const kind of shared.values()) {
      score += weightOf(kind);
      if (weightOf(kind) > weightOf(best)) best = kind;
    }
    ranked.push({ key: dest.key, name: dest.name, score, why: WHY_OF[best] ?? "Same codes" });
  }
  return ranked.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, limit);
};

/** Codes of a Midjourney frame from its saved metadata (profiles, moodboards, --sref). */
export const codesOfMidjourney = (meta: {
  personalization?: { code: string; type: string }[];
  otherFlags?: string[];
} | undefined | null): LockCode[] => {
  if (!meta) return [];
  const out: LockCode[] = (meta.personalization ?? []).map((entry) => ({
    code: entry.code,
    kind: entry.type === "moodboard" ? "moodboard" : "profile",
  }));
  for (const flag of meta.otherFlags ?? []) {
    const match = /^--sref\s+(.+)$/i.exec(flag.trim());
    if (!match) continue;
    for (const code of match[1].split(/\s+/)) {
      const clean = code.replace(/::.*$/, "").trim();
      if (clean && !clean.startsWith("--")) out.push({ code: clean, kind: /^https?:/.test(clean) ? "srefimg" : "sref" });
    }
  }
  return out;
};

/** Small deterministic 0..1 from a string, for the look-card mix. */
export const unitHash = (value: string) => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash / 0xffffffff;
};

export const VERB_LABEL: Record<SwipeVerb, string> = {
  file: "Yes",
  grow: "Grown",
  drop: "Dropped",
  public: "Public",
  best: "Best work",
  later: "Later",
  character: "Character",
  promote: "Promoted",
};
