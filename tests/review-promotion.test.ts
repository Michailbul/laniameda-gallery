import { expect, test } from "bun:test";
import * as review from "../convex/review";
import { reviewOrganizeSchema, reviewPromoteSchema, reviewRoundSchema } from "../lib/review-contract";
import { createMockConvexMutationCtx } from "./helpers/mock-convex-context";

const slug = "sample";
const ownerUserId = "test-actor";
async function fixture() {
  const { ctx, db } = createMockConvexMutationCtx();
  const projectId = await db.insert("reviewProjects", {
    slug, title: "Test", ownerUserId, styles: [], ownerEmails: [],
    reviewers: [{ email: "producer@example.test", role: "director", addedAt: 1 }],
  });
  const folderId = await db.insert("reviewFolders", {
    ownerUserId, projectId, name: "Hill", slug: "hill", section: "locations", order: 0,
  });
  const asset = (key: string) => db.insert("assets", {
    ownerUserId, kind: "image", tagIds: [], width: 800, height: 600, isPublic: false,
    r2Key: key + ".png", thumbR2Key: key + ".webp", createdAt: 1,
  });
  const [picked, privateId, dropped] = await Promise.all([asset("pick"), asset("private"), asset("drop")]);
  const as = (subject: string) => async <T extends { _handler: (...args: never[]) => unknown }>(
    fn: T, args: Record<string, unknown> = {},
  ) => {
    const auth = { getUserIdentity: async () => ({ subject }) };
    return await fn._handler({ ...ctx, auth } as never, { slug, ...args } as never) as Awaited<ReturnType<T["_handler"]>>;
  };
  const owner = as(ownerUserId);
  const producer = as("reviewer:producer@example.test");
  const { draftVersionId: draftId } = await owner(review.promote, { folderId, assetIds: [picked, privateId, dropped] });
  return { owner, producer, db, projectId, folderId, draftId, picked, privateId, dropped, asset };
}

test("a producer round contains only promoted frames and the next draft keeps all takes privately", async () => {
  const { owner, producer, db, projectId, draftId, picked, privateId, dropped } = await fixture();
  const second = await db.insert("reviewFolders", {
    projectId, ownerUserId, name: "Other", slug: "other", section: "locations", order: 1,
  });
  await owner(review.promote, { folderId: second, assetIds: [dropped] });
  const rows = await db.query("reviewItems").collect();
  const legacy = rows.find((row) => row.assetId === privateId)!;
  await db.patch(legacy._id, { held: undefined });
  const styleId = await db.insert("worldStyles", { name: "Study", coverAssetIds: [privateId] });
  await db.patch(projectId, { styles: [{ styleId }] });
  await db.patch(rows.find((row) => row.assetId === picked)!._id, { previousAssetIds: [privateId], styleId });
  await expect(owner(review.publishDraft)).rejects.toThrow("Promote");
  await expect(producer(review.setApproved, { draftId, assetIds: [privateId], approved: true })).rejects.toThrow("art director");
  await owner(review.setApproved, { draftId, assetIds: [picked, dropped], approved: true });
  await owner(review.setArchived, { draftId, assetIds: [dropped], archived: true });
  await expect(owner(review.setApproved, { draftId, assetIds: [dropped], approved: true })).rejects.toThrow("Restore");
  expect(await db.query("assetArchive").collect()).toHaveLength(0);
  expect(await producer(review.page, { draft: true })).toMatchObject({ items: [], versions: [] });
  expect(await owner(review.publishDraft, { draftId })).toMatchObject({ items: 1, held: 1, discarded: 2 });
  const sent = await producer(review.page, { draft: true });
  expect(sent).toMatchObject({ items: [{ assetId: picked }], folders: [{ slug: "hill" }] });
  expect(JSON.stringify(sent)).not.toContain(privateId);
  expect(JSON.stringify(sent)).not.toContain("private.webp");
  expect(await producer(review.downloadList, { assetIds: [privateId, dropped, picked] })).toMatchObject([{ assetId: picked }]);
  const next = await owner(review.page, { draft: true });
  if (!next || "denied" in next) throw new Error("Missing draft");
  expect(next.items).toHaveLength(4);
  expect(next.items.every((i) => i.held)).toBe(true);
  expect(next.items.filter((i) => i.archived)).toHaveLength(2);
  expect(next.items.find((i) => i.assetId === picked)?.previous?.[0]?.assetId).toBe(privateId);
  expect(next.versions.find((v) => v.isDraft)).toMatchObject({ sending: 0, discarded: 1, held: 2 });
  await expect(owner(review.setApproved, { draftId, assetIds: [picked], approved: true })).rejects.toThrow("changed");
  await owner(review.setArchived, { draftId: next.versionId, assetIds: [dropped], archived: false });
  await expect(owner(review.publishDraft)).rejects.toThrow("Promote");
  await owner(review.setApproved, { draftId: next.versionId, assetIds: [dropped], approved: true });
  await owner(review.setArchived, { draftId: next.versionId, assetIds: [picked], archived: true });
  expect(await producer(review.page)).toMatchObject({ items: [{ assetId: picked }] });
  expect(await owner(review.publishDraft)).toMatchObject({ items: 1 });
  expect(await producer(review.page)).toMatchObject({ items: [{ assetId: dropped }, { assetId: dropped }] });
  expect(await producer(review.page, { versionId: draftId })).toMatchObject({ items: [{ assetId: picked }] });
});

test("replacements and revoked picks stay private, including when updating the current round", async () => {
  const { owner, producer, db, draftId, picked, privateId, asset } = await fixture();
  await owner(review.setApproved, { draftId, assetIds: [picked], approved: true });
  const itemId = (await db.query("reviewItems").collect()).find((row) => row.assetId === picked)!._id;
  const replacement = await asset("take");
  await owner(review.replaceItemAsset, { itemId, assetId: replacement });
  await expect(owner(review.publishDraft)).rejects.toThrow("Promote");
  await owner(review.setApproved, { draftId, assetIds: [replacement, privateId], approved: true });
  await owner(review.setApproved, { draftId, assetIds: [privateId], approved: false });
  await owner(review.publishDraft);
  const next = await owner(review.page, { draft: true });
  if (!next || "denied" in next) throw new Error("Missing draft");
  await owner(review.setApproved, { draftId: next.versionId, assetIds: [privateId], approved: true });
  await owner(review.publishDraft, { intoCurrent: true });
  expect(await producer(review.page)).toMatchObject({ versionId: draftId, items: [{ assetId: privateId }] });
  const draft = await owner(review.page, { draft: true });
  if (!draft || "denied" in draft) throw new Error("Missing draft");
  expect(draft.items).toHaveLength(3);
  expect(draft.items.every((item) => item.held)).toBe(true);
});

test("automation cannot approve while adding, moving or sending", () => {
  expect(reviewPromoteSchema.safeParse({ project: slug, frames: ["asset:test"], held: false }).success).toBe(false);
  expect(reviewOrganizeSchema.safeParse({ op: "move", project: slug, items: ["asset:test"], held: false }).success).toBe(false);
  expect(reviewRoundSchema.safeParse({ op: "publish", project: slug, confirmed: true, includeWaiting: true }).success).toBe(false);
});

test("private notes and frames stay out of producer feedback, direct threads and notifications", async () => {
  const { owner, producer, draftId, picked, privateId } = await fixture();
  await owner(review.addComment, { assetIds: [privateId], body: "Private note" });
  await owner(review.setApproved, { draftId, assetIds: [picked], approved: true });
  await owner(review.publishDraft);
  expect(await producer(review.feedback)).toMatchObject({ comments: [] });
  expect(await producer(review.comments, { assetId: privateId })).toEqual([]);
  expect(JSON.stringify(await producer(review.notifications))).not.toContain("Private note");
  await expect(producer(review.addComment, { assetIds: [privateId], body: "Hidden" })).rejects.toThrow("not in this review");
  await expect(producer(review.setVerdict, { assetIds: [privateId], verdict: "like" })).rejects.toThrow("not in this review");
  await producer(review.addComment, { assetIds: [picked], body: "Looks good" });
  expect(await producer(review.comments, { assetId: picked })).toMatchObject([{ body: "Looks good" }]);
  expect(await owner(review.comments, { assetId: privateId })).toMatchObject([{ body: "Private note" }]);
});

test("the project archive cannot restore a global Gallery archive or publish it", async () => {
  const { db, owner, draftId, picked } = await fixture();
  await owner(review.setApproved, { draftId, assetIds: [picked], approved: true });
  await db.insert("assetArchive", { ownerUserId, assetId: picked, archivedAt: 1 });
  const draft = await owner(review.page, { draft: true });
  if (!draft || "denied" in draft) throw new Error("Missing draft");
  expect(draft.items.find((item) => item.assetId === picked)).toMatchObject({ archived: true, galleryArchived: true });
  await expect(owner(review.setArchived, { draftId, assetIds: [picked], archived: false })).rejects.toThrow("Gallery archive");
  await expect(owner(review.publishDraft)).rejects.toThrow("Promote");
  expect(await db.query("assetArchive").collect()).toHaveLength(1);
});

test("open tabs without a draft ID can promote, revoke, drop and restore in the active draft", async () => {
  // The runtime validator runs before the handler, which our mock calls directly.
  for (const fn of [review.setApproved, review.setArchived]) {
    expect(JSON.parse(fn.exportArgs()).value.draftId.optional).toBe(true);
  }
  const { owner, producer, picked, db, projectId, draftId } = await fixture();
  const assetIds = [picked];
  await expect(producer(review.setApproved, { assetIds, approved: true })).rejects.toThrow("art director");
  await expect(producer(review.setArchived, { assetIds, archived: true })).rejects.toThrow("art director");
  expect(await owner(review.setApproved, { assetIds, approved: true })).toMatchObject({ changed: 1 });
  expect(await owner(review.setApproved, { assetIds, approved: false })).toMatchObject({ changed: 1 });
  await owner(review.setApproved, { assetIds, approved: true });
  expect(await owner(review.setArchived, { assetIds, archived: true })).toEqual({ changed: 1 });
  await expect(owner(review.publishDraft)).rejects.toThrow("Promote");
  expect(await owner(review.setArchived, { assetIds, archived: false })).toEqual({ changed: 1 });
  await expect(owner(review.publishDraft)).rejects.toThrow("Promote");
  await owner(review.setApproved, { assetIds, approved: true });
  await owner(review.publishDraft);
  await expect(owner(review.setArchived, { draftId, assetIds, archived: true })).rejects.toThrow("changed");
  await owner(review.setArchived, { assetIds, archived: true });
  expect(await producer(review.page)).toMatchObject({ items: [{ assetId: picked }] });
  await db.patch(projectId, { draftVersionId: undefined });
  await expect(owner(review.setApproved, { assetIds, approved: true })).rejects.toThrow("next round");
  await db.patch(projectId, { draftVersionId: draftId });
  await expect(owner(review.setArchived, { assetIds, archived: true })).rejects.toThrow("next round");
});
