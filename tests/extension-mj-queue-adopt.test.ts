import { beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/* eslint-disable @typescript-eslint/no-explicit-any */
const Q = () => (globalThis as unknown as { SaveToGalleryMjQueue: any }).SaveToGalleryMjQueue;

beforeAll(async () => {
  await import("../extension/mj-randomize.js");
  await import("../extension/mj-queue-compose.js");
  await import("../extension/mj-queue.js");
});

// 4 Dec 2026: Michael sent "From the high bank" with Enter; the page still
// remembered a prompt of another thread, dropped his as "another prompt", and
// nothing was marked or put in the bar after it.
describe("the queued prompt in the bar is found when the page lost track", () => {
  const words = "From the high bank: a broad still river under a clear cold blue sky, old stone houses";
  const base = { id: "a", batchKey: "t", order: 3, status: "injected", prompt: words, params: "--ar 9:16 --v 8.2" };
  const v1 = { ...base, id: "b", order: 3.1, status: "queued", imagePrompts: [{ url: "https://v3b.fal.media/files/b/x/one.png" }] };
  const v2 = { ...base, id: "c", order: 3.2, status: "queued", imagePrompts: [{ url: "https://v3b.fal.media/files/b/x/two.png" }] };
  const other = { id: "d", batchKey: "t", order: 4, status: "queued", prompt: "A red fox in snow, close-up, morning light", params: "" };

  test("a variant's picture picks that variant over its siblings", () => {
    const bar = `https://v3b.fal.media/files/b/x/two.png ${words} --ar 9:16 --v 8.2`;
    const scores = [base, v1, v2].map((item) => Q().adoptScore(bar, item, ""));
    expect(scores[2]).toBeGreaterThan(scores[0]);
    expect(scores[2]).toBeGreaterThan(scores[1]);
  });

  test("words with no picture pick the prompt with no picture", () => {
    const bar = `${words} --ar 9:16 --v 8.2 --draft`;
    const scores = [base, v1, v2].map((item) => Q().adoptScore(bar, item, ""));
    expect(scores[0]).toBeGreaterThan(scores[1]);
    expect(scores[0]).toBeGreaterThan(scores[2]);
  });

  test("the exact command wins and another prompt scores nothing", () => {
    const bar = `${words} --ar 9:16 --v 8.2`;
    expect(Q().adoptScore(bar, base, bar)).toBe(10);
    expect(Q().adoptScore(bar, other, "")).toBe(0);
  });

  const source = readFileSync(join(import.meta.dir, "..", "extension", "mj-queue.js"), "utf8");

  test("Enter with another remembered prompt adopts instead of dropping", () => {
    expect(source).toMatch(/if \(active && !sending && !belongsToItem\(area\.value, active\.item\)\) release\("other prompt"\);\s*if \(!active\) \{\s*void adoptAndSend/);
  });

  test("adoption looks beyond the panel's open thread", () => {
    expect(source).toMatch(/askBackground\(\{ method: "GET" \}\)/);
  });

  test("a bar still holding the prompt is never counted as sent", () => {
    expect(source).toMatch(/!needEmpty && !belongsToItem\(current\.value, item\)/);
    expect(source).not.toMatch(/value !== space\(command\)/);
  });

  test("one Midjourney job is given to one queued prompt only", () => {
    expect(source).toMatch(/claimedJobs\.add\(id\)/);
  });
});
