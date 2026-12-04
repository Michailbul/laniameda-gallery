import { NextResponse } from "next/server";
import { z } from "zod";
import { api } from "@/convex/_generated/api";
import { getServerConvexClient } from "@/lib/server/convex";
import { resolveExtensionOwnerUserId, validateExtensionToken } from "@/lib/server/extension-auth";
import { clientErrorMessage } from "@/lib/server/route-error";
import { withWriterFallback } from "@/lib/server/writer-call";
import { DESCRIBE_LIMITS } from "@/lib/mj-describe";
import { LOCAL_WRITER_LIMITS } from "@/lib/local-writer";
import { WRITER_MODEL_KEYS, WRITER_PROVIDERS, WRITER_RULES_LIMIT } from "@/lib/writer-models";
import { RECREATE_ATTACH } from "@/lib/mj-image-edit-contract";
import { recreateCommand, recreateNote } from "@/lib/mj-recreate";

// The image edit card's "To Midjourney": a take (made by the image model) is
// described, and the description goes out as a Midjourney V8.2 command with
// the original frame's own codes put back (lib/mj-recreate.ts). Nothing is
// sent to Midjourney: the card puts the command in the Imagine bar or the queue.

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Extension-Token",
  "Cache-Control": "no-store",
};
const corsJson = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: CORS_HEADERS });

const bodySchema = z.object({
  /** The take at 1024 px, as a data URL or an https link. */
  image: z.string().min(12).max(DESCRIBE_LIMITS.image),
  /** The Midjourney command of the frame the edit started from: its codes carry the look. */
  command: z.string().max(6000).optional(),
  /** The take's public link, for `attach`. */
  takeUrl: z.string().url().max(2000).optional(),
  attach: z.enum(RECREATE_ATTACH).optional(),
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
  note: z.string().max(400).optional(),
  system: z.string().max(DESCRIBE_LIMITS.system).optional(),
  model: z.enum(WRITER_MODEL_KEYS).optional(),
  provider: z.enum(WRITER_PROVIDERS).optional(),
  rules: z.string().max(WRITER_RULES_LIMIT).optional(),
  local: z.object({
    stage: z.enum(["messages", "finish"]),
    raw: z.string().max(LOCAL_WRITER_LIMITS.raw).optional(),
    model: z.string().max(60).optional(),
    ms: z.number().nonnegative().optional(),
  }).optional(),
});

export const maxDuration = 300;

export async function POST(request: Request) {
  try {
    if (!validateExtensionToken(request)) return corsJson({ error: "Unauthorized extension request." }, 401);
    const ownerUserId = resolveExtensionOwnerUserId();
    const input = bodySchema.parse(await request.json().catch(() => null));
    const client = getServerConvexClient(ownerUserId);
    const { command, takeUrl, attach, note, ...describe } = input;
    const result = await withWriterFallback({ ...describe, note: recreateNote(note).slice(0, DESCRIBE_LIMITS.note) },
      (args) => client.action(api.promptEditRunner.describe, { ownerUserId, ...args }));
    // The Mac writes it: hand its messages back, the finish call composes.
    if ("local" in result) return corsJson({ ok: true, ...result });
    if (!result.words) return corsJson({ error: "The writer described the picture without a prompt. Try again." }, 400);
    const made = recreateCommand({ words: result.words, command, takeUrl, attach, width: input.width, height: input.height, title: result.title });
    return corsJson({ ok: true, ...made, model: result.model, provider: result.provider, ms: result.ms, notes: result.notes, systemPrompt: result.systemPrompt });
  } catch (error) {
    return corsJson({ error: clientErrorMessage(error, "Could not write the Midjourney prompt.") }, 400);
  }
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}
