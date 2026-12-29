/**
 * Which gallery pictures may stand behind the Spark Cards, and how often each
 * comes up. Pure rules, shared by convex/sparkCards.ts; no imports, no reads.
 */

/** Romantic pictures by tag (canonicalTagKey spelling). */
export const ROMANCE_TAG_KEYS = [
  "romance", "love", "couple", "kiss", "dari romantic field", "anim style twilight anime romance",
] as const;

/** Romantic collections by canonical folder name; a name can exist in several worlds. */
export const ROMANCE_FOLDER_NAMES = [
  "romance & quiet moments", "dappled light lovers", "gothic romance", "love", "andromeda — anya", "dear annete",
] as const;

const ROMANCE_TAG = /\b(romance|romantic|couples?|kiss(es|ing)?|lovers)\b|^love$/;

// Cars, robots, sheets and anything with lettering or an interface in it are
// not a picture to read words over. "Cable car" is a romantic place, not a car.
const EXCLUDED_TAG =
  /\b(cars?|vehicles?|automotive|porsche|robots?|mechs?|mecha|sheets?|turnarounds?|line ?ups?|lineup|screenshots?|ui|interface|storyboards?|collage|typography|posters?|logos?|moodboards?|motion design|brand design|web design|graphic design|swiss design|design inspo|film design pick|character design|props?)\b/;
const EXCLUDED_TEXT =
  /\b((character|model|prop|contact|design|reference|expression|costume) sheets?|turnarounds?|line-?ups?|screenshots?|user interface|landing page|storyboards?|infographics?|robots?|mecha|automat(on|ons|a)|androids?|cyborgs?|cars?|automobiles?|supercars?|porsche|ferrari|lamborghini|bmw|mercedes|title cards?|logotype|wordmark|lettering)\b/i;

const withoutCableCars = (text: string) => text.replace(/\bcable[ -]cars?\b/gi, "");

export const isRomanticTag = (tagKey: string) => ROMANCE_TAG.test(tagKey) || (ROMANCE_TAG_KEYS as readonly string[]).includes(tagKey);
export const isExcludedTag = (tagKey: string) => EXCLUDED_TAG.test(withoutCableCars(tagKey));
export const isExcludedText = (text: string) => EXCLUDED_TEXT.test(withoutCableCars(text));

const MIN_WIDTH = 900;
const MAX_RATIO = 3;
/** Landscape, big enough to fill a screen, and not a strip. Unknown sizes stay out. */
export const isBackdropShape = (width: number | undefined, height: number | undefined) =>
  Boolean(width && height && width >= MIN_WIDTH && width >= height * 1.05 && width <= height * MAX_RATIO);

export type BackdropWeight = 6 | 5 | 4 | 3 | 2;
export type BackdropSignals = { featured: boolean; superLiked: boolean; liked: boolean; romantic: boolean };

/** Romance first, then what Michael featured or super liked, then his likes. Null = not a backdrop. */
export const backdropWeight = ({ featured, superLiked, liked, romantic }: BackdropSignals): BackdropWeight | null => {
  const best = featured || superLiked;
  if (best && romantic) return 6;
  if (liked && romantic) return 5;
  if (best) return 4;
  if (romantic) return 3;
  if (liked) return 2;
  return null;
};

export const backdropBadge = ({ featured, superLiked, liked, romantic }: BackdropSignals) => {
  const mark = featured ? "FEATURED" : superLiked ? "SUPER LIKED" : liked ? "LIKED" : "";
  return [mark, romantic ? "ROMANCE" : ""].filter(Boolean).join(" · ");
};

/** Places each weight gets in a pool of 80, so no tier crowds out the rest. */
const TIER_SHARE: Record<BackdropWeight, number> = { 6: 28, 5: 20, 4: 14, 3: 10, 2: 8 };
export const BACKDROP_POOL_SIZE = Object.values(TIER_SHARE).reduce((sum, share) => sum + share, 0);
const PER_PROMPT = 2;

/** FNV-1a: the same seed deals the same pool, another seed another one. */
const seededRank = (id: string, seed: number) => {
  let hash = 2166136261 ^ seed;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  return hash >>> 0;
};

export const pickBackdropPool = <T extends { id: string; weight: BackdropWeight; promptKey?: string }>(candidates: T[], seed: number): T[] => {
  const ranked = candidates.map((item) => ({ item, rank: seededRank(item.id, seed) })).sort((a, b) => a.rank - b.rank).map(({ item }) => item);
  const perPrompt = new Map<string, number>();
  const picked: T[] = [];
  const spare: T[] = [];
  const left = { ...TIER_SHARE };
  for (const item of ranked) {
    // Takes of one prompt look alike: two of them are enough.
    if (item.promptKey) {
      const taken = perPrompt.get(item.promptKey) ?? 0;
      if (taken >= PER_PROMPT) continue;
      perPrompt.set(item.promptKey, taken + 1);
    }
    if (left[item.weight] > 0) { left[item.weight] -= 1; picked.push(item); } else spare.push(item);
  }
  spare.sort((a, b) => b.weight - a.weight);
  return [...picked, ...spare.slice(0, BACKDROP_POOL_SIZE - picked.length)].sort((a, b) => b.weight - a.weight);
};

/** One plain sentence for the peek bar, without the filing words around it. */
export const tidyCaption = (caption: string | undefined) => {
  const raw = (caption ?? "").replace(/\s+/g, " ").trim();
  const whole = raw.length < 160;
  const text = raw.slice(0, 160)
    .replace(/^(LOVE (visual reference|scene)\.|Dear Annete( world — Live Action| inspiration)?\.|Cardigan Deco\.)\s*/i, "")
    .replace(/\s*(Saved Pinterest source|Michael liked|Original M|Midjourney frame|Art deco animation still M).*$/, "");
  const first = /^.{28,}?[.](?=\s|$)/.exec(text);
  if (first) return first[0].replace(/\.$/, "");
  return whole || /[.]$/.test(text) ? text.replace(/\.$/, "") : `${text.replace(/[\s,:]+\S*$/, "")}…`;
};
