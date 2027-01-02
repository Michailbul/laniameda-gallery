import { makeFunctionReference } from "convex/server";
import { createCanonicalAdminClient, readFlag } from "./lib/canonical-convex-admin";

// Idempotently populates `mjQueueBatches` from existing `mjQueueItems` rows in
// small pages and marks `mjQueueBatchBackfill` v1 complete so `listQueue` and
// `resolveThreadBatch` read tiny summary rows instead of scanning up to 2,500
// full prompt documents (~3.5 MB) per call.
const backfill = makeFunctionReference<"mutation">("mjQueue:backfillBatchSummaries");
const status = makeFunctionReference<"query">("mjQueue:batchSummaryStatus");

type Progress = {
  complete: boolean;
  cursor: string | null;
  scanned: number;
  batchesSynced: number;
};

async function main() {
  const args = process.argv.slice(2);
  const batchSize = Number(readFlag(args, "batch-size") ?? 100);
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 250) {
    throw new Error("batch-size must be an integer between 1 and 250.");
  }

  const client = createCanonicalAdminClient();
  const before = (await client.query(status, {})) as Omit<Progress, "batchesSynced">;
  console.log(JSON.stringify({ phase: "before", ...before }));
  if (before.complete) return;

  let totalSynced = 0;
  let pages = 0;
  for (;;) {
    const progress = (await client.mutation(backfill, { batchSize })) as Progress;
    pages += 1;
    totalSynced += progress.batchesSynced;
    console.log(JSON.stringify({ phase: "page", pages, ...progress }));
    if (progress.complete) break;
  }

  console.log(JSON.stringify({ phase: "done", pages, totalSynced }));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
