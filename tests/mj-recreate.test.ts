import { describe, expect, test } from "bun:test";
import { recreateCommand, recreateNote, RECREATE_NOTE, RETIRED_PROFILES } from "../lib/mj-recreate";
import { buildImageEditMessages, parseImageEditAnswer, sourceStyleOf } from "../lib/mj-image-edit-chat";
import { editActionSchema } from "../lib/mj-image-edit-contract";
import { resolveActions } from "../lib/server/image-edit-run";

// A take made by the image model goes back through Midjourney: its content in
// words, the look from the frame the edit started from.
const FRAME = "https://s.mj.run/abc a girl on a street, hand-drawn animation --ar 3:2 --stylize 750 --sref 2204117733 --profile 2k7kjkp m7302x9 --v 8.2";
const TAKE = "https://media.laniameda.com/takes/t1.webp";
const WORDS = "A girl with a red backpack  stands by a blue door.";
const LOOK = "--stylize 750 --v 8.2 --sref 2204117733 --profile 2k7kjkp m7302x9";

describe("recreate a take in Midjourney", () => {
  test("the words carry the content, the original frame's codes carry the look, every code at the end", () => {
    const made = recreateCommand({ words: WORDS, command: FRAME, takeUrl: TAKE, attach: "none", width: 1440, height: 806 });
    expect(made.prompt).toBe(`A girl with a red backpack stands by a blue door. --ar 16:9 ${LOOK}`);
    expect(made.tail).toBe(`--ar 16:9 ${LOOK}`);
    expect(made.styled).toBe(true);
    // The frame's own image prompt and its words are not carried.
    expect(made.prompt).not.toContain("s.mj.run");
    expect(made.prompt).not.toContain("hand-drawn animation");
  });

  test("the take's own shape replaces the frame's --ar", () => {
    expect(recreateCommand({ words: WORDS, command: FRAME, width: 1440, height: 806 }).aspect).toBe("16:9");
    expect(recreateCommand({ words: WORDS, command: FRAME }).prompt).toContain("--ar 3:2");
  });

  test("the take rides as an image prompt or as the first style reference", () => {
    const image = recreateCommand({ words: WORDS, command: FRAME, takeUrl: TAKE, attach: "image", width: 1440, height: 806 });
    expect(image.prompt.startsWith(`${TAKE} A girl with a red backpack`)).toBe(true);
    expect(image.attach).toBe("image");
    const style = recreateCommand({ words: WORDS, command: FRAME, takeUrl: TAKE, attach: "sref", width: 1440, height: 806 });
    expect(style.prompt).toContain(`--sref ${TAKE} 2204117733`);
    expect(style.prompt.startsWith("A girl")).toBe(true);
  });

  test("a take with no address goes in words only; a frame with no codes still goes out as V8.2", () => {
    const bare = recreateCommand({ words: "A tower at night.", command: "a tower", takeUrl: "not a url", attach: "image" });
    expect(bare.attach).toBe("none");
    expect(bare.prompt).toBe("A tower at night. --v 8.2");
    expect(bare.styled).toBe(false);
  });

  test("a retired version becomes V8.2; Niji 8 stays as the frame had it", () => {
    expect(recreateCommand({ words: "A tower.", command: "a tower --v 8.1 --profile abc123" }).prompt).toBe("A tower. --v 8.2 --profile abc123");
    expect(recreateCommand({ words: "A tower.", command: "a tower --v 7 --stylize 250" }).prompt).toBe("A tower. --v 8.2 --stylize 250");
    expect(recreateCommand({ words: "A tower.", command: "a tower --niji 8 --profile abc123" }).prompt).toBe("A tower. --niji 8 --profile abc123");
  });

  test("a retired profile is never sent again, alone or stacked", () => {
    expect(RETIRED_PROFILES).toEqual(["nhwnqau", "n9iqix8"]);
    const stacked = recreateCommand({ words: "A street.", command: "a street --profile dfvmdw1 nhwnqau --v 8.2" });
    expect(stacked.prompt).toBe("A street. --v 8.2 --profile dfvmdw1");
    const alone = recreateCommand({ words: "A street.", command: "a street --profile n9iqix8 --v 8.2" });
    expect(alone.prompt).toBe("A street. --v 8.2");
    expect(alone.styled).toBe(false);
  });

  test("the describer is told to keep the staging literal; his note rides along", () => {
    expect(recreateNote()).toBe(RECREATE_NOTE);
    expect(recreateNote("   ")).toBe(RECREATE_NOTE);
    expect(recreateNote("  keep the dog  ")).toBe(`${RECREATE_NOTE} His note: keep the dog`);
    expect(RECREATE_NOTE).toContain("invent nothing");
  });
});

describe("the agent knows the original frame's look and this edit's references", () => {
  const run = { _id: "run-a", modelName: "Seedream 5.5", instruction: "Move her", count: 2, status: "done", estimateUsd: 0.07, source: {}, createdAt: 1,
    takes: [{ index: 0, status: "done", url: "https://i.example/a0.png" }, { index: 1, status: "done", url: "https://i.example/a1.png" }] };
  const context = {
    source: { url: "https://i.example/o.png", prompt: FRAME }, activeSource: { url: "https://i.example/a1.png", parentRunId: "run-a", parentIndex: 1 },
    draft: "", model: "seedream-5.5", savesTo: "CASSANDRA › Locations", messages: [], runs: [run],
    refs: [{ url: "https://i.example/dog.png", label: "the dog" }, { url: "https://i.example/coat.png" }],
  };

  test("the frame's command is split into words, profile codes and the other parameters", () => {
    expect(sourceStyleOf(FRAME)).toEqual({ words: "a girl on a street, hand-drawn animation", profileCodes: ["2k7kjkp", "m7302x9"], params: "--ar 3:2 --stylize 750 --v 8.2 --sref 2204117733", aspect: "3:2" });
    expect(sourceStyleOf(undefined)).toMatchObject({ words: "", profileCodes: [], params: "" });
  });

  test("references are numbered from image 2, as the edit model counts them, and sent as pictures", () => {
    const user = buildImageEditMessages(context as never, [], [])[1]!.content as Array<{ type: string; text?: string; image_url?: { url: string } }>;
    const facts = JSON.parse(user[0]!.text!);
    expect(facts.refs).toEqual([{ image: 2, label: "the dog" }, { image: 3, label: "reference" }]);
    expect(facts.editingNow).toBe("r1t2");
    expect(facts.savesTo).toBe("CASSANDRA › Locations");
    expect(facts.sourceStyle.profileCodes).toEqual(["2k7kjkp", "m7302x9"]);
    const shown = user.slice(1).map((part) => part.text || part.image_url!.url);
    expect(shown.slice(0, 8)).toEqual(["Original image:", "https://i.example/o.png", "Image being edited now (r1t2):", "https://i.example/a1.png",
      "Reference, image 2 (the dog):", "https://i.example/dog.png", "Reference, image 3:", "https://i.example/coat.png"]);
    // The take being edited is shown once, not again among the takes.
    expect(shown.filter((entry) => entry === "https://i.example/a1.png")).toHaveLength(1);
    expect(shown).toContain("https://i.example/a0.png");
  });

  test("a frame with no command of its own sends no look", () => {
    const user = buildImageEditMessages({ ...context, source: { url: "https://i.example/o.png" } } as never, [], [])[1]!.content as Array<{ text?: string }>;
    expect(JSON.parse(user[0]!.text!).sourceStyle).toBeUndefined();
  });

  test("the agent may offer: recreate a take, grow from it, queue a prompt now", () => {
    const answer = parseImageEditAnswer(JSON.stringify({ reply: "ok", actions: [
      { type: "recreate", take: "r1t2", attach: "sref", note: "closer" }, { type: "grow", idea: "night" }, { type: "queue", prompt: "A tower", now: true }] }));
    expect(answer.actions).toEqual([{ type: "recreate", take: "r1t2", attach: "sref", note: "closer" }, { type: "grow", idea: "night" }, { type: "queue", prompt: "A tower", now: true }]);
    const resolved = resolveActions(answer.actions, [run]);
    expect(resolved[0]).toEqual({ type: "recreate", take: { runId: "run-a", index: 1 }, attach: "sref", note: "closer" });
    for (const action of resolved) expect(editActionSchema.safeParse(action).success).toBe(true);
  });

  test("a recreate without a known take is dropped; the rest of the answer stays", () => {
    const answer = parseImageEditAnswer(JSON.stringify({ reply: "ok", actions: [{ type: "recreate" }, { type: "recreate", take: "r1t2", attach: "poster" }, { type: "grow" }] }));
    expect(answer.actions).toEqual([{ type: "grow" }]);
    expect(resolveActions([{ type: "recreate", take: "r9t1" }], [run])).toEqual([]);
  });
});

describe("the gallery tool list rides through Convex", () => {
  test("keys Convex refuses ($schema, $ref, _meta) are left out at every depth; the shapes stay", async () => {
    const { storable } = await import("../lib/server/image-edit-gallery");
    const schema = { $schema: "http://json-schema.org/draft-07/schema#", type: "object", _meta: 1,
      properties: { world: { type: "string", $comment: "x" }, list: { type: "array", items: [{ $ref: "#/a", type: "number" }] } }, required: ["world"] };
    expect(storable(schema)).toEqual({ type: "object", properties: { world: { type: "string" }, list: { type: "array", items: [{ type: "number" }] } }, required: ["world"] });
    expect(storable(null)).toBeNull();
    expect(storable("text")).toBe("text");
  });
});
