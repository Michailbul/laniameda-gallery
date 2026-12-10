import { NextResponse } from "next/server";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { convexTokenFor, resolveReviewViewer } from "@/lib/server/review-auth";
import { getServerConvexClient } from "@/lib/server/convex";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

// The art director adds his own pictures to a round from the review page.
// The browser puts each file in Convex storage first (a one-time upload
// address from review.generateUploadUrl; Convex takes uploads from any
// address, the R2 bucket does not), then posts the storage ids here. This
// route checks that the caller is the art director (review.uploadTarget
// answers null to anyone else), saves each file into the gallery as the
// owner, files it on the style's shelf (or the world), promotes it into the
// round being prepared in the chosen folder, style and kind, and throws the
// temporary copies away.
//
//   POST { storageIds: [{ storageId, fileName }], folderId, styleId?, stage? }

const noStore = { "Cache-Control": "no-store" };
const ID = /^[a-z0-9]{20,40}$/;
const MAX_FILES = 50;

const ingestAction = makeFunctionReference<"action">("ingest:ingestFromApi");

type Body = {
  files?: Array<{ storageId?: unknown; fileName?: unknown }>;
  folderId?: unknown;
  styleId?: unknown;
  stage?: unknown;
};

// The piece-type tag every gallery asset carries, by the review section.
const PIECE_TAG = { locations: "location", fantasies: "location", characters: "character", scenes: "scene" } as const;

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

export async function POST(request: Request, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  const viewer = await resolveReviewViewer();
  if (!viewer) return NextResponse.json({ error: "Sign in first." }, { status: 401, headers: noStore });

  const body = (await request.json().catch(() => null)) as Body | null;
  const files = (body?.files ?? [])
    .map((row) => ({ storageId: text(row?.storageId), fileName: text(row?.fileName).slice(0, 200) || undefined }))
    .filter((row) => ID.test(row.storageId));
  const folderId = text(body?.folderId);
  const styleId = text(body?.styleId);
  const stage = body?.stage === "concept" || body?.stage === "final" ? body.stage : undefined;
  if (files.length === 0 || files.length > MAX_FILES) {
    return NextResponse.json({ error: `Add between 1 and ${MAX_FILES} pictures.` }, { status: 400, headers: noStore });
  }
  if (!ID.test(folderId) || (styleId && !ID.test(styleId))) {
    return NextResponse.json({ error: "Choose a folder for the pictures." }, { status: 400, headers: noStore });
  }

  const convexUrl = process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!convexUrl) return NextResponse.json({ error: "Convex is not configured." }, { status: 500, headers: noStore });
  const viewerClient = new ConvexHttpClient(convexUrl);
  const token = convexTokenFor(viewer);
  if (token) viewerClient.setAuth(token);

  const storageIds = files.map((row) => row.storageId as Id<"_storage">);
  const target = await viewerClient.query(api.review.uploadTarget, { slug, storageIds }).catch(() => null);
  if (!target) return NextResponse.json({ error: "Only the art director can add pictures." }, { status: 403, headers: noStore });

  // The folder's section decides the piece-type tag.
  const folder = target.folders.find((row) => row.id === folderId);
  if (!folder) return NextResponse.json({ error: "That folder is not in this review." }, { status: 400, headers: noStore });

  const owner = getServerConvexClient(target.ownerUserId);
  const shelf = styleId ? target.shelves.find((row) => row.styleId === styleId)?.shelfFolderId : undefined;
  const filedIn = shelf ?? target.worldFolderId;
  const urls = new Map(target.files.map((row) => [row.storageId as string, row.url]));
  const sourceUrl = target.publicUrl?.replace(/\/+$/, "") || undefined;

  const assetIds: Id<"assets">[] = [];
  const failed: string[] = [];
  for (const file of files) {
    const url = urls.get(file.storageId);
    if (!url) {
      failed.push(file.fileName ?? file.storageId);
      continue;
    }
    try {
      const result = (await owner.action(ingestAction, {
        ownerUserId: target.ownerUserId,
        url,
        ...(sourceUrl ? { sourceUrl } : {}),
        ...(file.fileName ? { mediaFileName: file.fileName } : {}),
        ...(filedIn ? { folderId: filedIn } : {}),
        tagNames: [PIECE_TAG[folder.section]],
        ingestSource: "manual",
        ingestKey: `review-upload:${slug}:${file.storageId}`,
      })) as { assetId?: Id<"assets">; error?: string };
      if (result.assetId) assetIds.push(result.assetId);
      else failed.push(file.fileName ?? file.storageId);
    } catch {
      failed.push(file.fileName ?? file.storageId);
    }
  }

  let promoted: { added: number; updated: number; draftLabel: string } | null = null;
  let error: string | undefined;
  if (assetIds.length) {
    try {
      promoted = await owner.mutation(api.review.promote, {
        ownerUserId: target.ownerUserId,
        slug,
        assetIds,
        folderId: folderId as Id<"reviewFolders">,
        ...(styleId ? { styleId: styleId as Id<"worldStyles"> } : {}),
        ...(stage ? { stage } : {}),
        // His own pictures go straight into the round (approved).
        held: false,
      });
    } catch (cause) {
      error = cause instanceof Error ? cause.message.replace(/^[\s\S]*ConvexError: /, "").replace(/\s+at [\s\S]*$/, "") : "Promoting failed.";
    }
  }

  // The gallery keeps its own copy; the temporary uploads go.
  await viewerClient.mutation(api.review.dropUploads, { slug, storageIds }).catch(() => null);

  return NextResponse.json(
    {
      ok: !error && failed.length === 0,
      assetIds,
      added: promoted?.added ?? 0,
      updated: promoted?.updated ?? 0,
      draftLabel: promoted?.draftLabel,
      failed,
      ...(error ? { error } : {}),
    },
    { status: error && !assetIds.length ? 400 : 200, headers: noStore },
  );
}
