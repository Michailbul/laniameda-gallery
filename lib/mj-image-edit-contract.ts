import { z } from "zod";
import { WRITER_MODEL_KEYS, WRITER_PROVIDERS } from "./writer-models";

// The most one agent answer may spend running edits by itself, and the
// limit a thread starts with (Michael, 25 Nov 2026: "Run under a cap"; raised
// 9 Dec 2026: "let it be free … to generate any amount of images").
export const AGENT_CAP_MAX_USD = 10;
export const DEFAULT_AGENT_CAP_USD = 2;
// What one answer may start: separate runs (one per picture idea), each 1–4 takes.
export const AGENT_RUNS_MAX = 6;
export const AGENT_ACTIONS_MAX = 8;
export const AGENT_RUN_REFS_MAX = 12;
export const agentCapOf = (thread: { agentCapUsd?: number }) => thread.agentCapUsd ?? DEFAULT_AGENT_CAP_USD;

// Reference pictures a thread carries into every run (the edit models take up to six extra pictures).
export const EDIT_REFS_MAX = 6;
export const imageEditRefSchema = z.object({ url: z.string().url().max(2000).refine(s => s.startsWith("https://")), r2Key: z.string().max(500).optional(),
  mjJobId: z.string().max(80).optional(), mjIndex: z.number().int().min(0).max(15).optional(), label: z.string().max(80).optional() });
export const imageEditFrameSchema = z.object({ url: z.string().url().max(2000).refine(s => s.startsWith("https://")),
  r2Key: z.string().max(500).optional(), pageUrl: z.string().max(2000).optional(), mjJobId: z.string().max(80).optional(),
  mjIndex: z.number().int().min(0).max(15).optional(), prompt: z.string().max(6000).optional(), width: z.number().positive().optional(), height: z.number().positive().optional(),
  parentRunId: z.string().max(80).optional(), parentIndex: z.number().int().min(0).max(3).optional() });
export const takeRefSchema = z.object({ runId: z.string().min(1).max(80), index: z.number().int().min(0).max(3) });
export const imageEditUpdateSchema = z.object({ id: z.string().max(80), draft: z.string().max(2000).optional(), model: z.string().max(40).optional(),
  count: z.number().int().min(1).max(4).optional(), galleryEnabled: z.boolean().optional(), world: z.string().max(120).optional(), activeSource: imageEditFrameSchema.optional(),
  agentCapUsd: z.number().min(0).max(AGENT_CAP_MAX_USD).optional(), refs: z.array(imageEditRefSchema).max(EDIT_REFS_MAX).optional(),
  message: z.object({ id: z.string().min(1).max(100), role: z.enum(["michael", "agent"]), text: z.string().min(1).max(6000), prompt: z.string().max(2000).optional(),
    reads: z.array(z.string().max(160)).max(24).optional(), take: takeRefSchema.optional() }).optional() });
export const imageEditDraftSchema = z.object({ id: z.string().max(80), messageId: z.string().max(100), savesTo: z.string().max(200).optional(), model: z.enum(WRITER_MODEL_KEYS).optional(), provider: z.enum(WRITER_PROVIDERS).optional(), rules: z.string().max(12000).optional(),
  results: z.array(z.object({ name: z.string().max(100), result: z.string().max(40000) })).max(15).default([]),
  local: z.object({ stage: z.enum(["messages", "finish"]), raw: z.string().max(24000).optional(), model: z.string().max(60).optional(), ms: z.number().nonnegative().optional() }).optional() });

/**
 * What an edit is called in the list: the first thing he asked of it, else the
 * instruction of its run (a thread run without the agent), else the frame's own prompt.
 */
export function editThreadTitle(thread: { title: string; draft?: string; runIds?: unknown[]; messages?: Array<{ role: string; text: string }> }) {
  const asked = thread.messages?.find(m => m.role === "michael")?.text || (thread.runIds?.length ? thread.draft : "") || "";
  return asked.replace(/\s+/g, " ").trim().slice(0, 100) || thread.title;
}

// How a recreated take rides on its Midjourney prompt: as an image prompt, a style reference, or words only.
export const RECREATE_ATTACH = ["image", "sref", "none"] as const;
export type RecreateAttach = (typeof RECREATE_ATTACH)[number];

// What the agent may offer under an answer (see convex/mjImageEditValidators editAction).
export const editActionSchema = z.discriminatedUnion("type", [
  // A run: image 1 is the picture being edited, `take` or the original instead; `refs` are the
  // pictures the agent chose (image 2 …: "original", "r1t2", "image 3", or an https address it
  // read in the gallery), else the thread's own; `after` waits for that run of the same answer
  // (1 = its first run) and edits its first take; `runId` is the run it started.
  z.object({ type: z.literal("run"), prompt: z.string().min(1).max(2000), model: z.string().max(40).optional(), count: z.number().int().min(1).max(4).optional(), take: takeRefSchema.optional(),
    original: z.boolean().optional(), refs: z.array(z.string().max(2000)).max(AGENT_RUN_REFS_MAX).optional(), after: z.number().int().min(1).max(AGENT_RUNS_MAX).optional(), runId: z.string().max(80).optional() }),
  z.object({ type: z.literal("queue"), prompt: z.string().min(1).max(4000), title: z.string().max(120).optional(), take: takeRefSchema.optional(),
    profileCodes: z.array(z.string().min(1).max(40)).max(12).optional(), params: z.string().max(400).optional(), now: z.boolean().optional() }),
  z.object({ type: z.literal("save"), take: takeRefSchema, section: z.enum(["character", "location", "scene", "inspiration"]).optional() }),
  z.object({ type: z.literal("recreate"), take: takeRefSchema, attach: z.enum(RECREATE_ATTACH).optional(), note: z.string().max(400).optional() }),
  z.object({ type: z.literal("grow"), take: takeRefSchema.optional(), idea: z.string().max(400).optional() }),
]);
export type EditAction = z.infer<typeof editActionSchema>;
