import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import "../extension/mj-randomize.js";
import "../extension/mj-rerun.js";

type Mix = { profiles: string[]; boards: string[]; codes: string[] };
const g = globalThis as unknown as {
  SaveToGalleryRandomize: {
    rerunMix(pool: object, options?: object): Mix;
    withSref(prompt: string, mode: string): string;
    srefsIn(prompt: string): string[];
    codesIn(prompt: string): string[];
  };
  SaveToGalleryMjRerun: {
    isRerunPage(pathname: string): boolean;
    isChipText(text: string): boolean;
    inferWorldFromTitle(title: string, worlds?: Array<{ key: string; name?: string }>): string;
    besideJob(rect: object, picture: object, viewportHeight?: number): boolean;
    isJobPicture(rect: { width: number; height: number } | null): boolean;
    onCurrentVersion(command: string): string;
    rerunCommand(input: object): { command: string; mix: Mix; sref: { code: string; label?: string } | null };
  };
};
const R = g.SaveToGalleryRandomize;
const X = g.SaveToGalleryMjRerun;

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const pool = { profiles: ["aaa1", "bbb2", "ccc3", "n9iqix8"], boards: ["m111", "m222"], names: {} };

describe("Rerun random on a Midjourney job", () => {
  test("1–2 profiles, exactly one moodboard when on, none when off, never AndromedaCartoon", () => {
    const rng = seeded(7);
    for (let i = 0; i < 200; i += 1) {
      const on = R.rerunMix(pool, { moodboard: true, rng });
      expect(on.profiles.length).toBeGreaterThanOrEqual(1);
      expect(on.profiles.length).toBeLessThanOrEqual(2);
      expect(on.boards.length).toBe(1);
      expect(on.codes).not.toContain("n9iqix8");
      expect(R.rerunMix(pool, { moodboard: false, rng }).boards.length).toBe(0);
    }
  });

  test("sref: keep, none, or replace; --sw stays", () => {
    const cmd = "a fox --ar 16:9 --sref 123 456 --sw 200 --raw";
    expect(R.withSref(cmd, "keep")).toBe(cmd);
    expect(R.srefsIn(R.withSref(cmd, "none"))).toEqual([]);
    expect(R.withSref(cmd, "none")).toContain("--sw 200");
    expect(R.srefsIn(R.withSref(cmd, "777"))).toEqual(["777"]);
  });

  test("an older --v becomes 8.2; 8.2 and niji stay", () => {
    expect(X.onCurrentVersion("a --v 8.1 --ar 1:1")).toBe("a --v 8.2 --ar 1:1");
    expect(X.onCurrentVersion("a --version 7")).toBe("a --v 8.2");
    expect(X.onCurrentVersion("a --v 8.2")).toBe("a --v 8.2");
    expect(X.onCurrentVersion("a --v 9 --ar 16:9")).toBe("a --v 9 --ar 16:9");
    expect(X.onCurrentVersion("a --version 9.1")).toBe("a --version 9.1");
    expect(X.onCurrentVersion("a --niji 6")).toBe("a --niji 6");
  });

  test("the rerun command swaps the profile mix and keeps the words and image prompts", () => {
    const command = "https://s.mj.run/abc a lonely lighthouse --chaos 35 --ar 16:9 --profile GLOBAL --sref 999 --v 8.1";
    const out = X.rerunCommand({ command, pool, srefs: [{ code: "3141592", label: "Velvet noir" }], moodboard: true, sref: "random", R, rng: seeded(3) });
    expect(out.command.startsWith("https://s.mj.run/abc a lonely lighthouse")).toBe(true);
    expect(R.codesIn(out.command)).toEqual(out.mix.codes);
    expect(R.codesIn(out.command)).not.toContain("GLOBAL");
    expect(R.srefsIn(out.command)).toEqual(["3141592"]);
    expect(out.command).toContain("--v 8.2");
    expect(out.command).toContain("--chaos 35");
  });

  test("random sref with none in the world keeps the job's own", () => {
    const out = X.rerunCommand({ command: "a --sref 999", pool, srefs: [], sref: "random", R, rng: seeded(1) });
    expect(R.srefsIn(out.command)).toEqual(["999"]);
    expect(out.sref).toBeNull();
  });

  test("chip texts", () => {
    for (const text of ["ar 16:9", "chaos 35", "raw", "hd", "profile GLOBAL", "stylize 250", "sref 123"]) expect(X.isChipText(text)).toBe(true);
    for (const text of ["Flat animation illustration", "Thinking", "", "a".repeat(50)]) expect(X.isChipText(text)).toBe(false);
  });

  test("Midjourney's newer feed: value-first chips count too", () => {
    for (const text of ["25 chaos", "3:2 AR", "450 strength", "6 styles", "1 style", "100 weird", "8.2 v"]) expect(X.isChipText(text)).toBe(true);
    for (const text of ["Image 28:37", "Attach", "CAS STORYBOOK · World", "12 images in this folder"]) expect(X.isChipText(text)).toBe(false);
  });

  test("the tiny pictures inside chips, the toolbar and the side menu are not jobs", () => {
    // sizes read on Midjourney's Create page, 4 Dec 2026
    expect(X.isJobPicture({ width: 420, height: 235 })).toBe(true); // a job's picture in the feed
    expect(X.isJobPicture({ width: 96, height: 96 })).toBe(true); // a small grid
    expect(X.isJobPicture({ width: 18, height: 18 })).toBe(false); // a style or profile picture inside a chip
    expect(X.isJobPicture({ width: 22, height: 22 })).toBe(false); // the side menu
    expect(X.isJobPicture({ width: 400, height: 20 })).toBe(false); // a strip
    expect(X.isJobPicture({ width: 0, height: 0 })).toBe(false); // not drawn yet
    expect(X.isJobPicture(null)).toBe(false);
  });

  test("only words and chips beside the job's pictures belong to it, never the Imagine bar up top", () => {
    const picture = { top: 600, bottom: 1000, height: 400 };
    // the prompt column beside the pictures (newer feed)
    expect(X.besideJob({ top: 610, bottom: 700, height: 90 }, picture, 1300)).toBe(true);
    // the prompt under the pictures (older feed)
    expect(X.besideJob({ top: 1010, bottom: 1060, height: 50 }, picture, 1300)).toBe(true);
    // the Imagine bar's toolbar at the top of the page
    expect(X.besideJob({ top: 180, bottom: 210, height: 30 }, picture, 1300)).toBe(false);
    // the next job far below
    expect(X.besideJob({ top: 1800, bottom: 1850, height: 50 }, picture, 1300)).toBe(false);
    // nothing to measure
    expect(X.besideJob({ top: 0, bottom: 0, height: 0 }, picture, 1300)).toBe(false);
  });
});

describe("linesThatFit", () => {
  const fit = (g.SaveToGalleryMjRerun as unknown as { linesThatFit(h: number, o: number, lh: number, min?: number): number }).linesThatFit;
  test("keeps the lines that leave room for the chips and the bar", () => {
    // 8 lines of 23 px, the bar 80 px out of the row: 4 lines stay.
    expect(fit(184, 80, 23)).toBe(4);
  });
  test("nothing sticks out: every line stays", () => {
    expect(fit(184, 0, 23)).toBe(8);
  });
  test("fewer than two lines would be left: 0, the bar docks instead", () => {
    expect(fit(69, 40, 23)).toBe(0);
  });
  test("unknown line height or empty prompt: 0", () => {
    expect(fit(184, 20, 0)).toBe(0);
    expect(fit(0, 20, 23)).toBe(0);
  });
});

// 5 Dec 2026: with a dense prompt the bar under the chips hid the words and
// Midjourney's own Rerun · Use · Trash row. Where that row exists, the rerun
// joins it as one button and its settings float above it.
describe("rerun joins Midjourney's own hover row", () => {
  const source = readFileSync(join(import.meta.dir, "..", "extension", "mj-rerun.js"), "utf8");
  test("place() tries Midjourney's row before the in-flow bar", () => {
    expect(source).toMatch(/const actions = actionRowOf\(row\);\s*if \(actions\) return float\(host, row, actions\);/);
  });
  test("the row is found by its Rerun button among three or more", () => {
    expect(source).toMatch(/space\(button\.textContent\)\.toLowerCase\(\) !== "rerun"/);
    expect(source).toMatch(/length >= 3\) return parent/);
  });
  test("the panel floats fixed on the body, so no clipping box cuts it", () => {
    expect(source).toMatch(/document\.body\.appendChild\(host\)/);
    expect(source).toMatch(/position:fixed/);
  });
  test("a full row gets the dice alone", () => {
    expect(source).toMatch(/actions\.scrollWidth > actions\.clientWidth \+ 1\) host\.__trigger\.dataset\.compact = "1"/);
  });
});

// 5 Dec 2026: a dice on every tile of Organize's grid.
// 22 Dec 2026: individual Midjourney folders (/folders/<id>) share the Create feed layout.
describe("rerun stays off picture grids", () => {
  const source = readFileSync(join(import.meta.dir, "..", "extension", "mj-rerun.js"), "utf8");
  test("Create, Imagine, and individual folder feeds enable rerun; Organize and Archive stay off", () => {
    expect(source).toMatch(/if \(!isRerunPage\(location\.pathname\)\) return clearRows\(\);/);
    expect(X.isRerunPage("/create")).toBe(true);
    expect(X.isRerunPage("/imagine")).toBe(true);
    expect(X.isRerunPage("/folders/d5a2b8f6-2118-429a-93a9-aadb4223e4d7")).toBe(true);
    expect(X.isRerunPage("/folders")).toBe(false);
    expect(X.isRerunPage("/organize")).toBe(false);
    expect(X.isRerunPage("/archive")).toBe(false);
    expect(X.isRerunPage("/explore")).toBe(false);
  });
  test("pictures with no prompt or settings beside them get no bar", () => {
    expect(source).toMatch(/if \(!row \|\| !row\.chips\) continue;/);
  });
});

// 21 Dec 2026: moodboard dock removed in 0.54.4 — Rerun random owns its own
// world selector, falls back to the active MJ Queue world, and survives hover-row
// redraws and missing job-status metadata.
describe("rerun random works without the removed moodboard dock", () => {
  const rerunSource = readFileSync(join(import.meta.dir, "..", "extension", "mj-rerun.js"), "utf8");
  const queueSource = readFileSync(join(import.meta.dir, "..", "extension", "mj-queue.js"), "utf8");
  const panelSource = readFileSync(join(import.meta.dir, "..", "extension", "mj-queue-panel.js"), "utf8");
  const fallback = g.SaveToGalleryMjRerun as unknown as {
    chipToFlag(text: string): string;
    commandFromTextAndChips(promptText: string, chips?: string[]): string;
  };

  test("bar renders an interactive world select and never references the deleted dock", () => {
    expect(rerunSource).toContain('<select class="pill world" aria-label="World"></select>');
    expect(rerunSource).not.toMatch(/Pick a world in the (moodboard )?dock/i);
    expect(queueSource).not.toMatch(/Pick a world in the dock/i);
  });

  test("DOM fallback reconstructs prompt and chips (both flag-first and value-first)", () => {
    expect(fallback.chipToFlag("16:9 AR")).toBe("--ar 16:9");
    expect(fallback.chipToFlag("25 chaos")).toBe("--chaos 25");
    expect(fallback.chipToFlag("600 strength")).toBe("--stylize 600");
    expect(fallback.chipToFlag("9 v")).toBe("--v 9");
    expect(fallback.chipToFlag("v9")).toBe("--v 9");
    expect(fallback.chipToFlag("raw")).toBe("--raw");
    expect(fallback.chipToFlag("hd")).toBe("--hd");
    expect(fallback.chipToFlag("ar 4:5")).toBe("--ar 4:5");
    expect(fallback.commandFromTextAndChips("Gothic cathedral in rain", ["16:9 AR", "600 strength", "raw", "9 v"])).toBe(
      "Gothic cathedral in rain --ar 16:9 --stylize 600 --raw --v 9",
    );
  });

  test("current Midjourney --flag chips are recognized and merged cleanly", () => {
    const liveChips = [
      "--ar 16:9 16:9",
      "--profile esga8jv DA 5",
      "--profile cqpqhny REALISM/COMMERCE",
      "--stylize 500 stylize 500",
      "--v 9 v9",
      "--raw raw",
      "--chaos 5 chaos 5",
    ];
    for (const chip of liveChips) expect(X.isChipText(chip)).toBe(true);
    expect(X.isChipText("--ar 16:9 16:9--profile esga8jv DA 5")).toBe(false);
    expect(fallback.commandFromTextAndChips("Crimson giant behind the wall", liveChips)).toBe(
      "Crimson giant behind the wall --ar 16:9 --stylize 500 --v 9 --raw --chaos 5 --profile esga8jv cqpqhny",
    );
  });

  test("folder tab title infers a default world when none is saved yet", () => {
    const worlds = [
      { key: "dear-annete", name: "DEAR ANNETE" },
      { key: "dear-annete-art-deco", name: "DEAR ANNETE — ART DECO" },
      { key: "dear-annete-3d", name: "DEAR ANNETE — 3D" },
      { key: "cassandra", name: "CASSANDRA" },
      { key: "november", name: "NOVEMBER" },
      { key: "the-end-of-eternity", name: "THE END OF ETERNITY" },
    ];
    expect(X.inferWorldFromTitle("DA FILM", worlds)).toBe("dear-annete");
    expect(X.inferWorldFromTitle("DA DECO", worlds)).toBe("dear-annete-art-deco");
    expect(X.inferWorldFromTitle("DA LACQUER 3D", worlds)).toBe("dear-annete-3d");
    expect(X.inferWorldFromTitle("CASSANDRA", worlds)).toBe("cassandra");
    for (const title of ["AIZEK", "AIZEK - Midjourney", "The End of Eternity", "End of Eternity"]) {
      expect(X.inferWorldFromTitle(title, worlds)).toBe("the-end-of-eternity");
    }
    expect(X.inferWorldFromTitle("AIZEK", [{ key: "universe-eternal" }])).toBe("");
    expect(X.inferWorldFromTitle("Midjourney", worlds)).toBe("");
  });

  test("Option+R Imagine-bar randomizer and multi-install ownership guard are present", () => {
    expect(rerunSource).toContain("randomizeImagineBar");
    expect(rerunSource).toContain('event.code !== "KeyR"');
    expect(rerunSource).toContain("claimOwnership");
    expect(rerunSource).not.toContain('document.querySelector(`.stg-rerun-host[');
  });

  test("floating feedback survives hover row teardown and runtime errors surface cleanly", () => {
    expect(rerunSource).toContain("host.__lastRect");
    expect(rerunSource).toContain("host.__clearHide");
    expect(rerunSource).toMatch(/catch \(err\) \{\s*say\(/);
  });

  test("MJ Queue panel syncs active world and offers Random mix in Requeue / Adjust", () => {
    expect(panelSource).toContain("syncQueueWorld");
    expect(panelSource).toContain('"stgMjqWorld"');
    expect(panelSource).toContain('"Random mix"');
  });
});
