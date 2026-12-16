import { describe, expect, test } from "bun:test";
import { reviewRoundLabels, type ReviewFolder, type ReviewItem } from "@/lib/review-client";
import { characterNav } from "@/lib/review-characters";

const folder = (id: string, area: string, name: string) =>
  ({ id, area, name, section: "characters", note: "Original folder note" }) as ReviewFolder;
const frame = (assetId: string, note: string) => ({ assetId, note }) as ReviewItem;
const pair = [frame("a", "Household · Zoë · Striped shirt"), frame("b", "Household · Zoë · Striped shirt")];

describe("review character navigation", () => {
  const family = folder("f", "Lineups", "Family");
  const lead = folder("l", "Lead", "Zoe");
  const town = folder("t", "Town", "Friends");
  const group = frame("group", "Household lineup");

  test("a larger study folder cannot displace the selected cast or change a shared folder", () => {
    const all = new Map([
      ["f", [group]],
      ["l", [...pair, frame("old", "Old study"), frame("archived", pair[0]!.note!)]],
      ["t", Array.from({ length: 10 }, (_, k) => frame(String(k), "Test · Someone else · Study"))],
    ]);
    const result = characterNav([family, lead, town], all, (id) => id === "archived");
    expect(result.hasRoster).toBe(true);
    expect(result.castCount).toBe(3);
    expect(result.total).toBe(14);
    expect(result.discarded.get("l")).toBe(1);
    expect(result.cast.get("l")).toEqual(pair);
    expect(result.areas.map((a) => a.area)).toEqual(["Lineups", "Household"]);
    expect(result.names.get("l")).toMatchObject({ name: "Zoë", note: "Striped shirt" });
    expect(lead).toMatchObject({ name: "Zoe", note: "Original folder note" });
  });

  test("an old round, a discarded lineup and an unrelated section cannot activate a roster", () => {
    const items = new Map([["l", pair], ["f", [group]]]);
    expect(characterNav([lead], items, () => false).hasRoster).toBe(false);
    expect(characterNav([family, lead], items, (id) => id === "group").hasRoster).toBe(false);
    const mixed = characterNav([family, { ...lead, section: "fantasies" }], items, () => false);
    expect(mixed.total).toBe(1);
    expect(mixed.hasRoster).toBe(false);
  });

  test("only the chosen sheets survive a reload, with the archived count still available", () => {
    const archived = Array.from({ length: 50 }, (_, k) => frame("retired" + k, "Previous design"));
    const items = new Map([["l", [...pair, ...archived]], ["f", [group]]]);
    const result = characterNav([family, lead], items, (id) => id.startsWith("retired"));
    expect(result.counts.get("l")).toBe(2);
    expect(result.discarded.get("l")).toBe(50);
    expect(result.total).toBe(3);
  });
});

describe("review draft labels", () => {
  const published = { number: 5, label: "v0.7", status: "published" as const };
  const draft = { number: 6, label: "v0.6", status: "draft" as const };
  test("continues after a manually numbered round and preserves the source label", () => {
    expect(reviewRoundLabels([published, draft]).map((v) => v.label)).toEqual(["v0.7", "v0.8"]);
    expect(draft.label).toBe("v0.6");
  });
  test("keeps explicit draft names and numbers beyond nine", () => {
    expect(reviewRoundLabels([published, { ...draft, label: "Approval" }])[1]?.label).toBe("Approval");
    expect(reviewRoundLabels([{ ...published, label: "v0.10" }, draft])[1]?.label).toBe("v0.11");
    expect(reviewRoundLabels([published])).toEqual([published]);
  });
});
