import { beforeAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

beforeAll(async () => {
  await import("../extension/mj-queue-compose.js");
  await import("../extension/mj-queue.js");
});

// Exercise the actual panel and worker protocol without a Chrome profile or
// network. Expose handlers in this VM only, before UI event wiring.
type Request = { method: string; query?: Record<string, string>; body?: Record<string, unknown> };
function panel(reply: (request: Request) => unknown) {
  const script = readFileSync("extension/mj-queue-panel.js", "utf8");
  const source = script.slice(0, script.indexOf("  // ── Wiring")) +
    "globalScope.panel = { state, refresh, submitThreadEdit, rerunDraft, setScope, railOrder }; })(globalThis);";
  const stored: Record<string, unknown> = {};
  const scope = {
    SaveToGalleryMjQueue: Reflect.get(globalThis, "SaveToGalleryMjQueue"),
    SaveToGalleryMjQueueCompose: Reflect.get(globalThis, "SaveToGalleryMjQueueCompose"),
    URLSearchParams, location: { search: "" },
    chrome: {
      runtime: { sendMessage: (request: Request, cb: (response: unknown) => void) => cb(reply(request)) },
      storage: { local: { set: (values: Record<string, unknown>) => Object.assign(stored, values) } },
    },
    document: { getElementById: () => ({}) },
  };
  runInNewContext(source, scope);
  return {
    stored,
    ...(scope as typeof scope & { panel: {
      state: { head: string; headBatch: string; batchKey: string; scope: string; wide: boolean; batches: unknown[]; items: unknown[]; rerun: { values: Record<string, unknown> } };
      refresh(options: { quiet: boolean }): Promise<void>;
      rerunDraft(items: unknown[]): { values: Record<string, unknown> };
      submitThreadEdit(): Promise<void>;
      setScope(next: "open" | "all"): void;
      railOrder(): string[];
    } }).panel,
  };
}

const item = { id: "p", batchKey: "test", order: 1, prompt: "Room", status: "queued", params: "--ar 4:3", styleRefs: [] };
const list = { ok: true, batches: [{ batchKey: "test" }], items: [item], head: "new" };

test("a failed list or thread fetch retries until the changed revision loads", async () => {
  let lists = 0;
  let threads = 0;
  const { state, refresh } = panel(({ query }) => {
    if (query?.head) return { ok: true, head: "new" };
    if (query?.batch) return ++threads === 1 ? { ok: false } : { ...list, thread: { batchKey: "test" } };
    return ++lists === 1 ? { ok: false } : list;
  });
  Object.assign(state, { head: "old", headBatch: "test", batchKey: "test", items: [item] });
  for (const revision of ["old", "old", "new", "new"]) {
    await refresh({ quiet: true });
    expect(state.head).toBe(revision);
  }
  expect(lists).toBe(3);
  expect(threads).toBe(2);
});

test("an edit combining aspect and exp starts the follow-up from the saved recipe", async () => {
  const writes: unknown[] = [];
  const { state, submitThreadEdit, rerunDraft } = panel(({ query, body }) => {
    if (body?.action === "editThread") return { ok: true, changed: 1 };
    if (body?.action === "params") writes.push(body.items);
    if (query?.batch) return { ...list, items: [{ ...item, params: "--ar 16:9" }] };
    return list;
  });
  state.batchKey = "test";
  state.items = [item];
  state.rerun = rerunDraft(state.items);
  Object.assign(state.rerun.values, { ar: "16:9", arTouched: true, exp: "15", expTouched: true });
  await submitThreadEdit();
  expect(writes).toEqual([[{ itemId: "p", params: "--ar 16:9 --exp 15" }]]);
});

test("hiding done threads drops finished ones from the rail and moves wide selection to an open thread", () => {
  const { state, stored, setScope, railOrder } = panel(() => ({ ok: true, batches: [], items: [] }));
  state.wide = true;
  state.batches = [
    { batch: "World · Finished", batchKey: "world · finished", worldKey: "world", total: 4, queued: 0, injected: 0, sent: 4, skipped: 0, updatedAt: 20 },
    { batch: "World · Active", batchKey: "world · active", worldKey: "world", total: 4, queued: 2, injected: 0, sent: 2, skipped: 0, updatedAt: 10 },
  ];
  state.batchKey = "world · finished";
  expect(railOrder()).toEqual(["world · active", "world · finished"]);

  setScope("open");
  expect(state.scope).toBe("open");
  expect(stored.stgMjqScope2).toBe("open");
  expect(railOrder()).toEqual(["world · active"]);
  expect(state.batchKey).toBe("world · active");

  setScope("all");
  expect(state.scope).toBe("all");
  expect(stored.stgMjqScope2).toBe("all");
  expect(railOrder()).toEqual(["world · active", "world · finished"]);
});
