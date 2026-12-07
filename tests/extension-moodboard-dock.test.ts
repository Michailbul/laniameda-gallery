import { beforeAll, describe, expect, test } from "bun:test";

type Board = { name?: string; shortName?: string; mjCode?: string };
type Profile = { name: string; code: string };

type DockApi = {
  groupBoards: (boards: Board[]) => { label: string; boards: Board[] }[];
  orderProfiles: (profiles: Profile[], pins: string[]) => { main: Profile[]; more: Profile[] };
  liveProfiles: (profiles: Profile[]) => Profile[];
  groupOtherProfiles: (
    profiles: (Profile & { worlds?: string[] })[],
    worlds: { key: string; name: string }[],
    currentKey: string,
  ) => { key: string; name: string; profiles: Profile[] }[];
  DEFAULT_PROFILE_PINS: Record<string, string[]>;
  applyMoodboardToPrompt: (
    promptText: string,
    code: string,
    moodboardCodes: string[],
  ) => string;
  chipLabel: (
    board: { name?: string; shortName?: string; mjCode?: string },
    boards: { name?: string; shortName?: string; mjCode?: string }[],
  ) => string;
  toggleProfileInPrompt: (promptText: string, code: string) => string;
  flagCodes: (promptText: string) => string[];
  stickyCodes: (sticky: { board?: string | null; profiles?: string[] } | null, moodboardCodes: string[], profileCodes: string[]) => string[];
  withStickyFlag: (promptText: string, codes: string[]) => string | null;
  setProfileFlag: (promptText: string, codes: string[]) => string;
  readParams: (promptText: string) => string;
  setParams: (promptText: string, paramsText: string) => string;
  removeParams: (promptText: string, paramsText: string) => string;
  hasParams: (promptText: string, paramsText: string) => boolean;
  blockEdges: (
    bar: { top: number; bottom: number },
    rects: { top: number; bottom: number; width: number; height: number }[],
  ) => { top: number; bottom: number };
  composerRect: <R extends { top: number; bottom: number; left: number; right: number; width: number; height: number }>(
    bar: R,
    ancestors: R[],
  ) => R;
  snapshotImages: (board: {
    previews?: { thumbUrl?: string; url?: string }[];
    thumbUrl?: string | null;
  }) => string[];
};

const getApi = () =>
  (globalThis as typeof globalThis & { SaveToGalleryMoodboardDock: DockApi })
    .SaveToGalleryMoodboardDock;

beforeAll(async () => {
  await import("../extension/mj-randomize.js");
  await import("../extension/moodboard-dock.js");
});

// The functions added on 17 Nov 2026 (presets applied themselves, the dock's
// pieces did not go away, ⌥R reroll).
type DockApi2 = {
  cleanSticky: (stored: unknown) => Record<string, { board: string | null; boards: string[]; profiles: string[] }>;
  promptChange: (before: string | null, after: string, event: Record<string, unknown> | null) => string;
  presetOnto: (text: string, preset: { codes?: string[]; params?: string; packs?: string[] }, options?: Record<string, unknown>) => string;
  mixPool: (profiles: { name: string; code: string }[], moodboards: Board[]) => { profiles: string[]; boards: string[]; names: Record<string, string> };
  mixLabel: (mix: { profiles: string[]; boards: string[] }, names: Record<string, string>) => string;
  rerollPrompt: (
    prompt: string,
    current: string[],
    pool: { profiles: string[]; boards: string[] },
    mode: string,
    rng?: () => number,
  ) => { mix: { profiles: string[]; boards: string[]; codes: string[] }; text: string | null } | null;
  hotkeyVeto: (event: Record<string, unknown>, prompt: unknown, options?: { mac?: boolean }) => string;
  escapePlan: (open: Record<string, boolean>) => string[];
  removeStaleNodes: (root: unknown, instance: string) => number;
};
const api2 = () => getApi() as unknown as DockApi2;

const CODES = ["gms8ial", "88ji6bg", "5no6b1c"];
const apply = (prompt: string, code: string) =>
  getApi().applyMoodboardToPrompt(prompt, code, CODES);

describe("applyMoodboardToPrompt", () => {
  test("empty prompt becomes a bare flag", () => {
    expect(apply("", "88ji6bg")).toBe("-p 88ji6bg");
  });

  test("appends a flag when none exists", () => {
    expect(apply("a window --ar 2:3", "88ji6bg")).toBe(
      "a window --ar 2:3 -p 88ji6bg",
    );
  });

  test("does not add a second space after trailing whitespace", () => {
    expect(apply("a window ", "88ji6bg")).toBe("a window -p 88ji6bg");
  });

  test("keeps taste codes and puts the moodboard first", () => {
    expect(apply("a window --profile h2eu2z6 --ar 2:3", "88ji6bg")).toBe(
      "a window -p 88ji6bg h2eu2z6 --ar 2:3",
    );
  });

  test("swaps one moodboard code for another", () => {
    expect(apply("a window --profile 88ji6bg h2eu2z6", "5no6b1c")).toBe(
      "a window -p 5no6b1c h2eu2z6",
    );
  });

  test("second click clears the moodboard and keeps taste codes", () => {
    expect(apply("a window -p 88ji6bg h2eu2z6", "88ji6bg")).toBe(
      "a window -p h2eu2z6",
    );
  });

  test("second click removes the whole flag when nothing remains", () => {
    expect(apply("a window -p 88ji6bg --ar 2:3", "88ji6bg")).toBe(
      "a window --ar 2:3",
    );
    expect(apply("-p 88ji6bg", "88ji6bg")).toBe("");
    expect(apply("-p 88ji6bg --ar 2:3", "88ji6bg")).toBe("--ar 2:3");
  });

  test("merges several profile flags into the first", () => {
    expect(apply("a window --profile gms8ial --p h2eu2z6", "88ji6bg")).toBe(
      "a window -p 88ji6bg h2eu2z6",
    );
  });

  test("leaves other flags and image urls untouched", () => {
    const prompt =
      "https://s.mj.run/abc123 a window --stylize 100 --ar 2:3 --profile h2eu2z6";
    expect(apply(prompt, "88ji6bg")).toBe(
      "https://s.mj.run/abc123 a window --stylize 100 --ar 2:3 -p 88ji6bg h2eu2z6",
    );
  });
});

describe("chipLabel", () => {
  const boards = [
    { name: "DA FILM \u00b7 Golden", shortName: "Golden", mjCode: "88ji6bg" },
    { name: "DA CRIMSON PAINTED \u00b7 World", shortName: "World", mjCode: "csqchnb" },
    { name: "DA LACQUER 3D \u00b7 World", shortName: "World", mjCode: "h2rdly5" },
  ];

  test("keeps a unique short name", () => {
    expect(getApi().chipLabel(boards[0], boards)).toBe("Golden");
  });

  test("uses the prefix when two boards shorten to the same word", () => {
    expect(getApi().chipLabel(boards[1], boards)).toBe("CRIMSON PAINTED");
    expect(getApi().chipLabel(boards[2], boards)).toBe("LACQUER 3D");
  });
});

describe("snapshotImages", () => {
  test("uses the full image, then the thumb, with no repeats", () => {
    expect(
      getApi().snapshotImages({
        previews: [
          { thumbUrl: "a", url: "A" },
          { url: "b" },
          { thumbUrl: "A" },
        ],
      }),
    ).toEqual(["A", "b"]);
  });

  test("falls back to thumbUrl for older responses", () => {
    expect(getApi().snapshotImages({ thumbUrl: "t" })).toEqual(["t"]);
  });

  test("empty when the board has no pictures", () => {
    expect(getApi().snapshotImages({ previews: [], thumbUrl: null })).toEqual([]);
  });
});

describe("toggleProfileInPrompt", () => {
  const toggle = (prompt: string, code: string) => getApi().toggleProfileInPrompt(prompt, code);

  test("adds a profile flag to a prompt that has none", () => {
    expect(toggle("a tram at dusk", "h2eu2z6")).toBe("a tram at dusk -p h2eu2z6");
    expect(toggle("", "h2eu2z6")).toBe("-p h2eu2z6");
  });

  test("stacks a profile after the moodboard code and keeps every other flag", () => {
    expect(toggle("a tram --ar 16:9 -p 88ji6bg --s 600", "h2eu2z6")).toBe("a tram --ar 16:9 -p 88ji6bg h2eu2z6 --s 600");
  });

  test("removes the profile when it is already in the flag", () => {
    expect(toggle("a tram -p 88ji6bg h2eu2z6 --s 600", "h2eu2z6")).toBe("a tram -p 88ji6bg --s 600");
  });

  test("drops the flag when the profile was its only code", () => {
    expect(toggle("a tram -p h2eu2z6 --s 600", "h2eu2z6")).toBe("a tram --s 600");
  });

  test("merges split profile flags into one", () => {
    expect(toggle("a tram --profile 88ji6bg --s 600 -p 9ts8jmb", "h2eu2z6")).toBe("a tram -p 88ji6bg 9ts8jmb h2eu2z6 --s 600");
  });

  test("a moodboard switch keeps the profile that was added", () => {
    const withProfile = toggle("a tram -p 88ji6bg", "h2eu2z6");
    expect(apply(withProfile, "gms8ial")).toBe("a tram -p gms8ial h2eu2z6");
  });

  test("flagCodes lists every code in every profile flag", () => {
    expect(getApi().flagCodes("x -p 88ji6bg h2eu2z6 --s 6 --profile 9ts8jmb")).toEqual(["88ji6bg", "h2eu2z6", "9ts8jmb"]);
  });
});

describe("sticky selection", () => {
  const api = () => getApi();

  test("the board comes first, then the profiles, only while they exist", () => {
    expect(api().stickyCodes({ board: "88ji6bg", profiles: ["h2eu2z6", "gone123"] }, CODES, ["h2eu2z6", "9ts8jmb"])).toEqual(["88ji6bg", "h2eu2z6"]);
    expect(api().stickyCodes({ board: "oldcode", profiles: [] }, CODES, [])).toEqual([]);
    expect(api().stickyCodes(null, CODES, [])).toEqual([]);
  });

  test("a new prompt gets the remembered flag at its end", () => {
    expect(api().withStickyFlag("a tram at dusk ", ["88ji6bg", "h2eu2z6"])).toBe("a tram at dusk -p 88ji6bg h2eu2z6");
  });

  test("a prompt that already has a flag, or no words, is left alone", () => {
    expect(api().withStickyFlag("a tram -p 5no6b1c", ["88ji6bg"])).toBeNull();
    expect(api().withStickyFlag("   ", ["88ji6bg"])).toBeNull();
    expect(api().withStickyFlag("a tram", [])).toBeNull();
  });
});

describe("presets", () => {
  const prompt = "A tram at dawn --sref https://cdn.example/a.png --ar 3:2 --stylize 100 -p m7a1 p2 --raw";

  test("setProfileFlag puts exactly the preset's codes in one flag", () => {
    expect(getApi().setProfileFlag(prompt, ["m7a3", "p3"])).toBe(
      "A tram at dawn --sref https://cdn.example/a.png --ar 3:2 --stylize 100 -p m7a3 p3 --raw",
    );
    expect(getApi().setProfileFlag("A tram -p a -p b", ["c"])).toBe("A tram -p c");
    expect(getApi().setProfileFlag("A tram", ["c", "d"])).toBe("A tram -p c d");
  });

  test("setProfileFlag with no codes drops the flag", () => {
    expect(getApi().setProfileFlag(prompt, [])).toBe(
      "A tram at dawn --sref https://cdn.example/a.png --ar 3:2 --stylize 100 --raw",
    );
  });

  test("readParams keeps settings and skips image references and the profile flag", () => {
    expect(getApi().readParams(prompt)).toBe("--ar 3:2 --stylize 100 --raw");
    expect(getApi().readParams("A tram --seed 42 --v 8.2 --chaos 10")).toBe("--v 8.2 --chaos 10");
    // Never v8.1 (Michael, 15 Nov 2026), nor V7 or older: a dock preset sets --v 8.2.
    expect(getApi().readParams("A tram --v 8.1 --chaos 10")).toBe("--v 8.2 --chaos 10");
    expect(getApi().readParams("A tram --version 7")).toBe("--v 8.2");
  });

  test("setParams replaces the same setting under its short or long name", () => {
    expect(getApi().setParams(prompt, "--ar 16:9 --s 250")).toBe(
      "A tram at dawn --sref https://cdn.example/a.png -p m7a1 p2 --raw --ar 16:9 --s 250",
    );
    expect(getApi().setParams("", "--ar 16:9")).toBe("--ar 16:9");
    expect(getApi().setParams("A tram --sref https://x/a.png", "--s 50")).toBe("A tram --sref https://x/a.png --s 50");
  });

  test("hasParams compares values across short and long names", () => {
    const withPreset = getApi().setParams(prompt, "--ar 16:9 --s 250");
    expect(getApi().hasParams(withPreset, "--ar 16:9 --stylize 250")).toBe(true);
    expect(getApi().hasParams(prompt, "--ar 16:9")).toBe(false);
    expect(getApi().hasParams(prompt, "--raw")).toBe(true);
  });

  test("removeParams takes out only the preset's own values", () => {
    const withPreset = getApi().setParams(prompt, "--ar 16:9 --s 250");
    expect(getApi().removeParams(withPreset, "--ar 16:9 --s 250")).toBe(
      "A tram at dawn --sref https://cdn.example/a.png -p m7a1 p2 --raw",
    );
    expect(getApi().removeParams("A tram --ar 2:3", "--ar 16:9")).toBe("A tram --ar 2:3");
  });
});

describe("board families and main profiles", () => {
  const board = (name: string) => ({ name, mjCode: name });
  const names = (list: Board[]) => list.map((entry) => entry.name);

  test("a world with many boards shows them by family, singles under More", () => {
    const boards = [
      ...["Couture", "Crimson Valley", "Faces", "Golden", "World"].map((n) => board(`DA FILM \u00b7 ${n}`)),
      ...["Candle", "Night Dread", "Red Dread"].map((n) => board(`DA HALLOWEEN \u00b7 ${n}`)),
      board("Light-Beauty"),
      board("STYLE \u00b7 Lone"),
    ];
    const groups = getApi().groupBoards(boards);
    expect(groups.map((group) => group.label)).toEqual(["FILM", "HALLOWEEN", "MORE"]);
    expect(names(groups[2].boards)).toEqual(["Light-Beauty", "STYLE \u00b7 Lone"]);
  });

  test("a small world is one line without a label", () => {
    const boards = ["ART DECOcity", "DA DECO \u00b7 Daylight", "DA DECO \u00b7 World", "STYLE \u00b7 Anim"].map(board);
    expect(getApi().groupBoards(boards)).toEqual([{ label: "", boards }]);
    expect(getApi().groupBoards([])).toEqual([]);
  });

  test("Dear Annete's main profiles come first in Michael's order, the rest after", () => {
    const profiles = ["ANIM", "CINEMATIC", "DA 5", "DA V3", "DA v8", "DA v8.2", "DA4", "DEAR ANNETTE 2", "LOCATIONS", "LOVE"].map(
      (name) => ({ name, code: name.toLowerCase() }),
    );
    const { main, more } = getApi().orderProfiles(profiles, getApi().DEFAULT_PROFILE_PINS["dear-annete"]);
    expect(main.map((p) => p.name)).toEqual(["DA4", "DA 5", "DA V3", "DA v8.2", "DEAR ANNETTE 2", "CINEMATIC", "LOCATIONS"]);
    expect(more.map((p) => p.name)).toEqual(["ANIM", "DA v8", "LOVE"]);
  });

  test("without a matching pin every profile is main", () => {
    const profiles = [{ name: "ANIM", code: "a" }, { name: "DARI", code: "d" }];
    expect(getApi().orderProfiles(profiles, [])).toEqual({ main: profiles, more: [] });
    expect(getApi().orderProfiles(profiles, ["nothing"])).toEqual({ main: profiles, more: [] });
  });
});

describe("other worlds' profiles", () => {
  test("deleted profiles never show", () => {
    const list = [{ name: "CAS COAST (deleted in MJ)", code: "a" }, { name: "CAS Main 1", code: "b" }, { name: "x", code: "" }];
    expect(getApi().liveProfiles(list)).toEqual([{ name: "CAS Main 1", code: "b" }]);
  });

  test("one line per other world in world order, unused profiles last, the current world left out", () => {
    const worlds = [
      { key: "dear-annete", name: "DEAR ANNETE" },
      { key: "cassandra", name: "CASSANDRA" },
      { key: "andromeda-anya", name: "ANDROMEDA" },
    ];
    const profiles = [
      { name: "DA4", code: "d4", worlds: ["dear-annete"] },
      { name: "CAS Main 1", code: "c1", worlds: ["cassandra"] },
      { name: "GLOBAL", code: "g", worlds: [] },
      { name: "CAS GIRL (deleted in MJ)", code: "dg", worlds: ["cassandra"] },
    ];
    const lines = getApi().groupOtherProfiles(profiles, worlds, "cassandra");
    expect(lines.map((line) => [line.key, line.profiles.map((p) => p.name)])).toEqual([
      ["dear-annete", ["DA4"]],
      ["", ["GLOBAL"]],
    ]);
  });
});

describe("prompt block edges", () => {
  const bar = { top: 16, bottom: 70 };
  test("only the text box when nothing is attached", () => {
    const empty = [
      { top: 112, bottom: 112, width: 0, height: 0 },
      { top: 70, bottom: 70, width: 1339, height: 0 },
    ];
    expect(getApi().blockEdges(bar, empty)).toEqual({ top: 16, bottom: 70 });
  });

  test("attached images and queued jobs push the bottom edge down", () => {
    const shown = [
      { top: 78, bottom: 112, width: 400, height: 34 },
      { top: 112, bottom: 190, width: 300, height: 78 },
    ];
    expect(getApi().blockEdges(bar, shown)).toEqual({ top: 16, bottom: 190 });
  });

  test("a strip above the text box moves the top edge up", () => {
    const above = [{ top: 900, bottom: 960, width: 300, height: 60 }];
    expect(getApi().blockEdges({ top: 970, bottom: 1024 }, above)).toEqual({ top: 900, bottom: 1024 });
  });
});

// Measured on midjourney.com/imagine at 1600 px, 7 Dec 2026: the pill row
// (Image, Attachments, Styles, Personalization, Settings) sits at 80–108,
// outside the prompt box the dock used to measure (bottom 67).
describe("composer edges (7 Dec 2026)", () => {
  const box = (left: number, top: number, width: number, height: number) => ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
  });
  const bar = box(227, 17, 1338, 50);

  test("the dock measures the whole composer, pill row included", () => {
    const ancestors = [
      box(214, 16, 1362, 52), // the rounded prompt box
      box(214, 16, 1362, 92), // prompt box + pill row
      box(214, 16, 1362, 92),
      box(214, 16, 1362, 92),
      box(222, 16, 1366, 0), // an empty positioning wrapper: stop here
      box(206, 0, 1394, 900), // the page column
    ];
    const rect = getApi().composerRect(bar, ancestors);
    expect(rect.bottom).toBe(108);
    expect(rect.left).toBe(214);
    expect(rect.width).toBe(1362);
  });

  test("the page column never counts as the composer", () => {
    const ancestors = [box(214, 16, 1362, 92), box(206, 0, 1394, 900)];
    expect(getApi().composerRect(bar, ancestors).bottom).toBe(108);
  });

  test("a wider box stops the walk", () => {
    const ancestors = [box(0, 0, 1600, 120)];
    expect(getApi().composerRect(bar, ancestors)).toBe(bar);
  });

  test("narrow Create: the fixed bar's parent has no size, so the bar alone counts", () => {
    const fixed = box(12, 686, 736, 62);
    expect(getApi().composerRect(fixed, [box(0, 52, 0, 0), box(0, 52, 760, 748)])).toBe(fixed);
  });

  test("a box that does not hold the prompt stops the walk", () => {
    expect(getApi().composerRect(bar, [box(214, 40, 1362, 92)])).toBe(bar);
  });
});

describe("remembered selection (17 Nov 2026)", () => {
  test("old stored settings and packs of a preset are dropped; boards and profiles stay", () => {
    const stored = {
      "dear-annete": { board: "88ji6bg", profiles: ["h2eu2z6"], params: "--ar 16:9 --s 750", packs: ["film"] },
      andromeda: { boards: ["m1", "m2"], profiles: [] },
      broken: "x",
    };
    expect(api2().cleanSticky(stored)).toEqual({
      "dear-annete": { board: "88ji6bg", boards: ["88ji6bg"], profiles: ["h2eu2z6"] },
      andromeda: { board: "m1", boards: ["m1", "m2"], profiles: [] },
    });
    expect(api2().cleanSticky(null)).toEqual({});
  });

  test("two remembered moodboards (an extreme mix) both come back", () => {
    expect(getApi().stickyCodes({ boards: ["88ji6bg", "5no6b1c"], profiles: ["h2eu2z6"] } as never, CODES, ["h2eu2z6"])).toEqual([
      "88ji6bg",
      "5no6b1c",
      "h2eu2z6",
    ]);
  });
});

describe("promptChange: only Michael's own typing starts a prompt", () => {
  const typed = { isTrusted: true, inputType: "insertText" };
  test("a trusted keystroke into an empty prompt", () => {
    expect(api2().promptChange("", "a", typed)).toBe("typed");
    expect(api2().promptChange("-p 88ji6bg", "a -p 88ji6bg", typed)).toBe("typed");
  });
  test("pasted, dropped, autocorrected text is a whole prompt", () => {
    for (const inputType of ["insertFromPaste", "insertFromDrop", "insertReplacementText", "insertFromYank"]) {
      expect(api2().promptChange("", "a tram at dusk --ar 2:3", { isTrusted: true, inputType })).toBe("injected");
    }
  });
  test("text the extension writes (synthetic input, no inputType) gets nothing", () => {
    expect(api2().promptChange(null, "a tram --ar 2:3", { isTrusted: false })).toBe("injected");
    expect(api2().promptChange("", "a tram", { isTrusted: false, inputType: "insertText" })).toBe("injected");
  });
  test("typing into a prompt that already has words is an edit", () => {
    expect(api2().promptChange("a tram", "a trams", typed)).toBe("edit");
  });
  test("an input method still composing is not a start", () => {
    expect(api2().promptChange("", "a", { ...typed, isComposing: true })).toBe("injected");
    expect(api2().promptChange("", "", typed)).toBe("empty");
  });
});

describe("presetOnto", () => {
  const packsApi = {
    hasPack: (text: string, phrase: string) => text.includes(phrase),
    insertPack: (text: string, phrase: string) => ({ text: text.replace(/^(\S+(?: \S+)*?)( -p| --|$)/, `$1. ${phrase}$2`) }),
  };
  test("sets the codes and settings; leaves the words", () => {
    expect(api2().presetOnto("A tram -p old1 --ar 1:1", { codes: ["m1", "p1"], params: "--ar 16:9 --s 750" })).toBe(
      "A tram -p m1 p1 --ar 16:9 --s 750",
    );
  });
  test("packs only when the packs are at hand", () => {
    expect(api2().presetOnto("A tram", { codes: [], packs: ["film"] })).toBe("A tram");
    const find = (id: string) => (id === "film" ? { phrase: "Shot on film" } : null);
    expect(api2().presetOnto("A tram", { codes: [], packs: ["film"] }, { packsApi, findPack: find })).toContain("Shot on film");
  });
});

describe("reroll (⌥R)", () => {
  const profiles = [
    { name: "CINEMATIC", code: "p1" },
    { name: "DA4", code: "p2" },
    { name: "DA5", code: "p3" },
    { name: "AndromedaCartoon", code: "n9iqix8" },
    { name: "CAS COAST (deleted in MJ)", code: "gone1" },
  ];
  const boards = [
    { name: "DA FILM · Night", shortName: "Night", mjCode: "m1" },
    { name: "DA FILM · Gold", shortName: "Gold", mjCode: "m2" },
  ];
  function seeded(seed: number) {
    let s = seed >>> 0;
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 2 ** 32;
    };
  }

  test("the pool is the world's live profiles and moodboards with their names", () => {
    const pool = api2().mixPool(profiles, boards);
    expect(pool.profiles).toEqual(["p1", "p2", "p3", "n9iqix8"]);
    expect(pool.boards).toEqual(["m1", "m2"]);
    expect(pool.names.m1).toBe("Night");
    expect(pool.names.p1).toBe("CINEMATIC");
  });

  test("the note names the mix", () => {
    const names = { p1: "CINEMATIC", p2: "DA4", m1: "Night", m2: "Gold" };
    expect(api2().mixLabel({ profiles: ["p1", "p2"], boards: ["m1"] }, names)).toBe("CINEMATIC + DA4 · moodboard Night");
    expect(api2().mixLabel({ profiles: ["p1"], boards: ["m1", "m2"] }, names)).toBe("CINEMATIC · moodboards Night + Gold");
    expect(api2().mixLabel({ profiles: ["p2"], boards: [] }, names)).toBe("DA4");
  });

  test("words and every other setting stay; only the codes change; never AndromedaCartoon", () => {
    const pool = api2().mixPool(profiles, boards);
    const prompt = "A tram at dawn --sref https://cdn.example/a.png --ar 3:2 -p m1 p1 --s 750 --v 8.2";
    const rng = seeded(7);
    let current = ["m1", "p1"];
    for (let i = 0; i < 200; i += 1) {
      const result = api2().rerollPrompt(prompt, current, pool, "random", rng)!;
      expect(result.text).toBe(`A tram at dawn --sref https://cdn.example/a.png --ar 3:2 -p ${result.mix.codes.join(" ")} --s 750 --v 8.2`);
      expect(result.mix.codes).not.toContain("n9iqix8");
      expect(result.mix.profiles.length).toBeGreaterThanOrEqual(1);
      expect(result.mix.profiles.length).toBeLessThanOrEqual(2);
      expect(result.mix.boards.length).toBeLessThanOrEqual(1);
      // Each press gives a different mix.
      expect([...result.mix.codes].sort().join(" ")).not.toBe([...current].sort().join(" "));
      current = result.mix.codes;
    }
  });

  test("extreme takes up to 3 profiles and 2 moodboards", () => {
    const pool = api2().mixPool(profiles, boards);
    const rng = seeded(3);
    let most = 0;
    for (let i = 0; i < 200; i += 1) {
      const result = api2().rerollPrompt("A tram", [], pool, "extreme", rng)!;
      expect(result.mix.profiles.length).toBeLessThanOrEqual(3);
      expect(result.mix.boards.length).toBeLessThanOrEqual(2);
      most = Math.max(most, result.mix.boards.length);
    }
    expect(most).toBe(2);
  });

  test("a prompt with no flag gets one before its settings", () => {
    const pool = api2().mixPool(profiles, boards);
    const result = api2().rerollPrompt("A tram --ar 3:2", [], pool, "random", seeded(5))!;
    expect(result.text).toBe(`A tram --profile ${result.mix.codes.join(" ")} --ar 3:2`);
  });

  test("an empty prompt gets no text: the mix is armed", () => {
    const pool = api2().mixPool(profiles, boards);
    const result = api2().rerollPrompt("", [], pool, "random", seeded(1))!;
    expect(result.text).toBeNull();
    expect(result.mix.codes.length).toBeGreaterThan(0);
  });
});

describe("hotkeyVeto", () => {
  const prompt = { nodeType: 1, tagName: "TEXTAREA" };
  const key = (extra: Record<string, unknown> = {}) => ({ isTrusted: true, key: "1", code: "Digit1", altKey: true, target: prompt, ...extra });
  test("Michael's own press in the prompt runs", () => {
    expect(api2().hotkeyVeto(key(), prompt)).toBe("");
  });
  test("synthetic presses, input methods and AltGr never run", () => {
    expect(api2().hotkeyVeto(key({ isTrusted: false }), prompt)).toBe("synthetic");
    expect(api2().hotkeyVeto(key({ isComposing: true }), prompt)).toBe("composing");
    expect(api2().hotkeyVeto(key({ keyCode: 229 }), prompt)).toBe("composing");
    const altGr = key({ getModifierState: (name: string) => name === "AltGraph" });
    expect(api2().hotkeyVeto(altGr, prompt)).toBe("altgraph");
    // On a Mac, Option is the dock's own modifier.
    expect(api2().hotkeyVeto(altGr, prompt, { mac: true })).toBe("");
  });
  test("typing in any other box (also inside a shadow root) never runs", () => {
    const search = { nodeType: 1, tagName: "INPUT", type: "text" };
    expect(api2().hotkeyVeto(key({ target: search }), prompt)).toBe("typing");
    const shadowHost = { nodeType: 1, tagName: "DIV" };
    const inner = { nodeType: 1, tagName: "INPUT", type: "search" };
    expect(api2().hotkeyVeto(key({ target: shadowHost, composedPath: () => [inner, shadowHost] }), prompt)).toBe("typing");
    const editable = { nodeType: 1, tagName: "DIV", isContentEditable: true };
    expect(api2().hotkeyVeto(key({ target: editable }), prompt)).toBe("typing");
    const checkbox = { nodeType: 1, tagName: "INPUT", type: "checkbox" };
    expect(api2().hotkeyVeto(key({ target: checkbox }), prompt)).toBe("");
  });
});

describe("escapePlan", () => {
  test("Esc closes the open pieces first, all at once", () => {
    expect(api2().escapePlan({ menu: true, snapshot: true, dock: true })).toEqual(["menu", "snapshot"]);
  });
  test("with nothing open, Esc puts the dock away; a note always goes", () => {
    expect(api2().escapePlan({ dock: true, note: true })).toEqual(["dock", "note"]);
    expect(api2().escapePlan({ dock: false })).toEqual([]);
  });
});

describe("removeStaleNodes", () => {
  test("nodes of an older copy go, ours stay", () => {
    const removed: string[] = [];
    const node = (name: string, instance?: string) => ({ name, dataset: instance ? { stgInstance: instance } : {}, remove: () => removed.push(name) });
    const root = { querySelectorAll: () => [node("old dock", "aaa"), node("our dock", "me"), node("old packs bar"), node("old sheet", "bbb")] };
    expect(api2().removeStaleNodes(root, "me")).toBe(3);
    expect(removed).toEqual(["old dock", "old packs bar", "old sheet"]);
  });
});
