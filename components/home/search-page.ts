import {
  readSearchInstructions,
  searchInstructionsKey,
  searchRequestFromKey,
  splitSearchSteps,
  type SearchFolder,
} from "@/lib/search-instructions";
import type { Id } from "@/convex/_generated/dataModel";

/** How many ranked pieces a search reads at a time, in the palette and in the grid. */
export const SEARCH_PAGE_SIZE = 60;
/** A search by words that finds fewer than this has seen every match in the gallery (convex/assetKeywords.ts reads at least this many). */
export const WORD_HITS_AT_ONCE = 200;
/** Shorter than this asks nothing of the server. */
export const SEARCH_MIN_LENGTH = 3;

/**
 * The server arguments of a search typed in the palette. The grid builds the
 * same ones for the same words, so what the palette already fetched is what
 * the grid shows the moment Enter is pressed (see rememberedSearch).
 */
export const paletteSearchArgs = ({ ownerUserId, steps, folders, scope }: {
  ownerUserId: string;
  steps: string[];
  folders: SearchFolder[];
  scope: { folderIds: string[] } | null;
}) => {
  const request = searchRequestFromKey(
    searchInstructionsKey(readSearchInstructions(steps.flatMap((step) => splitSearchSteps(step, folders)), folders)),
  );
  if (request.phrasings.join(" / ").length < SEARCH_MIN_LENGTH) return null;
  return searchPageArgs({
    ownerUserId,
    request,
    // A world named in the words wins over the one that is open.
    folderIds: request.folderIds ?? scope?.folderIds,
  });
};

/** One shape for both callers: undefined keys are left out so the key matches. */
export const searchPageArgs = ({ ownerUserId, request, folderIds, modelName }: {
  ownerUserId: string;
  request: ReturnType<typeof searchRequestFromKey>;
  folderIds?: string[];
  modelName?: string;
}) => ({
  ownerUserId,
  scope: "mine" as const,
  ...(folderIds?.length ? { folderIds: folderIds as Id<"folders">[] } : {}),
  ...(modelName ? { modelName } : {}),
  ...(request.kind ? { kind: request.kind } : {}),
  ...(request.pieceType ? { pieceType: request.pieceType } : {}),
  ...(request.medium ? { medium: request.medium } : {}),
  ...(request.onlyLiked ? { onlyLiked: true } : {}),
  ...(request.exclude.length > 0 ? { exclude: request.exclude } : {}),
  ...(request.excludeTags ? { excludeTagNames: request.excludeTags } : {}),
  query: request.phrasings[0],
  ...(request.phrasings.length > 1 ? { alternatives: request.phrasings.slice(1) } : {}),
  ...(request.folderName ? { textHint: request.folderName } : {}),
  pageSize: SEARCH_PAGE_SIZE,
});

const TTL_MS = 60_000;
const KEEP = 24;
const answers = new Map<string, { at: number; answer: Promise<unknown> }>();

/** Runs a search once for the same arguments: a second asker gets the first answer. */
export function rememberedSearch<Args extends object, Result>(
  args: Args,
  run: (args: Args) => Promise<Result>,
): Promise<Result> {
  const key = JSON.stringify(args);
  const known = answers.get(key);
  if (known && Date.now() - known.at < TTL_MS) return known.answer as Promise<Result>;
  const answer = run(args);
  answers.set(key, { at: Date.now(), answer });
  answer.catch(() => answers.delete(key));
  while (answers.size > KEEP) answers.delete(answers.keys().next().value!);
  return answer;
}
