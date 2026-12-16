import { afterEach, expect, test } from "bun:test";
import { classifyAsset } from "../convex/tagClassify";
import { FACET_QUESTIONS } from "../lib/facet-tags";
import { callAsOwner } from "./helpers/call-as-owner";

const originalFetch = global.fetch;
const keys = ["TAG_CLASSIFY_ENABLED", "GEMINI_API_KEY_AIPRO", "GEMINI_DECISIONS_ENABLED"] as const;
const env = { ...process.env };
afterEach(() => {
  global.fetch = originalFetch;
  for (const key of keys) {
    if (env[key] === undefined) delete process.env[key];
    else process.env[key] = env[key];
  }
});

test("tagging sends all facets together and records the model that answered", async () => {
  process.env.TAG_CLASSIFY_ENABLED = "true";
  process.env.GEMINI_DECISIONS_ENABLED = "true";
  process.env.GEMINI_API_KEY_AIPRO = "test-decision-key";
  const requests: RequestInit[] = [];
  global.fetch = (async (_input: unknown, init: RequestInit) => {
    if (init.method === "HEAD") return new Response(null, { headers: { "content-type": "image/webp" } });
    requests.push(init);
    return Response.json({ answers: {
      type: { choice: "location", confidence: 1 }, romance: { noul: 0 }, character_sheet: { noul: 1 },
    } });
  }) as unknown as typeof fetch;
  const saved: unknown[] = [];
  const ctx = {
    runQuery: async () => ({ classified: false, kind: "image", imageUrl: "https://img.example/street.webp" }),
    runMutation: async (_fn: unknown, args: unknown) => { saved.push(args); return ["location"]; },
  };
  const args = { assetId: "assets:test" };
  const result = await callAsOwner(classifyAsset)(ctx, args);
  expect(result.outcome).toBe("classified");
  expect(requests).toHaveLength(1);
  expect(new Headers(requests[0]!.headers).get("x-goog-api-key")).toBe("test-decision-key");
  const body = JSON.parse(String(requests[0]!.body));
  expect(body.model).toBe("gemini-decision-2");
  expect(Object.keys(body.questions)).toEqual(Object.keys(FACET_QUESTIONS));
  expect(saved[0]).toMatchObject({
    model: body.model, status: "done",
    answers: { type: { choice: "location", confidence: 1 }, romance: { p: 0 }, character_sheet: { p: 1 } },
  });

  process.env.GEMINI_DECISIONS_ENABLED = "false";
  expect((await callAsOwner(classifyAsset)(ctx, args)).outcome).toBe("disabled");
  expect(requests).toHaveLength(1);
  expect(saved).toHaveLength(1);
});
