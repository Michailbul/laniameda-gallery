import { afterEach, beforeEach, expect, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { getShelfContext, saveShelfFiling } from "../convex/assetShelves";
import { fileOnShelves } from "../convex/shelfClassify";
import { classifyAsset } from "../convex/tagClassify";
import { callAsOwner } from "./helpers/call-as-owner";
import { createMockConvexMutationCtx } from "./helpers/mock-convex-context";

const ownerUserId = "owner";
const setup = async () => {
  const { ctx, db } = createMockConvexMutationCtx();
  const world = await db.insert("folders", { ownerUserId, name: "One", worldKey: "one" });
  const other = await db.insert("folders", { ownerUserId, name: "Two", worldKey: "two" });
  const shared = await db.insert("folders", { ownerUserId, name: "Art" });
  const place = await db.insert("folders", { ownerUserId, name: "Park", parentFolderId: world, group: "Places" });
  const assetId = await db.insert("assets", { ownerUserId, kind: "image", folderId: world });
  const link = (folderId: string) => db.insert("assetFolders", { ownerUserId, assetId, folderId });
  const context = () => callAsOwner(getShelfContext)(ctx, { assetId });
  return { ctx, db, world, other, shared, place, assetId, link, context };
};

const env = { ...process.env };
beforeEach(() => {
  process.env.TAG_CLASSIFY_ENABLED = "false";
  process.env.SHELF_CLASSIFY_ENABLED = "true";
  process.env.TYPESAFE_API_KEY = "test-key";
});
afterEach(() => {
  for (const k of ["TAG_CLASSIFY_ENABLED", "SHELF_CLASSIFY_ENABLED", "TYPESAFE_API_KEY"]) {
    if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
  }
});

test("shared collections and same-world shelves are safe, two world roots need an explicit choice", async () => {
  const { context, world, shared, other, place, link } = await setup();
  await link(shared);
  expect(await context()).toMatchObject({ worldId: world, skipGroups: [] });
  await link(place);
  expect(await context()).toMatchObject({ worldId: world, skipGroups: ["Places"] });
  await link(other);
  expect(await context()).toBeNull();
});

test("archiving or moving a frame while the model answers leaves the new world untouched", async () => {
  const { db, ctx, assetId, context, world, other, place } = await setup();
  const save = () => callAsOwner(saveShelfFiling)(ctx, {
    assetId, expectedWorldId: world, model: "test", version: 2, status: "done",
    answers: { places: { choice: "s_" + place, confidence: 1 } },
  });
  expect(await context()).toMatchObject({ worldId: world });
  const archive = await db.insert("assetArchive", { ownerUserId, assetId });
  expect(await context()).toBeNull();
  expect(await save()).toEqual([]);
  await db.delete(archive);
  await db.insert("folders", { ownerUserId, name: "Station", parentFolderId: other, group: "Places" });
  await db.patch(assetId, { folderId: other });
  expect(await context()).toMatchObject({ worldId: other });
  expect(await save()).toEqual([]);
  expect(await db.query("assetShelfFilings").collect()).toEqual([]);
  expect(await db.query("assetFolders").collect()).toEqual([]);
});

test("hidden examples, art director frames and another owner's folders cannot seed automatic filing", async () => {
  const { db, assetId, context, link, place } = await setup();
  await db.patch(assetId, { worldPageHidden: true });
  expect(await context()).toBeNull();
  await db.patch(assetId, { worldPageHidden: false, assetRole: "skill_example" });
  expect(await context()).toBeNull();
  await db.patch(assetId, { assetRole: "generated_output" });
  await db.patch(place, { scope: "art_director" });
  await link(place);
  expect(await context()).toBeNull();
  await db.patch(place, { scope: undefined, ownerUserId: "someone-else" });
  expect(await context()).toBeNull();
});

test("manual filing skips the media read and never creates an empty result", async () => {
  const { context, assetId, place, link } = await setup();
  await link(place);
  const calls: string[] = [];
  const result = await callAsOwner(fileOnShelves)({
    runQuery: async (ref: never) => { calls.push(getFunctionName(ref)); return context(); },
  }, { assetId });
  expect(result.outcome).toBe("skipped");
  expect(calls).toEqual(["assetShelves:getShelfContext"]);
});

test("shelf filing stays independent of tagging and never starts on a dry run or a retry", async () => {
  const run = async (extra: object = {}) => {
    const jobs: string[] = [];
    await callAsOwner(classifyAsset)({
      scheduler: { runAfter: async (_delay: number, ref: never) => { jobs.push(getFunctionName(ref)); } },
    }, { assetId: "asset", then: "reindex", ...extra });
    return jobs;
  };
  expect(await run()).toEqual(["shelfClassify:fileOnShelves", "semanticIndex:reindexAsset"]);
  expect(await run({ apply: false })).toEqual(["semanticIndex:reindexAsset"]);
  expect(await run({ attempt: 1 })).toEqual(["semanticIndex:reindexAsset"]);
  delete process.env.TYPESAFE_API_KEY;
  expect(await run()).toEqual(["semanticIndex:reindexAsset"]);
});
