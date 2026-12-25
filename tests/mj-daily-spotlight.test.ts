import { describe, expect, it } from "bun:test";
import core from "../extension/mj-daily-spotlight-core.js";

const DAY_MS = 24 * 60 * 60 * 1000;

describe("mj-daily-spotlight-core", () => {
  const now = Date.UTC(2026, 11, 25, 19, 0, 0);

  const sampleItems = [
    { id: "style:recent-1", kind: "style", name: "Loose Painted Vertical Family", status: "draft", updatedAt: now - 2 * DAY_MS },
    { id: "style:recent-2", kind: "style", name: "Rust Curtains", status: "ready", updatedAt: now - 40 * DAY_MS },
    { id: "style:old-1", kind: "style", name: "Old V8 Look", status: "ready", updatedAt: now - 60 * DAY_MS },
    { id: "style:arch-1", kind: "style", name: "Archived · Early Test", status: "archived", archived: true, updatedAt: now - 5 * DAY_MS },
    { id: "mj-folder:arch-2", kind: "collection", name: "DA DECO / DA DECO · V8.2 Archive (Oct–Nov)", updatedAt: now - 10 * DAY_MS },
  ];

  it("partitions items using the 45-day (1.5 month) window and archive flags", () => {
    const { recent, archive } = core.partitionPool(sampleItems, now);
    expect(recent.map((x: { id: string }) => x.id)).toEqual(["style:recent-1", "style:recent-2"]);
    expect(archive.map((x: { id: string }) => x.id)).toEqual([
      "style:old-1",
      "style:arch-1",
      "mj-folder:arch-2",
    ]);
  });

  it("draws from archive ~10% of the time and recent ~90% of the time", () => {
    let seed = 42;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    let archiveHits = 0;
    const trials = 4000;
    for (let i = 0; i < trials; i++) {
      const res = core.pickDailySpotlight(sampleItems, { nowMs: now, rng });
      if (res.pool === "archive") archiveHits++;
    }
    const ratio = archiveHits / trials;
    expect(ratio).toBeGreaterThan(0.08);
    expect(ratio).toBeLessThan(0.12);
  });

  it("avoids repeating recently shown IDs when alternatives exist", () => {
    const res = core.pickDailySpotlight(sampleItems, {
      nowMs: now,
      rng: () => 0.5, // >= 0.10 => recent pool
      recentIds: ["style:recent-1"],
    });
    expect(res.pool).toBe("recent");
    expect(res.item?.id).toBe("style:recent-2");
  });

  it("falls back to recent when no archived items exist", () => {
    const recentOnly = sampleItems.slice(0, 2);
    const res = core.pickDailySpotlight(recentOnly, {
      nowMs: now,
      rng: () => 0.01,
    });
    expect(res.pool).toBe("recent");
    expect(res.item).not.toBeNull();
  });

  it("builds a clean prompt snippet from profileCodes and srefs", () => {
    const snippet = core.buildPromptSnippet({
      profileCodes: ["pkdjfdf", "syleg2x"],
      srefs: ["https://s.mj.run/T-aK6_cCRKg"],
    });
    expect(snippet).toBe("--sref https://s.mj.run/T-aK6_cCRKg --profile pkdjfdf syleg2x --v 9");
  });
});
