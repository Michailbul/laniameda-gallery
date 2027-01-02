import { describe, expect, test } from "bun:test";
import { clearProfiles, duplicateThread, restoreProfiles } from "../convex/mjThreads";
import { batchKeyOf, threadIdOf } from "../lib/mj-queue";

// Duplicate a Midjourney queue thread and clear its profiles (4 Dec 2026),
// against an in-memory table with the indexes the mutations read.

type Row = Record<string, unknown> & { _id: string; _creationTime: number };

function fixture() {
  const rows = new Map<string, Row>();
  let next = 0;
  const ctx = {
    auth: { getUserIdentity: async () => ({ subject: "owner" }) },
    db: {
      normalizeId: (table: string, id: string) => (id.startsWith(`${table}:`) ? id : null),
      get: async (id: string) => rows.get(id) ?? null,
      insert: async (table: string, value: Record<string, unknown>) => {
        next += 1;
        const id = `${table}:${next}`;
        rows.set(id, { ...value, _id: id, _creationTime: next });
        return id;
      },
      patch: async (id: string, value: Record<string, unknown>) => {
        const row = { ...rows.get(id)!, ...value };
        for (const key of Object.keys(value)) if (value[key] === undefined) delete row[key];
        rows.set(id, row);
      },
      query: (table: string) => ({
        withIndex: (_name: string, build: (q: unknown) => unknown) => {
          const fields: Array<[string, unknown]> = [];
          const q = { eq: (key: string, value: unknown) => { fields.push([key, value]); return q; } };
          build(q);
          const matches = () => [...rows.values()].filter((row) => row._id.startsWith(`${table}:`) && fields.every(([key, value]) => row[key] === value));
          const chain = {
            order: () => chain,
            take: async (n: number) => matches().slice(0, n),
            collect: async () => matches(),
            first: async () => matches()[0] ?? null,
          };
          return chain;
        },
      }),
    },
  };
  const call = <T,>(fn: unknown, args: Record<string, unknown>) =>
    (fn as { _handler(ctx: unknown, args: unknown): Promise<T> })._handler(ctx, { ownerUserId: "owner", ...args });
  const add = (batch: string, order: number, extra: Record<string, unknown> = {}) => {
    next += 1;
    const id = `mjQueueItems:${next}`;
    rows.set(id, {
      _id: id, _creationTime: next, ownerUserId: "owner", worldKey: "november", batch, batchKey: batchKeyOf(batch), order,
      title: `Shot ${order}`, prompt: `A copper-haired girl on the stairs, beat ${order}.`, note: `note ${order}`,
      imagePrompts: [{ url: `https://img.example/${order}.png` }], styleRefs: [{ code: "123456" }],
      profileCodes: ["cqpqhny", "abc1234"], params: "--ar 16:9 --stylize 350 --v 8.2",
      status: "queued", createdBy: "agent", createdAt: 1, updatedAt: 1, ...extra,
    });
    return id;
  };
  const thread = (batch: string) => [...rows.values()].filter((row) => row._id.startsWith("mjQueueItems:") && row.batch === batch).sort((a, b) => Number(a.order) - Number(b.order));
  return { rows, call, add, thread };
}

describe("duplicate a queue thread", () => {
  test("a new thread named · copy holds every prompt, queued, with no sent data", async () => {
    const f = fixture();
    const batch = "NOVEMBER · opening";
    f.add(batch, 1);
    f.add(batch, 2, { status: "sent", sentAt: 5, sentCommand: "/imagine …", jobId: "abcd1234-0000", ingestKey: "k2" });
    f.add(batch, 3, { status: "injected", injectedAt: 4, run: 2, requeuedFrom: "mjQueueItems:1" });
    const out = await f.call<{ batch: string; batchKey: string; threadId: string; count: number; from: string }>(duplicateThread, { batch });
    expect(out.batch).toBe("NOVEMBER · opening · copy");
    expect(out.count).toBe(3);
    expect(out.from).toBe(batch);
    expect(out.threadId).toBe(threadIdOf(out.batchKey));
    const copies = f.thread(out.batch);
    expect(copies.map((row) => row.order)).toEqual([1, 2, 3]);
    for (const [index, copy] of copies.entries()) {
      const source = f.thread(batch)[index]!;
      for (const key of ["prompt", "title", "note", "imagePrompts", "styleRefs", "profileCodes", "params", "worldKey"]) expect(copy[key]).toEqual(source[key]);
      expect(copy.status).toBe("queued");
      for (const key of ["sentAt", "sentCommand", "jobId", "ingestKey", "injectedAt", "run", "requeuedFrom", "archivedAt"]) expect(copy[key]).toBeUndefined();
    }
    // The original is untouched.
    expect(f.thread(batch).map((row) => row.status)).toEqual(["queued", "sent", "injected"]);
  });

  test("a taken copy label gets a number; a name, the latest run and no profiles are honoured", async () => {
    const f = fixture();
    const batch = "Thread";
    f.add(batch, 1);
    f.add(batch, 2, { run: 2 });
    const first = await f.call<{ batch: string }>(duplicateThread, { batch });
    const second = await f.call<{ batch: string }>(duplicateThread, { batch });
    expect([first.batch, second.batch]).toEqual(["Thread · copy", "Thread · copy · 2"]);
    const named = await f.call<{ batch: string; count: number }>(duplicateThread, { batch, name: "Fresh try", onlyLatestRun: true, clearProfiles: true });
    expect(named.batch).toBe("Fresh try");
    expect(named.count).toBe(1);
    expect(f.thread("Fresh try")[0]!.profileCodes).toEqual([]);
    expect(f.thread("Fresh try")[0]!.prompt).toBe("A copper-haired girl on the stairs, beat 2.");
  });

  test("an unknown thread is refused", async () => {
    const f = fixture();
    await expect(f.call(duplicateThread, { batch: "nothing here" })).rejects.toThrow("No Midjourney queue thread");
  });
});

describe("clear profiles", () => {
  test("prompts still to send lose every code; sent ones keep theirs; undo puts them back", async () => {
    const f = fixture();
    const batch = "Clear me";
    const open = f.add(batch, 1, { styleId: "worldStyles:9", styleLabel: "Cardigan set" });
    const sent = f.add(batch, 2, { status: "sent" });
    const bare = f.add(batch, 3, { profileCodes: [] });
    const out = await f.call<{ changed: number; leftAlone: number; before: Array<Record<string, unknown>> }>(clearProfiles, { batch });
    expect(out.changed).toBe(1);
    expect(out.leftAlone).toBe(1);
    expect(f.rows.get(open)!.profileCodes).toEqual([]);
    expect(f.rows.get(open)!.styleId).toBeUndefined();
    expect(f.rows.get(sent)!.profileCodes).toEqual(["cqpqhny", "abc1234"]);
    expect(f.rows.get(bare)!.profileCodes).toEqual([]);
    expect(out.before).toEqual([{ itemId: open, profileCodes: ["cqpqhny", "abc1234"], styleId: "worldStyles:9", styleLabel: "Cardigan set", presetId: undefined, presetLabel: undefined, runId: undefined }]);
    const back = await f.call<{ restored: number }>(restoreProfiles, { items: out.before });
    expect(back.restored).toBe(1);
    expect(f.rows.get(open)!.profileCodes).toEqual(["cqpqhny", "abc1234"]);
    expect(f.rows.get(open)!.styleLabel).toBe("Cardigan set");
  });

  test("one prompt only, by its mjq id", async () => {
    const f = fixture();
    const a = f.add("One", 1);
    const b = f.add("One", 2);
    const out = await f.call<{ changed: number }>(clearProfiles, { batch: "One", itemIds: [`mjq:${b}`] });
    expect(out.changed).toBe(1);
    expect(f.rows.get(a)!.profileCodes).toEqual(["cqpqhny", "abc1234"]);
    expect(f.rows.get(b)!.profileCodes).toEqual([]);
  });
});
