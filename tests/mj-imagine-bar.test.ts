import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Midjourney's newer composer (4 Dec 2026) dropped the placeholder from its
// prompt box: <textarea id="desktop_input_bar" aria-label="Prompt"
// aria-controls="composer-pill-listbox">, with "What would you like to
// imagine?" in a box beside it. Every script that writes or reads the bar
// must still find it, and must still find the older one.

const FILES = ["mj-describe", "mj-expand", "mj-fast-helper", "mj-queue", "mj-rerun", "mj-quick-edit", "moodboard-dock"];

type Area = { id: string; getAttribute: (name: string) => string | null };
const area = (id: string, attrs: Record<string, string> = {}): Area => ({ id, getAttribute: (name) => attrs[name] ?? null });

function finderOf(file: string) {
  const source = readFileSync(join(import.meta.dir, "..", "extension", `${file}.js`), "utf8");
  const body = /\/\/ Midjourney's prompt box\.[\s\S]*?\n {4}\);/.exec(source)?.[0];
  if (!body) throw new Error(`${file}: the prompt box finder is missing`);
  const find = new Function("document", body) as (document: unknown) => Area | null;
  return (areas: Area[]) => find({ querySelectorAll: (selector: string) => (selector === "textarea" ? areas : []) });
}

describe("every script finds Midjourney's prompt box", () => {
  for (const file of FILES) {
    const find = finderOf(file);
    test(`${file}: the newer composer, which has no placeholder`, () => {
      const bar = area("desktop_input_bar", { "aria-label": "Prompt", "aria-controls": "composer-pill-listbox" });
      expect(find([area("", { placeholder: "Search" }), bar])).toBe(bar);
    });
    test(`${file}: the older bar, by its placeholder (also the short "Imagine")`, () => {
      const wide = area("", { placeholder: "What will you imagine?" });
      const narrow = area("", { placeholder: "Imagine" });
      expect(find([wide])).toBe(wide);
      expect(find([narrow])).toBe(narrow);
    });
    test(`${file}: a renamed box is still found by its label`, () => {
      const bar = area("prompt_box", { "aria-label": "Prompt", "aria-controls": "composer-pill-listbox" });
      expect(find([bar])).toBe(bar);
    });
    test(`${file}: another page's text field is not taken for it`, () => {
      expect(find([area("", { placeholder: "Add a note" }), area("", { "aria-label": "Prompt" })])).toBeNull();
    });
  }
});
