import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  fileWorldAssets, getWorldContext, getWorldDirection, listWorldChanges, listWorlds, markWorld, moveToWorld, readWorldDoc, saveWorldShelf,
  undoWorldChanges, worldDocHistory, writeWorldDoc,
} from "../convex/worlds";
import { worldOf } from "../convex/writerBrief";
import { addMoodboardItems, createMoodboard, deleteMoodboard, updateMoodboard } from "../convex/moodboards";
import { listProfiles, saveProfile } from "../convex/mjProfiles";
import { saveStory } from "../convex/stories";
import { setAssetFolders } from "../convex/assets";
import { updateFolder } from "../convex/folders";
import { canonicalFolderName } from "../convex/folderHelpers";
import { countLearningEntries, normalizeWorldDocPath, worldDocCapError } from "../lib/world-docs";
import { createMockConvexMutationCtx } from "./helpers/mock-convex-context";
import { callAsOwner } from "./helpers/call-as-owner";

const realNow = Date.now;
let clock = 1_800_000_000_000;
beforeEach(() => { Date.now = () => (clock += 1000); });
afterEach(() => { Date.now = realNow; });

const owner = "owner";
const indexOrder = {
  "worldChanges.by_owner_world_createdAt": ["ownerUserId", "worldFolderId", "createdAt"],
  "worldChanges.by_owner_session_createdAt": ["ownerUserId", "session", "createdAt"],
  "worldChanges.by_owner_target_createdAt": ["ownerUserId", "targetId", "createdAt"],
  "moodboardItems.by_moodboard_position": ["moodboardId", "position"],
};

const setup = async () => {
  const { db, ctx } = createMockConvexMutationCtx({ indexOrder });
  const dear = await db.insert("folders", { ownerUserId: owner, name: "DEAR ANNETE", normalizedName: "dear annete", memberCount: 0 });
  const daddy = await db.insert("folders", { ownerUserId: owner, name: "DADDY ISSUES", normalizedName: "daddy issues", memberCount: 0 });
  const art = await db.insert("folders", { ownerUserId: owner, name: "ART", normalizedName: "art", memberCount: 0 });
  const film = await db.insert("folders", { ownerUserId: owner, name: "Film · Live Action", parentFolderId: dear, group: "Styles", memberCount: 0 });
  const places = await db.insert("folders", { ownerUserId: owner, name: "Canals", parentFolderId: dear, group: "Places", memberCount: 0 });
  const daddyCast = await db.insert("folders", { ownerUserId: owner, name: "Cast", parentFolderId: daddy, memberCount: 0 });
  await callAsOwner(markWorld)(ctx, { ownerUserId: owner, folderId: dear, worldKey: "dear-annete" });
  await callAsOwner(markWorld)(ctx, { ownerUserId: owner, folderId: daddy, worldKey: "daddy-issues" });
  const asset = async (...folderIds: string[]) => {
    const id = await db.insert("assets", { ownerUserId: owner, kind: "image", tagIds: [], createdAt: Date.now(), folderId: folderIds[0] });
    for (const folderId of folderIds) await db.insert("assetFolders", { ownerUserId: owner, assetId: id, folderId, createdAt: Date.now() });
    return id;
  };
  return { db, ctx, dear, daddy, art, film, places, daddyCast, asset };
};

const links = async (db: Awaited<ReturnType<typeof setup>>["db"], assetId: string) =>
  (await db.query("assetFolders").withIndex("by_asset", (q) => q.eq("assetId", assetId)).collect()).map((row) => row.folderId).sort();

describe("world doc rules", () => {
  test("paths normalize to WORLD.md, LEARNINGS.md or docs/<kebab>.md", () => {
    expect(normalizeWorldDocPath("world.md")).toBe("WORLD.md");
    expect(normalizeWorldDocPath("learnings.MD")).toBe("LEARNINGS.md");
    expect(normalizeWorldDocPath("Midjourney")).toBe("docs/midjourney.md");
    expect(normalizeWorldDocPath("docs/tags.md")).toBe("docs/tags.md");
    expect(normalizeWorldDocPath("../secrets")).toBeNull();
    expect(normalizeWorldDocPath("docs/a/b.md")).toBeNull();
  });

  test("caps refuse an overgrown WORLD.md, LEARNINGS.md or ninth doc", () => {
    expect(worldDocCapError("WORLD.md", "x".repeat(8_001), 0)).toContain("8000");
    expect(worldDocCapError("WORLD.md", "x".repeat(8_000), 0)).toBeNull();
    const learnings = Array.from({ length: 41 }, (_, i) => `- L-${i} · learned`).join("\n");
    expect(countLearningEntries(learnings)).toBe(41);
    expect(worldDocCapError("LEARNINGS.md", learnings, 0)).toContain("Promote");
    expect(worldDocCapError("docs/tags.md", "ok", 8)).toContain("at most 8");
  });
});

describe("worlds", () => {
  test("direction separates an owner comment from a ready frame, a confirmed keep and a specific pick", async () => {
    const { ctx, db, asset, film, dear } = await setup();
    const ready = await asset(film);
    const kept = await asset(dear);
    const picked = await asset(film);
    const note = await asset(film);
    await db.patch(ready, { superLikedAt: Date.now() });
    await db.insert("swipeDestinations", { ownerUserId: owner, key: "film-portfolio", galleryWorldKey: "dear-annete" });
    await db.insert("swipeDecisions", { ownerUserId: owner, assetId: kept, verb: "keep", from: "film-portfolio", at: Date.now() });
    await db.insert("assetComments", { ownerUserId: owner, assetId: note, author: "owner", body: "Lighting only. Lose the hat.", createdAt: Date.now(), updatedAt: Date.now() });
    const stackId = await db.insert("inboxStacks", { ownerUserId: owner, worldFolderId: dear, status: "closed", createdAt: Date.now() });
    const cardId = await db.insert("inboxCards", { ownerUserId: owner, worldFolderId: dear, stackId, assetIds: [picked, ready], question: "Which sky?" });
    const answer = await db.insert("inboxDecisions", { ownerUserId: owner, stackId, cardId, pickedAssetId: picked, choice: "winner", decidedAt: Date.now() });
    const read = () => callAsOwner(getWorldDirection)(ctx, { ownerUserId: owner, world: "dear-annete" });
    const result = await read();
    expect(result.frames).toMatchObject([
      { assetId: picked, signals: [{ kind: "picked", question: "Which sky?", stackId }] },
      { assetId: note, signals: [{ kind: "comment", text: "Lighting only. Lose the hat." }] },
      { assetId: kept, signals: [{ kind: "kept" }] },
      { assetId: ready, signals: [{ kind: "ready" }] },
    ]);
    await db.patch(answer, { choice: undefined });
    await db.patch(ready, { superLikedAt: undefined });
    expect((await read()).frames.map((row) => row.assetId)).toEqual([note, kept]);
  });

  test("direction excludes archived, hidden, mixed-world, foreign, undone, deferred and inferred signals", async () => {
    const { ctx, db, asset, film, daddy } = await setup();
    const archived = await asset(film);
    const hidden = await asset(film);
    const foreign = await asset(film);
    const agent = await asset(film);
    const later = await asset(film);
    const moved = await asset(film);
    const undone = await asset(film);
    await db.insert("assetArchive", { ownerUserId: owner, assetId: archived, archivedAt: Date.now() });
    await db.patch(hidden, { worldPageHidden: true });
    await db.patch(foreign, { ownerUserId: "another" });
    for (const id of [archived, hidden, foreign, await asset(film, daddy), await asset(daddy)]) {
      await db.patch(id, { superLikedAt: Date.now() });
    }
    await db.patch(agent, { starredAt: Date.now(), isPublic: true, isFeatured: true });
    for (const [author, source] of [["agent", undefined], ["owner", "inspiration"]]) {
      await db.insert("assetComments", { ownerUserId: owner, assetId: agent, author, source, body: "Do this", createdAt: Date.now(), updatedAt: Date.now() });
    }
    for (const [id, verb] of [[later, "keep"], [later, "later"], [moved, "keep"], [undone, "keep"], [foreign, "keep"]]) {
      await db.insert("swipeDecisions", { ownerUserId: owner, assetId: id, verb, from: id === moved ? "daddy-issues" : undefined, at: Date.now(), undoneAt: id === undone ? Date.now() : undefined });
    }
    const result = await callAsOwner(getWorldDirection)(ctx, { ownerUserId: owner, world: "dear-annete" });
    expect(result.frames).toEqual([]);
    await expect(callAsOwner(getWorldDirection)({ ...ctx, auth: { getUserIdentity: async () => ({ subject: "another" }) } }, {
      ownerUserId: owner, world: "dear-annete",
    })).rejects.toThrow();
  });

  test("the writer leaves a shared recipe unnamed and trusts a unique, live saved frame in the requested world", async () => {
    const { ctx, db, asset, dear, film, daddy } = await setup();
    const command = "Square at dusk --profile abcdef --sref 123456::2";
    const view = (frame?: string, world = "dear-annete") => callAsOwner(worldOf)(ctx, { ownerUserId: owner, command, world, frame });
    const recipe = { parameters: command, moodboardIds: [], profileIds: [] };
    const style = { ownerUserId: owner, worldFolderId: dear, status: "draft", lowers: [], raises: [], recipes: [recipe, recipe] };
    await db.insert("worldStyles", { ...style, name: "One", shelfFolderId: film });
    expect((await view()).style).toBe("One");
    await db.insert("worldStyles", { ...style, name: "Two" });
    expect((await view()).style).toBeUndefined();
    const id = await asset(film);
    const frame = "mj-948eeca6-2a7b-4bfe-bdb2-a026ddb47879-2.png";
    await db.patch(id, { fileName: frame });
    expect((await view(frame)).style).toBe("One");
    expect((await view(frame, "daddy-issues")).style).toBeUndefined();
    await db.insert("assetArchive", { ownerUserId: owner, assetId: id, archivedAt: Date.now() });
    expect((await view(frame)).style).toBeUndefined();
    await db.insert("worldStyles", { ...style, worldFolderId: daddy, name: "Another world" });
    const tie = await callAsOwner(worldOf)(ctx, { ownerUserId: owner, command, world: "auto", fallbackWorld: "daddy-issues" });
    expect(tie.world).toBeNull();
    expect(tie.tie.sort()).toEqual(["DADDY ISSUES", "DEAR ANNETE"]);
  });

  test("lists marked roots only and resolves a world by key, name or id", async () => {
    const { ctx, dear } = await setup();
    const worlds = await callAsOwner(listWorlds)(ctx, { ownerUserId: owner });
    expect(worlds.map((world) => world.key)).toEqual(["daddy-issues", "dear-annete"]);
    for (const ref of ["dear-annete", "DEAR ANNETE", dear]) {
      const context = await callAsOwner(getWorldContext)(ctx, { ownerUserId: owner, world: ref });
      expect(context.world.id).toBe(dear);
    }
    await expect(callAsOwner(getWorldContext)(ctx, { ownerUserId: owner, world: "ART" })).rejects.toThrow("Unknown world");
  });

  test("a world doc is versioned, capped, journaled and undone", async () => {
    const { ctx } = await setup();
    const first = await callAsOwner(writeWorldDoc)(ctx, { ownerUserId: owner, world: "dear-annete", path: "world.md", body: "# DEAR ANNETE\n\nv1", actor: "agent:test", session: "s1" });
    expect(first).toMatchObject({ path: "WORLD.md", revision: 1, changed: true });
    await expect(callAsOwner(writeWorldDoc)(ctx, { ownerUserId: owner, world: "dear-annete", path: "WORLD.md", body: "v2", expectedRevision: 0 })).rejects.toThrow("changed");
    await callAsOwner(writeWorldDoc)(ctx, { ownerUserId: owner, world: "dear-annete", path: "WORLD.md", body: "# DEAR ANNETE\n\nv2", expectedRevision: 1, session: "s1" });
    await expect(callAsOwner(writeWorldDoc)(ctx, { ownerUserId: owner, world: "dear-annete", path: "WORLD.md", body: "v3" })).rejects.toThrow("expectedRevision");
    await expect(callAsOwner(writeWorldDoc)(ctx, { ownerUserId: owner, world: "dear-annete", path: "WORLD.md", body: "x".repeat(9_000), expectedRevision: 2 })).rejects.toThrow("capped");

    const history = await callAsOwner(worldDocHistory)(ctx, { ownerUserId: owner, world: "dear-annete", path: "WORLD.md" });
    expect(history.map((entry) => entry.revision)).toEqual([2, 1]);

    // A dry run reports through a rolled-back error (the mock has no rollback,
    // so it is checked on a copy of the state further down).
    await callAsOwner(undoWorldChanges)(ctx, { ownerUserId: owner, changeId: history[0].changeId });
    const restored = await callAsOwner(readWorldDoc)(ctx, { ownerUserId: owner, world: "dear-annete", path: "WORLD.md" });
    expect(restored?.body).toContain("v1");
    expect(restored?.revision).toBe(3);
    // The undo is journaled and itself undoable.
    const undoEntry = (await callAsOwner(listWorldChanges)(ctx, { ownerUserId: owner, world: "dear-annete" })).changes[0];
    expect(undoEntry.revertOf).toBe(history[0].changeId);
    await callAsOwner(undoWorldChanges)(ctx, { ownerUserId: owner, changeId: undoEntry.id });
    expect((await callAsOwner(readWorldDoc)(ctx, { ownerUserId: owner, world: "dear-annete", path: "WORLD.md" }))?.body).toContain("v2");
  });

  test("a session that edited one doc twice unwinds both edits", async () => {
    const { ctx } = await setup();
    await callAsOwner(writeWorldDoc)(ctx, { ownerUserId: owner, world: "dear-annete", path: "LEARNINGS.md", body: "- L-001 · a", session: "s2" });
    await callAsOwner(writeWorldDoc)(ctx, { ownerUserId: owner, world: "dear-annete", path: "LEARNINGS.md", body: "- L-001 · a\n- L-002 · b", expectedRevision: 1, session: "s2" });
    await callAsOwner(writeWorldDoc)(ctx, { ownerUserId: owner, world: "dear-annete", path: "docs/tags.md", body: "tags", session: "s2" });
    const result = await callAsOwner(undoWorldChanges)(ctx, { ownerUserId: owner, undoSession: "s2" });
    expect(result.undone).toHaveLength(3);
    expect(await callAsOwner(readWorldDoc)(ctx, { ownerUserId: owner, world: "dear-annete", path: "LEARNINGS.md" })).toBeNull();
  });

  test("a blocked session undo changes nothing and reports why", async () => {
    const { ctx } = await setup();
    await callAsOwner(writeWorldDoc)(ctx, { ownerUserId: owner, world: "dear-annete", path: "LEARNINGS.md", body: "- L-001 · a", session: "s3" });
    // Michael edits the learnings outside the session.
    await callAsOwner(writeWorldDoc)(ctx, { ownerUserId: owner, world: "dear-annete", path: "LEARNINGS.md", body: "- L-001 · a\n- L-002 · b", expectedRevision: 1 });
    const error = await callAsOwner(undoWorldChanges)(ctx, { ownerUserId: owner, undoSession: "s3" }).catch((caught: { data: unknown }) => caught);
    expect((error as { data: { kind: string; blocked: { reason: string }[] } }).data).toMatchObject({ kind: "world-undo-report", blocked: [{ reason: expect.stringContaining("changed since") }] });
  });

  test("an asset can never join a second world; move takes it out of the first", async () => {
    const { ctx, db, art, film, daddyCast, asset } = await setup();
    const piece = await asset(daddyCast, art);
    await expect(callAsOwner(fileWorldAssets)(ctx, { ownerUserId: owner, world: "dear-annete", assetIds: [piece], addTo: ["Film · Live Action"] }))
      .rejects.toThrow("two worlds");
    // The same guard covers the ordinary collection editor. (The mock has no
    // transaction rollback, so this uses its own asset.)
    const other = await asset(daddyCast);
    await expect(callAsOwner(setAssetFolders)(ctx, { ownerUserId: owner, assetId: other, folderIds: [daddyCast, film] })).rejects.toThrow("two worlds");
    // A plain move from one world to the other is allowed there, and journaled.
    await callAsOwner(setAssetFolders)(ctx, { ownerUserId: owner, assetId: other, folderIds: [film] });
    expect(await links(db, other)).toEqual([film]);
    const gallery = (await callAsOwner(listWorldChanges)(ctx, { ownerUserId: owner, world: "dear-annete" })).changes[0];
    expect(gallery).toMatchObject({ op: "assets.file", actor: "gallery" });
    expect(gallery.session).toMatch(/^auto:gallery:/);

    const moved = await callAsOwner(fileWorldAssets)(ctx, { ownerUserId: owner, world: "dear-annete", assetIds: [piece], addTo: ["Film · Live Action"], move: true, session: "move" });
    expect(moved.changed).toBe(1);
    expect(await links(db, piece)).toEqual([art, film].sort());

    await callAsOwner(undoWorldChanges)(ctx, { ownerUserId: owner, undoSession: "move" });
    expect(await links(db, piece)).toEqual([art, daddyCast].sort());
  });

  test("filing adds and removes shelves and tags in one change", async () => {
    const { ctx, db, dear, places, asset } = await setup();
    const piece = await asset(dear);
    const result = await callAsOwner(fileWorldAssets)(ctx, {
      ownerUserId: owner, world: "dear-annete", assetIds: [piece], addTo: ["Canals"], removeFrom: ["root"], addTags: ["canal", "night"], removeTags: ["never-existed"], createTags: true,
    });
    expect(result.results[0]).toMatchObject({ folders: ["Canals"], tags: 2, changed: true });
    expect(await links(db, piece)).toEqual([places]);
    // Removing an unknown tag never creates it.
    expect((await db.query("tags").collect()).map((tag) => tag.name).sort()).toEqual(["canal", "night"]);
    await callAsOwner(undoWorldChanges)(ctx, { ownerUserId: owner, changeId: result.changeId });
    expect(await links(db, piece)).toEqual([dear]);
    expect((await db.get(piece))?.tagIds).toEqual([]);
  });

  test("world_file files an asset into a storybook and keeps its shelf", async () => {
    const { ctx, db, dear, places, asset } = await setup();
    const book = (await callAsOwner(saveWorldShelf)(ctx, { ownerUserId: owner, world: "dear-annete", name: "Apocalypse Teaser", kind: "storybook" })).shelfId;
    const piece = await asset(places);
    await callAsOwner(fileWorldAssets)(ctx, { ownerUserId: owner, world: "dear-annete", assetIds: [piece], addTo: ["Apocalypse Teaser"] });
    expect(await links(db, piece)).toEqual([places, book].sort());
    void dear;
  });

  test("storybooks are children of their world; a stray root storybook is brought in and can go back", async () => {
    const { ctx, db, dear } = await setup();
    const created = await callAsOwner(saveWorldShelf)(ctx, { ownerUserId: owner, world: "dear-annete", name: "Ten to Closing", kind: "storybook" });
    const book = await db.get(created.shelfId);
    expect(book).toMatchObject({ kind: "storybook", parentFolderId: dear, group: "Storybooks" });

    const stray = await db.insert("folders", { ownerUserId: owner, name: "DEAR ANNETE · Lens Cap", normalizedName: "dear annete · lens cap", kind: "storybook" });
    const moved = await callAsOwner(saveWorldShelf)(ctx, { ownerUserId: owner, world: "dear-annete", shelf: stray, name: "Lens Cap" });
    expect(await db.get(stray)).toMatchObject({ parentFolderId: dear, name: "Lens Cap", group: "Storybooks" });
    const context = await callAsOwner(getWorldContext)(ctx, { ownerUserId: owner, world: "dear-annete" });
    expect(context.storybooks.map((entry) => entry.name).sort()).toEqual(["Lens Cap", "Ten to Closing"]);

    await callAsOwner(undoWorldChanges)(ctx, { ownerUserId: owner, changeId: moved.changeId });
    const back = await db.get(stray);
    expect(back?.parentFolderId).toBeUndefined();
    expect(back?.name).toBe("DEAR ANNETE · Lens Cap");
    // An empty shelf created by mistake is removed by undo.
    await callAsOwner(undoWorldChanges)(ctx, { ownerUserId: owner, changeId: created.changeId });
    expect(await db.get(created.shelfId)).toBeNull();
  });

  test("a shelf never moves into another world and a world never nests", async () => {
    const { ctx, dear, daddy, places } = await setup();
    await expect(callAsOwner(updateFolder)(ctx, { ownerUserId: owner, folderId: places, parentFolderId: daddy })).rejects.toThrow("another world");
    await expect(callAsOwner(updateFolder)(ctx, { ownerUserId: owner, folderId: daddy, parentFolderId: dear })).rejects.toThrow("stays a root");
  });

  test("a moodboard only takes pieces of its world and every edit can be undone", async () => {
    const { ctx, db, film, art, daddyCast, asset } = await setup();
    const board = await callAsOwner(createMoodboard)(ctx, { ownerUserId: owner, folderId: film, name: "DA FILM · Golden", session: "mb" });
    const own = await asset(film);
    const reference = await asset(art);
    const foreign = await asset(daddyCast);
    await expect(callAsOwner(addMoodboardItems)(ctx, { ownerUserId: owner, moodboardId: board.moodboardId, assetIds: [foreign] })).rejects.toThrow("only takes pieces of its own world");
    await callAsOwner(addMoodboardItems)(ctx, { ownerUserId: owner, moodboardId: board.moodboardId, assetIds: [own, reference], session: "mb" });
    await callAsOwner(deleteMoodboard)(ctx, { ownerUserId: owner, moodboardId: board.moodboardId, session: "mb2" });
    expect(await db.get(board.moodboardId)).toBeNull();

    // Undo the delete: the board comes back with its items, in order.
    await callAsOwner(undoWorldChanges)(ctx, { ownerUserId: owner, undoSession: "mb2" });
    const context = await callAsOwner(getWorldContext)(ctx, { ownerUserId: owner, world: "dear-annete" });
    expect(context.moodboards).toHaveLength(1);
    expect(context.moodboards[0]).toMatchObject({ name: "DA FILM · Golden", itemCount: 2, collection: "Film · Live Action" });
  });

  test("profiles are owner records with a role per world, journaled where saved", async () => {
    const { ctx } = await setup();
    const dari = await callAsOwner(saveProfile)(ctx, { ownerUserId: owner, world: "dear-annete", name: "DARI", code: "h2eu2z6", role: "Magenta concept-art taste", styleTag: "da-film" });
    await callAsOwner(saveProfile)(ctx, { ownerUserId: owner, world: "daddy-issues", profile: "DARI", role: "Warm faces" });
    const updated = await callAsOwner(saveProfile)(ctx, { ownerUserId: owner, world: "dear-annete", profile: "h2eu2z6", code: "newcode1", codeNote: "re-ranked" });
    const dear = await callAsOwner(listProfiles)(ctx, { ownerUserId: owner, world: "dear-annete" });
    expect(dear[0]).toMatchObject({ code: "newcode1", flag: "--profile newcode1", uses: [{ world: "dear-annete", role: "Magenta concept-art taste", styleTag: "da-film" }] });
    expect(dear[0].codeHistory.map((entry) => entry.code)).toEqual(["h2eu2z6"]);
    const context = await callAsOwner(getWorldContext)(ctx, { ownerUserId: owner, world: "daddy-issues" });
    expect(context.profiles).toEqual([expect.objectContaining({ name: "DARI", role: "Warm faces" })]);
    await callAsOwner(undoWorldChanges)(ctx, { ownerUserId: owner, changeId: updated.changeId! });
    expect((await callAsOwner(listProfiles)(ctx, { ownerUserId: owner, world: "dear-annete" }))[0].code).toBe("h2eu2z6");
    expect(dari.created).toBe(true);
  });

  test("a story stays inside one world: its storybook and new asset links", async () => {
    const { ctx, db, dear, film, daddy, daddyCast, asset } = await setup();
    const book = (await callAsOwner(saveWorldShelf)(ctx, { ownerUserId: owner, world: "dear-annete", name: "Two Pears", kind: "storybook" })).shelfId;
    const foreign = await asset(daddyCast);
    const base = { ownerUserId: owner, title: "Two Pears", body: "Beat one.", kind: "script", status: "draft", tagNames: [] };
    await expect(callAsOwner(saveStory)(ctx, { ...base, ingestKey: "a", folderId: daddy, storybookId: book, assetIds: [] })).rejects.toThrow("same world");
    await expect(callAsOwner(saveStory)(ctx, { ...base, body: `Beat one. asset:${foreign}`, ingestKey: "b", folderId: film, storybookId: book, assetIds: [foreign] })).rejects.toThrow("not to DEAR ANNETE");
    const filmFrame = await asset(film);
    const saved = await callAsOwner(saveStory)(ctx, { ...base, body: `Beat one. asset:${filmFrame}`, ingestKey: "c", folderId: film, storybookId: book, assetIds: [filmFrame], session: "story" });
    expect(saved.created).toBe(true);
    const context = await callAsOwner(getWorldContext)(ctx, { ownerUserId: owner, world: dear });
    expect(context.storybooks[0].stories.map((story) => story.title)).toEqual(["Two Pears"]);
    // Undoing a created story archives it; text is never deleted.
    await callAsOwner(undoWorldChanges)(ctx, { ownerUserId: owner, undoSession: "story" });
    expect((await db.get(saved.id))?.status).toBe("archived");
  });
});

describe("world_move", () => {
  test("a storybook moves with its pieces, is journaled in both worlds and undoes fully", async () => {
    const { ctx, db, dear, daddy, art, film, places, asset } = await setup();
    const book = (await callAsOwner(saveWorldShelf)(ctx, { ownerUserId: owner, world: "dear-annete", name: "Lens Cap", kind: "storybook" })).shelfId;
    await db.patch(book, { coverAssetId: undefined });
    const clip = await asset(book, places);
    const still = await asset(book, art);
    await db.patch(book, { coverAssetId: clip });
    const base = { ownerUserId: owner, body: "Beat one.", kind: "script", status: "draft", tagNames: [], assetIds: [] };
    const filed = await callAsOwner(saveStory)(ctx, { ...base, title: "Filed", ingestKey: "filed", folderId: book });
    const pointing = await callAsOwner(saveStory)(ctx, { ...base, title: "Script", ingestKey: "script", folderId: film, storybookId: book });

    const dry = await callAsOwner(moveToWorld)(ctx, { ownerUserId: owner, world: "daddy-issues", shelf: book, dryRun: true });
    expect(dry).toMatchObject({ dryRun: true, kind: "storybook", piecesMoved: 1, piecesUnchanged: 1, changeIds: [], blocked: undefined });
    expect(dry.leftOtherShelves).toEqual([{ assetId: clip, shelves: ["Canals"] }]);
    expect(dry.stories.map((story) => story.id)).toEqual([filed.id]);
    expect(dry.storiesToRepoint.map((story) => story.id)).toEqual([pointing.id]);
    expect((await db.get(book))?.parentFolderId).toBe(dear);
    expect(await links(db, clip)).toEqual([book, places].sort());

    const moved = await callAsOwner(moveToWorld)(ctx, { ownerUserId: owner, world: "daddy-issues", shelf: book, session: "split" });
    expect(moved.changeIds).toHaveLength(2);
    expect(await db.get(book)).toMatchObject({ parentFolderId: daddy, name: "Lens Cap", kind: "storybook", coverAssetId: clip });
    expect(await links(db, clip)).toEqual([book]);
    expect(await links(db, still)).toEqual([art, book].sort());
    expect((await db.get(filed.id))?.folderId).toBe(book);
    const daddyContext = await callAsOwner(getWorldContext)(ctx, { ownerUserId: owner, world: "daddy-issues" });
    expect(daddyContext.storybooks.map((entry) => entry.name)).toEqual(["Lens Cap"]);
    expect((await callAsOwner(getWorldContext)(ctx, { ownerUserId: owner, world: "dear-annete" })).storybooks).toEqual([]);
    for (const world of ["dear-annete", "daddy-issues"]) {
      const [entry] = (await callAsOwner(listWorldChanges)(ctx, { ownerUserId: owner, world })).changes;
      expect(entry).toMatchObject({ op: "world.move", session: "split", targetId: book });
    }

    // Undo the session: both entries revert as one, pieces included.
    const undone = await callAsOwner(undoWorldChanges)(ctx, { ownerUserId: owner, undoSession: "split" });
    expect(undone.undone).toHaveLength(2);
    expect(undone.blocked).toEqual([]);
    expect((await db.get(book))?.parentFolderId).toBe(dear);
    expect(await links(db, clip)).toEqual([book, places].sort());
    expect(await links(db, still)).toEqual([art, book].sort());
    for (const id of moved.changeIds) expect((await db.get(id))?.revertedBy).toBeDefined();
    const daddyUndo = (await callAsOwner(listWorldChanges)(ctx, { ownerUserId: owner, world: "daddy-issues" })).changes[0];
    expect(daddyUndo).toMatchObject({ op: "world.move", revertOf: moved.changeIds[1] });

    // Moving again and undoing the source world's entry alone also reverts the pair.
    const again = await callAsOwner(moveToWorld)(ctx, { ownerUserId: owner, world: "daddy-issues", shelf: book, session: "again" });
    await callAsOwner(undoWorldChanges)(ctx, { ownerUserId: owner, changeId: again.changeIds[0] });
    expect((await db.get(book))?.parentFolderId).toBe(dear);
    expect((await db.get(again.changeIds[1]))?.revertedBy).toBeDefined();
    // The undo can itself be undone, which moves it again.
    const undoEntry = (await callAsOwner(listWorldChanges)(ctx, { ownerUserId: owner, world: "dear-annete" })).changes[0];
    await callAsOwner(undoWorldChanges)(ctx, { ownerUserId: owner, changeId: undoEntry.id });
    expect((await db.get(book))?.parentFolderId).toBe(daddy);
    expect(await links(db, clip)).toEqual([book]);
  });

  test("refuses a world root, the same world, a target that is not a world and a refiled piece on undo", async () => {
    const { ctx, db, dear, places, film, art, daddyCast, asset } = await setup();
    await expect(callAsOwner(moveToWorld)(ctx, { ownerUserId: owner, world: "daddy-issues", shelf: dear })).rejects.toThrow("world root");
    await expect(callAsOwner(moveToWorld)(ctx, { ownerUserId: owner, world: "dear-annete", shelf: places })).rejects.toThrow("already in DEAR ANNETE");
    await expect(callAsOwner(moveToWorld)(ctx, { ownerUserId: owner, world: "ART", shelf: places })).rejects.toThrow("Unknown world");
    await expect(callAsOwner(moveToWorld)(ctx, { ownerUserId: owner, world: "daddy-issues", shelf: art })).rejects.toThrow("not in a world");
    await expect(callAsOwner(moveToWorld)(ctx, { ownerUserId: owner, world: "daddy-issues" })).rejects.toThrow("one of them");
    // A name the target already uses needs a new name.
    await db.patch(daddyCast, { name: "Canals", normalizedName: `${(await db.get(daddyCast))!.parentFolderId}/${canonicalFolderName("Canals")}` });
    await expect(callAsOwner(moveToWorld)(ctx, { ownerUserId: owner, world: "daddy-issues", shelf: places })).rejects.toThrow("already has a collection");
    const piece = await asset(places);
    const moved = await callAsOwner(moveToWorld)(ctx, { ownerUserId: owner, world: "daddy-issues", shelf: places, name: "Canals (DA)", session: "rename" });
    expect((await db.get(places))?.name).toBe("Canals (DA)");
    // A piece filed into the new world since: the undo is blocked (and rolls back).
    await callAsOwner(fileWorldAssets)(ctx, { ownerUserId: owner, world: "daddy-issues", assetIds: [piece], addTo: ["root"] });
    const error = await callAsOwner(undoWorldChanges)(ctx, { ownerUserId: owner, changeId: moved.changeIds[0] }).catch((caught: { data: unknown }) => caught);
    expect((error as { data: { blocked: { reason: string }[] } }).data.blocked[0].reason).toContain("belong to another world");
    void film;
  });

  test("a moodboard moves with its code; items of the old world are dropped or moved, and undo restores them", async () => {
    const { ctx, db, film, art, daddyCast, asset } = await setup();
    const board = (await callAsOwner(createMoodboard)(ctx, { ownerUserId: owner, folderId: film, name: "DA CRIMSON · World" })).moodboardId;
    const own = await asset(film);
    const reference = await asset(art);
    await callAsOwner(addMoodboardItems)(ctx, { ownerUserId: owner, moodboardId: board, assetIds: [own, reference] });
    await callAsOwner(updateMoodboard)(ctx, { ownerUserId: owner, moodboardId: board, mjCode: "ab12cd3" });
    // The ordinary path still refuses to cross.
    await expect(callAsOwner(updateMoodboard)(ctx, { ownerUserId: owner, moodboardId: board, folderId: daddyCast })).rejects.toThrow("world_move");

    const dry = await callAsOwner(moveToWorld)(ctx, { ownerUserId: owner, world: "daddy-issues", moodboard: board, into: "Cast", dryRun: true });
    expect(dry.blocked).toContain("belong to another world");
    await expect(callAsOwner(moveToWorld)(ctx, { ownerUserId: owner, world: "daddy-issues", moodboard: board, into: "Cast" })).rejects.toThrow("items");

    const dropped = await callAsOwner(moveToWorld)(ctx, { ownerUserId: owner, world: "daddy-issues", moodboard: board, into: "Cast", items: "drop", session: "boards" });
    expect(dropped).toMatchObject({ into: "Cast", itemsKept: 1, itemsLeftBehind: [{ assetId: own, worlds: ["dear-annete"] }], piecesMoved: 0 });
    expect(await db.get(board)).toMatchObject({ folderId: daddyCast, mjCode: "ab12cd3", itemCount: 1, coverAssetId: reference });
    expect(await links(db, own)).toEqual([film]);
    await callAsOwner(undoWorldChanges)(ctx, { ownerUserId: owner, undoSession: "boards" });
    expect(await db.get(board)).toMatchObject({ folderId: film, mjCode: "ab12cd3", itemCount: 2, coverAssetId: own });

    const carried = await callAsOwner(moveToWorld)(ctx, { ownerUserId: owner, world: "daddy-issues", moodboard: board, into: "Cast", items: "move", session: "boards2" });
    expect(carried).toMatchObject({ itemsKept: 2, itemsLeftBehind: [], piecesMoved: 1, leftOtherShelves: [{ assetId: own, shelves: ["Film · Live Action"] }] });
    expect(await links(db, own)).toEqual([daddyCast]);
    expect((await db.get(board))?.itemCount).toBe(2);
    await callAsOwner(undoWorldChanges)(ctx, { ownerUserId: owner, changeId: carried.changeIds[1] });
    expect(await links(db, own)).toEqual([film]);
    expect((await db.get(board))?.folderId).toBe(film);
  });
});
