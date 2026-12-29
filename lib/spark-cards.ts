/**
 * Spark Cards (/cards): the rules of the wall, the deck and the full note,
 * as plain functions. No imports and no card text: the words come from Convex.
 */

export type SparkKind = "story" | "line" | "verse" | "monologue";
export type SparkTheme = "love" | "cinema" | "art" | "inner";
export type SparkText = { kind: SparkKind; hook?: string; text: string; chars: number; standout: boolean; punch?: string };

export const FLASH_CHARS = 180;

/** A standout short line prints in ink on Linen. */
export const isPoster = (card: SparkText) => card.standout && card.kind === "line" && card.chars <= 105;

/** The card's silhouette on the wall. */
export const cardShape = (card: SparkText) => {
  if (isPoster(card)) return card.chars <= 45 ? "poster s" : card.chars <= 75 ? "poster m" : "poster";
  if (card.kind === "line") return card.chars <= 165 ? (card.chars <= 80 ? "flash s" : "flash") : "long";
  return card.kind;
};

export const deckTextSize = (card: SparkText) => {
  if (card.kind === "line") return card.chars <= 60 ? 44 : card.chars <= 105 ? 40 : card.chars <= 165 ? 34 : 28;
  return card.chars <= 130 ? 32 : card.chars <= 230 ? 28 : 24;
};

/** Stanzas of lines, without the hook when the note's own first line already is the hook. */
export const stanzas = (card: SparkText) => {
  let text = card.text;
  if (card.hook && text.startsWith(`${card.hook}\n`)) text = text.slice(card.hook.length).replace(/^\n+/, "");
  return text.split(/\n[ \t]*\n+/).map((stanza) => stanza.split("\n"));
};

const KIND_RANK: Record<SparkKind, number> = { line: 0, monologue: 1, story: 2, verse: 3 };

/** Spreads the four kinds evenly through a list, each keeping its own order. */
const weave = <T extends SparkText>(cards: T[]): T[] => {
  const byKind = new Map<SparkKind, T[]>();
  for (const card of cards) byKind.set(card.kind, [...(byKind.get(card.kind) ?? []), card]);
  return [...byKind.values()]
    .flatMap((list) => list.map((card, index) => ({ card, at: (index + 0.5) / list.length })))
    .sort((a, b) => a.at - b.at || KIND_RANK[a.card.kind] - KIND_RANK[b.card.kind])
    .map(({ card }) => card);
};

/** Standouts first, the kinds mixed in both halves. */
export const naturalOrder = <T extends SparkText>(cards: T[]): T[] =>
  [...weave(cards.filter((card) => card.standout)), ...weave(cards.filter((card) => !card.standout))];

export const shuffled = <T,>(items: readonly T[]): T[] => {
  const list = [...items];
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
};

export const WALL_GAP = 14;
const MIN_COLUMN = 268;
export const columnCount = (width: number, wanted: number) =>
  width < 620 ? 1 : Math.max(1, Math.min(wanted, Math.floor((width + WALL_GAP) / (MIN_COLUMN + WALL_GAP))));

/**
 * Left to right into the shortest column. A Linen poster that would land right
 * under another one waits a card or two, so the prints stay spread out.
 * Returns item indexes per column.
 */
export const masonry = (items: { height: number; poster: boolean }[], count: number): number[][] => {
  const columns = Array.from({ length: count }, () => ({ height: 0, poster: false, items: [] as number[] }));
  const shortest = () => columns.reduce((a, b) => (b.height < a.height - 0.5 ? b : a));
  const put = (index: number, column: (typeof columns)[number]) => {
    column.items.push(index);
    column.height += items[index].height + WALL_GAP;
    column.poster = items[index].poster;
  };
  const held: number[] = [];
  items.forEach((item, index) => {
    if (held.length && !shortest().poster) put(held.shift()!, shortest());
    const column = shortest();
    if (item.poster && column.poster && held.length < 4) held.push(index);
    else put(index, column);
  });
  for (const index of held) put(index, columns.filter((column) => !column.poster).sort((a, b) => a.height - b.height)[0] ?? shortest());
  return columns.map((column) => column.items);
};

/** The note without spaces, with the way back to each character's place. */
const squash = (text: string) => {
  const letters: string[] = [];
  const at: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (/[\s\u200b\ufeff]/.test(text[i])) continue;
    letters.push(text[i].toLowerCase()[0]);
    at.push(i);
  }
  return { text: letters.join(""), at };
};

/** Where the card sits in its note, as [start, end) ranges: exact, then ignoring spacing, then line by line. */
export const findPassage = (note: string, words: string): [number, number][] => {
  const exact = note.indexOf(words);
  if (exact >= 0) return [[exact, exact + words.length]];
  const flat = squash(note);
  const range = (start: number, length: number): [number, number] => [flat.at[start], flat.at[start + length - 1] + 1];
  const wanted = squash(words).text;
  const whole = flat.text.indexOf(wanted);
  if (wanted && whole >= 0) return [range(whole, wanted.length)];

  const lines = words.split("\n").map((line) => squash(line).text).filter((line) => line.length > 3);
  const lead = [...lines].sort((a, b) => b.length - a.length).find((line) => flat.text.includes(line));
  if (!lead) {
    for (const line of lines) for (const length of [40, 24, 14]) {
      const start = line.length >= length ? flat.text.indexOf(line.slice(0, length)) : -1;
      if (start >= 0) return [range(start, length)];
    }
    return [];
  }
  const middle = flat.text.indexOf(lead);
  const reach = wanted.length * 2 + 300;
  const from = Math.max(0, middle - reach);
  const hits = lines
    .map((line) => [flat.text.indexOf(line, from), line.length] as const)
    .filter(([start]) => start >= 0 && start <= middle + reach)
    .map(([start, length]) => range(start, length))
    .sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const hit of hits) {
    const last = merged[merged.length - 1];
    if (last && hit[0] <= last[1]) last[1] = Math.max(last[1], hit[1]);
    else merged.push(hit);
  }
  return merged;
};
