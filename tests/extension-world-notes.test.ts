import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";

test("the dock can select a sibling without inheriting the film prompt or editing another world's notes", async () => {
  const script = await Bun.file(new URL("../extension/mj-quick-edit-defaults.js", import.meta.url)).text();
  const defaults = runInNewContext(script + "\nSaveToGalleryQuickEditDefaults");
  expect(defaults.resolve("dear-annete")).toContain("Film look");
  expect(defaults.resolve("dear-annete-3d")).toBe("");
  expect(defaults.resolve("dear-annete-art-deco", "Painted, flat shapes.")).toBe("Painted, flat shapes.");
  expect(defaults.byKey("another-world").key).toBe("another-world");
  expect(defaults.worldsWith("dear-annete-3d")[0].key).toBe("dear-annete-3d");
  expect(defaults.worldsWith("dear-annete")).toHaveLength(defaults.WORLDS.length);
  expect(defaults.worldsWith("dear-annete-art-deco").some((w: { key: string }) => w.key === "dear-annete-3d")).toBe(false);
});
