import { beforeAll, describe, expect, test } from "bun:test";
import { extractMjFolderIdFromUrl, mjFolderUrl, parseMjFolderId } from "../lib/mj-queue";

type FolderHelpers = {
  parseMjFolderId: (raw?: string | null) => string;
  extractMjFolderIdFromUrl: (rawUrl?: string | null) => string;
  mjFolderUrl: (folderId?: string | null) => string;
  shouldAutoNavigateFolder: (args?: {
    autoFolder?: boolean;
    onMidjourney?: boolean;
    currentFolderId?: string;
    targetFolderId?: string;
    hasUnsentOtherBar?: boolean;
    force?: boolean;
  }) => boolean;
};

const ext = () => (globalThis as typeof globalThis & { SaveToGalleryMjQueue: FolderHelpers }).SaveToGalleryMjQueue;

beforeAll(async () => {
  await import("../extension/mj-queue.js");
});

const SAMPLE_UUID = "11111111-2222-3333-4444-555555555555";
const OTHER_UUID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

describe("Midjourney target folder helpers (server + extension parity)", () => {
  test("parseMjFolderId accepts bare UUIDs and Midjourney folder URLs, rejecting junk", () => {
    const cases: Array<[string | null | undefined, string | undefined]> = [
      [SAMPLE_UUID, SAMPLE_UUID],
      [SAMPLE_UUID.toUpperCase(), SAMPLE_UUID],
      [`https://www.midjourney.com/folders/${SAMPLE_UUID}`, SAMPLE_UUID],
      [`https://midjourney.com/folders/${SAMPLE_UUID}?tab=all#top`, SAMPLE_UUID],
      ["https://www.midjourney.com/imagine", undefined],
      ["https://evil.example/folders/" + SAMPLE_UUID, undefined],
      ["not a folder id!", undefined],
      ["", undefined],
      [null, undefined],
    ];
    for (const [input, expected] of cases) {
      expect(parseMjFolderId(input)).toBe(expected);
      expect(ext().parseMjFolderId(input) || undefined).toBe(expected);
    }
  });

  test("extractMjFolderIdFromUrl reads only Midjourney /folders/<id> URLs", () => {
    expect(extractMjFolderIdFromUrl(`https://www.midjourney.com/folders/${SAMPLE_UUID}`)).toBe(SAMPLE_UUID);
    expect(ext().extractMjFolderIdFromUrl(`https://www.midjourney.com/folders/${SAMPLE_UUID}`)).toBe(SAMPLE_UUID);
    expect(extractMjFolderIdFromUrl("https://www.midjourney.com/imagine")).toBeUndefined();
    expect(ext().extractMjFolderIdFromUrl("https://www.midjourney.com/imagine")).toBe("");
    expect(extractMjFolderIdFromUrl(SAMPLE_UUID)).toBeUndefined();
    expect(ext().extractMjFolderIdFromUrl(SAMPLE_UUID)).toBe("");
  });

  test("mjFolderUrl builds canonical https://www.midjourney.com/folders/<id>", () => {
    expect(mjFolderUrl(SAMPLE_UUID)).toBe(`https://www.midjourney.com/folders/${SAMPLE_UUID}`);
    expect(ext().mjFolderUrl(SAMPLE_UUID)).toBe(`https://www.midjourney.com/folders/${SAMPLE_UUID}`);
    expect(mjFolderUrl(`https://midjourney.com/folders/${SAMPLE_UUID}`)).toBe(`https://www.midjourney.com/folders/${SAMPLE_UUID}`);
    expect(mjFolderUrl("bad")).toBeUndefined();
    expect(ext().mjFolderUrl("bad")).toBe("");
  });

  test("shouldAutoNavigateFolder is opt-in and never pulls you out of another open folder on browse", () => {
    // Default autoFolder is false → never navigate unasked!
    expect(ext().shouldAutoNavigateFolder({
      onMidjourney: true,
      currentFolderId: "",
      targetFolderId: SAMPLE_UUID,
    })).toBe(false);

    // Opted in on /imagine (no open folder) with a target folder → navigate!
    expect(ext().shouldAutoNavigateFolder({
      autoFolder: true,
      onMidjourney: true,
      currentFolderId: "",
      targetFolderId: SAMPLE_UUID,
    })).toBe(true);

    // Opted in, already working inside a different folder, non-forced browse → stay put!
    expect(ext().shouldAutoNavigateFolder({
      autoFolder: true,
      onMidjourney: true,
      currentFolderId: OTHER_UUID,
      targetFolderId: SAMPLE_UUID,
      force: false,
    })).toBe(false);

    // Opted in, already inside the target folder → stay put!
    expect(ext().shouldAutoNavigateFolder({
      autoFolder: true,
      onMidjourney: true,
      currentFolderId: SAMPLE_UUID.toUpperCase(),
      targetFolderId: SAMPLE_UUID,
    })).toBe(false);

    // Auto-folder toggled off → never navigate, even when forced!
    expect(ext().shouldAutoNavigateFolder({
      autoFolder: false,
      onMidjourney: true,
      currentFolderId: "",
      targetFolderId: SAMPLE_UUID,
      force: true,
    })).toBe(false);

    // Not on Midjourney → never hijack an unrelated browser tab!
    expect(ext().shouldAutoNavigateFolder({
      autoFolder: true,
      onMidjourney: false,
      currentFolderId: "",
      targetFolderId: SAMPLE_UUID,
      force: true,
    })).toBe(false);

    // Browsing another thread while an unsent prompt sits in the bar → wait until explicit force!
    expect(ext().shouldAutoNavigateFolder({
      autoFolder: true,
      onMidjourney: true,
      currentFolderId: "",
      targetFolderId: SAMPLE_UUID,
      hasUnsentOtherBar: true,
      force: false,
    })).toBe(false);
    expect(ext().shouldAutoNavigateFolder({
      autoFolder: true,
      onMidjourney: true,
      currentFolderId: OTHER_UUID,
      targetFolderId: SAMPLE_UUID,
      hasUnsentOtherBar: true,
      force: true,
    })).toBe(true);
  });

  test("Grow mjFolderFromPage captures the active Midjourney folder URL and clean title", async () => {
    await import("../extension/mj-expand.js");
    const expand = (globalThis as typeof globalThis & {
      SaveToGalleryExpand: { mjFolderFromPage: (href?: string, title?: string) => { mjFolderId: string; mjFolderName?: string } | null };
    }).SaveToGalleryExpand;
    expect(expand.mjFolderFromPage(`https://www.midjourney.com/folders/${SAMPLE_UUID}`, "DA DECO - Midjourney")).toEqual({
      mjFolderId: SAMPLE_UUID,
      mjFolderName: "DA DECO",
    });
    expect(expand.mjFolderFromPage(`https://www.midjourney.com/folders/${SAMPLE_UUID}`, "Midjourney")).toEqual({
      mjFolderId: SAMPLE_UUID,
    });
    expect(expand.mjFolderFromPage("https://www.midjourney.com/imagine", "Midjourney")).toBeNull();
  });
});
