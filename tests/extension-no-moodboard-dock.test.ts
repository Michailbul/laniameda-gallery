import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const extDir = join(import.meta.dir, "..", "extension");

describe("Midjourney moodboard dock removal", () => {
  test("manifest.json does not load moodboard dock, prompt packs, or dock hotkeys", () => {
    const manifest = JSON.parse(readFileSync(join(extDir, "manifest.json"), "utf8"));
    const scripts: string[] = manifest.content_scripts.flatMap((entry: { js?: string[] }) => entry.js ?? []);
    const styles: string[] = manifest.content_scripts.flatMap((entry: { css?: string[] }) => entry.css ?? []);

    for (const removed of ["moodboard-dock.js", "prompt-packs.js", "prompt-packs-data.js", "mj-hotkeys.js"]) {
      expect(scripts).not.toContain(removed);
      expect(existsSync(join(extDir, removed))).toBe(false);
    }
    expect(styles).not.toContain("prompt-packs.css");
    expect(existsSync(join(extDir, "prompt-packs.css"))).toBe(false);
  });

  test("popup.html does not load dock hotkey settings", () => {
    const html = readFileSync(join(extDir, "popup.html"), "utf8");
    expect(html).not.toContain("mj-hotkeys.js");
    expect(html).not.toContain("mj-hotkeys-settings.js");
    expect(existsSync(join(extDir, "mj-hotkeys-settings.js"))).toBe(false);
  });

  test("content.js retires any legacy moodboard dock on already-open Midjourney tabs", () => {
    const source = readFileSync(join(extDir, "content.js"), "utf8");
    expect(source).toContain('stg-mb-dock:retire');
    expect(source).toContain('.stg-mb-dock');
  });
});
