import { expect, test } from "bun:test";
import { registerGalleryTools, type JsonRecord } from "../mcp/laniameda-gallery/tools";
import {
  defaultHandoffTargetFor,
  isPrivateWorldKey,
  lintSocialCopy,
  publicationsPageUrl,
} from "../lib/social-publications";

type Tool = { config: JsonRecord; handler: (input: JsonRecord) => Promise<{ content: { text: string }[] }> };

const registry = (apiFetch: (path: string, input: JsonRecord) => Promise<JsonRecord>) => {
  const tools = new Map<string, Tool>();
  registerGalleryTools(
    { registerTool: (name: string, config: JsonRecord, handler: Tool["handler"]) => { tools.set(name, { config, handler }); } } as never,
    { apiUrl: "https://gallery.test", apiFetch },
  );
  return tools;
};

test("social publication MCP tools register with proper annotations and route to /api/agent/publications", async () => {
  const calls: { path: string; input: JsonRecord }[] = [];
  const tools = registry(async (path, input) => {
    calls.push({ path, input });
    return { ok: true };
  });

  const readTools = ["list_social_posts", "get_social_post", "check_social_duplicates"];
  const writeTools = ["plan_social_post", "update_social_post", "approve_social_post", "record_social_publish"];

  for (const name of readTools) {
    expect(tools.has(name)).toBe(true);
    expect(tools.get(name)!.config.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  }
  for (const name of writeTools) {
    expect(tools.has(name)).toBe(true);
    expect(tools.get(name)!.config.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true });
  }

  await tools.get("plan_social_post")!.handler({
    title: "Cardigan Deco · 4 frames",
    platform: "instagram",
    format: "carousel",
    world: "november",
    assetIds: ["asset:a1", "asset:a2"],
  });
  await tools.get("list_social_posts")!.handler({ platform: "instagram", status: "approved" });
  await tools.get("approve_social_post")!.handler({
    id: "pub:p1",
    scheduledFor: 1766500000000,
  });
  await tools.get("record_social_publish")!.handler({
    id: "pub:p1",
    publishedUrl: "https://www.instagram.com/p/example/",
  });

  expect(calls).toEqual([
    {
      path: "/api/agent/publications",
      input: {
        action: "plan",
        title: "Cardigan Deco · 4 frames",
        platform: "instagram",
        format: "carousel",
        world: "november",
        assetIds: ["asset:a1", "asset:a2"],
      },
    },
    {
      path: "/api/agent/publications",
      input: { action: "list", platform: "instagram", status: "approved" },
    },
    {
      path: "/api/agent/publications",
      input: { action: "approve", id: "pub:p1", scheduledFor: 1766500000000 },
    },
    {
      path: "/api/agent/publications",
      input: { action: "record_publish", id: "pub:p1", publishedUrl: "https://www.instagram.com/p/example/" },
    },
  ]);
});

test("social publication helpers enforce privacy, routing defaults, and copy linting", () => {
  expect(isPrivateWorldKey("haryyy")).toBe(true);
  expect(isPrivateWorldKey("retro-cyberpunk")).toBe(true);
  expect(isPrivateWorldKey("dear-annete-art-deco")).toBe(false);
  expect(defaultHandoffTargetFor("instagram")).toBe("muse");
  expect(defaultHandoffTargetFor("x")).toBe("typefully");
  expect(defaultHandoffTargetFor("linkedin")).toBe("typefully");
  expect(defaultHandoffTargetFor("youtube_shorts")).toBe("youtube");
  expect(publicationsPageUrl("pub:abc123")).toBe("https://gallery.laniameda.com/publications?pub=abc123");
  expect(lintSocialCopy("A seamless showcase of vibrant frames.")).toHaveLength(1);
  expect(lintSocialCopy("Four Midjourney V9 frames from Cardigan Deco.")).toHaveLength(0);
});
