/**
 * Loads the portfolio sorter's sort (sorter/data.js) into the swipe sorter:
 * one seed per frame (its world, its look, the agents' proposal for strays)
 * and one destination per world, world seed and shelf. Re-running it updates
 * seeds in place and never reopens a frame Michael already decided.
 *
 *   bun scripts/swipe-import-seeds.ts [path/to/sorter/data.js] [--dry]
 *
 * Needs CONVEX_URL (or NEXT_PUBLIC_CONVEX_URL), CONVEX_AUTH_PRIVATE_KEY and
 * KB_OWNER_USER_ID, read from the environment or from SWIPE_ENV_FILE
 * (default: the main checkout's .env.local).
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { ConvexHttpClient } from "convex/browser";
import type { FunctionArgs } from "convex/server";
import { api } from "../convex/_generated/api";
import { mintConvexActorToken, resolveConvexAuthPrivateKey } from "../lib/convex-auth";
import { SHELF_KEYS, seedKeyOf } from "../lib/swipe";

type Lock = { k: string; name?: string; code: string; share?: number };
type Group = { key: string; name: string; kind: string; recipe?: string; lock?: Lock[]; ids: string[] };
type SortWorld = { key: string; name: string; world: string; groups: Group[] };
type Item = { home?: string | null; why?: string | null };
type SortData = { built: string; worlds: SortWorld[]; items: Record<string, Item> };

const CANONICAL_URL = "https://perfect-buffalo-375.convex.cloud";
const args = process.argv.slice(2);
const dry = args.includes("--dry");
const dataPath = args.find((arg) => !arg.startsWith("--"))
  ?? join(homedir(), "AI-video-work/laniameda/portfolio-2026-12-05/sorter/data.js");

const readEnvFile = (path: string) => {
  const out: Record<string, string> = {};
  if (!existsSync(path)) return out;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const match = /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!match) continue;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    out[match[1]] = value;
  }
  return out;
};

const envFile = process.env.SWIPE_ENV_FILE ?? join(homedir(), "AI-video-work/laniameda/laniameda.gallery/.env.local");
const env = { ...readEnvFile(envFile), ...Object.fromEntries(Object.entries(process.env).filter(([, value]) => value)) } as Record<string, string | undefined>;
const url = env.CONVEX_URL ?? env.NEXT_PUBLIC_CONVEX_URL;
const owner = env.KB_OWNER_USER_ID?.trim();
const privateKeyPem = resolveConvexAuthPrivateKey(env);
if (url !== CANONICAL_URL) throw new Error(`Convex URL is ${url ?? "missing"}, expected ${CANONICAL_URL}.`);
if (!owner || !privateKeyPem) throw new Error("KB_OWNER_USER_ID and CONVEX_AUTH_PRIVATE_KEY are required.");

const source = readFileSync(dataPath, "utf8");
const data = JSON.parse(source.slice(source.indexOf("{"), source.lastIndexOf("}") + 1)) as SortData;
const overridesPath = join(dirname(dataPath), "homes-overrides.json");
const overrides = existsSync(overridesPath) ? JSON.parse(readFileSync(overridesPath, "utf8")) as Record<string, string> : {};

const convex = new ConvexHttpClient(url);
convex.setAuth(mintConvexActorToken(owner, { privateKeyPem, ttlSeconds: 1800 }));

const context = await convex.query(api.swipe.importContext, { ownerUserId: owner });
const galleryByKey = new Map(context.worlds.map((world) => [world.worldKey, world]));
const galleryByName = new Map(context.worlds.map((world) => [world.name.toLowerCase(), world]));
const shelfId = (key: string) => context.shelves.find((shelf) => shelf.key === key)?.id;

const proposalOf = (id: string) => overrides[id] ?? data.items[id]?.home ?? undefined;
const importedAt = Date.now();

type DestinationInput = FunctionArgs<typeof api.swipe.importDestinations>["destinations"][number];
const destinations: DestinationInput[] = [];
let order = 0;

// The sorter's worlds. Look Studies there is the holding shelf, not a world.
for (const world of data.worlds) {
  const styles = world.groups.filter((group) => group.kind === "style");
  const biggest = [...styles].sort((a, b) => b.ids.length - a.ids.length)[0] ?? world.groups[0];
  const groups = world.groups.map((group) => ({
    key: group.key, name: group.name, recipe: group.recipe || undefined, count: group.ids.length,
    codes: (group.lock ?? []).filter((lock) => lock.code).map((lock) => ({ code: lock.code, kind: lock.k })),
  }));
  const count = world.groups.reduce((sum, group) => sum + group.ids.length, 0);
  if (world.key === SHELF_KEYS.lookStudies) {
    destinations.push({ key: world.key, name: "Look Studies", kind: "shelf", folderId: shelfId(SHELF_KEYS.lookStudies), coverAssetId: biggest?.ids[0], count, groups, sortOrder: 9000 });
    continue;
  }
  const gallery = galleryByKey.get(world.world) ?? galleryByKey.get(world.key) ?? galleryByName.get(world.name.toLowerCase());
  destinations.push({
    key: world.key, name: world.name, kind: "world", galleryWorldKey: gallery?.worldKey,
    coverAssetId: biggest?.ids[0], count, groups, sortOrder: order++,
  });
}

// Gallery worlds the sorter did not cover: still places a frame can go.
const covered = new Set(destinations.map((dest) => dest.galleryWorldKey).filter(Boolean));
for (const world of context.worlds) {
  if (!world.worldKey || covered.has(world.worldKey) || destinations.some((dest) => dest.key === world.worldKey)) continue;
  destinations.push({ key: world.worldKey, name: world.name, kind: "world", galleryWorldKey: world.worldKey, count: 0, groups: [], sortOrder: 1000 + order++ });
}

// World seeds the agents proposed (new:<Name>), matched to an existing Look Studies shelf when one is named so.
const seedCounts = new Map<string, { name: string; count: number; cover?: string }>();
for (const id of Object.keys(data.items)) {
  const home = proposalOf(id);
  if (!home?.startsWith("new:")) continue;
  const name = home.slice(4).trim();
  const entry = seedCounts.get(name) ?? { name, count: 0, cover: id };
  entry.count += 1;
  seedCounts.set(name, entry);
}
for (const seed of seedCounts.values()) {
  const lower = seed.name.toLowerCase();
  const shelf = context.lookStudies.find((child) => child.name.toLowerCase() === lower)
    ?? context.lookStudies.find((child) => child.name.toLowerCase().startsWith(lower));
  destinations.push({ key: seedKeyOf(seed.name), name: seed.name, kind: "seed", folderId: shelf?.id, coverAssetId: seed.cover, count: seed.count, groups: [], sortOrder: 5000 + order++ });
}

// The shared shelves for free work.
const shelfCover = (proposal: string) => Object.keys(data.items).find((id) => proposalOf(id) === proposal);
destinations.push({ key: SHELF_KEYS.cinematic, name: "Cinematic", kind: "shelf", folderId: shelfId(SHELF_KEYS.cinematic), coverAssetId: shelfCover("cinematic"), count: 0, groups: [], sortOrder: 9001 });
destinations.push({ key: SHELF_KEYS.locations, name: "Locations", kind: "shelf", folderId: shelfId(SHELF_KEYS.locations), coverAssetId: shelfCover("locations"), count: 0, groups: [], sortOrder: 9002 });

const seeds = data.worlds.flatMap((world) => world.groups.flatMap((group) => group.ids.map((id) => ({
  assetId: id, world: world.key, group: group.key, stray: group.kind !== "style",
  proposal: group.kind !== "style" ? proposalOf(id) ?? undefined : undefined,
  why: group.kind !== "style" ? data.items[id]?.why ?? undefined : undefined,
}))));

console.log(`Sort built ${data.built}: ${data.worlds.length} worlds, ${seeds.length} frames, ${seeds.filter((seed) => seed.stray).length} strays.`);
console.log(`Destinations: ${destinations.length} (${destinations.filter((dest) => dest.kind === "world" && !dest.galleryWorldKey).map((dest) => dest.name).join(", ") || "all worlds"} not in the gallery as worlds).`);
if (dry) process.exit(0);

const dests = await convex.mutation(api.swipe.importDestinations, { ownerUserId: owner, importedAt, destinations });
console.log(`Destinations: ${dests.inserted} new, ${dests.updated} updated.`);
let inserted = 0;
let updated = 0;
const missing: string[] = [];
for (let index = 0; index < seeds.length; index += 200) {
  const batch = seeds.slice(index, index + 200);
  const result = await convex.mutation(api.swipe.importSeeds, { ownerUserId: owner, importedAt, seeds: batch });
  inserted += result.inserted;
  updated += result.updated;
  missing.push(...result.missing);
  process.stdout.write(`\rSeeds ${Math.min(index + 200, seeds.length)}/${seeds.length}`);
}
console.log(`\nSeeds: ${inserted} new, ${updated} updated, ${missing.length} no longer in the gallery.`);
