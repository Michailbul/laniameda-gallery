// Concept or final (Michael, 8 Dec 2026): a concept is the composition and
// structure of a shot, made in Seedream 5.5; a final is the finished look,
// made through Midjourney from it. A frame with no stage set takes it from
// its model (stageOfModel); an agent or Michael can set it by hand.
export const REVIEW_STAGES = ["concept", "final"] as const;
export type ReviewStage = (typeof REVIEW_STAGES)[number];

/** The stage a frame's model means: Seedream = concept, Midjourney / Niji = final. */
export const stageOfModel = (modelName?: string | null): ReviewStage | undefined => {
  const model = (modelName ?? "").toLowerCase();
  if (!model) return undefined;
  if (model.includes("seedream")) return "concept";
  if (model.includes("midjourney") || model.includes("niji")) return "final";
  return undefined;
};
