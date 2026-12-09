import { makeFunctionReference } from "convex/server";
import type { getServerConvexClient } from "@/lib/server/convex";
import { FAST_LIMITS, fastModelById, planFastRun } from "@/lib/mj-fast-helper";
import { AGENT_RUNS_MAX, agentCapOf, type EditAction } from "@/lib/mj-image-edit-contract";
import { runNames, type ImageEditAnswer } from "@/lib/mj-image-edit-chat";

type Client = ReturnType<typeof getServerConvexClient>;
type Frame = { url: string; r2Key?: string; pageUrl?: string; mjJobId?: string; mjIndex?: number; prompt?: string; width?: number; height?: number; parentRunId?: string; parentIndex?: number };
type Ref = { url: string; r2Key?: string; mjJobId?: string; mjIndex?: number };
type Thread = { _id: string; model: string; count: number; world?: string; agentCapUsd?: number; activeSource: Frame; refs?: Ref[] };
export type { Thread as AgentThread };
type Run = { _id: string; takes: Array<{ index: number; status: string; url?: string; width?: number; height?: number }> };

const startRun = makeFunctionReference<"mutation">("mjQuickRuns:startRun");
const update = makeFunctionReference<"mutation">("mjImageEdits:update");
const getRuns = makeFunctionReference<"query">("mjQuickRuns:getRuns");

// The thread's runs, newest last (getRuns takes 30 ids at a time).
export async function threadRuns(client: Client, ownerUserId: string, ids: string[]) {
  const recent = ids.slice(-30);
  return recent.length ? await client.query(getRuns, { ownerUserId, ids: recent }) : [];
}

// The agent's take names (r3t2) back to {runId, index}; unknown ones are dropped.
// A run on "original" edits the frame the thread started from.
export function resolveActions(actions: ImageEditAnswer["actions"], runs: Parameters<typeof runNames>[0]): EditAction[] {
  const { resolve } = runNames(runs);
  const out: EditAction[] = [];
  for (const action of actions) {
    const original = action.type === "run" && action.take === "original";
    const take = "take" in action && action.take && !original ? resolve(action.take) : undefined;
    if (action.type === "save" || action.type === "recreate") { if (take) out.push({ ...action, take }); continue; }
    const { take: _name, ...rest } = action; void _name;
    out.push({ ...rest, ...(take ? { take } : {}), ...(original ? { original: true } : {}) } as EditAction);
  }
  return out;
}

type Picture = { url: string; r2Key?: string; mjJobId?: string; mjIndex?: number; width?: number; height?: number };
type FullThread = Thread & { source: Frame };

/** A picture the agent named: "original", a take ("r2t1"), a thread reference ("image 3") or an https address. */
export function pictureFor(name: string, thread: FullThread, runs: Run[]): Picture | undefined {
  const text = name.trim();
  if (/^(the )?original$/i.test(text)) return thread.source;
  const ref = /^image\s*(\d{1,2})$/i.exec(text);
  if (ref) { const found = (thread.refs || [])[Number(ref[1]) - 2]; return found ? { ...found } : undefined; }
  const take = runNames(runs as Parameters<typeof runNames>[0]).resolve(text.toLowerCase());
  if (take) {
    const row = runs.find(r => r._id === take.runId)?.takes.find(t => t.index === take.index);
    return row?.status === "done" && row.url ? { url: row.url, width: row.width, height: row.height } : undefined;
  }
  return /^https:\/\/\S+$/.test(text) && text.length <= 2000 ? { url: text } : undefined;
}

/**
 * An edit the agent runs by itself, inside what is left of the answer's limit.
 * The request key makes a retried answer return the same run, never a second
 * one. `after` is a run of the same answer this one waits for and builds on.
 */
export async function runForAgent(client: Client, ownerUserId: string, thread: FullThread, runs: Run[],
  action: { prompt: string; model?: string; count?: number; take?: { runId: string; index: number }; original?: boolean; refs?: string[] }, requestKey: string,
  capUsd = agentCapOf(thread), after?: string): Promise<{ runId: string; estimateUsd: number } | { skipped: string }> {
  if (capUsd <= 0) return { skipped: "Agent runs are off for this edit." };
  const model = action.model && fastModelById(action.model) ? action.model : thread.model;
  const count = Math.min(FAST_LIMITS.count, Math.max(1, Math.floor(action.count || thread.count || 1)));
  // The pictures after the frame (image 2, image 3 …): the ones the agent chose, else the thread's own.
  const chosen = action.refs?.length ? action.refs.map(name => pictureFor(name, thread, runs)) : undefined;
  if (chosen?.some(p => !p)) return { skipped: `A reference it named is not there: ${action.refs!.filter((_, i) => !chosen[i]).join(", ")}.` };
  const refs: Picture[] = chosen ? (chosen as Picture[]) : (thread.refs || []).slice(0, FAST_LIMITS.refs);
  let source: Frame = action.original ? thread.source : thread.activeSource;
  if (action.take && !after) {
    const run = runs.find(r => r._id === action.take!.runId);
    const take = run?.takes.find(t => t.index === action.take!.index);
    if (!take || take.status !== "done" || !take.url) return { skipped: "That take is not ready." };
    source = { url: take.url, width: take.width, height: take.height, parentRunId: run!._id, parentIndex: take.index };
  }
  const plan = planFastRun({ modelId: model, instruction: action.prompt, count, refs: refs.length, width: source.width, height: source.height });
  if (!plan.ok) return { skipped: plan.error };
  if (plan.totalUsd > capUsd + 1e-9) return { skipped: `About $${plan.totalUsd.toFixed(2)}, over what is left of the agent's limit ($${capUsd.toFixed(2)}).` };
  const result = await client.mutation(startRun, {
    ownerUserId, threadId: thread._id, requestKey, model, instruction: plan.instruction, count,
    source: {
      ...(source.r2Key ? { r2Key: source.r2Key } : { url: source.url }),
      ...(source.mjJobId ? { mjJobId: source.mjJobId, mjIndex: source.mjIndex } : {}),
      ...(source.pageUrl ? { pageUrl: source.pageUrl } : {}),
      ...(source.prompt ? { prompt: source.prompt.slice(0, 6000) } : {}),
      ...(source.parentRunId ? { parentRunId: source.parentRunId, parentIndex: source.parentIndex } : {}),
      ...(source.width ? { width: source.width } : {}),
      ...(source.height ? { height: source.height } : {}),
    },
    refs: refs.slice(0, plan.refs).map(ref => ({ ...(ref.r2Key ? { r2Key: ref.r2Key } : { url: ref.url }),
      ...(ref.mjJobId ? { mjJobId: ref.mjJobId, mjIndex: ref.mjIndex } : {}) })),
    ...(thread.world ? { world: { key: thread.world } } : {}),
    ...(after ? { after } : {}),
  }) as { runId: string; estimateUsd: number };
  return { runId: result.runId, estimateUsd: result.estimateUsd };
}

/**
 * Every run of one answer, in order, inside the answer's limit: each starts by
 * itself while the money lasts; a step that waits for an earlier one starts
 * when that one lands. Returns the actions with the run each started.
 */
export async function runAllForAgent(client: Client, ownerUserId: string, thread: FullThread, runs: Run[], actions: EditAction[], keyBase: string) {
  let left = agentCapOf(thread);
  const started: Array<{ runId: string; estimateUsd: number }> = [];
  const skipped: string[] = [];
  const byOrder: Array<string | undefined> = [];
  const out: EditAction[] = [];
  let n = 0;
  for (const action of actions) {
    if (action.type !== "run" || n >= AGENT_RUNS_MAX) { out.push(action); continue; }
    const i = n++;
    const waitOn = action.after && action.after - 1 < i ? byOrder[action.after - 1] : undefined;
    if (action.after && !waitOn) { byOrder.push(undefined); skipped.push(`Run ${i + 1} waits for a run that did not start.`); out.push(action); continue; }
    const result = await runForAgent(client, ownerUserId, thread, runs, action, `${keyBase}:${i}`.slice(0, 100), left, waitOn);
    if ("runId" in result) { left -= result.estimateUsd; started.push(result); byOrder.push(result.runId); out.push({ ...action, runId: result.runId }); }
    else { byOrder.push(undefined); skipped.push(i ? `Run ${i + 1}: ${result.skipped}` : result.skipped); out.push(action); }
  }
  // The picture being edited follows the agent: the take its first run worked on.
  const first = out.find(a => a.type === "run" && a.runId && a.take && !a.after);
  if (first?.type === "run" && first.take) {
    const run = runs.find(r => r._id === first.take!.runId);
    const take = run?.takes.find(t => t.index === first.take!.index);
    if (take?.url) await client.mutation(update, { ownerUserId, id: thread._id, activeSource: { url: take.url, width: take.width, height: take.height, parentRunId: run!._id, parentIndex: take.index } }).catch(() => {});
  }
  return { actions: out, started, skipped: skipped.join(" ").slice(0, 300) };
}
