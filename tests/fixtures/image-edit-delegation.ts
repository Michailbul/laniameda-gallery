import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { withExtensionGalleryReader, requireAgentAuth, requireAgentReader } from "../../lib/server/agent-auth";
import { imageEditGallery } from "../../lib/server/image-edit-gallery";

describe("authenticated Gallery delegation", () => {
  const oldToken = process.env.EXTENSION_API_TOKEN; const oldOwner = process.env.EXTENSION_OWNER_USER_ID;
  const request = () => new Request("https://gallery.example/api/extension/image-edit-gallery", { headers: { "x-extension-token": "test-extension-secret" } });
  beforeAll(() => { process.env.EXTENSION_API_TOKEN = "test-extension-secret"; process.env.EXTENSION_OWNER_USER_ID = "image-edit-test"; });
  afterAll(() => {
    if (oldToken === undefined) delete process.env.EXTENSION_API_TOKEN; else process.env.EXTENSION_API_TOKEN = oldToken;
    if (oldOwner === undefined) delete process.env.EXTENSION_OWNER_USER_ID; else process.env.EXTENSION_OWNER_USER_ID = oldOwner;
  });
  test("invalid extension token cannot delegate", async () => {
    expect(() => withExtensionGalleryReader(new Request("https://gallery.example"), async () => 1)).toThrow("Unauthorized");
  });
  test("scope is read-only and cannot leak into a concurrent request", async () => {
    const outside = new Request("https://gallery.example");
    await Promise.all([
      withExtensionGalleryReader(request(), async () => {
        expect((await requireAgentReader(outside)).ownerUserId).toBe("image-edit-test");
        await expect(requireAgentAuth(outside, "gallery:write")).rejects.toThrow("lacks gallery:write");
        await expect(requireAgentAuth(outside, "gallery:delete")).rejects.toThrow("lacks gallery:delete");
      }),
      expect(requireAgentReader(outside)).rejects.toThrow("Missing bearer"),
    ]);
    await expect(requireAgentReader(outside)).rejects.toThrow("Missing bearer");
  });
  test("MCP uses actual registered schemas and refuses generation and writes", async () => {
    const tools = await imageEditGallery(request()) as Array<{ name: string; inputSchema: unknown }>;
    expect(tools.some(t => t.name === "open_world" && t.inputSchema)).toBe(true);
    expect(tools.some(t => /^(save|delete|edit_asset|reply)/.test(t.name))).toBe(false);
    await expect(imageEditGallery(request(), { name: "edit_asset", arguments: {} })).rejects.toThrow("only has reading access");
  });
});
