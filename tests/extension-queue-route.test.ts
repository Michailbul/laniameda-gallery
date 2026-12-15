import { afterAll, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";

const calls: { name: string; args: Record<string, unknown> }[] = [];
const oldToken = process.env.EXTENSION_API_TOKEN;
const oldOwner = process.env.EXTENSION_OWNER_USER_ID;
afterAll(() => {
  if (oldToken === undefined) delete process.env.EXTENSION_API_TOKEN;
  else process.env.EXTENSION_API_TOKEN = oldToken;
  if (oldOwner === undefined) delete process.env.EXTENSION_OWNER_USER_ID;
  else process.env.EXTENSION_OWNER_USER_ID = oldOwner;
});

mock.module("@/lib/server/convex", () => ({
  getServerConvexClient: () => ({
    async query(reference: unknown, args: Record<string, unknown>) {
      const name = getFunctionName(reference as never);
      calls.push({ name, args });
      return name === "mjQueue:queueHead" ? "revision" : { batches: [], items: [{ id: "p" }] };
    },
  }),
}));

test("the prompt bar reads one thread without a second read for the chat or owner queue", async () => {
  process.env.EXTENSION_API_TOKEN = "test-extension-token";
  process.env.EXTENSION_OWNER_USER_ID = "test-owner";
  const { GET } = await import("../app/api/extension/mj-queue/route");
  const url = "https://gallery.example/api/extension/mj-queue?batch=Room&omitBatches=1&itemsOnly=1";
  expect((await GET(new Request(url))).status).toBe(401);
  expect(calls).toHaveLength(0);
  const response = await GET(new Request(url, { headers: { "X-Extension-Token": "test-extension-token" } }));
  expect(await response.json()).toEqual({ ok: true, batches: [], items: [{ id: "p" }] });
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ name: "mjQueue:listQueue", args: { batch: "Room", omitBatches: true } });
});
