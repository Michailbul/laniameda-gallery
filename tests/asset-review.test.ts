import { describe, expect, test } from "bun:test";
import {
  archive,
  restore,
  purge,
  finishDeletion,
  ARCHIVE_HIDE_REASON,
} from "../convex/assetReview";
import { bulkSetAssetCuration, internalDeleteAsset } from "../convex/assets";
import { createMockConvexMutationCtx } from "./helpers/mock-convex-context";
import { callAsOwner } from "./helpers/call-as-owner";

async function setup() {
  const { ctx, db } = createMockConvexMutationCtx();
  const world = await db.insert("folders", {
    ownerUserId: "owner",
    name: "DEAR ANNETE",
    normalizedName: "dear annete",
    worldKey: "dear-annete",
  });
  const shelf = await db.insert("folders", {
    ownerUserId: "owner",
    name: "Experiments",
    normalizedName: "dear annete/experiments",
    parentFolderId: world,
  });
  const loose = await db.insert("folders", {
    ownerUserId: "owner",
    name: "INSPIRATION SOURCE",
    normalizedName: "inspiration source",
  });
  const asset = async (folderId: string, fields: Record<string, unknown> = {}) => {
    const id = await db.insert("assets", {
      ownerUserId: "owner",
      kind: "image",
      tagIds: [],
      createdAt: 1,
      folderId,
      fileName: "cab-a-lantern-3.png",
      ingestKey: "overnight:cab-a-lantern-3",
      ...fields,
    });
    await db.insert("assetFolders", { ownerUserId: "owner", assetId: id, folderId, createdAt: 1 });
    return id;
  };
  const scheduled: { delay: number; ref: unknown }[] = [];
  const context = {
    ...ctx,
    scheduler: {
      runAfter: async (delay: number, ref: unknown) => {
        scheduled.push({ delay, ref });
        return null;
      },
    },
  };
  const finish = (args: { archiveId: string }) =>
    (
      finishDeletion as unknown as {
        _handler: (ctx: unknown, args: unknown) => Promise<null>;
      }
    )._handler(context, args);
  const rows = (table: string) => db.query(table).collect() as Promise<Record<string, unknown>[]>;
  return { context, db, world, shelf, loose, asset, scheduled, finish, rows };
}

describe("asset archive (D) is soft", () => {
  test("archive keeps the asset, schedules nothing and takes it off the world page", async () => {
    const { context, db, shelf, asset, scheduled, rows } = await setup();
    const assetId = await asset(shelf);
    const archivedAt = await callAsOwner(archive)(context, { ownerUserId: "owner", assetId });
    expect(await callAsOwner(archive)(context, { ownerUserId: "owner", assetId })).toBe(archivedAt);
    expect(scheduled).toHaveLength(0);
    expect(await db.get(assetId)).toMatchObject({ worldPageHidden: true, worldPageHiddenReason: ARCHIVE_HIDE_REASON });
    expect(await rows("assetArchive")).toHaveLength(1);
    expect(await rows("assetDeletions")).toHaveLength(0);
  });

  test("restore brings it back and undoes only its own world-page hide", async () => {
    const { context, db, shelf, asset } = await setup();
    const archived = await asset(shelf);
    await callAsOwner(archive)(context, { ownerUserId: "owner", assetId: archived });
    await callAsOwner(restore)(context, { ownerUserId: "owner", assetId: archived });
    expect(await db.get(archived)).toMatchObject({ worldPageHidden: undefined });

    const dropped = await asset(shelf, { worldPageHidden: true, worldPageHiddenReason: "Dropped on the world page (2)" });
    await callAsOwner(archive)(context, { ownerUserId: "owner", assetId: dropped });
    await callAsOwner(restore)(context, { ownerUserId: "owner", assetId: dropped });
    expect(await db.get(dropped)).toMatchObject({ worldPageHidden: true, worldPageHiddenReason: "Dropped on the world page (2)" });
  });

  test("a job left by the old ten-minute delete deletes nothing", async () => {
    const { context, db, shelf, asset, finish, rows } = await setup();
    const assetId = await asset(shelf);
    const archiveId = await db.insert("assetArchive", { ownerUserId: "owner", assetId, deleteAt: Date.now() - 1 });
    await finish({ archiveId });
    await finish({ archiveId });
    expect(await db.get(assetId)).not.toBeNull();
    expect(await db.get(archiveId)).toMatchObject({ deleteAt: undefined });
    expect(await rows("assetDeletions")).toHaveLength(0);
    // Still in the tray, still restorable.
    await callAsOwner(restore)(context, { ownerUserId: "owner", assetId });
    expect(await db.get(archiveId)).toBeNull();
  });

  test("Delete for good removes only archived frames, and journals each", async () => {
    const { context, db, world, shelf, asset, rows } = await setup();
    const archived = await asset(shelf);
    const live = await asset(shelf);
    await callAsOwner(archive)(context, { ownerUserId: "owner", assetId: archived });
    const result = await callAsOwner(purge)(context, { ownerUserId: "owner", assetIds: [archived, live] });
    expect(result).toEqual({ deleted: 1, skipped: 1 });
    expect(await db.get(archived)).toBeNull();
    expect(await db.get(live)).not.toBeNull();
    expect(await rows("assetArchive")).toHaveLength(0);
    const journal = await rows("worldChanges");
    expect(journal).toHaveLength(1);
    expect(journal[0]).toMatchObject({ worldFolderId: world, op: "assets.delete", targetId: archived, actor: "owner", session: "archive-tray" });
    expect(await rows("assetDeletions")).toEqual([expect.objectContaining({ assetId: archived, via: "archive.purge" })]);
  });

  test("archive, restore and purge keep folder memberCount aligned with visible unarchived frames", async () => {
    const { context, db, shelf, asset, rows } = await setup();
    const first = await asset(shelf);
    const second = await asset(shelf);
    await db.patch(shelf, { memberCount: 2 });

    await callAsOwner(archive)(context, { ownerUserId: "owner", assetId: first });
    expect(await db.get(shelf)).toMatchObject({ memberCount: 1 });
    expect((await rows("assetFolders")).find((link) => link.assetId === first)).toMatchObject({
      excludedFromCount: true,
    });

    await callAsOwner(restore)(context, { ownerUserId: "owner", assetId: first });
    expect(await db.get(shelf)).toMatchObject({ memberCount: 2 });
    expect((await rows("assetFolders")).find((link) => link.assetId === first)?.excludedFromCount).toBeUndefined();

    await callAsOwner(archive)(context, { ownerUserId: "owner", assetId: second });
    expect(await db.get(shelf)).toMatchObject({ memberCount: 1 });
    await callAsOwner(purge)(context, { ownerUserId: "owner", assetIds: [second] });
    expect(await db.get(shelf)).toMatchObject({ memberCount: 1 });
  });

  test("another owner cannot archive, restore or purge an asset", async () => {
    const { context, db, shelf, asset } = await setup();
    const assetId = await asset(shelf);
    await expect(
      callAsOwner(archive)(context, { ownerUserId: "stranger", assetId }),
    ).rejects.toThrow("Asset not found");
    await callAsOwner(archive)(context, { ownerUserId: "owner", assetId });
    await expect(
      callAsOwner(restore)(context, { ownerUserId: "stranger", assetId }),
    ).rejects.toThrow("Asset not found");
    expect(await callAsOwner(purge)(context, { ownerUserId: "stranger", assetIds: [assetId] })).toEqual({ deleted: 0, skipped: 1 });
    expect(await db.get(assetId)).not.toBeNull();
  });
});

describe("every hard delete leaves a trace", () => {
  test("a world asset gets an assets.delete journal entry with actor, session, path and filing", async () => {
    const { context, world, shelf, asset, rows } = await setup();
    const assetId = await asset(shelf);
    await callAsOwner(internalDeleteAsset)(context, {
      id: assetId,
      via: "agent.delete_gallery_item",
      actor: "agent:night shift",
      session: "cleanup-7nov",
    });
    const [entry] = await rows("worldChanges");
    expect(entry).toMatchObject({
      worldFolderId: world,
      op: "assets.delete",
      targetType: "asset",
      targetId: assetId,
      actor: "agent:night shift",
      session: "cleanup-7nov",
    });
    expect(String(entry.summary)).toContain("cab-a-lantern-3.png");
    expect(String(entry.summary)).toContain("via agent.delete_gallery_item");
    expect(JSON.parse(String(entry.before))).toMatchObject({
      assetId,
      fileName: "cab-a-lantern-3.png",
      ingestKey: "overnight:cab-a-lantern-3",
      folderIds: [shelf],
      primaryFolderId: shelf,
      via: "agent.delete_gallery_item",
    });
    expect(await rows("assetDeletions")).toEqual([
      expect.objectContaining({ assetId, via: "agent.delete_gallery_item", actor: "agent:night shift", worldFolderIds: [world] }),
    ]);
  });

  test("an asset in no world is still recorded, with no journal entry to hang it on", async () => {
    const { context, loose, asset, rows } = await setup();
    const assetId = await asset(loose);
    await callAsOwner(internalDeleteAsset)(context, { id: assetId, via: "ui.inbox.duplicates", actor: "owner" });
    expect(await rows("worldChanges")).toHaveLength(0);
    expect(await rows("assetDeletions")).toEqual([
      expect.objectContaining({ assetId, via: "ui.inbox.duplicates", folderIds: [loose], worldFolderIds: [] }),
    ]);
  });

  test("a delete that names no path is still recorded, as unknown", async () => {
    const { context, shelf, asset, rows } = await setup();
    const assetId = await asset(shelf);
    await callAsOwner(internalDeleteAsset)(context, { id: assetId });
    expect(await rows("assetDeletions")).toEqual([expect.objectContaining({ assetId, via: "unknown", actor: "unknown" })]);
    expect(await rows("worldChanges")).toEqual([expect.objectContaining({ op: "assets.delete", targetId: assetId })]);
  });
});

describe("world page archive", () => {
  test("detaches the root and shelves once, preserving shared collections, dates and counts on restore", async () => {
    const { context, db, world, shelf, loose, asset, rows } = await setup();
    const assetId = await asset(shelf, { isPublic: true });
    const args = { ownerUserId: "owner", assetId };
    for (const folderId of [world, loose]) await db.insert("assetFolders", { ...args, folderId, createdAt: 2 });
    const at = await callAsOwner(archive)(context, { ...args, worldPage: true });
    expect(await callAsOwner(archive)(context, { ...args, worldPage: true })).toBe(at);
    expect((await rows("assetFolders")).map((link) => link.folderId)).toEqual([loose]);
    expect(await db.get(assetId)).toMatchObject({ folderId: loose });
    expect(await db.get(world)).toMatchObject({ memberCount: 0 });
    await callAsOwner(restore)(context, args);
    expect(await db.get(assetId)).toMatchObject({ folderId: shelf });
    expect(await db.get(world)).toMatchObject({ memberCount: 1, publicMemberCount: 1 });
    expect(await db.get(shelf)).toMatchObject({ memberCount: 1, publicMemberCount: 1 });
    expect(Object.fromEntries((await rows("assetFolders")).map((l) => [l.folderId, l.createdAt]))).toEqual({ [loose]: 2, [shelf]: 1, [world]: 2 });
  });

  test("does not restore a deleted shelf or refile a frame moved to a different world", async () => {
    const { context, db, world, shelf, asset, rows } = await setup();
    const assetId = await asset(world);
    const args = { ownerUserId: "owner", assetId };
    await db.insert("assetFolders", { ...args, folderId: shelf, createdAt: 3 });
    await callAsOwner(archive)(context, { ...args, worldPage: true });
    await db.delete(shelf);
    const other = await db.insert("folders", { ownerUserId: "owner", worldKey: "other", name: "Other" });
    await db.insert("assetFolders", { ...args, folderId: other, createdAt: 4 });
    await callAsOwner(restore)(context, args);
    expect((await rows("assetFolders")).map((link) => link.folderId)).toEqual([other]);
  });
});

test("portfolio drops and restores use the world archive, ordinary visibility changes do not", async () => {
  const { context, db, world, asset, rows } = await setup();
  const ids = [await asset(world), await asset(world)];
  const secret = process.env.CURATION_ADMIN_SECRET;
  const actors = process.env.CURATION_ADMIN_USER_IDS;
  try {
    process.env.CURATION_ADMIN_SECRET = "mock-secret";
    process.env.CURATION_ADMIN_USER_IDS = "owner";
    const curate = (isPublic: boolean, worldArchive = false) => callAsOwner(bulkSetAssetCuration)(context, {
      assetIds: ids, actorUserId: "owner", isPublic, adminSecret: "mock-secret", worldArchive,
    });
    await curate(false);
    expect(await rows("assetFolders")).toHaveLength(2);
    expect(await rows("assetArchive")).toHaveLength(0);
    await callAsOwner(archive)(context, { ownerUserId: "owner", assetId: ids[1] });
    await curate(false, true);
    await curate(false, true);
    expect(await rows("assetFolders")).toHaveLength(0);
    expect(await rows("assetArchive")).toHaveLength(2);
    expect(await db.get(world)).toMatchObject({ memberCount: 0 });
    await curate(true, true);
    expect(await rows("assetFolders")).toHaveLength(2);
    expect((await rows("assetArchive")).map((a) => a.assetId)).toEqual([ids[1]]);
    // ids[1] is still archived in the owner's gallery, so owner memberCount
    // counts only the visible frame while publicMemberCount reflects both.
    expect(await db.get(world)).toMatchObject({ memberCount: 1, publicMemberCount: 2 });
    await callAsOwner(restore)(context, { ownerUserId: "owner", assetId: ids[1] });
    expect(await db.get(world)).toMatchObject({ memberCount: 2, publicMemberCount: 2 });
  } finally {
    if (secret === undefined) delete process.env.CURATION_ADMIN_SECRET;
    else process.env.CURATION_ADMIN_SECRET = secret;
    if (actors === undefined) delete process.env.CURATION_ADMIN_USER_IDS;
    else process.env.CURATION_ADMIN_USER_IDS = actors;
  }
});
