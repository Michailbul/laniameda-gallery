/**
 * Files every saved Midjourney frame into its job's grid, for Pick one in the
 * daily run (/swipe → Today). Saves made after the run began are filed by
 * the gallery itself (convex/swipeInboxCore.ts syncInbox, hourly and on every
 * visit); this fills in the ones before. Safe to run again: a frame already
 * filed is skipped.
 *
 *   bun scripts/swipe-import-grids.ts            all saves, oldest first
 *   bun scripts/swipe-import-grids.ts --from=<ms> resume after a moment
 *
 * Needs KB_OWNER_USER_ID and CONVEX_AUTH_PRIVATE_KEY (from SWIPE_ENV_FILE,
 * default the main checkout's .env.local) and the canonical Convex URL.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api";
import { mintConvexActorToken, resolveConvexAuthPrivateKey } from "../lib/convex-auth";

const CANONICAL_URL = "https://perfect-buffalo-375.convex.cloud";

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

const fromArg = process.argv.find((arg) => arg.startsWith("--from="));
let after = fromArg ? Number(fromArg.slice("--from=".length)) : 0;

const convex = new ConvexHttpClient(url);
let tokenAt = 0;
let scanned = 0;
let changed = 0;
for (;;) {
  if (Date.now() - tokenAt > 20 * 60_000) {
    convex.setAuth(mintConvexActorToken(owner, { privateKeyPem, ttlSeconds: 1800 }));
    tokenAt = Date.now();
  }
  const page = await convex.mutation(api.swipeRun.backfillGrids, { ownerUserId: owner, after, take: 120 });
  scanned += page.scanned;
  changed += page.changed;
  process.stdout.write(`\rscanned ${scanned} · grids touched ${changed} · through ${new Date(page.next).toISOString()}   `);
  if (page.done) break;
  if (page.next <= after) throw new Error(`No progress after ${after}; resume with --from=${after + 1}.`);
  after = page.next;
}
process.stdout.write("\n");
console.log(`Done: ${scanned} saves scanned, ${changed} grids filed or updated.`);
