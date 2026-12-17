import { expect, test } from "bun:test";
import {
  bulkAssignAssetType,
  createAsset,
  internalDeleteAsset,
  setAssetTagState,
  setAssetTags,
  updateAssetMetadata,
} from "../convex/assets";
import { archive, purge, restore } from "../convex/assetReview";
import { backfill, resetAndBackfill } from "../convex/menuFilterCounts";
import { createMenuFilter, listMenuFilters, updateMenuFilter } from "../convex/menuFilters";
import { callAsOwner } from "./helpers/call-as-owner";
import { createMockConvexMutationCtx } from "./helpers/mock-convex-context";

const ownerUserId = "telegram:123";
const setup = () => {
  const { ctx, db } = createMockConvexMutationCtx({
    indexOrder: { "assets.by_creation_time": ["_creationTime"] },
  });
  const addTag = (name: string, canonicalKey = name) =>
    db.insert("tags", { name, normalized: name, canonicalKey, usageCount: 80_000 });
  const addFilter = (...tagNames: string[]) =>
    callAsOwner(createMenuFilter)(ctx, { ownerUserId, label: tagNames[0], kind: "tag", tagNames });
  const read = () => callAsOwner(listMenuFilters)(ctx, { ownerUserId });
  const step = () => callAsOwner(backfill)(ctx, { ownerUserId });
  return { ctx, db, addTag, addFilter, read, step };
};

test("a menu spanning more than 32,000 links has a single read budget and exact distinct counts", async () => {
  const { db, addTag, read, step } = setup();
  const tags = await Promise.all(Array.from({ length: 16 }, (_, i) => addTag("tag" + i)));
  const alias = await addTag("#tag0", "tag0");
  // Existing filters at rollout have no stored totals or scan progress.
  for (let i = 0; i <= tags.length; i++) {
    await db.insert("menuFilters", {
      ownerUserId, label: "menu" + i, sortOrder: i, kind: "tag", createdAt: i,
      tagNames: i < tags.length ? ["tag" + i] : ["tag0", "tag1"],
    });
  }
  for (let i = 0; i < 2_010; i++) {
    const tagIds = i % 2 ? tags : [alias, ...tags];
    const assetId = await db.insert("assets", { ownerUserId, tagIds, createdAt: i });
    for (const tagId of tagIds) await db.insert("assetTags", { assetId, tagId, createdAt: i });
  }
  db.resetReads();
  const pending = await read();
  expect(pending).toHaveLength(17);
  expect(pending[0].count).toBeUndefined();
  expect(pending[0].tagIds).toEqual([tags[0], alias]);
  expect(db.reads.assetTags.docs).toBeLessThanOrEqual(1_000);
  expect(db.reads.assets).toBeUndefined();

  let scanned = 0;
  for (let n = 0; n < 20; n++) {
    const page = await step();
    expect(page.scanned).toBeLessThanOrEqual(250);
    scanned += page.scanned;
    if (page.complete) break;
  }
  expect(scanned).toBe(2_010);
  expect(await step()).toEqual({ complete: true, scanned: 0 });
  db.resetReads();
  const ready = await read();
  expect(ready.map((pill: { count: number }) => pill.count)).toEqual(Array(17).fill(2_010));
  expect(db.reads.assets).toBeUndefined();
  expect(db.reads.assetTags).toBeUndefined();
});

test("edits on both sides of the scan, inserts, deletes and overlapping tags count each owner asset once", async () => {
  const { ctx, db, addTag, addFilter, read, step } = setup();
  const a = await addTag("a");
  const b = await addTag("b");
  await addFilter("a", "b");
  const ids = [];
  for (let i = 0; i < 251; i++) {
    ids.push(await db.insert("assets", { ownerUserId: "123", kind: "image", tagIds: [a], createdAt: 1 }));
  }
  await db.insert("assets", { ownerUserId: "other", tagIds: [a], createdAt: 1 });
  expect((await read())[0].count).toBeUndefined();
  expect(db.reads.assetTags).toBeUndefined();
  expect(await step()).toEqual({ complete: false, scanned: 250 });
  expect((await read())[0].count).toBeUndefined();
  for (const assetId of [ids[0], ids[250]]) {
    await callAsOwner(setAssetTagState)(ctx, { ownerUserId, assetId, tagName: "a", present: false });
  }
  const created = await callAsOwner(createAsset)(ctx, {
    ownerUserId, kind: "image", sourceUrl: "https://example.com/image.jpg", tagIds: [a, b],
  });
  expect((await step()).complete).toBe(true);
  expect((await read())[0].count).toBe(250);
  await callAsOwner(setAssetTags)(ctx, { ownerUserId, assetId: ids[1], tagNames: ["b"] });
  await callAsOwner(setAssetTagState)(ctx, { ownerUserId, assetId: ids[2], tagName: "b", present: true });
  expect((await read())[0].count).toBe(250);
  await callAsOwner(internalDeleteAsset)(ctx, { id: created.assetId });
  expect((await read())[0].count).toBe(249);
  await callAsOwner(createAsset)(ctx, {
    ownerUserId, kind: "image", sourceUrl: "https://example.com/next.jpg", tagIds: [b],
  });
  expect((await read())[0].count).toBe(250);
});

test("remapping during a scan restarts only that total and leaves public counts independent", async () => {
  const { ctx, db, addTag, addFilter, read, step } = setup();
  const a = await addTag("a");
  const b = await addTag("b");
  const menuFilterId = await addFilter("a");
  await addFilter("a", "b");
  for (let i = 0; i < 252; i++) {
    await db.insert("assets", { ownerUserId, tagIds: i < 2 ? [b] : [a], isPublic: i === 0, createdAt: i });
  }
  expect((await step()).complete).toBe(false);
  await callAsOwner(updateMenuFilter)(ctx, { ownerUserId, menuFilterId, tagNames: ["b"] });
  for (let n = 0; n < 4; n++) if ((await step()).complete) break;
  const mine = await read();
  expect(mine[0].count).toBe(2);
  expect(mine[1].count).toBe(252);
  const pub = await callAsOwner(listMenuFilters)(ctx, { ownerUserId, isPublic: true });
  expect(pub[0].count).toBe(1);
  expect(pub[1].count).toBe(1);
});

test("a full bulk type change reuses the menu across both owner aliases and all 500 assets", async () => {
  const { ctx, db, addTag, addFilter, read, step } = setup();
  const scene = await addTag("scene");
  const still = await addTag("still");
  await addTag("character");
  await addFilter("scene", "still");
  await addFilter("character");
  for (let i = 0; i < 13; i++) await addFilter("other" + i);
  const assetIds = [];
  for (let i = 0; i < 500; i++) {
    const assetId = await db.insert("assets", {
      ownerUserId: i % 2 ? ownerUserId : "123", tagIds: [scene, still], createdAt: i,
    });
    assetIds.push(assetId);
    for (const tagId of [scene, still]) await db.insert("assetTags", { assetId, tagId, createdAt: i });
  }
  await step();
  expect((await step()).complete).toBe(true);
  db.resetReads();
  await callAsOwner(bulkAssignAssetType)(ctx, { ownerUserId, assetIds, assetType: "character" });
  expect(db.reads.menuFilters.docs).toBe(15);
  expect(Object.values(db.reads).reduce((sum, stats) => sum + stats.docs, 0)).toBeLessThan(32_000);
  const result = await read();
  expect(result[0].count).toBe(0);
  expect(result[1].count).toBe(500);
});

test("hidden skill examples and archived assets are excluded from menu filter counts across backfill, archive, restore, purge and role edits", async () => {
  const { ctx, db, addTag, addFilter, read, step } = setup();
  const character = await addTag("character");
  await addFilter("character");

  const visibleId = await db.insert("assets", {
    ownerUserId,
    kind: "image",
    tagIds: [character],
    isPublic: true,
    createdAt: 1,
  });
  const archivedId = await db.insert("assets", {
    ownerUserId,
    kind: "image",
    tagIds: [character],
    createdAt: 2,
  });
  await db.insert("assetArchive", { ownerUserId, assetId: archivedId, archivedAt: 10 });
  const skillId = await db.insert("assets", {
    ownerUserId,
    kind: "image",
    tagIds: [character],
    assetRole: "skill_example",
    isPublic: true,
    createdAt: 3,
  });
  await db.insert("assets", {
    ownerUserId,
    kind: "image",
    tagIds: [character],
    assetRole: "workflow_asset",
    isPublic: true,
    createdAt: 4,
  });

  expect((await step()).complete).toBe(true);
  expect((await read())[0].count).toBe(1);
  // Public counts also exclude hidden skill/workflow examples.
  const pub = await callAsOwner(listMenuFilters)(ctx, { ownerUserId, isPublic: true });
  expect(pub[0].count).toBe(1);

  // Creating a hidden skill_example does not bump owner counts; creating a normal asset does.
  await callAsOwner(createAsset)(ctx, {
    ownerUserId,
    kind: "image",
    sourceUrl: "https://example.com/skill.jpg",
    assetRole: "skill_example",
    tagIds: [character],
  });
  expect((await read())[0].count).toBe(1);

  const created = await callAsOwner(createAsset)(ctx, {
    ownerUserId,
    kind: "image",
    sourceUrl: "https://example.com/char.jpg",
    tagIds: [character],
  });
  expect((await read())[0].count).toBe(2);

  // Archiving decrements once; purging an archived asset must not double-decrement.
  await callAsOwner(archive)(ctx, { ownerUserId, assetId: created.assetId });
  expect((await read())[0].count).toBe(1);
  await callAsOwner(purge)(ctx, { ownerUserId, assetIds: [created.assetId] });
  expect((await read())[0].count).toBe(1);

  // Restoring a pre-archived asset adds it back.
  await callAsOwner(restore)(ctx, { ownerUserId, assetId: archivedId });
  expect((await read())[0].count).toBe(2);

  // Flipping assetRole into and out of skill_example (including clearing to undefined) stays exact.
  await callAsOwner(updateAssetMetadata)(ctx, {
    ownerUserId,
    assetId: visibleId,
    tagIds: [character],
    assetRole: "skill_example",
  });
  expect((await read())[0].count).toBe(1);
  await callAsOwner(updateAssetMetadata)(ctx, {
    ownerUserId,
    assetId: skillId,
    tagIds: [character],
    assetRole: undefined,
  });
  expect((await read())[0].count).toBe(2);

  // resetAndBackfill resets drifted counts and recounts cleanly.
  const [filterDoc] = await db.query("menuFilters").collect();
  await db.patch(filterDoc._id, { assetCount: 999 });
  await callAsOwner(resetAndBackfill)(ctx, { ownerUserId });
  expect((await step()).complete).toBe(true);
  expect((await read())[0].count).toBe(2);
});
