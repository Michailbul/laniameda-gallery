import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { get, update } from "../convex/worldSoundtracks";
import { getWorldPage } from "../convex/worldPage";
import { createMockConvexMutationCtx } from "./helpers/mock-convex-context";
import { callAsOwner } from "./helpers/call-as-owner";
import { SOUNDTRACK_LIMIT } from "../lib/world-soundtrack";

const ownerUserId = "music-owner";
const slug = "test-world";
const owner = { ownerUserId, worldKey: slug, name: "Test", slug, showcased: true };
const previous = process.env.SHOWCASE_OWNER_USER_ID;
describe("world soundtracks", () => {
  let harness: ReturnType<typeof createMockConvexMutationCtx>;
  let folderId: string;
  beforeEach(async () => {
    process.env.SHOWCASE_OWNER_USER_ID = ownerUserId;
    harness = createMockConvexMutationCtx();
    folderId = await harness.db.insert("folders", owner);
  });
  afterEach(() => {
    if (previous === undefined) delete process.env.SHOWCASE_OWNER_USER_ID;
    else process.env.SHOWCASE_OWNER_USER_ID = previous;
  });
  const session = () => ({
    ...harness.ctx,
    db: Object.assign(harness.db, { system: { get: (id: string) => harness.db.get(id) } }),
    auth: { getUserIdentity: async () => ({ subject: ownerUserId, via: "session" }) },
  });
  const upload = async (overrides = {}) => ({
    type: "upload", name: "Song.mp3", sha256: "hash",
    storageId: await harness.db.insert("_storage", {
      contentType: "audio/mpeg", size: 8192, sha256: "hash", ...overrides,
    }),
  });
  const change = (change: object, expected: string | null = null, id = folderId) =>
    callAsOwner(update)(session(), { ownerUserId, folderId: id, expected, change });
  const read = () => callAsOwner(get)(session(), { ownerUserId, folderId });
  const pitch = () => callAsOwner(getWorldPage)(harness.ctx, { slug });
  const share = { type: "share", shared: true };
  const remove = { type: "remove" };

  test("private by default, explicit sharing, private replacement, safe retries and cleanup", async () => {
    expect(await read()).toBeNull();
    const first = await upload();
    await change(first);
    const track = await read();
    expect(track?.name).toBe("Song.mp3");
    expect((await pitch())?.soundtrackUrl).toBeUndefined();
    await change(share, first.storageId);
    await change(first);
    expect((await pitch())?.soundtrackUrl).toBe(track?.url);
    expect(JSON.stringify(await pitch())).not.toContain("Song.mp3");
    await change({ type: "share", shared: false }, first.storageId);
    expect((await pitch())?.soundtrackUrl).toBeUndefined();
    await change(share, first.storageId);
    const next = await upload();
    await change(next, first.storageId);
    expect(await harness.db.get(first.storageId)).toBeNull();
    expect((await pitch())?.soundtrackUrl).toBeUndefined();
    await expect(change(share, first.storageId)).rejects.toThrow("changed");
    await expect(change(remove, first.storageId)).rejects.toThrow("changed");
    expect((await read())?.storageId).toBe(next.storageId);
    await change(remove, next.storageId);
    await change(remove, next.storageId);
    expect(await read()).toBeNull();
    expect(await harness.db.get(next.storageId)).toBeNull();
  });

  test("invalid uploads leave the previous file and sharing choice intact", async () => {
    const first = await upload();
    await change(first);
    await change(share, first.storageId);
    for (const invalid of [{ size: 0 }, { size: SOUNDTRACK_LIMIT + 1 }, { contentType: "image/png" },
      { sha256: "different" }, { _creationTime: 0 }]) {
      await expect(change(await upload(invalid), first.storageId)).rejects.toThrow();
    }
    expect((await read())?.shared).toBe(true);
    expect(await harness.db.get(first.storageId)).not.toBeNull();
  });

  test("requires owner session, isolates roots and rejects cross-world file reuse", async () => {
    const first = await upload();
    const args = { ownerUserId, folderId, expected: null, change: first };
    await expect(callAsOwner(update)(harness.ctx, args)).rejects.toThrow("signed in");
    await expect(callAsOwner(get)(session(), { ownerUserId: "other", folderId })).rejects.toThrow();
    for (const extra of [{ parentFolderId: folderId }, { kind: "storybook" }, { ownerUserId: "other" }]) {
      const bad = await harness.db.insert("folders", { ...owner, ...extra });
      await expect(change(first, null, bad)).rejects.toThrow("World not found");
    }
    await change(first);
    const other = await harness.db.insert("folders", { ...owner, slug: undefined, showcased: false });
    await expect(change(first, null, other)).rejects.toThrow("separate copy");
    const second = await upload();
    await change(second, null, other);
    await expect(change(share, second.storageId, other)).rejects.toThrow("no public pitch");
    expect((await read())?.storageId).toBe(first.storageId);
  });
});
