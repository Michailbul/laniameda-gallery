import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { resolveUserIdCandidates } from "./authz";
import { archiveEntryOf } from "./assetArchiveCore";
import { INBOX_START, mjJobOf, unitHash } from "../lib/swipe";

/**
 * The inbox and the grids behind the daily run (convex/swipeRun.ts). Every
 * save since the run began waits in the inbox until it is answered; the
 * frames of one Midjourney job wait together as a grid (Pick one). The
 * decisions themselves live in swipeDecisions (convex/swipe.ts).
 */

type Ctx = QueryCtx | MutationCtx;

/** Saves scanned per pass: grids registered, the inbox cursor moved. */
const SCAN = 150;
/** Most frames kept on one grid row (a re-rolled job can be saved many times). */
const GRID_MAX = 16;

/** The newest live decision of an asset (not undone); "later" and "character" do not answer it. */
export const isDecided = async (ctx: Ctx, assetId: Id<"assets">) => {
  const rows = await ctx.db.query("swipeDecisions").withIndex("by_asset_at", (q) => q.eq("assetId", assetId)).order("desc").take(6);
  return rows.some((row) => !row.undoneAt && row.verb !== "later" && row.verb !== "character");
};

/** Answered, for the inbox: a bookmark, archived, decided, or a seed already judged. */
export const isDone = async (ctx: Ctx, asset: Doc<"assets">) => {
  if (asset.assetRole === "bookmark") return true;
  if (await archiveEntryOf(ctx, asset._id)) return true;
  if (await isDecided(ctx, asset._id)) return true;
  const seed = await ctx.db.query("swipeSeeds").withIndex("by_asset", (q) => q.eq("assetId", asset._id)).first();
  return Boolean(seed && !seed.open);
};

export const inboxOf = async (ctx: Ctx, owner: string) => {
  for (const candidate of resolveUserIdCandidates(owner)) {
    const row = await ctx.db.query("swipeInbox").withIndex("by_owner", (q) => q.eq("ownerUserId", candidate)).first();
    if (row) return row;
  }
  return null;
};

/** Saves made after a moment, oldest first, across the owner's ids. */
export const assetsAfter = async (ctx: Ctx, owner: string, after: number, take: number) => {
  const rows: Doc<"assets">[] = [];
  for (const candidate of resolveUserIdCandidates(owner)) {
    rows.push(...await ctx.db.query("assets").withIndex("by_owner_createdAt", (q) => q.eq("ownerUserId", candidate).gt("createdAt", after)).take(take));
  }
  return rows.sort((a, b) => a.createdAt - b.createdAt).slice(0, take);
};

export const gridOf = async (ctx: Ctx, owner: string, job: string) => {
  for (const candidate of resolveUserIdCandidates(owner)) {
    const row = await ctx.db.query("swipeGrids").withIndex("by_owner_job", (q) => q.eq("ownerUserId", candidate).eq("job", job)).first();
    if (row) return row;
  }
  return null;
};

/** The grid's frames still waiting: in the gallery, not archived, not answered. */
export const openMembers = async (ctx: Ctx, grid: Doc<"swipeGrids">) => {
  const out: Doc<"assets">[] = [];
  for (const assetId of grid.assetIds) {
    const asset = await ctx.db.get(assetId);
    if (!asset || await archiveEntryOf(ctx, assetId) || await isDecided(ctx, assetId)) continue;
    out.push(asset);
  }
  return out;
};

/** A grid is open while two or more of its frames wait: Pick one chooses between them. */
const settleGrid = async (ctx: MutationCtx, grid: Doc<"swipeGrids">) => {
  const open = (await openMembers(ctx, grid)).length >= 2;
  if (open !== grid.open) await ctx.db.patch(grid._id, { open });
};

/** After a frame is answered (or the answer undone), its grid opens or closes to match. */
export const settleGridOf = async (ctx: MutationCtx, owner: string, asset: Doc<"assets">) => {
  const job = mjJobOf(asset.fileName, asset.sourceUrl);
  const grid = job ? await gridOf(ctx, owner, job) : null;
  if (grid) await settleGrid(ctx, grid);
};

/** Files saved Midjourney frames into their job's grid; returns how many grids changed. */
export const registerGrids = async (ctx: MutationCtx, owner: string, assets: Doc<"assets">[]) => {
  const byJob = new Map<string, Doc<"assets">[]>();
  for (const asset of assets) {
    if (asset.assetRole === "bookmark") continue;
    const job = mjJobOf(asset.fileName, asset.sourceUrl);
    if (job) byJob.set(job, [...(byJob.get(job) ?? []), asset]);
  }
  let changed = 0;
  for (const [job, members] of byJob) {
    const newest = Math.max(...members.map((asset) => asset.createdAt));
    const grid = await gridOf(ctx, owner, job);
    if (grid) {
      const known = new Set<string>(grid.assetIds);
      const fresh = members.filter((asset) => !known.has(asset._id));
      if (fresh.length === 0) continue;
      const next = { ...grid, assetIds: [...grid.assetIds, ...fresh.map((asset) => asset._id)].slice(0, GRID_MAX), createdAt: Math.max(grid.createdAt, newest) };
      await ctx.db.patch(grid._id, { assetIds: next.assetIds, createdAt: next.createdAt });
      await settleGrid(ctx, next);
    } else {
      const id = await ctx.db.insert("swipeGrids", {
        ownerUserId: owner, job, assetIds: members.map((asset) => asset._id).slice(0, GRID_MAX),
        open: false, rand: unitHash(job), createdAt: newest,
      });
      if (members.length >= 2) await settleGrid(ctx, (await ctx.db.get(id))!);
    }
    changed += 1;
  }
  return changed;
};

/**
 * Brings the inbox up to date: grids for saves not seen yet, then the cursor
 * past every save already answered. Cheap enough to run on every visit.
 */
export const syncInbox = async (ctx: MutationCtx, owner: string) => {
  let row = await inboxOf(ctx, owner);
  if (!row) {
    const id = await ctx.db.insert("swipeInbox", { ownerUserId: owner, through: INBOX_START, scannedThrough: INBOX_START, updatedAt: Date.now() });
    row = (await ctx.db.get(id))!;
  }
  const fresh = await assetsAfter(ctx, owner, row.scannedThrough, SCAN);
  await registerGrids(ctx, owner, fresh);
  let scannedThrough = row.scannedThrough;
  if (fresh.length > 0) {
    const last = fresh.at(-1)!.createdAt;
    // A full page may end inside a group saved in the same millisecond: scan that moment again.
    scannedThrough = fresh.length < SCAN || fresh[0].createdAt === last ? last : last - 1;
  }

  let through = row.through;
  // Probe in escalating batches so an hourly tick with an unanswered head item
  // reads 1 asset instead of 150 full asset documents.
  let remaining = SCAN;
  let stopped = false;
  for (const batchSize of [1, 16, SCAN]) {
    if (remaining <= 0) break;
    const take = Math.min(batchSize, remaining);
    const pending = await assetsAfter(ctx, owner, through, take);
    if (pending.length === 0) break;
    remaining -= pending.length;
    for (const asset of pending) {
      if (!(await isDone(ctx, asset))) {
        through = Math.max(through, asset.createdAt - 1);
        stopped = true;
        break;
      }
      through = asset.createdAt;
    }
    if (stopped || pending.length < take) break;
    // If a full batch ended inside one millisecond, back up 1 ms so nothing at
    // that timestamp is skipped on the next pass.
    if (remaining <= 0 && pending[0]!.createdAt !== pending.at(-1)!.createdAt) {
      through = Math.max(row.through, pending.at(-1)!.createdAt - 1);
    }
  }
  if (through !== row.through || scannedThrough !== row.scannedThrough) {
    await ctx.db.patch(row._id, { through, scannedThrough, updatedAt: Date.now() });
  }
  return { through, scannedThrough };
};

/** An answer taken back: a save the cursor already passed goes back into the inbox. */
export const rewindInbox = async (ctx: MutationCtx, owner: string, asset: Doc<"assets">) => {
  if (asset.createdAt <= INBOX_START) return;
  const row = await inboxOf(ctx, owner);
  if (row && row.through >= asset.createdAt) await ctx.db.patch(row._id, { through: asset.createdAt - 1, updatedAt: Date.now() });
};

/**
 * New saves to judge one at a time: in the inbox, not answered, and not part
 * of an open grid (those wait for Pick one).
 */
export const inboxSingles = async (ctx: Ctx, owner: string, through: number, take: number, skip?: Set<string>) => {
  const out: Doc<"assets">[] = [];
  const firstTake = Math.min(SCAN, Math.max(take * 2, 24));
  let rows = await assetsAfter(ctx, owner, through, firstTake);
  let more = rows.length === firstTake;
  const collect = async (list: Doc<"assets">[]) => {
    for (const asset of list) {
      if (skip?.has(asset._id) || await isDone(ctx, asset)) continue;
      const job = mjJobOf(asset.fileName, asset.sourceUrl);
      if (job && (await gridOf(ctx, owner, job))?.open) continue;
      if (out.length >= take) { more = true; return true; }
      out.push(asset);
    }
    return false;
  };
  const hitLimit = await collect(rows);
  if (!hitLimit && out.length < take && rows.length === firstTake && firstTake < SCAN) {
    // Only escalate to the full SCAN when the initial probe didn't fill `take`.
    const seen = new Set(rows.map((asset) => asset._id));
    rows = await assetsAfter(ctx, owner, through, SCAN);
    more = rows.length === SCAN;
    await collect(rows.filter((asset) => !seen.has(asset._id)));
  }
  return { assets: out, more };
};
