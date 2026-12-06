import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalAction, internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { ownerSessionMutation, signedOwnerMutation, signedOwnerQuery } from "./actor";
import { resolveUserIdCandidates } from "./authz";
import { assetFolderIds, worldRootOfFolder, type WorldMemo } from "./worldCore";
import { resolveTelegramChatId, resolveTelegramNotificationBotToken, sendTelegramMessage } from "./telegram";
import { frameOf, frameValidator, homeOf, liveAsset, loadDestinations, ratedRows, seedOf, smallUrlOf, type Frame } from "./swipe";
import { assetsAfter, inboxOf, inboxSingles, openMembers, registerGrids, syncInbox } from "./swipeInboxCore";
import { GALLERY_ORIGIN } from "../lib/gallery-routes";
import { composeRecipe, parseFlags } from "../lib/mj-recipe";
import {
  INBOX_START, RUN_GOALS, isDayKey, monthOf, pragueDay, pragueDayStart, pragueHour, shiftDay, splitMjPrompt, streakOf, unitHash,
} from "../lib/swipe";

/**
 * The daily run (/swipe → Today). Three stops, then a reward:
 *   1. New saves   every save since the run began, one card each, keep or drop
 *   2. Pick one    the frames of one Midjourney job side by side: tap the best
 *   3. Battle      ten battles for the ladder
 *   then the frame of the day: the top of the ladder, or a loved frame not seen in a while
 * A finished run counts toward the streak. At 9:00 in Prague the bot says what
 * today's run holds. The swipes themselves go through convex/swipe.ts.
 */

type Ctx = QueryCtx | MutationCtx;

const DAY_MS = 24 * 60 * 60 * 1000;
const SHOWN_DAYS = 60;
const LOVED_AGE_MS = 30 * DAY_MS;
const GRID_FRAMES = 6;
const MORNING_HOUR = 9;

const dayRowOf = async (ctx: Ctx, owner: string, day: string) => {
  for (const candidate of resolveUserIdCandidates(owner)) {
    const row = await ctx.db.query("swipeDays").withIndex("by_owner_day", (q) => q.eq("ownerUserId", candidate).eq("day", day)).first();
    if (row) return row;
  }
  return null;
};

const daysFrom = async (ctx: Ctx, owner: string, from: string) => {
  const rows: Doc<"swipeDays">[] = [];
  for (const candidate of resolveUserIdCandidates(owner)) {
    rows.push(...await ctx.db.query("swipeDays").withIndex("by_owner_day", (q) => q.eq("ownerUserId", candidate).gte("day", from)).take(400));
  }
  return rows;
};

const streakFor = async (ctx: Ctx, owner: string, day: string) => {
  const rows = await daysFrom(ctx, owner, shiftDay(day, -366));
  const done = new Set(rows.filter((row) => row.completedAt).map((row) => row.day));
  return { streak: streakOf(done, day), done };
};

/**
 * The frame of the day: the top of the ladder (three battles or more), else a
 * frame he loved, made best work or liked more than a month ago. Never one shown
 * in the last two months.
 */
const pickFrame = async (ctx: Ctx, owner: string, day: string): Promise<{ assetId: Id<"assets">; reason: string } | null> => {
  const shown = new Set<string>();
  for (const row of await daysFrom(ctx, owner, shiftDay(day, -SHOWN_DAYS))) if (row.frameAssetId && row.day !== day) shown.add(row.frameAssetId);

  for (const row of await ratedRows(ctx, owner, undefined, "desc", 30)) {
    if (row.games < 3 || shown.has(row.assetId)) continue;
    const asset = await liveAsset(ctx, owner, row.assetId);
    if (asset?.kind === "image") return { assetId: asset._id, reason: `Top of your ladder · ${row.wins} win${row.wins === 1 ? "" : "s"}` };
  }

  const cutoff = pragueDayStart(day) - LOVED_AGE_MS;
  const pickBy = async (rows: Doc<"assets">[], reasonOf: (asset: Doc<"assets">) => string) => {
    const ordered = rows
      .filter((asset) => asset.kind === "image" && asset.createdAt < cutoff && !shown.has(asset._id))
      .sort((a, b) => unitHash(`${day}${a._id}`) - unitHash(`${day}${b._id}`));
    for (const candidate of ordered.slice(0, 12)) {
      const asset = await liveAsset(ctx, owner, candidate._id);
      if (asset) return { assetId: asset._id, reason: reasonOf(asset) };
    }
    return null;
  };
  const loved: Doc<"assets">[] = [];
  for (const candidate of resolveUserIdCandidates(owner)) {
    loved.push(...await ctx.db.query("assets").withIndex("by_owner_superLikedAt", (q) => q.eq("ownerUserId", candidate).gt("superLikedAt", 0)).take(400));
    loved.push(...await ctx.db.query("assets").withIndex("by_owner_starredAt", (q) => q.eq("ownerUserId", candidate).gt("starredAt", 0)).take(400));
  }
  const pick = await pickBy([...new Map(loved.map((asset) => [asset._id, asset])).values()],
    (asset) => `${asset.superLikedAt ? "A frame you loved" : "Your best work"} · ${monthOf(asset.createdAt)}`);
  if (pick) return pick;

  const liked: Doc<"assets">[] = [];
  for (const candidate of resolveUserIdCandidates(owner)) {
    liked.push(...await ctx.db.query("assets").withIndex("by_owner_isLiked_createdAt", (q) => q.eq("ownerUserId", candidate).eq("isLiked", true).lt("createdAt", cutoff)).order("desc").take(300));
  }
  return await pickBy(liked, (asset) => `A frame you liked · ${monthOf(asset.createdAt)}`);
};

/** Today's row, made (with its frame) the first time the run starts or the morning message goes out. */
const ensureDay = async (ctx: MutationCtx, owner: string, day: string) => {
  const row = await dayRowOf(ctx, owner, day);
  if (row) return row;
  const frame = await pickFrame(ctx, owner, day);
  const id = await ctx.db.insert("swipeDays", {
    ownerUserId: owner, day, frameAssetId: frame?.assetId, reason: frame?.reason, startedAt: Date.now(),
  });
  return (await ctx.db.get(id))!;
};

const checkDay = (day: string) => {
  const today = pragueDay(Date.now());
  // The phone's clock may sit either side of midnight in Prague.
  if (!isDayKey(day) || Math.abs(Date.parse(`${day}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) > DAY_MS) {
    throw new ConvexError("That day is not today.");
  }
};

const openGrids = async (ctx: Ctx, owner: string, take: number) => {
  const rows: Doc<"swipeGrids">[] = [];
  for (const candidate of resolveUserIdCandidates(owner)) {
    rows.push(...await ctx.db.query("swipeGrids").withIndex("by_owner_open_createdAt", (q) => q.eq("ownerUserId", candidate).eq("open", true)).take(take));
  }
  return rows;
};

const promptOf = async (ctx: Ctx, asset: Doc<"assets">) => {
  const prompt = asset.promptId ? await ctx.db.get(asset.promptId) : null;
  return prompt?.text?.trim() || undefined;
};

/** The style shelf a frame is filed on, if any (a merged style hands over to the one it joined). */
const styleOfAsset = async (ctx: Ctx, owner: string, asset: Doc<"assets">) => {
  for (const folderId of await assetFolderIds(ctx, asset)) {
    for (const candidate of resolveUserIdCandidates(owner)) {
      let style = await ctx.db.query("worldStyles").withIndex("by_owner_shelf", (q) => q.eq("ownerUserId", candidate).eq("shelfFolderId", folderId)).first();
      if (style?.mergedIntoStyleId) style = await ctx.db.get(style.mergedIntoStyleId);
      if (style?.recipes.length) return style;
    }
  }
  return null;
};

/** A style's first recipe as one parameter line, codes included (lib/mj-recipe.ts). */
const recipeLineOf = async (ctx: Ctx, style: Doc<"worldStyles">) => {
  const recipe = style.recipes[0];
  const boards = await Promise.all(recipe.moodboardIds.map((id) => ctx.db.get(id)));
  const profiles = await Promise.all(recipe.profileIds.map((id) => ctx.db.get(id)));
  return composeRecipe({
    parameters: recipe.parameters, template: recipe.template, unknownCodes: recipe.unknownCodes,
    moodboardCodes: boards.map((board) => board?.mjCode ?? (board?.mjMoodboardId ? `m${board.mjMoodboardId}` : undefined)),
    profileCodes: profiles.map((profile) => profile?.code),
  }).params;
};

/**
 * The frame's prompt ready to run again: its own words and settings, with
 * whatever its saved text left out (profile and moodboard codes, --sref,
 * stylize, version) filled in from its style's recipe. The frame's own flags
 * win. A world prompt always ships with the world's real codes.
 */
const growPromptOf = async (ctx: Ctx, owner: string, asset: Doc<"assets">) => {
  const text = (await promptOf(ctx, asset)) ?? "";
  const { prose, params } = splitMjPrompt(text);
  const style = await styleOfAsset(ctx, owner, asset);
  const own = parseFlags(params);
  const names = new Set(own.map((flag) => flag.name));
  const added = parseFlags(style ? await recipeLineOf(ctx, style) : "").filter((flag) => !names.has(flag.name));
  const flags = [...own, ...added];
  const profiles = [...new Set(flags.filter((flag) => flag.name === "profile").flatMap((flag) => flag.values))];
  const line = flags.filter((flag) => flag.name !== "profile").map((flag) => [`--${flag.name}`, ...flag.values].join(" ")).join(" ");
  const full = [prose, line, profiles.length ? `--profile ${profiles.join(" ")}` : ""].filter(Boolean).join(" ");
  const coded = flags.some((flag) => (flag.name === "profile" || flag.name === "sref") && flag.values.length > 0);
  // filledFrom: the style that added codes; coded: false when neither the frame nor a style has any.
  return { full: full || undefined, prose, params: line, profiles, coded, filledFrom: added.length ? style?.name : undefined };
};

const countsFor = async (ctx: Ctx, owner: string) => {
  const inbox = await inboxOf(ctx, owner);
  const singles = await inboxSingles(ctx, owner, inbox?.through ?? INBOX_START, 99);
  const grids = await openGrids(ctx, owner, 3000);
  return { singles, grids, fresh: grids.filter((grid) => grid.createdAt >= INBOX_START) };
};

/* ── Reads ───────────────────────────────────────────────────────────────── */

export const today = signedOwnerQuery({
  args: { ownerUserId: v.string(), day: v.string(), since: v.number() },
  returns: v.object({
    day: v.string(),
    streak: v.number(),
    week: v.array(v.object({ day: v.string(), done: v.boolean() })),
    inbox: v.object({ count: v.number(), more: v.boolean(), thumbs: v.array(v.string()) }),
    grids: v.object({ count: v.number(), fresh: v.number(), thumbs: v.array(v.string()) }),
    battles: v.number(),
    goals: v.object({ inbox: v.number(), grids: v.number(), battles: v.number() }),
    run: v.union(v.null(), v.object({
      completed: v.boolean(),
      frame: v.optional(frameValidator),
      reason: v.optional(v.string()),
      prompt: v.optional(v.string()),
      grow: v.optional(v.object({ prose: v.string(), params: v.string(), profiles: v.array(v.string()), coded: v.boolean(), filledFrom: v.optional(v.string()) })),
      world: v.optional(v.string()),
      worldKey: v.optional(v.string()),
    })),
  }),
  handler: async (ctx, args) => {
    const owner = args.ownerUserId;
    if (!isDayKey(args.day)) throw new ConvexError("Give the day as YYYY-MM-DD.");
    const { streak, done } = await streakFor(ctx, owner, args.day);
    const week = Array.from({ length: 7 }, (_, index) => shiftDay(args.day, index - 6)).map((day) => ({ day, done: done.has(day) }));
    const { singles, grids, fresh } = await countsFor(ctx, owner);

    const thumbsOf = async (assets: Doc<"assets">[], count: number) => {
      const urls: string[] = [];
      for (const asset of assets) {
        if (urls.length >= count) break;
        const url = asset.kind === "image" ? await smallUrlOf(ctx, asset) : undefined;
        if (url) urls.push(url);
      }
      return urls;
    };
    let gridThumbs: string[] = [];
    for (const grid of [...fresh, ...grids].slice(0, 4)) {
      gridThumbs = await thumbsOf(await openMembers(ctx, grid), 4);
      if (gridThumbs.length >= 2) break;
    }

    let battles = 0;
    for (const candidate of resolveUserIdCandidates(owner)) {
      const rows = await ctx.db.query("swipeBattles").withIndex("by_owner_at", (q) => q.eq("ownerUserId", candidate).gte("at", args.since)).take(2000);
      battles += rows.filter((row) => !row.undoneAt).length;
    }

    const row = await dayRowOf(ctx, owner, args.day);
    let run = null;
    if (row) {
      const asset = row.frameAssetId ? await liveAsset(ctx, owner, row.frameAssetId) : null;
      const frame: Frame | null = asset ? await frameOf(ctx, asset) : null;
      const memo: WorldMemo = new Map();
      const home = asset ? await homeOf(ctx, asset, await seedOf(ctx, asset._id), await loadDestinations(ctx, owner), memo) : null;
      const galleryWorld = asset ? await galleryWorldKey(ctx, asset, memo) : undefined;
      // Only a finished run shows the frame, so only then is its prompt put together.
      const grow = asset && row.completedAt ? await growPromptOf(ctx, owner, asset) : null;
      run = {
        completed: Boolean(row.completedAt),
        frame: frame ?? undefined,
        reason: frame ? row.reason : undefined,
        prompt: grow?.full,
        grow: grow ? { prose: grow.prose, params: grow.params, profiles: grow.profiles, coded: grow.coded, filledFrom: grow.filledFrom } : undefined,
        world: home?.key ? home.name : undefined,
        worldKey: galleryWorld,
      };
    }

    return {
      day: args.day, streak, week,
      inbox: { count: singles.assets.length, more: singles.more, thumbs: await thumbsOf(singles.assets, 3) },
      grids: { count: grids.length, fresh: fresh.length, thumbs: gridThumbs },
      battles, goals: { ...RUN_GOALS }, run,
    };
  },
});

/** The gallery world a frame is filed in (for a queue draft), if any. */
const galleryWorldKey = async (ctx: Ctx, asset: Doc<"assets">, memo: WorldMemo) => {
  for (const folderId of await assetFolderIds(ctx, asset)) {
    const root = await worldRootOfFolder(ctx, folderId, memo);
    if (root?.worldKey) return root.worldKey;
  }
  return undefined;
};

const gridValidator = v.object({
  job: v.string(), fresh: v.boolean(), frames: v.array(frameValidator),
  home: v.object({ key: v.optional(v.string()), name: v.string() }),
});

/** Grids for Pick one: new saves first (oldest first), then the backlog at random. */
export const gridDeck = signedOwnerQuery({
  args: { ownerUserId: v.string(), at: v.number(), exclude: v.optional(v.array(v.string())), size: v.optional(v.number()) },
  returns: v.array(gridValidator),
  handler: async (ctx, args) => {
    const owner = args.ownerUserId;
    const size = Math.max(1, Math.min(20, Math.floor(args.size ?? RUN_GOALS.grids)));
    const at = Math.min(1, Math.max(0, args.at));
    const skip = new Set(args.exclude ?? []);
    const dests = await loadDestinations(ctx, owner);
    const memo: WorldMemo = new Map();
    const out: (typeof gridValidator.type)[] = [];

    const take = async (rows: Doc<"swipeGrids">[]) => {
      for (const grid of rows) {
        if (out.length >= size) return;
        if (skip.has(grid.job)) continue;
        skip.add(grid.job);
        const members = (await openMembers(ctx, grid)).slice(0, GRID_FRAMES);
        if (members.length < 2) continue;
        const frames: Frame[] = [];
        for (const asset of members) {
          const frame = await frameOf(ctx, asset);
          if (frame && (frame.src || frame.video)) frames.push(frame);
        }
        if (frames.length < 2) continue;
        out.push({
          job: grid.job, fresh: grid.createdAt >= INBOX_START, frames,
          home: await homeOf(ctx, members[0], await seedOf(ctx, members[0]._id), dests, memo),
        });
      }
    };

    for (const candidate of resolveUserIdCandidates(owner)) {
      await take(await ctx.db.query("swipeGrids").withIndex("by_owner_open_createdAt", (q) => q.eq("ownerUserId", candidate).eq("open", true).gte("createdAt", INBOX_START)).take(size * 2));
    }
    const backlog = async (from: number, to: number) => {
      for (const candidate of resolveUserIdCandidates(owner)) {
        if (out.length >= size) return;
        await take(await ctx.db.query("swipeGrids").withIndex("by_owner_open_rand", (q) => q.eq("ownerUserId", candidate).eq("open", true).gte("rand", from).lt("rand", to)).take(size * 2));
      }
    };
    await backlog(at, 2);
    if (out.length < size) await backlog(-1, at);
    return out;
  },
});

/* ── Writes ──────────────────────────────────────────────────────────────── */

/** On every visit: new saves into the inbox and their grids. */
export const refresh = ownerSessionMutation({
  args: { ownerUserId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await syncInbox(ctx, args.ownerUserId);
    return null;
  },
});

/** The run starts: the inbox brought up to date and today's frame chosen. Safe to call again. */
export const startDay = ownerSessionMutation({
  args: { ownerUserId: v.string(), day: v.string() },
  returns: v.object({ day: v.string(), completed: v.boolean() }),
  handler: async (ctx, args) => {
    checkDay(args.day);
    await syncInbox(ctx, args.ownerUserId);
    const row = await ensureDay(ctx, args.ownerUserId, args.day);
    return { day: row.day, completed: Boolean(row.completedAt) };
  },
});

/** The run is finished: the frame of the day shows and the streak grows. */
export const completeDay = ownerSessionMutation({
  args: { ownerUserId: v.string(), day: v.string() },
  returns: v.object({ streak: v.number() }),
  handler: async (ctx, args) => {
    checkDay(args.day);
    const row = await ensureDay(ctx, args.ownerUserId, args.day);
    if (!row.completedAt) await ctx.db.patch(row._id, { completedAt: Date.now() });
    return { streak: (await streakFor(ctx, args.ownerUserId, args.day)).streak };
  },
});

/**
 * Grids for frames saved before the run began, a page at a time
 * (scripts/swipe-import-grids.ts). Idempotent: a frame already filed is skipped.
 */
export const backfillGrids = signedOwnerMutation({
  args: { ownerUserId: v.string(), after: v.number(), take: v.optional(v.number()) },
  returns: v.object({ next: v.number(), scanned: v.number(), changed: v.number(), done: v.boolean() }),
  handler: async (ctx, args) => {
    const take = Math.max(10, Math.min(200, Math.floor(args.take ?? 120)));
    const rows = await assetsAfter(ctx, args.ownerUserId, args.after, take);
    const changed = await registerGrids(ctx, args.ownerUserId, rows);
    const last = rows.at(-1)?.createdAt ?? args.after;
    const full = rows.length === take;
    // A page that ends inside one millisecond starts the next page there again.
    const next = full && rows[0].createdAt !== last ? last - 1 : last;
    return { next, scanned: rows.length, changed, done: !full };
  },
});

/** Operator only (CLI or dashboard): take back a finished run, e.g. after a test. The frame stays. */
export const reopenDay = internalMutation({
  args: { ownerUserId: v.string(), day: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const row = await dayRowOf(ctx, args.ownerUserId, args.day);
    if (!row?.completedAt) return false;
    await ctx.db.patch(row._id, { completedAt: undefined });
    return true;
  },
});

/* ── The morning message ─────────────────────────────────────────────────── */

const morningOwners = () => (process.env.NEWSPAPER_OWNER_USER_IDS ?? process.env.KB_OWNER_USER_ID ?? "")
  .split(",").map((value) => value.trim()).filter(Boolean);

/**
 * Every hour: new saves into the inbox. At 9:00 in Prague, once a day, the bot
 * tells Michael what today's run holds.
 */
export const hourly = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now();
    for (const owner of morningOwners()) {
      await syncInbox(ctx, owner);
      if (pragueHour(now) !== MORNING_HOUR) continue;
      const day = pragueDay(now);
      const row = await ensureDay(ctx, owner, day);
      if (row.telegramSentAt || row.completedAt) continue;
      await ctx.db.patch(row._id, { telegramSentAt: now });
      const { singles, grids, fresh } = await countsFor(ctx, owner);
      const { streak } = await streakFor(ctx, owner, day);
      await ctx.scheduler.runAfter(0, internal.swipeRun.sendMorning, {
        ownerUserId: owner,
        newSaves: Math.min(singles.assets.length, RUN_GOALS.inbox), more: singles.more || singles.assets.length > RUN_GOALS.inbox,
        grids: Math.min(grids.length, RUN_GOALS.grids), freshGrids: fresh.length, streak,
      });
    }
    return null;
  },
});

export const sendMorning = internalAction({
  args: { ownerUserId: v.string(), newSaves: v.number(), more: v.boolean(), grids: v.number(), freshGrids: v.number(), streak: v.number() },
  returns: v.boolean(),
  handler: async (_ctx, args) => {
    const token = resolveTelegramNotificationBotToken();
    const chatId = resolveTelegramChatId(args.ownerUserId);
    if (!token || !chatId) {
      console.log("swipe morning: Telegram not configured; message skipped.");
      return false;
    }
    const stops = [
      args.newSaves ? `${args.newSaves}${args.more ? "+" : ""} new save${args.newSaves === 1 ? "" : "s"} to keep or drop` : "",
      args.grids ? `${args.grids} Midjourney grid${args.grids === 1 ? "" : "s"} to pick from${args.freshGrids ? ` (${args.freshGrids} new)` : ""}` : "",
      `${RUN_GOALS.battles} battles`,
    ].filter(Boolean);
    const streak = args.streak > 0 ? `\n${args.streak} day${args.streak === 1 ? "" : "s"} in a row so far.` : "";
    const text = `Today's run: ${stops.join(", ")}. Your frame of the day waits at the end.${streak}\n${GALLERY_ORIGIN}/swipe`;
    return await sendTelegramMessage(token, chatId, text, "swipe morning");
  },
});
