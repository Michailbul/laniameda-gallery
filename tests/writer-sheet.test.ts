import { describe, expect, test } from "bun:test";
import { CHARACTER_SHEET_ASK, CHARACTER_SHEET_REMINDER, CHARACTER_SHEET_RULES } from "../lib/writer-sheet";
import { buildQuickEditMessages } from "../lib/mj-quick-edit";
import { buildDescribeMessages } from "../lib/mj-describe";
import { SHEET_ASPECT, buildExpandMessages, composeExpanded, expandPreset, splitCommand } from "../lib/mj-expand";
import { buildChatMessages } from "../lib/mj-thread";
import { buildImageEditMessages } from "../lib/mj-image-edit-chat";

const systemOf = (messages: Array<{ role: string; content: unknown }>) => String(messages.find((m) => m.role === "system")?.content ?? "");
const userOf = (messages: Array<{ role: string; content: unknown }>) => JSON.stringify(messages.find((m) => m.role === "user")?.content ?? "");
const image = "data:image/jpeg;base64,AAAA";
const OWN_RULES = "My own writer rules: keep it short.";

describe("character sheets: one locked format in every writer", () => {
  test("the rule is the WT-C2-L5 sheet and never a turnaround", () => {
    expect(CHARACTER_SHEET_RULES).toMatch(/plain dark charcoal backdrop/);
    expect(CHARACTER_SHEET_RULES).toMatch(/Left half: the whole figure standing in three-quarter view/);
    expect(CHARACTER_SHEET_RULES).toMatch(/Right half: a large close-up of the same character, the head and collar, turned the same way/);
    expect(CHARACTER_SHEET_RULES).toMatch(/Never a turnaround/);
    expect(CHARACTER_SHEET_RULES).toMatch(/no lettering/);
  });

  test("it holds in every mode, even with the art director's own saved rules", () => {
    for (const rules of [undefined, OWN_RULES]) {
      expect(systemOf(buildQuickEditMessages({ prompt: "a woman in a kitchen", instruction: "make it a character sheet", rules }).messages)).toContain(CHARACTER_SHEET_RULES);
      expect(systemOf(buildDescribeMessages({ image, rules }))).toContain(CHARACTER_SHEET_RULES);
      expect(systemOf(buildExpandMessages({ image, count: 6, rules }))).toContain(CHARACTER_SHEET_RULES);
      expect(systemOf(buildChatMessages({ batch: "t", items: [], runs: [], history: [], message: "hi", profiles: [], rules }))).toContain(CHARACTER_SHEET_RULES);
    }
    const edit = buildImageEditMessages({ source: { url: "https://x/a.png" }, activeSource: { url: "https://x/a.png" }, draft: "", model: "seedream", messages: [] }, [], []);
    expect(systemOf(edit)).toContain(CHARACTER_SHEET_RULES);
  });

  test("an ask for a sheet or a turnaround gets the reminder", () => {
    for (const ask of ["character sheet of her", "model sheet", "make a turnaround", "ref sheet pls", "sheet of the demon"]) expect(CHARACTER_SHEET_ASK.test(ask)).toBe(true);
    for (const ask of ["a bed sheet on the line", "spreadsheet", "make her warmer"]) expect(CHARACTER_SHEET_ASK.test(ask)).toBe(false);
    expect(buildQuickEditMessages({ prompt: "a demon ironing", instruction: "turn it into a character sheet" }).messages[1]!.content).toContain(CHARACTER_SHEET_REMINDER);
    expect(userOf(buildChatMessages({ batch: "t", items: [], runs: [], history: [], message: "add a character sheet of her", profiles: [] }))).toContain("locked two-view sheet");
  });

  test("the Grow sheet move writes six sheets in landscape, without shot cards", () => {
    const sheet = expandPreset("sheet");
    expect(sheet?.count).toBe(6);
    expect(sheet?.brief).toMatch(/one character: six takes; two: three each/);
    const source = splitCommand("a demon irons a dress --ar 9:16 --sref https://s.mj.run/Zxs-HeoJbcM --profile cqpqhny --stylize 350 --hd --v 8.2");
    const made = composeExpanded("Demon · sheet 1", "Character sheet: two drawings of one tall demon", source, { aspect: SHEET_ASPECT });
    expect(made.prompt).toContain("--ar 3:2");
    expect(made.prompt).not.toContain("9:16");
    expect(made.prompt).toContain("--sref https://s.mj.run/Zxs-HeoJbcM");
    expect(made.prompt).toContain("--profile cqpqhny");
  });
});
