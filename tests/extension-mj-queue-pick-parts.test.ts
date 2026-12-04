import { beforeAll, describe, expect, test } from "bun:test";

/* eslint-disable @typescript-eslint/no-explicit-any */
const Q = () => (globalThis as unknown as { SaveToGalleryMjQueue: any }).SaveToGalleryMjQueue;

beforeAll(async () => {
  await import("../extension/mj-randomize.js");
  await import("../extension/mj-queue-compose.js");
  await import("../extension/mj-queue.js");
});

const A = "https://x.test/a.png";
const B = "https://x.test/b.png";

describe("one piece into the Imagine bar", () => {
  test("a style ref goes in next to what is there, and out on the second click", () => {
    const one = Q().addPartToBar("a girl on a beach --ar 3:4 --v 8.2", { kind: "sref", ref: { url: A } });
    expect(one.command).toBe(`a girl on a beach --sref ${A} --ar 3:4 --v 8.2`);
    expect(one.added).toBe(true);
    const two = Q().addPartToBar(one.command, { kind: "sref", ref: { url: B } });
    expect(two.command).toBe(`a girl on a beach --sref ${A} ${B} --ar 3:4 --v 8.2`);
    const out = Q().addPartToBar(two.command, { kind: "sref", ref: { url: A } });
    expect(out.command).toBe(`a girl on a beach --sref ${B} --ar 3:4 --v 8.2`);
    expect(out.added).toBe(false);
  });

  test("an image prompt goes first; an sref code works too", () => {
    const img = Q().addPartToBar("a boy --sref 123", { kind: "image", ref: { url: A } });
    expect(img.command).toBe(`${A} a boy --sref 123`);
    const code = Q().addPartToBar("a boy", { kind: "sref", ref: { code: "2973142295", weight: 2 } });
    expect(code.command).toBe("a boy --sref 2973142295::2");
  });

  test("the prompt replaces only the words", () => {
    const out = Q().addPartToBar(`${A} old words --sref ${B} --profile abc12 --ar 3:2`, { kind: "prompt", text: "new  words here" });
    expect(out.command).toBe(`${A} new words here --sref ${B} --profile abc12 --ar 3:2`);
    expect(Q().addPartToBar("", { kind: "prompt", text: "just words" }).command).toBe("just words");
  });

  test("a profile code toggles", () => {
    const on = Q().addPartToBar("a boy --profile aaa11 --ar 3:4", { kind: "profile", code: "bbb22" });
    expect(on.command).toBe("a boy --profile aaa11 bbb22 --ar 3:4");
    const off = Q().addPartToBar(on.command, { kind: "profile", code: "AAA11" });
    expect(off.command).toBe("a boy --profile bbb22 --ar 3:4");
    expect(off.added).toBe(false);
  });

  test("settings: a flag already in the bar takes the new value, the rest stay", () => {
    const out = Q().addPartToBar("a boy --ar 1:1 --chaos 5 --raw", { kind: "params", text: "--aspect 3:2 --stylize 600 --v 8.2" });
    expect(out.command).toBe("a boy --chaos 5 --raw --aspect 3:2 --stylize 600 --v 8.2");
    expect(Q().mergeParams("--s 100 --hd", "--stylize 750")).toBe("--hd --stylize 750");
  });

  test("nothing to add changes nothing", () => {
    expect(Q().addPartToBar("a boy", { kind: "prompt", text: " " }).changed).toBe(false);
    expect(Q().addPartToBar("a boy", { kind: "sref", ref: {} }).changed).toBe(false);
  });
});
