import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import { blendLanes, buildAssetFilter, searchAssets, visualLaneWeight } from "../convex/semanticSearch";
import { reindexAsset } from "../convex/semanticIndex";
import { callAsOwner } from "./helpers/call-as-owner";

const lane = (prefix: string, count: number, top: number, step: number, from = 0) =>
  Array.from({ length: count }, (_, index) => ({
    assetId: `assets:${prefix}${from + index}` as never,
    score: top - index * step,
  }));

describe("lane blend", () => {
  test("a piece both lanes rank high leads; one clear match in a single lane beats mediocre agreement", () => {
    // The lanes share their first 30 pieces, in the same order.
    const shared = lane("s", 30, 0.4, 0.002);
    const visual = [
      { assetId: "assets:standout" as never, score: 0.47 },
      ...shared,
      ...lane("v", 30, 0.33, 0.001),
    ];
    const text = [
      ...shared.map((hit, index) => ({ ...hit, score: 0.72 - index * 0.002 })),
      ...lane("t", 30, 0.65, 0.001),
    ];
    const blended = blendLanes({ visual, text });
    expect(visualLaneWeight(visual, text)).toBe(1);
    expect(blended[0]).toMatchObject({ assetId: "assets:s0", visualScore: 0.4, textScore: 0.72 });
    // Only the pixel lane found it, far ahead of that lane's other hits.
    const standout = blended.findIndex((hit) => hit.assetId === "assets:standout");
    const weakInBoth = blended.findIndex((hit) => hit.assetId === "assets:s29");
    expect(standout).toBeLessThan(weakInBoth);
    expect(blended.every((hit) => hit.score >= 0 && hit.score <= 1)).toBeTrue();
  });

  test("a pixel lane that shares nothing with the text lane is dropped for that query", () => {
    // A name the pixel model has never seen: 60 unrelated pictures.
    const visual = lane("noise", 60, 0.35, 0.0005);
    const text = lane("named", 60, 0.74, 0.002);
    expect(visualLaneWeight(visual, text)).toBe(0);
    const blended = blendLanes({ visual, text });
    expect(blended.map((hit) => hit.assetId)).toEqual(text.map((hit) => hit.assetId));
    expect(blended[0]!.score).toBeCloseTo(1);
  });

  test("a video is not marked down for having no pixels", () => {
    const shared = lane("s", 20, 0.4, 0.002);
    const text = [
      { assetId: "assets:video" as never, score: 0.8, textOnly: true },
      ...shared.map((hit, index) => ({ ...hit, score: 0.7 - index * 0.002 })),
    ];
    const blended = blendLanes({ visual: shared, text });
    expect(blended[0]!.assetId).toBe("assets:video" as never);
    expect(blended[0]).not.toHaveProperty("textOnly");
    expect(blended[0]).not.toHaveProperty("visualScore");
  });

  test("a single lane keeps its order with its best hit at 1", () => {
    const blended = blendLanes({ visual: lane("a", 3, 0.4, 0.05) });
    expect(blended.map((hit) => hit.assetId)).toEqual(["assets:a0", "assets:a1", "assets:a2"] as never);
    expect(blended[0]!.score).toBeCloseTo(1);
    expect(blended[0]).toMatchObject({ visualScore: 0.4 });
    expect(blendLanes({ text: [{ assetId: "assets:only" as never, score: 0.7 }] })[0]!.score).toBe(1);
  });
});

describe("asset filters", () => {
  const asset = (tagNames: string[], extra: Record<string, unknown> = {}) => ({
    _id: "assets:1" as never,
    kind: "image" as const,
    tagNames,
    folderIds: [],
    ...extra,
  });

  test("skill examples stay out of search unless their role is requested", () => {
    const example = asset([], { assetRole: "skill_example" });
    expect(buildAssetFilter({}, "mine")(example)).toBeFalse();
    expect(buildAssetFilter({ assetRole: "skill_example" }, "mine")(example)).toBeTrue();
    expect(buildAssetFilter({}, "mine")(asset([], { assetRole: "reference" }))).toBeTrue();
  });

  test("tag names match canonically; all / any / exclude", () => {
    const keep = buildAssetFilter(
      { tagNames: ["Golden Hour"], anyTagNames: ["x", "instagram"], excludeTagNames: ["draft"] },
      "mine",
    );
    expect(keep(asset(["golden-hour", "x"]))).toBeTrue();
    expect(keep(asset(["golden_hour", "pinterest"]))).toBeFalse();
    expect(keep(asset(["golden hour", "x", "Draft"]))).toBeFalse();
  });

  test("piece type accepts plural and still spellings", () => {
    expect(buildAssetFilter({ pieceType: "character" }, "mine")(asset(["Characters"]))).toBeTrue();
    expect(buildAssetFilter({ pieceType: "scene" }, "mine")(asset(["stills"]))).toBeTrue();
    expect(buildAssetFilter({ pieceType: "location" }, "mine")(asset(["character"]))).toBeFalse();
  });

  test("medium: animation is the tag, live action is everything else", () => {
    const animation = buildAssetFilter({ medium: "animation" }, "mine");
    const live = buildAssetFilter({ medium: "live-action" }, "mine");
    expect(animation(asset(["animation"]))).toBeTrue();
    expect(animation(asset(["animated"]))).toBeFalse();
    expect(live(asset(["animated"]))).toBeTrue();
    expect(live(asset(["Animation"]))).toBeFalse();
  });

  test("liked, starred and collection filters", () => {
    expect(buildAssetFilter({ onlyLiked: true }, "mine")(asset([], { isLiked: true }))).toBeTrue();
    expect(buildAssetFilter({ onlyLiked: true }, "mine")(asset([]))).toBeFalse();
    expect(buildAssetFilter({ onlyStarred: true }, "mine")(asset([], { starredAt: 5 }))).toBeTrue();
    // Super liked = ready to use: the owner's own search only.
    expect(buildAssetFilter({ onlySuperLiked: true }, "mine")(asset([], { isLiked: true, superLikedAt: 9 }))).toBeTrue();
    expect(buildAssetFilter({ onlySuperLiked: true }, "mine")(asset([], { isLiked: true }))).toBeFalse();
    expect(buildAssetFilter({ onlySuperLiked: true }, "public")(asset([], { isLiked: true, superLikedAt: 9 }))).toBeFalse();
    expect(
      buildAssetFilter({ folderId: "folders:1" as never }, "mine")(
        asset([], { folderIds: ["folders:1"] }),
      ),
    ).toBeTrue();
  });
});

describe("hybrid searchAssets", () => {
  beforeEach(() => {
    process.env.SEMANTIC_EMBEDDINGS_ENABLED = "true";
    process.env.SEMANTIC_EMBEDDING_DIMENSIONS = "3";
    process.env.GEMINI_API_KEY_AIPRO = "test-semantic-key";
  });
  afterEach(() => {
    delete process.env.SEMANTIC_EMBEDDINGS_ENABLED;
    delete process.env.SEMANTIC_EMBEDDING_DIMENSIONS;
    delete process.env.GEMINI_API_KEY_AIPRO;
  });

  const hydrated: Record<string, Record<string, unknown>> = {
    "assets:a": { _id: "assets:a", kind: "image", tagIds: [], tagNames: ["character"], folderIds: [], createdAt: 1 },
    "assets:b": { _id: "assets:b", kind: "image", tagIds: [], tagNames: ["location"], folderIds: [], createdAt: 2 },
    "assets:c": { _id: "assets:c", kind: "image", tagIds: [], tagNames: ["character", "animation"], folderIds: [], createdAt: 3 },
    "assets:v": { _id: "assets:v", kind: "video", tagIds: [], tagNames: [], folderIds: [], createdAt: 4 },
  };
  // A video has no pixels; its pixel-lane vector embeds its prompt text.
  const textOnlyDocs = new Set(["semanticDocuments:v"]);

  const makeCtx = (
    indexes: string[],
    lanes: Partial<Record<"by_embedding" | "by_text_embedding", Array<{ _id: string; _score: number }>>> = {},
  ) => ({
    vectorSearch: async (_table: string, index: "by_embedding" | "by_text_embedding") => {
      indexes.push(index);
      if (lanes[index]) return lanes[index];
      return index === "by_embedding"
        ? [
            { _id: "semanticDocuments:a", _score: 0.4 },
            { _id: "semanticDocuments:b", _score: 0.39 },
            { _id: "semanticDocuments:c", _score: 0.2 },
          ]
        : [
            { _id: "semanticDocuments:c", _score: 0.8 },
            { _id: "semanticDocuments:b", _score: 0.6 },
          ];
    },
    runQuery: async (_ref: unknown, args: unknown) => {
      const payload = args as {
        queryHash?: string;
        ids?: string[];
        items?: Array<{ assetId: string; score: number }>;
      };
      if (payload.queryHash) return [0.1, 0.2, 0.3];
      if (payload.ids) {
        return payload.ids.map((id) => ({
          _id: id,
          assetId: id.replace("semanticDocuments:", "assets:"),
          modality: textOnlyDocs.has(id) ? "text_only" : "multimodal_image",
        }));
      }
      if (payload.items) {
        return payload.items.map((item) => ({
          ...hydrated[item.assetId], ...item, ownerUserId: "278674008",
        }));
      }
      return null;
    },
    runMutation: async () => null,
  });

  test("hybrid queries both lanes and blends them", async () => {
    const indexes: string[] = [];
    const results = await callAsOwner(searchAssets)(makeCtx(indexes) as never, {
      scope: "mine",
      ownerUserId: "278674008",
      query: "clay character",
      limit: 10,
    });
    expect(indexes.sort()).toEqual(["by_embedding", "by_text_embedding"]);
    // c is the text lane's clear best and the pixel lane found it too.
    expect(results[0]).toMatchObject({ _id: "assets:c", visualScore: 0.2, textScore: 0.8 });
    expect(results.map((asset) => asset._id).sort()).toEqual(["assets:a", "assets:b", "assets:c"]);
  });

  test("a video's prompt text never enters the pixel lane", async () => {
    // Query-text vs the video's prompt-text outscores every real cross-modal
    // match. Left in the lane it would take the top slot from the pictures.
    const results = await callAsOwner(searchAssets)(
      makeCtx([], {
        by_embedding: [
          { _id: "semanticDocuments:v", _score: 0.7 },
          { _id: "semanticDocuments:a", _score: 0.4 },
          { _id: "semanticDocuments:b", _score: 0.39 },
        ],
        by_text_embedding: [
          { _id: "semanticDocuments:b", _score: 0.8 },
          { _id: "semanticDocuments:v", _score: 0.65 },
        ],
      }) as never,
      { scope: "mine", ownerUserId: "278674008", query: "rainy street", limit: 10 },
    );
    const ids = results.map((asset) => asset._id);
    // b leads (both lanes); a is found by its look; the video still ranks,
    // through its words, and below b.
    expect(ids[0]).toBe("assets:b");
    expect(ids).toContain("assets:a");
    expect(ids).toContain("assets:v");
    expect(results.find((asset) => asset._id === "assets:v")?.visualScore).toBeUndefined();
  });

  test("visual mode queries the pixel lane only", async () => {
    const indexes: string[] = [];
    await callAsOwner(searchAssets)(makeCtx(indexes) as never, {
      scope: "mine",
      ownerUserId: "278674008",
      query: "clay character",
      mode: "visual",
    });
    expect(indexes).toEqual(["by_embedding"]);
  });

  test("filters apply after the blend", async () => {
    const results = await callAsOwner(searchAssets)(makeCtx([]) as never, {
      scope: "mine",
      ownerUserId: "278674008",
      query: "clay character",
      pieceType: "character",
      medium: "animation",
    });
    // c scores low visually but is the only animated character.
    expect(results.map((asset) => asset._id)).toEqual(["assets:c"]);
  });
});

describe("text lane indexing", () => {
  test("a pixel-lane 429 still saves the text lane", async () => {
    process.env.SEMANTIC_EMBEDDINGS_ENABLED = "true";
    process.env.SEMANTIC_EMBEDDING_DIMENSIONS = "3";
    process.env.GEMINI_API_KEY_AIPRO = "test-semantic-key";
    const originalFetch = global.fetch;
    global.fetch = mock(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("storage.example")) {
        return new Response(new Uint8Array([1]), { headers: { "content-type": "image/png" } });
      }
      if (url.includes("gemini-embedding-001")) {
        return new Response(JSON.stringify({ embedding: { values: [0.4, 0.5, 0.6] } }), {
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("quota", { status: 429 });
    }) as unknown as typeof fetch;
    const writes: Array<Record<string, unknown>> = [];
    const retries: unknown[] = [];
    const ctx = {
      runQuery: async (_ref: unknown, args: unknown) =>
        (args as { sourceType?: string }).sourceType
          ? null
          : {
              assetId: "assets:2",
              ownerUserId: "278674008",
              kind: "image",
              contentType: "image/png",
              storageUrl: "https://storage.example/2.png",
              agentDescription: "Neon alley at night.",
              tagNames: [],
              isPublic: false,
              sourceUpdatedAt: 1,
            },
      runMutation: async (_ref: unknown, args: unknown) => {
        writes.push(args as Record<string, unknown>);
        return "semanticDocuments:2";
      },
      scheduler: {
        runAfter: async (_d: number, _r: unknown, args: unknown) => {
          retries.push(args);
          return null;
        },
      },
    };
    try {
      const result = await callAsOwner(reindexAsset)(ctx as never, { assetId: "assets:2" as never });
      expect(result.status).toBe("indexed");
      expect(result.retryScheduled).toBeTrue();
      const upsert = writes.find((w) => "searchText" in w)!;
      expect(upsert.textEmbedding).toEqual([0.4, 0.5, 0.6]);
      expect(upsert.embedding).toBeUndefined();
      expect(retries).toHaveLength(1);
    } finally {
      global.fetch = originalFetch;
      delete process.env.SEMANTIC_EMBEDDINGS_ENABLED;
      delete process.env.SEMANTIC_EMBEDDING_DIMENSIONS;
      delete process.env.GEMINI_API_KEY_AIPRO;
    }
  });

  const originalFetch = global.fetch;
  beforeEach(() => {
    process.env.SEMANTIC_EMBEDDINGS_ENABLED = "true";
    process.env.SEMANTIC_EMBEDDING_DIMENSIONS = "3";
    process.env.GEMINI_API_KEY_AIPRO = "test-semantic-key";
  });
  afterEach(() => {
    global.fetch = originalFetch;
    delete process.env.SEMANTIC_EMBEDDINGS_ENABLED;
    delete process.env.SEMANTIC_EMBEDDING_DIMENSIONS;
    delete process.env.GEMINI_API_KEY_AIPRO;
  });

  test("an image asset gets a pixel embedding plus a text embedding, and reuses both", async () => {
    const embedBodies: string[] = [];
    const embedUrls: string[] = [];
    global.fetch = mock(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("storage.example")) {
        return new Response(new Uint8Array([1, 2]), { headers: { "content-type": "image/png" } });
      }
      embedUrls.push(url);
      embedBodies.push(String(init?.body ?? ""));
      return new Response(JSON.stringify({ embedding: { values: [0.1, 0.2, 0.3] } }), {
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;

    const source = {
      assetId: "assets:1",
      ownerUserId: "278674008",
      kind: "image",
      contentType: "image/png",
      storageUrl: "https://storage.example/1.png",
      storageId: "_storage:1",
      agentDescription: "Clay character waves from a doorway.",
      tagNames: ["character", "animation"],
      isPublic: false,
      sourceUpdatedAt: 1,
    };
    let stored: Record<string, unknown> | null = null;
    const ctx = {
      runQuery: async (_ref: unknown, args: unknown) => {
        const payload = args as { assetId?: string; sourceType?: string };
        if (payload.sourceType) return stored;
        return source;
      },
      runMutation: async (_ref: unknown, args: unknown) => {
        const payload = args as Record<string, unknown>;
        if ("searchText" in payload) {
          stored = {
            ...(stored ?? {}),
            ...payload,
            embedding: payload.embedding ?? stored?.embedding,
            textEmbedding: payload.textEmbedding ?? stored?.textEmbedding,
          };
          return "semanticDocuments:1";
        }
        return null;
      },
      scheduler: { runAfter: async () => null },
    };

    const first = await callAsOwner(reindexAsset)(ctx as never, { assetId: "assets:1" as never });
    expect(first.status).toBe("indexed");
    expect(embedBodies).toHaveLength(2); // words + pixels
    // The text lane runs on its own model, first, as a retrieval document.
    expect(embedUrls[0]).toContain("gemini-embedding-001");
    expect(embedBodies[0]).toContain("Clay character waves from a doorway.");
    expect(embedBodies[0]).toContain("RETRIEVAL_DOCUMENT");
    expect(embedBodies[1]).toContain("inline_data");
    expect(stored!.searchText).toContain("Clay character waves");
    expect(stored!.textEmbedding).toEqual([0.1, 0.2, 0.3]);

    await callAsOwner(reindexAsset)(ctx as never, { assetId: "assets:1" as never });
    expect(embedBodies).toHaveLength(2); // nothing changed, nothing re-embedded
  });
});
