import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { getPublicHome, getShowcaseHome } from "../convex/showcase";
import { callAsOwner } from "./helpers/call-as-owner";
import { createMockConvexMutationCtx } from "./helpers/mock-convex-context";

// Convex fails a query past 4,096 reads, counting each newly read document
// (db.get) and each index range (db.query) once (same meter as
// gallery-world-read-budget.test.ts).
const CONVEX_READ_LIMIT = 4096;
const OWNER = "278674008";

type Harness = ReturnType<typeof createMockConvexMutationCtx>;

const meterReads = (h: Harness) => {
  const docs = new Set<string>();
  let ranges = 0;
  const check = () => {
    if (docs.size + ranges > CONVEX_READ_LIMIT) {
      throw new Error(`Too many reads in a single function execution (limit: ${CONVEX_READ_LIMIT})`);
    }
  };
  const get = h.db.get.bind(h.db);
  const query = h.db.query.bind(h.db);
  h.db.get = (async (id: string) => {
    docs.add(id);
    check();
    return await get(id);
  }) as typeof h.db.get;
  h.db.query = ((table: string) => {
    ranges += 1;
    check();
    return query(table);
  }) as typeof h.db.query;
  return () => docs.size + ranges;
};

// DEAR ANNETE on 5 Dec 2026: a published world with 49 shelves and about
// 5,100 public pieces, each filed on the root and one shelf, 100 featured.
const buildPublishedWorld = async (h: Harness, pieces = 5100, shelves = 49, featured = 100) => {
  const tags = [];
  for (let i = 0; i < 24; i++) tags.push(await h.db.insert("tags", { name: `Tag ${i}` }));
  const root = await h.db.insert("folders", {
    ownerUserId: OWNER, name: "DEAR ANNETE", normalizedName: "dear annete",
    showcased: true, slug: "dear-annete", createdAt: 0,
  });
  const children = [];
  for (let i = 0; i < shelves; i++) {
    children.push(await h.db.insert("folders", {
      ownerUserId: OWNER, name: `Shelf ${i}`, normalizedName: `shelf ${i}`, parentFolderId: root, createdAt: 0,
    }));
  }
  const featuredIds: string[] = [];
  for (let i = 0; i < pieces; i++) {
    const createdAt = 1_000 + i;
    const isFeatured = i < featured;
    const assetId = await h.db.insert("assets", {
      ownerUserId: OWNER, kind: "image", tagIds: [tags[i % tags.length]!, tags[(i * 7) % tags.length]!],
      folderId: root, createdAt, isPublic: true, isFeatured,
      r2Key: `assets/${i}.webp`, thumbR2Key: `thumbs/${i}.webp`,
    });
    for (const folderId of [root, children[i % shelves]!]) {
      await h.db.insert("assetFolders", { ownerUserId: OWNER, assetId, folderId, createdAt });
    }
    if (isFeatured) featuredIds.push(assetId);
  }
  return { root, featuredIds };
};

describe("the public Featured page stays under Convex's read limit", () => {
  let previousOwner: string | undefined;
  beforeEach(() => {
    previousOwner = process.env.SHOWCASE_OWNER_USER_ID;
    process.env.SHOWCASE_OWNER_USER_ID = OWNER;
  });
  afterEach(() => {
    if (previousOwner === undefined) delete process.env.SHOWCASE_OWNER_USER_ID;
    else process.env.SHOWCASE_OWNER_USER_ID = previousOwner;
  });

  test("the full showcase home breaks the limit on a big published world", async () => {
    const h = createMockConvexMutationCtx();
    await buildPublishedWorld(h);
    meterReads(h);
    await expect(callAsOwner(getShowcaseHome)(h.ctx as never, {})).rejects.toThrow(/Too many reads/);
  });

  test("getPublicHome returns the reel and the world card within the budget", async () => {
    const h = createMockConvexMutationCtx();
    const world = await buildPublishedWorld(h);
    const reads = meterReads(h);

    const home = await callAsOwner(getPublicHome)(h.ctx as never, {});

    expect(reads()).toBeLessThan(CONVEX_READ_LIMIT);
    expect(home.worlds.map((w) => w.slug)).toEqual(["dear-annete"]);
    expect(home.worlds[0]!.cover).toBeDefined();
    expect(home.worlds[0]!.previewAssets.length).toBeGreaterThan(0);
    expect(home.featuredReel).toHaveLength(world.featuredIds.length);
    expect(home.featuredReel.every((entry) => entry.world?.slug === "dear-annete")).toBe(true);
  });

  test("a world whose newest pieces are private still gets a cover", async () => {
    const h = createMockConvexMutationCtx();
    const root = await h.db.insert("folders", {
      ownerUserId: OWNER, name: "CASSANDRA", normalizedName: "cassandra",
      showcased: true, slug: "cassandra", createdAt: 0,
    });
    const shelf = await h.db.insert("folders", {
      ownerUserId: OWNER, name: "Locations", normalizedName: "locations", parentFolderId: root, createdAt: 0,
    });
    const publicIds: string[] = [];
    for (let i = 0; i < 1600; i++) {
      const isPublic = i < 90; // the oldest pieces are the public ones
      const assetId = await h.db.insert("assets", {
        ownerUserId: OWNER, kind: "image", tagIds: [], folderId: shelf, createdAt: 1_000 + i, isPublic,
        r2Key: `assets/c${i}.webp`, thumbR2Key: `thumbs/c${i}.webp`,
      });
      await h.db.insert("assetFolders", { ownerUserId: OWNER, assetId, folderId: shelf, createdAt: 1_000 + i });
      if (isPublic) publicIds.push(assetId);
    }
    const reads = meterReads(h);

    const home = await callAsOwner(getPublicHome)(h.ctx as never, {});

    expect(reads()).toBeLessThan(CONVEX_READ_LIMIT);
    const card = home.worlds.find((w) => w.slug === "cassandra")!;
    expect(card.cover).toBeDefined();
    expect(card.previewAssets.every((p) => publicIds.includes(p.assetId))).toBe(true);
  });

  test("a featured piece outside any published world carries no world", async () => {
    const h = createMockConvexMutationCtx();
    await buildPublishedWorld(h, 20, 4, 0);
    const loose = await h.db.insert("folders", { ownerUserId: OWNER, name: "ART", normalizedName: "art", createdAt: 0 });
    const assetId = await h.db.insert("assets", {
      ownerUserId: OWNER, kind: "image", tagIds: [], isPublic: true, isFeatured: true, createdAt: 99_999,
    });
    await h.db.insert("assetFolders", { ownerUserId: OWNER, assetId, folderId: loose, createdAt: 99_999 });

    const home = await callAsOwner(getPublicHome)(h.ctx as never, {});

    expect(home.featuredReel.map((entry) => entry.asset._id)).toEqual([assetId]);
    expect(home.featuredReel[0]!.world).toBeUndefined();
  });
});
