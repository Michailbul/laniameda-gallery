/**
 * Puts Michael's cards and the notes they came from into his gallery
 * (/cards, convex/sparkCards.ts). The words are private: they are read from a
 * file outside the repo, go straight to Convex under his signed owner, and are
 * never printed. Re-running updates changed words and leaves every keep, hide
 * and comment as it is; nothing is deleted.
 *
 *   bun scripts/seed-spark-cards.ts --file <path to cards_data.js> [--dry]
 *
 * Needs CONVEX_URL (or NEXT_PUBLIC_CONVEX_URL), CONVEX_AUTH_PRIVATE_KEY and
 * KB_OWNER_USER_ID, from the environment or an env file (--env-file, default
 * this checkout's .env.local).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs, parseEnv } from "node:util";
import { ConvexHttpClient } from "convex/browser";
import type { FunctionArgs } from "convex/server";
import { api } from "../convex/_generated/api";
import { mintConvexActorToken, resolveConvexAuthPrivateKey } from "../lib/convex-auth";

type Batch = FunctionArgs<typeof api.sparkCards.upsertBatch>;
type Source = Batch["sources"][number];
type Card = Batch["cards"][number];
type RawCard = {
  id: string; source_id: string; source_label: string; date: string; kind: Card["kind"]; hook: string | null; text: string;
  chars: number; standout: boolean; lang: Card["lang"]; theme: Card["theme"]; punch: string | null; readSec: number;
};
type RawSource = { id: string; label: string; date: string; chars: number; cardCount: number; text: string };

const CANONICAL_URL = "https://perfect-buffalo-375.convex.cloud";
const CARDS_PER_CALL = 100;
const SOURCES_PER_CALL = 40;

const { values: options } = parseArgs({
  options: { file: { type: "string" }, "env-file": { type: "string" }, dry: { type: "boolean", default: false } },
});
if (!options.file) throw new Error("Say where the cards are: --file <path to cards_data.js>");

/** The file holds `window.NAME = <json>;` assignments, one per line. */
const assignments = new Map<string, unknown>();
for (const line of readFileSync(options.file, "utf8").split("\n")) {
  const match = /^\s*window\.(\w+)\s*=\s*(.*?);?\s*$/.exec(line);
  if (match) assignments.set(match[1], JSON.parse(match[2]));
}
const rawCards = assignments.get("INSPIRATION_CARDS") as RawCard[] | undefined;
const rawSources = assignments.get("INSPIRATION_SOURCES") as Record<string, RawSource> | undefined;
if (!rawCards?.length || !rawSources) throw new Error("No INSPIRATION_CARDS and INSPIRATION_SOURCES in that file.");

const cards: Card[] = rawCards.map((card, sortOrder) => ({
  cardKey: card.id, sourceKey: card.source_id, sourceLabel: card.source_label, date: card.date, kind: card.kind,
  hook: card.hook || undefined, text: card.text, chars: card.chars, standout: card.standout, lang: card.lang, theme: card.theme,
  punch: card.punch || undefined, readSec: card.readSec, sortOrder,
}));
const sources: Source[] = Object.values(rawSources).map((source) => ({
  sourceKey: source.id, label: source.label, date: source.date, chars: source.chars, cardCount: source.cardCount, text: source.text,
}));
if (new Set(cards.map((card) => card.cardKey)).size !== cards.length) throw new Error("Two cards share an id.");
const known = new Set(sources.map((source) => source.sourceKey));
const orphans = cards.filter((card) => !known.has(card.sourceKey)).length;
console.log(`Read ${cards.length} cards and ${sources.length} notes${orphans ? ` (${orphans} cards without their note)` : ""}.`);
if (options.dry) process.exit(0);

const envFile = options["env-file"] ?? join(import.meta.dir, "../.env.local");
const env: Record<string, string | undefined> = {
  ...(existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")) : {}),
  ...Object.fromEntries(Object.entries(process.env).filter(([, value]) => value)),
};
const url = env.CONVEX_URL ?? env.NEXT_PUBLIC_CONVEX_URL;
const owner = env.KB_OWNER_USER_ID?.trim();
const privateKeyPem = resolveConvexAuthPrivateKey(env);
if (url !== CANONICAL_URL) throw new Error(`Convex URL is ${url ?? "missing"}, expected ${CANONICAL_URL}.`);
if (!owner || !privateKeyPem) throw new Error("KB_OWNER_USER_ID and CONVEX_AUTH_PRIVATE_KEY are required.");

const convex = new ConvexHttpClient(url);
convex.setAuth(mintConvexActorToken(owner, { privateKeyPem, ttlSeconds: 900 }));

const totals = { sources: { inserted: 0, updated: 0, unchanged: 0 }, cards: { inserted: 0, updated: 0, unchanged: 0 } };
const send = async (batch: Pick<Batch, "sources" | "cards">) => {
  const result = await convex.mutation(api.sparkCards.upsertBatch, { ownerUserId: owner, ...batch });
  for (const table of ["sources", "cards"] as const) for (const count of ["inserted", "updated", "unchanged"] as const) totals[table][count] += result[table][count];
};
for (let at = 0; at < sources.length; at += SOURCES_PER_CALL) await send({ sources: sources.slice(at, at + SOURCES_PER_CALL), cards: [] });
for (let at = 0; at < cards.length; at += CARDS_PER_CALL) await send({ sources: [], cards: cards.slice(at, at + CARDS_PER_CALL) });
const line = ({ inserted, updated, unchanged }: typeof totals.cards) => `${inserted} new, ${updated} updated, ${unchanged} unchanged`;
console.log(`Notes: ${line(totals.sources)}.`);
console.log(`Cards: ${line(totals.cards)}.`);

const deck = await convex.query(api.sparkCards.listDeck, { ownerUserId: owner });
console.log(`In the gallery now: ${deck.cards.length} cards, ${deck.cards.filter((card) => card.keptAt !== undefined).length} kept, ${deck.cards.filter((card) => card.hiddenAt !== undefined).length} hidden.`);
