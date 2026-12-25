import { NextResponse } from "next/server";
import { makeFunctionReference } from "convex/server";

import { api } from "@/convex/_generated/api";
import { cleanMidjourneyMoodboardId } from "@/lib/moodboards";
import { getServerConvexClient } from "@/lib/server/convex";
import {
  resolveExtensionOwnerUserId,
  validateExtensionToken,
} from "@/lib/server/extension-auth";
import { clientErrorMessage } from "@/lib/server/route-error";

// Daily Style & Collection Spotlight catalog for the Midjourney extension:
// returns styles (including archived), moodboards, and collections with
// timestamps and cover thumbnails so the extension can draw 1 daily pick
// from the 45-day (1.5 month) window with a 10% chance to resurface archived/old items.

const listWorldsQuery = makeFunctionReference<"query">("worlds:listWorlds");
const listMoodboardsQuery = makeFunctionReference<"query">("moodboards:listMoodboards");
const listFoldersQuery = makeFunctionReference<"query">("folders:listFolders");

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Extension-Token",
};

const corsJson = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: CORS_HEADERS });

type WorldRow = { worldId: string; key: string; name: string };
type FolderRow = {
  _id: string;
  _creationTime?: number;
  updatedAt?: number;
  name?: string;
  description?: string;
  kind?: string;
  group?: string;
  parentFolderId?: string;
  memberCount?: number;
  worldKey?: string;
};
type BoardRow = {
  _id: string;
  _creationTime?: number;
  updatedAt?: number;
  name?: string;
  folderName?: string;
  styleTag?: string;
  status?: string;
  mjCode?: string;
  mjMoodboardId?: string;
  mjUrl?: string;
  itemCount?: number;
  previewItems?: Array<{ thumbUrl?: string; url?: string; kind?: string }>;
};

export async function GET(request: Request) {
  try {
    if (!validateExtensionToken(request)) {
      return corsJson({ error: "Unauthorized extension request." }, 401);
    }
    const ownerUserId = resolveExtensionOwnerUserId();
    const client = getServerConvexClient(ownerUserId);

    const [worldsRaw, boardsRaw, foldersRaw] = await Promise.all([
      client.query(listWorldsQuery, { ownerUserId }),
      client.query(listMoodboardsQuery, { ownerUserId }),
      client.query(listFoldersQuery, { ownerUserId }),
    ]);

    const worlds = (Array.isArray(worldsRaw) ? worldsRaw : []) as WorldRow[];
    const folders = (Array.isArray(foldersRaw) ? foldersRaw : []) as FolderRow[];
    const boards = (Array.isArray(boardsRaw) ? boardsRaw : []) as BoardRow[];

    const folderById = new Map(folders.map((f) => [String(f._id), f]));
    const items: Array<Record<string, unknown>> = [];

    // 1. Named styles across all worlds (including archived so the 10% archive pool works!)
    const styleResults = await Promise.allSettled(
      worlds.slice(0, 40).map((world) =>
        client.query(api.worldStyles.listStyles, {
          ownerUserId,
          world: world.key,
          includeArchived: true,
          coverLimit: 4,
        }),
      ),
    );

    const seenStyles = new Set<string>();
    for (const res of styleResults) {
      if (res.status !== "fulfilled" || !res.value?.styles) continue;
      for (const s of res.value.styles) {
        const sid = String(s.id);
        if (seenStyles.has(sid) || s.status === "merged") continue;
        seenStyles.add(sid);
        const shelf = s.shelfId ? folderById.get(String(s.shelfId)) : null;
        const thumbs = (s.covers ?? [])
          .map((c) => c.thumbUrl)
          .filter((u): u is string => Boolean(u))
          .slice(0, 4);
        const updatedAt = Number(
          (s as { updatedAt?: number }).updatedAt ||
            shelf?.updatedAt ||
            shelf?._creationTime ||
            0,
        );
        items.push({
          id: `style:${sid}`,
          kind: "style",
          name: s.name,
          subtitle: s.world?.name || s.family || "",
          line: s.line || s.recipe || "",
          status: s.status || "draft",
          archived: s.status === "archived",
          updatedAt,
          frameCount: s.frameCount ?? 0,
          recipeLabel: s.recipe || "",
          thumbs,
          galleryUrl: s.url || `https://gallery.laniameda.com/w/${s.world?.key || ""}/styles`,
        });
      }
    }

    // 2. Synced Midjourney moodboards (active + archived)
    for (const board of boards) {
      const idNum = cleanMidjourneyMoodboardId(board.mjMoodboardId ?? "");
      const code = board.mjCode?.trim() || (/^\d+$/.test(idNum) ? `m${idNum}` : "");
      const thumbs = (board.previewItems ?? [])
        .filter((it) => it.kind !== "video")
        .map((it) => it.thumbUrl || it.url || "")
        .filter(Boolean)
        .slice(0, 4);
      items.push({
        id: `moodboard:${String(board._id)}`,
        kind: "moodboard",
        name: board.name || "Untitled moodboard",
        subtitle: board.folderName || "Moodboard",
        line: board.styleTag ? `Tag: ${board.styleTag}` : "",
        status: board.status || "draft",
        archived: board.status === "archived",
        updatedAt: Number(board.updatedAt || board._creationTime || 0),
        frameCount: board.itemCount ?? thumbs.length,
        profileCodes: code ? [code] : [],
        thumbs,
        galleryUrl: `https://gallery.laniameda.com/moodboards/${String(board._id)}`,
        mjUrl: board.mjUrl || null,
      });
    }

    // 3. Style & curated collections (including Archived collections)
    for (const folder of folders) {
      if (folder.kind) continue; // skip storybooks
      const isStyleOrArchive =
        folder.group === "Styles" ||
        folder.group === "Moods" ||
        /\barchived?\b/i.test(folder.name || "") ||
        Boolean(folder.worldKey);
      if (!isStyleOrArchive) continue;
      if ((folder.memberCount ?? 0) < 3 && !/\barchived?\b/i.test(folder.name || "")) continue;
      const parent = folder.parentFolderId ? folderById.get(String(folder.parentFolderId)) : null;
      const galleryUrl = folder.worldKey
        ? `https://gallery.laniameda.com/w/${folder.worldKey}`
        : parent?.worldKey
          ? `https://gallery.laniameda.com/w/${parent.worldKey}/${String(folder._id)}`
          : `https://gallery.laniameda.com/w/${String(folder._id)}`;
      items.push({
        id: `collection:${String(folder._id)}`,
        kind: "collection",
        name: folder.name || "Collection",
        subtitle: parent?.name || (folder.worldKey ? "World" : "Collection"),
        line: (folder.description || "").slice(0, 140),
        status: /\barchived?\b/i.test(folder.name || "") ? "archived" : "active",
        archived: /\barchived?\b/i.test(folder.name || ""),
        updatedAt: Number(folder.updatedAt || folder._creationTime || 0),
        frameCount: folder.memberCount ?? 0,
        thumbs: [],
        galleryUrl,
      });
    }

    return corsJson({ ok: true, count: items.length, items });
  } catch (error) {
    return corsJson(
      { error: clientErrorMessage(error, "Could not load daily spotlight catalog.") },
      400,
    );
  }
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}
