import { beforeAll, describe, expect, test } from "bun:test";

type Ref = { url?: string; code?: string; assetId?: string; weight?: number; label?: string };
type QueueApi = {
  nextQueued: (items: { id: string; status: string }[], afterId?: string | null, skipIds?: string[]) => { id: string } | null;
  jobIdsIn: (values: string[]) => Set<string>;
  promptNeedle: (item: { prompt: string }) => string;
  parseRefLines: (text: string, previous?: Ref[]) => Ref[];
  refLines: (refs: Ref[]) => string;
  threadName: (batch: Batch) => string;
  threadGroups: (batches: Batch[], scope?: string) => { label: string; left: number; threads: (Batch & { name: string; left: number; done: boolean })[] }[];
  threadOrder: (batches: Batch[], scope?: string) => string[];
  threadCounts: (batches: Batch[]) => { open: number; done: number; all: number };
  filterItems: (items: { id: string; status: string }[], filter: string, activeId?: string | null) => { id: string }[];
  filterCounts: (items: { id: string; status: string }[]) => Record<string, number>;
  requeueTargets: (items: { id: string; status: string; requeuedFrom?: string }[]) => { id: string }[];
  threadPromptTargets: (items: { id: string; status: string; run?: number; requeuedFrom?: string }[], mode?: string, fromRun?: number | null) => { id: string }[];
  recount: (batches: Batch[], items: { batchKey: string; status: string }[]) => Batch[];
  stylizeOf: (params?: string | null) => number | null;
  withStylize: (params: string | null | undefined, value: number) => string;
  threadStylize: (items: { status: string; params?: string | null }[]) => { count: number; value: number | null; mixed: boolean };
};
type Batch = { batch: string; batchKey: string; worldKey?: string; total: number; queued: number; injected: number; sent: number; skipped: number; updatedAt: number };
const batch = (name: string, worldKey: string | undefined, counts: Partial<Batch>, updatedAt: number): Batch => ({
  batch: name, batchKey: name.toLowerCase(), worldKey, total: 0, queued: 0, injected: 0, sent: 0, skipped: 0, updatedAt, ...counts,
});
const api = () => (globalThis as typeof globalThis & { SaveToGalleryMjQueue: QueueApi }).SaveToGalleryMjQueue;

beforeAll(async () => {
  await import("../extension/mj-queue.js");
});

describe("extension Midjourney queue helpers", () => {
  test("next queued item follows the last one, then wraps to the top", () => {
    const items = [
      { id: "a", status: "sent" }, { id: "b", status: "queued" }, { id: "c", status: "skipped" }, { id: "d", status: "queued" },
    ];
    expect(api().nextQueued(items, "b")?.id).toBe("d");
    expect(api().nextQueued(items, "d")?.id).toBe("b");
    expect(api().nextQueued(items, null)?.id).toBe("b");
    expect(api().nextQueued([{ id: "a", status: "sent" }], null)).toBeNull();
  });

  // 6 Dec 2026: Michael sent a prompt picked from the middle of a thread with
  // Enter; the bar got the thread's first open prompt instead of the next one.
  test("after a prompt from the middle, the one after it comes next", () => {
    const items = [
      { id: "a", status: "queued" }, { id: "b", status: "queued" }, { id: "c", status: "injected" }, { id: "d", status: "queued" },
    ];
    expect(api().nextQueued(items, "c", ["c"])?.id).toBe("d");
    expect(api().nextQueued(items, "d", ["d"])?.id).toBe("a");
    expect(api().nextQueued(items, "c", ["c", "d"])?.id).toBe("a");
    expect(api().nextQueued([{ id: "x", status: "injected" }], "x", ["x"])).toBeNull();
  });

  test("prompts left in the bar earlier still count as to send", () => {
    const stuck = [{ id: "a", status: "sent" }, { id: "b", status: "injected", params: "--stylize 300" }, { id: "c", status: "injected", params: "--stylize 300" }];
    expect(api().nextQueued(stuck, null)?.id).toBe("b");
    expect(api().nextQueued(stuck, "b")?.id).toBe("c");
    expect(api().filterCounts(stuck).open).toBe(2);
    expect(api().threadStylize(stuck)).toMatchObject({ count: 2, value: 300, mixed: false });
  });

  test("job ids come out of job links and CDN image URLs", () => {
    const ids = api().jobIdsIn([
      "/jobs/0C1E5A2B-1111-4a4a-9b9b-123456789abc?index=0",
      "https://cdn.midjourney.com/7d3f0000-2222-4b4b-8c8c-abcdefabcdef/0_1_384_N.webp",
      "https://example.com/nothing",
    ]);
    expect([...ids]).toEqual(["0c1e5a2b-1111-4a4a-9b9b-123456789abc", "7d3f0000-2222-4b4b-8c8c-abcdefabcdef"]);
  });

  test("reference lines keep gallery asset ids and weights", () => {
    const previous = [{ url: "https://r2.test/fleur.jpg", assetId: "k123", label: "Fleur De Leah" }];
    expect(api().parseRefLines("https://r2.test/fleur.jpg::2\n3534013297\n\nhttps://x.test/new.png", previous)).toEqual([
      { assetId: "asset:k123", url: "https://r2.test/fleur.jpg", weight: 2, label: "Fleur De Leah" },
      { code: "3534013297" },
      { url: "https://x.test/new.png" },
    ]);
    expect(api().refLines([{ url: "https://r2.test/a.jpg", weight: 2 }, { code: "123" }])).toBe("https://r2.test/a.jpg::2\n123");
  });

  test("the prompt needle is its first five words", () => {
    expect(api().promptNeedle({ prompt: "  The NAME Annete written by hand, iron-gall" })).toBe("the name annete written by");
  });

  test("a thread drops its world prefix under that world's group", () => {
    expect(api().threadName(batch("Dear Annete · the monster's hand · round 2", "dear-annete", {}, 1))).toBe("the monster's hand · round 2");
    expect(api().threadName(batch("Night lettering", "dear-annete", {}, 1))).toBe("Night lettering");
  });

  test("threads group by world; open ones first, newest first; finished ones fold away", () => {
    const batches = [
      batch("Dear Annete · old done", "dear-annete", { total: 3, sent: 3 }, 50),
      batch("Dear Annete · airship", "dear-annete", { total: 8, queued: 8 }, 10),
      batch("Dear Annete · hand", "dear-annete", { total: 8, queued: 5, injected: 1, sent: 2 }, 40),
      batch("Andromeda · kitchen", "andromeda", { total: 2, queued: 2 }, 99),
    ];
    const groups = api().threadGroups(batches, "all");
    expect(groups.map((group) => group.label)).toEqual(["DEAR ANNETE", "ANDROMEDA"]);
    expect(groups[0].threads.map((thread) => thread.name)).toEqual(["hand", "airship", "old done"]);
    expect(groups[0].left).toBe(14);
    expect(api().threadGroups(batches, "open")[0].threads.map((thread) => thread.name)).toEqual(["hand", "airship"]);
    expect(api().threadOrder(batches, "open")).toEqual(["dear annete · hand", "dear annete · airship", "andromeda · kitchen"]);
    expect(api().threadCounts(batches)).toEqual({ open: 3, done: 1, all: 4 });
    expect(api().threadCounts([batch("Only skipped", "dear-annete", { total: 2, skipped: 2 }, 1), batch("In bar", "dear-annete", { total: 1, injected: 1 }, 2)])).toEqual({ open: 1, done: 1, all: 2 });
  });

  test("a shared label prefix becomes a project group inside its world", () => {
    const batches = [
      batch("HEEL · the kitchen", "dear-annete-art-deco", { total: 4, queued: 4 }, 30),
      batch("HEEL · liked frames", "dear-annete-art-deco", { total: 9, queued: 9 }, 20),
      batch("Dear Annete · houses", "dear-annete-art-deco", { total: 2, sent: 2 }, 10),
    ];
    const groups = api().threadGroups(batches, "all");
    expect(groups.map((group) => group.label)).toEqual(["HEEL", "DEAR ANNETE ART DECO"]);
    expect(groups[0].threads.map((thread) => thread.name)).toEqual(["the kitchen", "liked frames"]);
    expect(api().threadGroups([batches[0]], "all")[0].label).toBe("DEAR ANNETE ART DECO");
  });

  test("filters keep the prompt in the bar in view and count each status", () => {
    const items = [
      { id: "a", status: "sent" }, { id: "b", status: "queued" }, { id: "c", status: "skipped" }, { id: "d", status: "injected" },
    ];
    expect(api().filterItems(items, "open").map((item) => item.id)).toEqual(["b", "d"]);
    expect(api().filterItems(items, "sent", "d").map((item) => item.id)).toEqual(["a", "d"]);
    expect(api().filterItems(items, "all").length).toBe(4);
    expect(api().filterCounts(items)).toEqual({ open: 2, sent: 1, skipped: 1, all: 4 });
  });

  test("thread counts follow the items on hand", () => {
    const batches = [batch("Hand", "dear-annete", { total: 2, queued: 2 }, 1), batch("Empty", "dear-annete", { total: 1, sent: 1 }, 1)];
    const items = [{ batchKey: "hand", status: "sent" }, { batchKey: "hand", status: "injected" }];
    const [hand, empty] = api().recount(batches, items);
    expect([hand.total, hand.queued, hand.injected, hand.sent, hand.skipped]).toEqual([2, 0, 1, 1, 0]);
    expect(empty.sent).toBe(1);
  });

  test("stylize slider: read, replace and summarise a thread", () => {
    const { stylizeOf, withStylize, threadStylize } = api();
    expect(stylizeOf("--ar 21:9 --stylize 300")).toBe(300);
    expect(stylizeOf("--s 600 --ar 2:3")).toBe(600);
    expect(stylizeOf("--ar 21:9 --sref 123")).toBeNull();
    expect(withStylize("--ar 21:9 --stylize 300 --raw", 750)).toBe("--ar 21:9 --raw --stylize 750");
    expect(withStylize("--s 600 --ar 2:3", 750)).toBe("--ar 2:3 --stylize 750");
    expect(withStylize("--ar 16:9 --sref 123", 1200)).toBe("--ar 16:9 --sref 123 --stylize 1000");
    expect(withStylize(null, 250)).toBe("--stylize 250");
    const summary = threadStylize([
      { status: "queued", params: "--stylize 300" }, { status: "queued", params: "--stylize 300" },
      { status: "queued", params: "--stylize 600" }, { status: "sent", params: "--stylize 900" },
    ]);
    expect(summary).toMatchObject({ count: 3, value: 300, mixed: true });
  });

  test("requeueTargets picks sent prompts once per root in original order, using the latest sent copy", () => {
    const items = [
      { id: "p1", status: "sent" },
      { id: "p2", status: "sent" },
      { id: "p3", status: "skipped" },
      { id: "p4", status: "queued" },
      { id: "p1-r2", status: "sent", requeuedFrom: "p1" },
      { id: "p2-q", status: "queued", requeuedFrom: "p2" },
    ];
    expect(api().requeueTargets(items).map((item) => item.id)).toEqual(["p1-r2", "p2"]);
    expect(api().requeueTargets([{ id: "a", status: "queued" }])).toEqual([]);
  });

  test("threadPromptTargets picks sent, deduplicated whole thread, or a specific run", () => {
    const items = [
      { id: "p1", status: "sent", run: 1 },
      { id: "p2", status: "sent", run: 1 },
      { id: "p3", status: "skipped", run: 1 },
      { id: "p4", status: "queued", run: 1 },
      { id: "p1-r2", status: "sent", run: 2, requeuedFrom: "p1" },
      { id: "p2-r2", status: "queued", run: 2, requeuedFrom: "p2" },
    ];
    expect(api().threadPromptTargets(items, "sent").map((item) => item.id)).toEqual(["p1-r2", "p2"]);
    expect(api().threadPromptTargets(items, "all").map((item) => item.id)).toEqual(["p1-r2", "p2-r2", "p4"]);
    expect(api().threadPromptTargets(items, "run", 1).map((item) => item.id)).toEqual(["p1", "p2", "p4"]);
    expect(api().threadPromptTargets(items, "run", 2).map((item) => item.id)).toEqual(["p1-r2", "p2-r2"]);
  });
});
