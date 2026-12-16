import { expect, test } from "bun:test";
import { registerGalleryTools, type JsonRecord } from "../mcp/laniameda-gallery/tools";

type Tool = { config: JsonRecord; handler: (input: JsonRecord) => Promise<{ content: { text: string }[] }> };
const registry = (apiFetch: (path: string, input: JsonRecord) => Promise<JsonRecord>, local = false) => {
  const tools = new Map<string, Tool>();
  registerGalleryTools({ registerTool: (name: string, config: JsonRecord, handler: Tool["handler"]) => { tools.set(name, { config, handler }); } } as never, {
    apiUrl: "https://gallery.test", apiFetch,
    ...(local ? { readLocalFile: () => { throw new Error("Local file missing"); } } : {}),
  });
  return tools;
};
test("MCP batch preflight reports a failed file while preserving successful item indices", async () => {
  const calls: { path: string; input: JsonRecord }[] = [];
  const tools = registry(async (path, input) => {
    calls.push({ path, input });
    return { ok: true, results: [{ index: 0, ok: true, result: { assetId: "saved" } }], saved: 1, failed: 0 };
  }, true);
  const result = await tools.get("save_assets")!.handler({ items: [{ filePath: "/missing.jpg" }, { url: "https://example.test/okay.jpg", ingestKey: "stable" }] });
  const body = JSON.parse(result.content[0].text);
  expect(body).toMatchObject({ ok: false, saved: 1, failed: 1, results: [{ index: 0, ok: false, failedStep: "prepare" }, { index: 1, ok: true, result: { assetId: "saved" } }] });
  expect(calls).toEqual([{ path: "/api/agent/ingest/batch", input: { items: [{ url: "https://example.test/okay.jpg", ingestKey: "stable" }] } }]);
});
test("MCP reads have read hints and destructive recipe/media tools disclose deletion", async () => {
  const tools = registry(async () => ({}));
  for (const [name, { config }] of tools) expect(typeof (config.annotations as JsonRecord)?.readOnlyHint, name).toBe("boolean");
  for (const name of ["get_story", "get_story_revisions", "list_filter_presets", "list_srefs", "list_assets_page", "get_gallery_contract", "get_skill_instructions", "list_menu_filters", "list_collections", "list_video_refs_page", "list_assets", "list_skills", "get_skill", "get_gallery_item"]) expect(tools.get(name)!.config.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  for (const name of ["delete_story", "archive_tag", "delete_skill", "delete_collection", "delete_video_ref", "delete_gallery_item"]) expect(tools.get(name)!.config.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
  const result = await tools.get("get_gallery_contract")!.handler({});
  expect(JSON.parse(result.content[0].text)).toMatchObject({ serverVersion: "1.0.0", pagination: { includeSkillExamples: { default: false } }, videoReferencePagination: { tool: "list_video_refs_page" }, scopes: { read: "gallery:read", writes: "gallery:write", deletion: "gallery:delete" } });
});
test("sref tools reach the same scoped route for hosted and stdio clients", async () => {
  const calls: { path: string; input: JsonRecord }[] = [];
  const tools = registry(async (path, input) => { calls.push({ path, input }); return {}; });
  await tools.get("list_srefs")!.handler({ folderId: "collection", search: "3534013297" });
  await tools.get("save_sref")!.handler({ folderId: "collection", parameters: "--sref 3534013297 --v 8.2" });
  expect(calls).toEqual([
    { path: "/api/agent/srefs", input: { action: "list", folderId: "collection", search: "3534013297" } },
    { path: "/api/agent/srefs", input: { action: "save", folderId: "collection", parameters: "--sref 3534013297 --v 8.2" } },
  ]);
  expect(tools.get("save_sref")!.config.annotations).toMatchObject({ destructiveHint: false, idempotentHint: true });
});
test("character tools reach one scoped route and disclose their effects", async () => {
  const calls: { path: string; input: JsonRecord }[] = [];
  const tools = registry(async (path, input) => { calls.push({ path, input }); return {}; });
  for (const name of ["list_characters", "get_character"]) expect(tools.get(name)!.config.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  for (const name of ["unlink_character_assets", "remove_character_costume", "delete_character"]) expect(tools.get(name)!.config.annotations).toMatchObject({ destructiveHint: true });
  expect(tools.get("create_character")!.config.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true });
  await tools.get("get_character")!.handler({ character: "DA-CH-001" });
  await tools.get("link_character_assets")!.handler({ character: "DA-CH-001", links: [{ assetId: "asset:abc", role: "sheet", costumeCode: "C01" }] });
  expect(calls).toEqual([
    { path: "/api/agent/characters", input: { action: "get", character: "DA-CH-001" } },
    { path: "/api/agent/characters", input: { action: "link", character: "DA-CH-001", links: [{ assetId: "asset:abc", role: "sheet", costumeCode: "C01" }] } },
  ]);
  const contract = JSON.parse((await tools.get("get_gallery_contract")!.handler({})).content[0].text);
  expect(contract.resources).toContain("characters");
});
test("moodboard tools reach one scoped route, describe the Midjourney loop and disclose their effects", async () => {
  const calls: { path: string; input: JsonRecord }[] = [];
  const tools = registry(async (path, input) => { calls.push({ path, input }); return {}; });
  const names = ["list_moodboards", "get_moodboard", "save_moodboard", "add_moodboard_items", "remove_moodboard_items",
    "reorder_moodboard_items", "set_moodboard_midjourney", "list_moodboard_generations", "delete_moodboard"];
  for (const name of names) expect(tools.has(name)).toBe(true);
  for (const name of ["list_moodboards", "get_moodboard", "list_moodboard_generations"]) expect(tools.get(name)!.config.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  for (const name of ["save_moodboard", "add_moodboard_items", "reorder_moodboard_items", "set_moodboard_midjourney"]) expect(tools.get(name)!.config.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true });
  for (const name of ["remove_moodboard_items", "delete_moodboard"]) expect(tools.get(name)!.config.annotations).toMatchObject({ destructiveHint: true });
  expect(String(tools.get("get_moodboard")!.config.description)).toContain("imageUrls");
  expect(String(tools.get("set_moodboard_midjourney")!.config.description)).toContain("--profile m<id>");
  const schemas = Object.fromEntries(names.map((name) => [name, Object.keys(tools.get(name)!.config.inputSchema as JsonRecord)]));
  expect(schemas.save_moodboard).toEqual(expect.arrayContaining(["moodboardId", "folderId", "name", "mjCode", "mjMoodboardId", "mjUrl", "expectedRevision"]));
  expect(schemas.add_moodboard_items).toEqual(["moodboardId", "assetIds", "note", "session"]);
  expect(schemas.set_moodboard_midjourney).toEqual(["moodboardId", "mjCode", "mjMoodboardId", "mjUrl", "syncedItemCount", "note", "session"]);

  await tools.get("get_moodboard")!.handler({ moodboardId: "moodboard:m1" });
  await tools.get("add_moodboard_items")!.handler({ moodboardId: "m1", assetIds: ["asset:a1"] });
  await tools.get("set_moodboard_midjourney")!.handler({ moodboardId: "m1", mjCode: "88ji6bg" });
  await tools.get("list_moodboard_generations")!.handler({ moodboardId: "m1" });
  expect(calls).toEqual([
    { path: "/api/agent/moodboards", input: { action: "get", moodboardId: "moodboard:m1" } },
    { path: "/api/agent/moodboards", input: { action: "add", moodboardId: "m1", assetIds: ["asset:a1"] } },
    { path: "/api/agent/moodboards", input: { action: "set_midjourney", moodboardId: "m1", mjCode: "88ji6bg" } },
    { path: "/api/agent/moodboards", input: { action: "generations", moodboardId: "m1" } },
  ]);
  const contract = JSON.parse((await tools.get("get_gallery_contract")!.handler({})).content[0].text);
  expect(contract.contractVersion).toBe("2026-10-23.1");
  expect(contract.resources).toContain("moodboards");
  expect(contract.limits).toMatchObject({ moodboardItems: 1000, addMoodboardItems: 100 });
});
test("world tools reach one scoped route, scope search by world and disclose their effects", async () => {
  const calls: { path: string; input: JsonRecord }[] = [];
  const tools = registry(async (path, input) => { calls.push({ path, input }); return {}; });
  for (const name of ["open_world", "world_journal"]) expect(tools.get(name)!.config.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  for (const name of ["world_doc", "world_file", "world_shelf", "world_move", "world_recount", "mj_profiles", "world_undo", "mark_world"]) {
    expect(tools.get(name)!.config.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
  }
  for (const name of ["search_gallery", "preview_assets", "find_similar", "list_assets_page", "list_stories", "list_moodboards"]) {
    expect(Object.keys(tools.get(name)!.config.inputSchema as JsonRecord)).toContain("world");
  }
  for (const name of ["save_story", "update_story", "save_moodboard", "delete_moodboard"]) {
    expect(Object.keys(tools.get(name)!.config.inputSchema as JsonRecord)).toContain("session");
  }
  expect(String(tools.get("open_world")!.config.description)).toContain("Start here");
  await tools.get("open_world")!.handler({ world: "dear-annete" });
  await tools.get("open_world")!.handler({ world: "dear-annete", direction: true });
  await tools.get("world_doc")!.handler({ world: "dear-annete", op: "read", path: "WORLD.md" });
  await tools.get("world_undo")!.handler({ session: "s1", dryRun: true });
  await tools.get("world_move")!.handler({ world: "dear-annete-3d", shelf: "collection:x", dryRun: true });
  expect(String(tools.get("world_move")!.config.description)).toContain("Journaled in both worlds");
  await tools.get("world_recount")!.handler({ world: "dear-annete", dryRun: true });
  expect(calls).toEqual([
    { path: "/api/agent/worlds", input: { action: "open", world: "dear-annete" } },
    { path: "/api/agent/worlds", input: { action: "open", world: "dear-annete", direction: true } },
    { path: "/api/agent/worlds", input: { action: "doc", world: "dear-annete", op: "read", path: "WORLD.md" } },
    { path: "/api/agent/worlds", input: { action: "undo", session: "s1", dryRun: true } },
    { path: "/api/agent/worlds", input: { action: "move", world: "dear-annete-3d", shelf: "collection:x", dryRun: true } },
    { path: "/api/agent/worlds", input: { action: "recount", world: "dear-annete", dryRun: true } },
  ]);
  const contract = JSON.parse((await tools.get("get_gallery_contract")!.handler({})).content[0].text);
  expect(contract.resources).toEqual(expect.arrayContaining(["worlds", "worldDocs", "worldJournal", "mjProfiles"]));
});
test("collection tools take a display group and update without resending the name", () => {
  const tools = registry(async () => ({}));
  const create = tools.get("create_collection")!.config.inputSchema as Record<string, { safeParse: (value: unknown) => { success: boolean } }>;
  const update = tools.get("update_collection")!.config.inputSchema as Record<string, { safeParse: (value: unknown) => { success: boolean } }>;
  for (const shape of [create, update]) {
    expect(shape.group.safeParse("Styles").success).toBe(true);
    expect(shape.group.safeParse(null).success).toBe(true);
    expect(shape.group.safeParse("x".repeat(41)).success).toBe(false);
    expect(shape.sortOrder.safeParse(2).success).toBe(true);
  }
  expect(update.name.safeParse(undefined).success).toBe(true);
});
test("inbox tools reach one scoped route, state facts only and disclose their effects", async () => {
  const calls: { path: string; input: JsonRecord }[] = [];
  const tools = registry(async (path, input) => { calls.push({ path, input }); return {}; });
  for (const name of ["list_inbox_stacks", "list_inbox_decisions", "find_similar_groups"]) expect(tools.get(name)!.config.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  expect(tools.get("post_inbox_cards")!.config.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: false });
  expect(tools.get("close_stack")!.config.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
  expect(tools.get("delete_inbox_stack")!.config.annotations).toMatchObject({ destructiveHint: true });
  expect(String(tools.get("post_inbox_cards")!.config.description)).toContain("never rank");
  expect(String(tools.get("list_inbox_decisions")!.config.description)).toContain("transcribe");
  // Inbox and character schemas are strict objects, passed whole; their shape is what tools/list advertises.
  const post = (tools.get("post_inbox_cards")!.config.inputSchema as { shape: Record<string, { safeParse: (value: unknown) => { success: boolean } }> }).shape;
  expect(Object.keys(post)).toEqual(["world", "worldFolderId", "stackId", "stackTitle", "ingestKey", "note", "agent", "cards"]);
  const option = (label: string) => ({ kind: "option", label });
  expect(post.cards.safeParse([{ type: "sort", assetIds: ["a1"], targets: [option("A"), option("B"), { kind: "out" }] }]).success).toBe(true);
  expect(post.cards.safeParse([{ type: "sort", assetIds: ["a1"], targets: [option("A")] }]).success).toBe(false);
  expect(post.cards.safeParse([{ type: "suggestion", assetIds: ["a1"] }]).success).toBe(false);
  expect(post.cards.safeParse([{ type: "artifact", assetIds: ["a1"], evidence: { defect: { box: { x: 0.1, y: 0.2, w: 0.1, h: 0.1 } }, priceUsd: 0.04 } }]).success).toBe(true);
  expect(post.cards.safeParse([]).success).toBe(false);
  await tools.get("post_inbox_cards")!.handler({ worldFolderId: "w1", stackTitle: "Duplicates · 2", cards: [{ type: "duplicates", assetIds: ["asset:a1", "a2"] }] });
  await tools.get("list_inbox_decisions")!.handler({ stackId: "stack:s1" });
  await tools.get("close_stack")!.handler({ stackId: "s1" });
  await tools.get("find_similar_groups")!.handler({ folderId: "w1", includeChildren: true, maxDistance: 4 });
  expect(String(tools.get("find_similar_groups")!.config.description)).toContain("never say which to keep");
  expect(calls).toEqual([
    { path: "/api/agent/inbox", input: { action: "post", worldFolderId: "w1", stackTitle: "Duplicates · 2", cards: [{ type: "duplicates", assetIds: ["asset:a1", "a2"] }] } },
    { path: "/api/agent/inbox", input: { action: "decisions", stackId: "stack:s1" } },
    { path: "/api/agent/inbox", input: { action: "close", stackId: "s1" } },
    { path: "/api/agent/inbox", input: { action: "similar_groups", folderId: "w1", includeChildren: true, maxDistance: 4 } },
  ]);
  const contract = JSON.parse((await tools.get("get_gallery_contract")!.handler({})).content[0].text);
  expect(contract.resources).toContain("inbox");
  expect(contract.limits).toMatchObject({ postInboxCards: 100 });
});
test("style tools reach the styles route, read tools are read-only and writes take a session", async () => {
  const calls: { path: string; input: JsonRecord }[] = [];
  const tools = registry(async (path, input) => { calls.push({ path, input }); return {}; });
  for (const name of ["list_styles", "get_style", "find_assets"]) expect(tools.get(name)!.config.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  for (const name of ["save_style", "file_style", "merge_styles", "world_universe"]) {
    expect(tools.get(name)!.config.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(Object.keys(tools.get(name)!.config.inputSchema as JsonRecord)).toContain("session");
  }
  await tools.get("list_styles")!.handler({ world: "dear-annete" });
  await tools.get("merge_styles")!.handler({ from: "style:a", into: "style:b", dryRun: true });
  await tools.get("find_assets")!.handler({ items: ["04fc5ee9-2"] });
  expect(calls).toEqual([
    { path: "/api/agent/styles", input: { action: "list", world: "dear-annete" } },
    { path: "/api/agent/styles", input: { action: "merge", from: "style:a", into: "style:b", dryRun: true } },
    { path: "/api/agent/styles", input: { action: "lookup", items: ["04fc5ee9-2"] } },
  ]);
});
test("Midjourney queue tools reach one scoped route and never claim to submit", async () => {
  const calls: { path: string; input: JsonRecord }[] = [];
  const tools = registry(async (path, input) => { calls.push({ path, input }); return {}; });
  await tools.get("queue_mj_prompts")!.handler({ batch: "DA · lettering", world: "dear-annete", items: [{ prompt: "a hand", ingestKey: "k1" }] });
  await tools.get("list_mj_queue")!.handler({ batch: "DA · lettering" });
  await tools.get("update_mj_queue_item")!.handler({ itemId: "mjq:abc", status: "skipped" });
  expect(calls.map((call) => [call.path, call.input.action])).toEqual([
    ["/api/agent/mj-queue", "queue"], ["/api/agent/mj-queue", "list"], ["/api/agent/mj-queue", "update"],
  ]);
  expect(tools.get("list_mj_queue")!.config.annotations).toMatchObject({ readOnlyHint: true });
  expect(String(tools.get("queue_mj_prompts")!.config.description)).toContain("Michael's own click");
});
