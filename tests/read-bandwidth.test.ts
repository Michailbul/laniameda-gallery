import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { listAssetsPage } from "../convex/agentAssets";
import { authenticateAgentToken, createAgentToken } from "../convex/agentTokens";
import { addAssetFolders, listFolderAssetsPage, listGalleryAssetsPage } from "../convex/assets";
import { listMenuFilters, listPublicMenuFilters } from "../convex/menuFilters";
import { backfillBatchSummaries, listQueue, queueHead, queueItems, resolveThreadBatch, updateItem } from "../convex/mjQueue";
import { backfillMediaCache, listItems as reviewListItems, page as reviewPage, recordVisit } from "../convex/review";
import { buildReviewMediaCache, invalidateReviewMediaCacheForAsset } from "../convex/reviewCacheCore";
import { isNonRetryableSemanticError } from "../convex/semanticIndex";
import { getShowcaseHome } from "../convex/showcase";
import { listSkills } from "../convex/skills";
import { listStorybooks } from "../convex/storybooks";
import { getOrCreateTagsWithMetadata } from "../convex/tags";
import { markWriterFailed, threadLook, threadState } from "../convex/mjThreads";
import { getStyle } from "../convex/worldStyles";
import { threadIdOf } from "../lib/mj-queue";
import { applyCardThumbnail, applyThumbVariants } from "../convex/thumbnailBackfill";
import { inboxSingles, syncInbox } from "../convex/swipeInboxCore";
import { INBOX_START } from "../lib/swipe";
import { callAsOwner } from "./helpers/call-as-owner";
import { createMockConvexMutationCtx } from "./helpers/mock-convex-context";

// Convex bills database bandwidth by the documents a function reads. These
// pin the Nov 2026 cuts: the same cards, counts and reel, read from fewer and
// smaller rows. The mock counts every document a query reads (see
// tests/helpers/mock-convex-context.ts).

const OWNER = "278674008";

describe("skills:listSkills cards", () => {
  let harness: ReturnType<typeof createMockConvexMutationCtx>;
  beforeEach(() => {
    harness = createMockConvexMutationCtx();
  });

  test("a card keeps its fields and stops reading step frames once its previews are full", async () => {
    const tagId = await harness.db.insert("tags", { name: "stop-motion", normalized: "stop-motion", canonicalKey: "stopmotion", usageCount: 1 });
    const folderId = await harness.db.insert("folders", { ownerUserId: OWNER, name: "DEAR ANNETE", normalizedName: "dear annete", createdAt: 1 });
    const skillId = await harness.db.insert("skills", {
      ownerUserId: OWNER, title: "Torn paper reveal", description: "Paper tears open on the next shot.",
      body: "## Steps\n".padEnd(20_000, "x"), tagIds: [tagId], stepCount: 2, createdAt: 1, updatedAt: 1,
    });
    await harness.db.insert("skillFolders", { ownerUserId: OWNER, skillId, folderId, createdAt: 1 });
    for (const [stepOrder, modelName] of [[0, "midjourney v8.2"], [1, "seedance 2"]] as const) {
      const promptId = await harness.db.insert("prompts", {
        ownerUserId: OWNER, text: `step ${stepOrder}`, tagIds: [], skillId, stepOrder, modelName, createdAt: 1,
      });
      for (let index = 0; index < 40; index += 1) {
        await harness.db.insert("assets", {
          ownerUserId: OWNER, kind: "image", promptId, tagIds: [], isPublic: false,
          sourceUrl: `https://example.com/${stepOrder}-${index}.png`, width: 800, height: 1000, createdAt: 10 + index,
        });
      }
    }

    harness.db.resetReads();
    const [card] = await callAsOwner(listSkills)(harness.ctx, { ownerUserId: OWNER, previewLimit: 8, slim: true });

    expect(card).toMatchObject({
      _id: skillId, title: "Torn paper reveal", description: "Paper tears open on the next shot.",
      tagNames: ["stop-motion"], folderIds: [folderId], modelNames: ["midjourney v8.2", "seedance 2"], stepCount: 2,
    });
    expect(card.previewImages).toHaveLength(8);
    expect(card.previewImages[0]).toMatchObject({ kind: "image", url: "https://example.com/0-0.png", width: 800, height: 1000 });
    // Eight frames shown, eight read: not all 80 of the skill's frames.
    expect(harness.db.reads.assets?.docs).toBe(8);
    // The skill row (with its 20 KB body) is read once, not again for previews.
    expect(harness.db.reads.skills?.docs).toBe(1);
    // Steps are read once and shared by model names and previews.
    expect(harness.db.reads.prompts?.docs).toBe(2);
  });
});

describe("menu filter counts", () => {
  let harness: ReturnType<typeof createMockConvexMutationCtx>;
  let previousOwner: string | undefined;
  beforeEach(() => {
    previousOwner = process.env.SHOWCASE_OWNER_USER_ID;
    process.env.SHOWCASE_OWNER_USER_ID = OWNER;
    harness = createMockConvexMutationCtx();
  });
  afterEach(() => {
    if (previousOwner === undefined) delete process.env.SHOWCASE_OWNER_USER_ID;
    else process.env.SHOWCASE_OWNER_USER_ID = previousOwner;
  });

  const seed = async () => {
    const characterTag = await harness.db.insert("tags", { name: "character", normalized: "character", canonicalKey: "character", usageCount: 0 });
    const folderId = await harness.db.insert("folders", { ownerUserId: OWNER, name: "Cast", normalizedName: "cast", createdAt: 1 });
    let members = 0;
    let publicMembers = 0;
    for (let index = 0; index < 30; index += 1) {
      const isPublic = index % 3 === 0;
      const tagIds = index % 2 === 0 ? [characterTag] : [];
      const assetId = await harness.db.insert("assets", {
        ownerUserId: OWNER, kind: "image", tagIds, isPublic, sourceUrl: `https://example.com/${index}.png`, createdAt: index + 1,
      });
      for (const tagId of tagIds) await harness.db.insert("assetTags", { assetId, tagId, createdAt: index + 1 });
      if (index < 20) {
        await harness.db.insert("assetFolders", { ownerUserId: OWNER, assetId, folderId, createdAt: index + 1 });
        members += 1;
        if (isPublic) publicMembers += 1;
      }
    }
    await harness.db.patch(folderId, { memberCount: members, publicMemberCount: publicMembers });
    await harness.db.insert("publicCollectionCountBackfill", { key: "v1", cursor: null, complete: true, scanned: 30 });
    await harness.db.insert("menuFilters", {
      ownerUserId: OWNER, label: "Characters", kind: "tag", tagNames: ["character"], sortOrder: 0, createdAt: 1, updatedAt: 1,
    });
    await harness.db.insert("menuFilters", {
      ownerUserId: OWNER, label: "Cast", kind: "collection", folderId, sortOrder: 1, createdAt: 1, updatedAt: 1,
    });
    return { characterTag, folderId };
  };

  test("the vault scope counts a collection from its stored member count", async () => {
    const { characterTag, folderId } = await seed();
    harness.db.resetReads();
    const pills = await callAsOwner(listMenuFilters)(harness.ctx, { ownerUserId: OWNER });
    expect(pills.map((pill: { label: string; count: number }) => [pill.label, pill.count])).toEqual([["Characters", 15], ["Cast", 20]]);
    expect(pills[0]).toMatchObject({ kind: "tag", tagIds: [characterTag] });
    expect(pills[1]).toMatchObject({ kind: "collection", folderId, tagIds: [] });
    expect(harness.db.reads.assetFolders).toBeUndefined();
    expect(harness.db.reads.assets).toBeUndefined();
  });

  test("the public scope reads the public slice once and no tag or membership links", async () => {
    await seed();
    harness.db.resetReads();
    const pills = await callAsOwner(listPublicMenuFilters)(harness.ctx, {});
    // Public assets are every third one: 10 of 30; 5 of them carry the tag
    // (even index), 7 of the first 20 sit in Cast.
    expect(pills.map((pill: { label: string; count: number }) => [pill.label, pill.count])).toEqual([["Characters", 5], ["Cast", 7]]);
    expect(harness.db.reads.assets?.docs).toBe(10);
    expect(harness.db.reads.assetTags).toBeUndefined();
    expect(harness.db.reads.assetFolders).toBeUndefined();
  });

  test("without stored counts the link rows still give the same numbers", async () => {
    const { folderId } = await seed();
    await harness.db.patch(folderId, { memberCount: undefined, publicMemberCount: undefined });
    const mine = await callAsOwner(listMenuFilters)(harness.ctx, { ownerUserId: OWNER });
    expect(mine.map((pill: { count: number }) => pill.count)).toEqual([15, 20]);
    const pub = await callAsOwner(listPublicMenuFilters)(harness.ctx, {});
    expect(pub.map((pill: { count: number }) => pill.count)).toEqual([5, 7]);
  });
});

describe("showcase:getShowcaseHome featured reel", () => {
  const owner = "showcase-test-owner";
  let harness: ReturnType<typeof createMockConvexMutationCtx>;
  let previousOwner: string | undefined;
  beforeEach(() => {
    previousOwner = process.env.SHOWCASE_OWNER_USER_ID;
    process.env.SHOWCASE_OWNER_USER_ID = owner;
    harness = createMockConvexMutationCtx();
  });
  afterEach(() => {
    if (previousOwner === undefined) delete process.env.SHOWCASE_OWNER_USER_ID;
    else process.env.SHOWCASE_OWNER_USER_ID = previousOwner;
  });

  test("the reel is the featured public pieces, owner order first, read without the rest", async () => {
    for (let index = 0; index < 200; index += 1) {
      await harness.db.insert("assets", {
        ownerUserId: owner, kind: "image", tagIds: [], isPublic: true, sourceUrl: `https://example.com/p${index}.png`, createdAt: 100 + index,
      });
    }
    const still = await harness.db.insert("assets", {
      ownerUserId: owner, kind: "image", tagIds: [], isPublic: true, isFeatured: true, sourceUrl: "https://example.com/still.png", createdAt: 50,
    });
    const film = await harness.db.insert("assets", {
      ownerUserId: owner, kind: "video", tagIds: [], isPublic: true, isFeatured: true, sourceUrl: "https://example.com/film.mp4", createdAt: 40,
    });
    const pinned = await harness.db.insert("assets", {
      ownerUserId: owner, kind: "image", tagIds: [], isPublic: true, isFeatured: true, orderPriority: 5,
      sourceUrl: "https://example.com/pinned.png", createdAt: 30,
    });
    // Featured but private, or someone else's: never on the public reel.
    await harness.db.insert("assets", {
      ownerUserId: owner, kind: "image", tagIds: [], isPublic: false, isFeatured: true, sourceUrl: "https://example.com/private.png", createdAt: 60,
    });
    await harness.db.insert("assets", {
      ownerUserId: "someone-else", kind: "image", tagIds: [], isPublic: true, isFeatured: true, sourceUrl: "https://example.com/other.png", createdAt: 70,
    });

    harness.db.resetReads();
    const home = await callAsOwner(getShowcaseHome)(harness.ctx as never, {});
    expect(home.featuredReel.map((entry: { asset: { _id: string } }) => entry.asset._id)).toEqual([pinned, film, still]);
    expect(home.featuredReel[0].asset).toMatchObject({ url: "https://example.com/pinned.png", isFeatured: true, isPublic: true });
    // The reel reads the four featured public rows, not all 204 public ones.
    // The rest is the legacy inspiration tail (no taste collection here),
    // which reads its own capped page of 120.
    expect(harness.db.reads.assets!.docs).toBe(4 + 120);
  });
});

describe("swipe inbox progressive probing", () => {
  for (const answered of [1, 16, 149]) {
    test(`keeps a pending save tied with ${answered} answered saves`, async () => {
      const { db, ctx } = createMockConvexMutationCtx();
      const createdAt = INBOX_START + 1000;
      const asset = { ownerUserId: OWNER, kind: "image", tagIds: [], createdAt };
      for (let i = 0; i < answered; i++) await db.insert("assets", { ...asset, assetRole: "bookmark" });
      const id = await db.insert("assets", asset);
      const { through } = await syncInbox(ctx as never, OWNER);
      const singles = await inboxSingles(ctx as never, OWNER, through, 1);
      expect(singles.assets.map(row => row._id)).toEqual([id]);
    });
  }

  test("hourly syncInbox reads 1 asset instead of 150 when the head item is still unanswered", async () => {
    const harness = createMockConvexMutationCtx();
    const baseTime = INBOX_START + 10_000;
    for (let i = 0; i < 60; i += 1) {
      await harness.db.insert("assets", {
        ownerUserId: OWNER, kind: "image", tagIds: [], isPublic: false,
        sourceUrl: `https://example.com/inbox-${i}.png`, createdAt: baseTime + i * 1000,
      });
    }
    await harness.db.insert("swipeInbox", {
      ownerUserId: OWNER,
      through: baseTime - 1,
      scannedThrough: baseTime + 59 * 1000,
      updatedAt: baseTime,
    });

    harness.db.resetReads();
    await syncInbox(harness.ctx as never, OWNER);

    // scannedThrough already caught up (0 fresh) and head pending item is unanswered (1 read),
    // instead of scanning all 60 (or 150) assets every hour.
    expect(harness.db.reads.assets?.docs).toBe(1);
  });
});

describe("review:page and recordVisit read/write cuts", () => {
  test("thumbnail repairs invalidate only the matching review media", async () => {
    const { db, ctx } = createMockConvexMutationCtx();
    const assetId = await db.insert("assets", { ownerUserId: OWNER, kind: "image" });
    const row = await db.insert("reviewItems", { assetId, mediaCache: { thumbs: [] } });
    const other = await db.insert("reviewItems", { assetId: "other", mediaCache: { thumbs: [] } });
    await callAsOwner(applyThumbVariants)(ctx, { assetId, thumbVariants: [] });
    expect((await db.get(row))?.mediaCache).toBeUndefined();
    await db.patch(row, { mediaCache: { thumbs: [] } });
    await callAsOwner(applyCardThumbnail)(ctx, { assetId, thumbR2Key: "card", thumbWidth: 480, thumbHeight: 240, thumbSize: 1024 });
    expect((await db.get(row))?.mediaCache).toBeUndefined();
    expect((await db.get(other))?.mediaCache).toBeDefined();
  });

  test("non-owner review:page skips reading held, archived, and concept asset docs; owner draft avoids double-reading current round", async () => {
    const harness = createMockConvexMutationCtx();
    const projectId = await harness.db.insert("reviewProjects", {
      ownerUserId: OWNER,
      slug: "cassandra-test",
      title: "Cassandra",
      reviewers: [{ email: "director@example.com", name: "Director", role: "director", addedAt: 1 }],
      ownerEmails: [],
      styles: [],
      referencesHidden: true,
      createdAt: 1,
      updatedAt: 1,
    });
    const folderId = await harness.db.insert("reviewFolders", {
      ownerUserId: OWNER, projectId, section: "locations", name: "School", slug: "school", order: 0, createdAt: 1, updatedAt: 1,
    });
    const v1 = await harness.db.insert("reviewVersions", {
      ownerUserId: OWNER, projectId, number: 1, label: "v0.1", status: "published", createdAt: 1,
    });
    const v2 = await harness.db.insert("reviewVersions", {
      ownerUserId: OWNER, projectId, number: 2, label: "v0.2", status: "draft", createdAt: 2,
    });
    await harness.db.patch(projectId, { currentVersionId: v1, draftVersionId: v2 });

    const assetIds = [];
    for (let i = 0; i < 12; i += 1) {
      assetIds.push(await harness.db.insert("assets", {
        ownerUserId: OWNER, kind: "image", tagIds: [], isPublic: false,
        sourceUrl: `https://example.com/r-${i}.png`, createdAt: 10 + i,
      }));
    }
    // Archive asset 0; mark assets 1..4 held; mark assets 5..8 explicit concept; leave 9..11 visible.
    await harness.db.insert("assetArchive", { ownerUserId: OWNER, assetId: assetIds[0]!, archivedAt: 100 });
    for (let i = 0; i < 12; i += 1) {
      await harness.db.insert("reviewItems", {
        ownerUserId: OWNER, projectId, versionId: v1, assetId: assetIds[i]!, folderId, order: i,
        held: i >= 1 && i <= 4 ? true : undefined,
        stage: i >= 5 && i <= 8 ? "concept" : "final",
        createdAt: 10 + i,
      });
      await harness.db.insert("reviewItems", {
        ownerUserId: OWNER, projectId, versionId: v2, assetId: assetIds[i]!, folderId, order: i,
        held: i >= 6 ? true : undefined,
        stage: "final",
        createdAt: 20 + i,
      });
    }

    // Non-owner viewing v1 should only read the 3 visible asset docs (9, 10, 11).
    const directorCtx = {
      ...harness.ctx,
      auth: { getUserIdentity: async () => ({ subject: "reviewer:director@example.com", name: "Director" }) },
    };
    harness.db.resetReads();
    const directorRes = await (reviewPage as unknown as { _handler: (ctx: unknown, args: unknown) => Promise<{ items: unknown[] }> })
      ._handler(directorCtx, { slug: "cassandra-test" });
    expect(directorRes.items).toHaveLength(3);
    expect(harness.db.reads.assets?.docs).toBe(3);

    // Owner viewing draft v2 should read v1's reviewItems once (12 rows) + v2's once (12 rows) = 24, not 36.
    const ownerCtx = {
      ...harness.ctx,
      auth: { getUserIdentity: async () => ({ subject: OWNER, name: "Michael" }) },
    };
    harness.db.resetReads();
    await (reviewPage as unknown as { _handler: (ctx: unknown, args: unknown) => Promise<unknown> })
      ._handler(ownerCtx, { slug: "cassandra-test", draft: true });
    expect(harness.db.reads.reviewItems?.docs).toBe(24);

    // recordVisit patches once, then throttles repeat reloads within 10 minutes.
    await (recordVisit as unknown as { _handler: (ctx: unknown, args: unknown) => Promise<null> })
      ._handler(directorCtx, { slug: "cassandra-test", name: "Director" });
    const afterFirst = (await harness.db.get(projectId))!.reviewers[0]!.lastSeenAt;
    expect(typeof afterFirst).toBe("number");
    await (recordVisit as unknown as { _handler: (ctx: unknown, args: unknown) => Promise<null> })
      ._handler(directorCtx, { slug: "cassandra-test", name: "Director" });
    const afterSecond = (await harness.db.get(projectId))!.reviewers[0]!.lastSeenAt;
    expect(afterSecond).toBe(afterFirst);
  });

  test("review:page reads 0 asset docs when reviewItems carry mediaCache, and invalidation restores live reads", async () => {
    const harness = createMockConvexMutationCtx();
    const projectId = await harness.db.insert("reviewProjects", {
      ownerUserId: OWNER,
      slug: "cached-review",
      title: "Cached Review",
      reviewers: [],
      ownerEmails: [],
      styles: [],
      createdAt: 1,
      updatedAt: 1,
    });
    const folderId = await harness.db.insert("reviewFolders", {
      ownerUserId: OWNER, projectId, section: "locations", name: "Hall", slug: "hall", order: 0, createdAt: 1, updatedAt: 1,
    });
    const v1 = await harness.db.insert("reviewVersions", {
      ownerUserId: OWNER, projectId, number: 1, label: "v0.1", status: "published", createdAt: 1,
    });
    await harness.db.patch(projectId, { currentVersionId: v1 });

    const ids = [];
    for (let i = 0; i < 10; i += 1) {
      const assetId = await harness.db.insert("assets", {
        ownerUserId: OWNER, kind: "image", tagIds: [], isPublic: false,
        r2Key: `orig/${i}.png`, thumbR2Key: `thumb/${i}.webp`, width: 1920, height: 1080,
        modelName: "Midjourney V8.2", createdAt: 10 + i,
      });
      ids.push(assetId);
      const assetDoc = (await harness.db.get(assetId))!;
      await harness.db.insert("reviewItems", {
        ownerUserId: OWNER, projectId, versionId: v1, assetId, folderId, order: i,
        mediaCache: buildReviewMediaCache(assetDoc),
        addedAt: 10 + i,
      });
    }

    const ownerCtx = {
      ...harness.ctx,
      auth: { getUserIdentity: async () => ({ subject: OWNER, name: "Michael" }) },
    };
    harness.db.resetReads();
    const res = await (reviewPage as unknown as { _handler: (ctx: unknown, args: unknown) => Promise<{ items: Array<{ original?: string; stage?: string }> }> })
      ._handler(ownerCtx, { slug: "cached-review" });
    expect(res.items).toHaveLength(10);
    expect(res.items[0]).toMatchObject({ original: "orig/0.png", stage: "final" });
    // Zero full `assets` documents read!
    expect(harness.db.reads.assets).toBeUndefined();

    // Clearing mediaCache for one asset makes only that asset fall back to live `assets`,
    // and backfillMediaCache repopulates it cleanly.
    await invalidateReviewMediaCacheForAsset(harness.ctx as never, ids[0]!);
    harness.db.resetReads();
    await (reviewPage as unknown as { _handler: (ctx: unknown, args: unknown) => Promise<unknown> })
      ._handler(ownerCtx, { slug: "cached-review" });
    expect(harness.db.reads.assets?.docs).toBe(1);

    const bf = await (backfillMediaCache as unknown as { _handler: (ctx: unknown, args: unknown) => Promise<{ patched: number }> })
      ._handler(harness.ctx, { limit: 50 });
    expect(bf.patched).toBe(1);
  });
});

describe("mjQueue:listQueue omitBatches and queueHead", () => {
  test("a failed older message changes the head without scanning the thread", async () => {
    const { db, ctx } = createMockConvexMutationCtx({ indexOrder: {
      "mjThreadMessages.by_owner_batchKey_updatedAt": ["ownerUserId", "batchKey", "updatedAt"],
    } });
    const args = { ownerUserId: OWNER, batch: "Test" };
    const fields = { ...args, batchKey: "test", role: "michael", status: "waiting", text: "Adjust" };
    const id = await db.insert("mjThreadMessages", { ...fields, createdAt: 1 });
    await db.insert("mjThreadMessages", { ...fields, createdAt: 2, updatedAt: 2 });
    const before = await callAsOwner(queueHead)(ctx, args);
    await callAsOwner(markWriterFailed)(ctx, { ownerUserId: OWNER, messageId: id, error: "No writer" });
    db.resetReads();
    const after = await callAsOwner(queueHead)(ctx, args);
    expect(after).not.toEqual(before);
    expect(db.reads.mjThreadMessages?.docs).toBe(1);
    expect(await callAsOwner(queueHead)(ctx, args)).toBe(after);
  });

  test("omitBatches reads only the requested thread and queueHead reads 1 queue row", async () => {
    const harness = createMockConvexMutationCtx();
    for (let i = 0; i < 40; i += 1) {
      await harness.db.insert("mjQueueItems", {
        ownerUserId: OWNER,
        batch: i < 3 ? "Target thread" : `Other thread ${i}`,
        batchKey: i < 3 ? "target thread" : `other thread ${i}`,
        prompt: `prompt ${i}`,
        status: "queued",
        order: i,
        createdAt: 100 + i,
        updatedAt: 100 + i,
      });
    }

    harness.db.resetReads();
    const head = await callAsOwner(queueHead)(harness.ctx as never, { ownerUserId: OWNER, batch: "Target thread" });
    expect(typeof head).toBe("string");
    expect(harness.db.reads.mjQueueItems?.docs).toBe(1);

    harness.db.resetReads();
    const single = await callAsOwner(listQueue)(harness.ctx as never, {
      ownerUserId: OWNER,
      batch: "Target thread",
      omitBatches: true,
    });
    expect(single.batches).toEqual([]);
    expect(single.items).toHaveLength(3);
    // Only the 3 target thread items were read (not all 40 owner rows).
    expect(harness.db.reads.mjQueueItems?.docs).toBe(3);
  });
});

describe("storybooks:listStorybooks preview budget", () => {
  test("reads only 4 preview assets per storybook when memberCount is stored", async () => {
    const harness = createMockConvexMutationCtx();
    const bookId = await harness.db.insert("folders", {
      ownerUserId: OWNER, name: "Episode 1", normalizedName: "episode 1", kind: "storybook",
      memberCount: 25, createdAt: 1, updatedAt: 1,
    });
    for (let i = 0; i < 25; i += 1) {
      const assetId = await harness.db.insert("assets", {
        ownerUserId: OWNER, kind: "image", folderId: bookId, tagIds: [], isPublic: false,
        sourceUrl: `https://example.com/sb-${i}.png`, createdAt: 10 + i,
      });
      await harness.db.insert("assetFolders", { ownerUserId: OWNER, assetId, folderId: bookId, createdAt: 10 + i });
    }

    harness.db.resetReads();
    const books = await callAsOwner(listStorybooks)(harness.ctx as never, { ownerUserId: OWNER });
    expect(books).toHaveLength(1);
    expect(books[0].count).toBe(25);
    expect(books[0].previewAssets).toHaveLength(4);
    // Reads at most 8 asset rows (4 primary + 4 join dedupe) instead of all 25 (or 120).
    expect(harness.db.reads.assets!.docs).toBeLessThanOrEqual(8);
  });
});

describe("agentAssets folder-indexed paging and slim grid pages", () => {
  test("listAssetsPage with folderId reads only the folder's assets instead of the whole vault", async () => {
    const harness = createMockConvexMutationCtx();
    const targetFolder = await harness.db.insert("folders", {
      ownerUserId: OWNER, name: "Shelf", normalizedName: "shelf", createdAt: 1,
    });
    const otherFolder = await harness.db.insert("folders", {
      ownerUserId: OWNER, name: "Other", normalizedName: "other", createdAt: 1,
    });
    for (let i = 0; i < 150; i += 1) {
      const id = await harness.db.insert("assets", {
        ownerUserId: OWNER, kind: "image", folderId: otherFolder, tagIds: [], isPublic: false,
        sourceUrl: `https://example.com/other-${i}.png`, createdAt: 10 + i,
      });
      await harness.db.insert("assetFolders", { ownerUserId: OWNER, assetId: id, folderId: otherFolder, createdAt: 10 + i });
    }
    const expected: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const id = await harness.db.insert("assets", {
        ownerUserId: OWNER, kind: "image", folderId: targetFolder, tagIds: [], isPublic: false,
        sourceUrl: `https://example.com/target-${i}.png`, createdAt: 500 + i,
      });
      // First 3 via assetFolders + folderId, 4th legacy folderId-only: all 4 returned once.
      if (i < 3) await harness.db.insert("assetFolders", { ownerUserId: OWNER, assetId: id, folderId: targetFolder, createdAt: 500 + i });
      expected.push(id);
    }

    harness.db.resetReads();
    const found: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 10; i += 1) {
      const res = await callAsOwner(listAssetsPage)(harness.ctx as never, {
        ownerUserId: OWNER, folderId: targetFolder, cursor, pageSize: 50,
      });
      found.push(...res.assets.map((asset: { _id: string }) => asset._id));
      if (res.isDone) break;
      cursor = res.cursor;
    }
    expect(new Set(found)).toEqual(new Set(expected));
    expect(found).toHaveLength(4);
    // Read only the 4 folder assets (links + primary), never the 150 unrelated vault assets.
    expect(harness.db.reads.assets!.docs).toBeLessThanOrEqual(8);
  });

  test("slim grid pages skip reading full prompts documents", async () => {
    const harness = createMockConvexMutationCtx();
    const folderId = await harness.db.insert("folders", {
      ownerUserId: OWNER, name: "Shelf", normalizedName: "shelf", createdAt: 1,
    });
    for (let i = 0; i < 10; i += 1) {
      const promptId = await harness.db.insert("prompts", {
        ownerUserId: OWNER, text: `long prompt ${i}`.padEnd(2000, "x"), tagIds: [], createdAt: 10 + i,
      });
      const assetId = await harness.db.insert("assets", {
        ownerUserId: OWNER, kind: "image", promptId, folderId, tagIds: [], isPublic: false,
        sourceUrl: `https://example.com/slim-${i}.png`, createdAt: 10 + i,
      });
      await harness.db.insert("assetFolders", { ownerUserId: OWNER, assetId, folderId, createdAt: 10 + i });
    }

    harness.db.resetReads();
    const grid = await callAsOwner(listGalleryAssetsPage)(harness.ctx as never, {
      ownerUserId: OWNER, slim: true, paginationOpts: { cursor: null, numItems: 20 },
    });
    expect(grid.page).toHaveLength(10);
    expect(harness.db.reads.prompts).toBeUndefined();

    harness.db.resetReads();
    const folder = await callAsOwner(listFolderAssetsPage)(harness.ctx as never, {
      ownerUserId: OWNER, folderId, slim: true, paginationOpts: { cursor: null, numItems: 20 },
    });
    expect(folder.page).toHaveLength(10);
    expect(harness.db.reads.prompts).toBeUndefined();
  });
});

describe("Jan 2027 Convex bandwidth & OCC cuts", () => {
  test("mjQueueBatches keeps rail reads, threadId resolution, and updateItem O(batches)/O(1)", async () => {
    const harness = createMockConvexMutationCtx();
    for (let b = 0; b < 5; b += 1) {
      for (let i = 0; i < 10; i += 1) {
        await harness.db.insert("mjQueueItems", {
          ownerUserId: OWNER,
          batch: `Thread ${b}`,
          batchKey: `thread ${b}`,
          prompt: `prompt ${b}-${i}`,
          imagePrompts: [],
          styleRefs: [],
          profileCodes: [],
          status: b === 0 && i < 3 ? "queued" : "sent",
          order: i + 1,
          createdBy: "agent",
          createdAt: 100 + b * 20 + i,
          updatedAt: 100 + b * 20 + i,
        });
      }
    }

    // Backfill summaries cleanly in batches.
    let done = false;
    for (let step = 0; step < 10 && !done; step += 1) {
      const res = await (backfillBatchSummaries as unknown as { _handler: (ctx: unknown, args: unknown) => Promise<{ complete: boolean }> })
        ._handler(harness.ctx, { batchSize: 20 });
      done = res.complete;
    }
    expect(done).toBe(true);

    // 1. batchesOnly reads 5 summary rows and ZERO mjQueueItems rows.
    harness.db.resetReads();
    const rail = await callAsOwner(listQueue)(harness.ctx as never, { ownerUserId: OWNER, batchesOnly: true });
    expect(rail.batches).toHaveLength(5);
    expect(rail.items).toEqual([]);
    expect(harness.db.reads.mjQueueBatches?.docs).toBe(5);
    expect(harness.db.reads.mjQueueItems).toBeUndefined();
    expect(rail.batches[0]).toMatchObject({ batch: "Thread 0", total: 10, queued: 3, sent: 7 });

    // 2. Resolving thr-xxxxxxxx uses the O(1) mjQueueBatches.by_owner_threadId index.
    const tid = threadIdOf("thread 3");
    harness.db.resetReads();
    const resolved = await callAsOwner(resolveThreadBatch)(harness.ctx as never, { ownerUserId: OWNER, batch: tid });
    expect(resolved).toEqual({ batch: "Thread 3", batchKey: "thread 3" });
    expect(harness.db.reads.mjQueueBatches?.docs).toBe(1);
    expect(harness.db.reads.mjQueueItems).toBeUndefined();

    // 3. threadState & threadLook with thr-xxxxxxxx read only that thread's 10 items, not all 50.
    harness.db.resetReads();
    const state = await callAsOwner(threadState)(harness.ctx as never, { ownerUserId: OWNER, batch: tid });
    expect(state.batchKey).toBe("thread 3");
    expect(harness.db.reads.mjQueueItems?.docs).toBe(10);

    harness.db.resetReads();
    const look = await callAsOwner(threadLook)(harness.ctx as never, { ownerUserId: OWNER, batch: tid });
    expect(look.batchKey).toBe("thread 3");
    expect(harness.db.reads.mjQueueItems?.docs).toBe(10);

    // 4. updateItem updates mjQueueBatches counts in O(1) without scanning thread items.
    const queuedItem = harness.db.getTableDocs("mjQueueItems").find((doc) => doc.batchKey === "thread 0" && doc.status === "queued")!;
    harness.db.resetReads();
    await callAsOwner(updateItem)(harness.ctx as never, { ownerUserId: OWNER, itemId: queuedItem._id, status: "sent" });
    expect(harness.db.reads.mjQueueItems?.docs).toBe(2); // initial get + return get
    expect(harness.db.reads.mjQueueBatches?.docs).toBe(1);

    const railAfter = await callAsOwner(listQueue)(harness.ctx as never, { ownerUserId: OWNER, batchesOnly: true });
    expect(railAfter.batches.find((b: { batchKey: string }) => b.batchKey === "thread 0")).toMatchObject({ queued: 2, sent: 8, total: 10 });

    // 5. queueItems keeps summaries accurate for brand-new batches too.
    await callAsOwner(queueItems)(harness.ctx as never, {
      ownerUserId: OWNER,
      batch: "Brand New Thread",
      items: [{ prompt: "new shot" }],
    });
    const railWithNew = await callAsOwner(listQueue)(harness.ctx as never, { ownerUserId: OWNER, batchesOnly: true });
    expect(railWithNew.batches.find((b: { batchKey: string }) => b.batchKey === "brand new thread")).toMatchObject({ queued: 1, total: 1 });
  });

  test("tags:getOrCreateTagsWithMetadata uses indexed lookups instead of full-table scan and still resolves aliases", async () => {
    const harness = createMockConvexMutationCtx();
    for (let i = 0; i < 60; i += 1) {
      await harness.db.insert("tags", {
        name: `tag-${i}`,
        normalized: `tag-${i}`,
        canonicalKey: `tag${i}`,
        usageCount: i,
        ...(i === 5 ? { aliases: ["filmic"] } : {}),
      });
    }

    harness.db.resetReads();
    const ids = await callAsOwner(getOrCreateTagsWithMetadata)(harness.ctx as never, {
      tags: [{ name: "tag-1" }, { name: "tag-2" }],
    });
    expect(ids).toHaveLength(2);
    // Only the 2 matched tags read, not all 60.
    expect(harness.db.reads.tags?.docs).toBe(2);

    // Alias lookup still resolves to tag-5 via lazy fallback on miss.
    const aliasIds = await callAsOwner(getOrCreateTagsWithMetadata)(harness.ctx as never, {
      tags: [{ name: "filmic" }],
    });
    const tag5 = harness.db.getTableDocs("tags").find((t) => t.name === "tag-5")!;
    expect(aliasIds).toEqual([tag5._id]);
  });

  test("agentTokens:authenticateAgentToken throttles lastUsedAt writes to avoid OCC conflicts", async () => {
    process.env.AGENT_TOKEN_ISSUER_SECRET = "issuer-secret";
    const harness = createMockConvexMutationCtx();
    const created = await callAsOwner(createAgentToken)(harness.ctx as never, {
      serverSecret: "issuer-secret",
      ownerUserId: OWNER,
      tokenHash: "hash-throttle",
      tokenPrefix: "lgat_throt",
      scopes: ["gallery:read"],
    });
    await callAsOwner(authenticateAgentToken)(harness.ctx as never, { tokenHash: "hash-throttle" });
    const first = (await harness.db.get(created._id))!.lastUsedAt;
    expect(typeof first).toBe("number");
    await callAsOwner(authenticateAgentToken)(harness.ctx as never, { tokenHash: "hash-throttle" });
    const second = (await harness.db.get(created._id))!.lastUsedAt;
    expect(second).toBe(first);
  });

  test("worldStyles:getStyle and agentAssets:listAssetsPage use point archive lookups instead of scanning all archived rows", async () => {
    const harness = createMockConvexMutationCtx();
    const worldId = await harness.db.insert("folders", {
      ownerUserId: OWNER, name: "Dear Annete", normalizedName: "dear annete", worldKey: "dear-annete", createdAt: 1,
    });
    const shelfId = await harness.db.insert("folders", {
      ownerUserId: OWNER, name: "Noir", normalizedName: "noir", parentFolderId: worldId, memberCount: 2, createdAt: 2,
    });
    const cover1 = await harness.db.insert("assets", {
      ownerUserId: OWNER, kind: "image", folderId: shelfId, tagIds: [], isPublic: false,
      sourceUrl: "https://example.com/c1.png", createdAt: 10,
    });
    await harness.db.insert("assetFolders", { ownerUserId: OWNER, assetId: cover1, folderId: shelfId, createdAt: 10 });
    const styleId = await harness.db.insert("worldStyles", {
      ownerUserId: OWNER, worldFolderId: worldId, name: "Noir", slug: "noir", status: "active",
      shelfFolderId: shelfId, coverAssetIds: [cover1], recipes: [], raises: [], lowers: [],
      revision: 1, createdAt: 1, updatedAt: 1,
    });
    // Seed 50 unrelated archived rows.
    for (let i = 0; i < 50; i += 1) {
      await harness.db.insert("assetArchive", { ownerUserId: OWNER, assetId: `assets:old-${i}`, archivedAt: 100 + i });
    }

    harness.db.resetReads();
    const style = await callAsOwner(getStyle)(harness.ctx as never, { ownerUserId: OWNER, style: styleId });
    expect(style.covers).toHaveLength(1);
    expect(harness.db.reads.assetArchive?.docs ?? 0).toBeLessThanOrEqual(4);

    harness.db.resetReads();
    const page = await callAsOwner(listAssetsPage)(harness.ctx as never, {
      ownerUserId: OWNER, folderId: shelfId, pageSize: 20,
    });
    expect(page.assets).toHaveLength(1);
    expect(harness.db.reads.assetArchive?.docs ?? 0).toBeLessThanOrEqual(2);
  });

  test("review:listItems skips reading asset docs when mediaCache is present", async () => {
    const harness = createMockConvexMutationCtx();
    const projectId = await harness.db.insert("reviewProjects", {
      ownerUserId: OWNER, slug: "list-cached", title: "List Cached",
      reviewers: [], ownerEmails: [], styles: [], createdAt: 1, updatedAt: 1,
    });
    const folderId = await harness.db.insert("reviewFolders", {
      ownerUserId: OWNER, projectId, section: "locations", name: "Room", slug: "room", order: 0, createdAt: 1, updatedAt: 1,
    });
    const v1 = await harness.db.insert("reviewVersions", {
      ownerUserId: OWNER, projectId, number: 1, label: "v0.1", status: "published", createdAt: 1,
    });
    await harness.db.patch(projectId, { currentVersionId: v1 });
    for (let i = 0; i < 10; i += 1) {
      const assetId = await harness.db.insert("assets", {
        ownerUserId: OWNER, kind: "image", tagIds: [], isPublic: false,
        r2Key: `orig/${i}.png`, modelName: "Midjourney V8.2", createdAt: 10 + i,
      });
      const doc = (await harness.db.get(assetId))!;
      await harness.db.insert("reviewItems", {
        ownerUserId: OWNER, projectId, versionId: v1, assetId, folderId, order: i,
        mediaCache: buildReviewMediaCache(doc), addedAt: 10 + i,
      });
    }

    harness.db.resetReads();
    const res = await callAsOwner(reviewListItems)(harness.ctx as never, { ownerUserId: OWNER, slug: "list-cached" });
    expect(res.items).toHaveLength(10);
    expect(res.items[0].stage).toBe("final");
    expect(harness.db.reads.assets).toBeUndefined();
  });

  test("addAssetFolders uses O(1) folder memberCount increment instead of recounting all links", async () => {
    const harness = createMockConvexMutationCtx();
    const folderId = await harness.db.insert("folders", {
      ownerUserId: OWNER, name: "Big Shelf", normalizedName: "big shelf", memberCount: 40, createdAt: 1,
    });
    for (let i = 0; i < 40; i += 1) {
      await harness.db.insert("assetFolders", { ownerUserId: OWNER, assetId: `assets:existing-${i}`, folderId, createdAt: 10 + i });
    }
    const newAsset = await harness.db.insert("assets", {
      ownerUserId: OWNER, kind: "image", tagIds: [], isPublic: false, sourceUrl: "https://example.com/new.png", createdAt: 999,
    });

    harness.db.resetReads();
    await callAsOwner(addAssetFolders)(harness.ctx as never, {
      ownerUserId: OWNER, assetId: newAsset, folderIds: [folderId],
    });
    expect((await harness.db.get(folderId))!.memberCount).toBe(41);
    // Only checked links for this 1 asset, never scanned all 40 links in the folder.
    expect(harness.db.reads.assetFolders?.docs ?? 0).toBeLessThanOrEqual(4);
  });

  test("semanticIndex treats HTTP 402 billing exhaustion and 401/403 auth errors as non-retryable", () => {
    expect(isNonRetryableSemanticError('Gemini text-lane embedding failed (402): {"error":{"code":402,"message":"Your prepayment credits are depleted."}}')).toBe(true);
    expect(isNonRetryableSemanticError("Gemini embedding request failed (401): API key not valid")).toBe(true);
    expect(isNonRetryableSemanticError("Gemini embedding request failed (403): forbidden")).toBe(true);
    expect(isNonRetryableSemanticError("Gemini embedding request failed (429): rate limit exceeded")).toBe(false);
    expect(isNonRetryableSemanticError("fetch timeout")).toBe(false);
  });
});
