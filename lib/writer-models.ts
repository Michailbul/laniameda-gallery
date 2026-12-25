// The models the Midjourney writer can run on (Grow, Describe, quick edit).
// One list for every writer tool: the extension's side panel picks the default
// and every call carries it. The art director picks where it runs: this Mac
// (the writer bridge), Cloud · fal or Cloud · Pika (`provider`, 22 Nov 2026);
// a call with a provider uses only that provider's routes and never switches
// to the other one by itself. A call without one (an older extension) tries
// fal first (its OpenRouter route), Pika when fal is blocked. `local` is the
// model id the writer bridge on the Mac runs (`claude -p --model …`); DeepSeek
// has none. Checked on fal and Pika on 19 Nov 2026.

export const WRITER_PROVIDERS = ["fal", "pika"] as const;
export type WriterProvider = (typeof WRITER_PROVIDERS)[number];
export const WRITER_PROVIDER_NAMES: Record<WriterProvider, string> = { fal: "fal", pika: "Pika" };
export const isWriterProvider = (value: unknown): value is WriterProvider =>
  typeof value === "string" && (WRITER_PROVIDERS as readonly string[]).includes(value);

export type WriterRoute = { provider: WriterProvider; model: string; label: string };
export type WriterModelInfo = {
  label: string;
  short: string;
  /** Reads pictures. Grow and Describe send one, so a text-only model hands them to Haiku. */
  vision: boolean;
  local?: string;
  hint: string;
  routes: WriterRoute[];
};

export const WRITER_MODEL_KEYS = ["haiku", "sonnet", "opus", "fable", "gemini", "deepseek"] as const;
export type WriterModel = (typeof WRITER_MODEL_KEYS)[number];

export const WRITER_MODELS: Record<WriterModel, WriterModelInfo> = {
  haiku: {
    label: "Haiku 5.5", short: "H", vision: true, local: "claude-haiku-5-5",
    hint: "Fast and cheap. The default.",
    routes: [
      { provider: "fal", model: "anthropic/claude-haiku-5.5", label: "Haiku 5.5" },
      { provider: "pika", model: "anthropic/claude-haiku-5.5", label: "Haiku 5.5 (Pika)" },
    ],
  },
  sonnet: {
    label: "Sonnet 5.6", short: "S", vision: true, local: "claude-sonnet-5-6",
    hint: "Better taste, a few seconds slower.",
    routes: [
      { provider: "fal", model: "anthropic/claude-sonnet-5.6", label: "Sonnet 5.6" },
      // Pika has no Sonnet 5.6 yet (25 Dec 2026).
      { provider: "pika", model: "anthropic/claude-sonnet-5.5", label: "Sonnet 5.5 (Pika)" },
    ],
  },
  opus: {
    label: "Opus 5.6", short: "O", vision: true, local: "claude-opus-5-6",
    hint: "The strongest writer. Slowest and dearest.",
    routes: [
      { provider: "fal", model: "anthropic/claude-opus-5.6", label: "Opus 5.6" },
      // Pika has no Opus 5.6 yet (25 Dec 2026).
      { provider: "pika", model: "anthropic/claude-opus-5.5", label: "Opus 5.5 (Pika)" },
    ],
  },
  fable: {
    label: "Fable 5.2", short: "F", vision: true, local: "claude-fable-5-2",
    hint: "Claude's most capable model.",
    routes: [
      { provider: "fal", model: "anthropic/claude-fable-5.2", label: "Fable 5.2" },
      { provider: "pika", model: "anthropic/claude-fable-5.2", label: "Fable 5.2 (Pika)" },
    ],
  },
  gemini: {
    label: "Gemini 4 Neon", short: "GN", vision: true,
    hint: "Google's Gemini 4 Neon. Reads pictures (Cloud · fal & Pika).",
    routes: [
      { provider: "fal", model: "google/gemini-4-neon", label: "Gemini 4 Neon" },
      { provider: "pika", model: "google/gemini-4-neon", label: "Gemini 4 Neon (Pika)" },
    ],
  },
  deepseek: {
    label: "DeepSeek V4.1", short: "DS", vision: false,
    hint: "Text only: quick edits. Grow and Describe use Haiku with it.",
    routes: [
      { provider: "fal", model: "deepseek/deepseek-v4.1-flash", label: "DeepSeek V4.1" },
      { provider: "fal", model: "deepseek/deepseek-v4.1", label: "DeepSeek V4.1" },
      { provider: "pika", model: "deepseek/deepseek-v4.1-flash", label: "DeepSeek V4.1 (Pika)" },
    ],
  },
};

export const isWriterModel = (value: unknown): value is WriterModel =>
  typeof value === "string" && (WRITER_MODEL_KEYS as readonly string[]).includes(value);

/**
 * The model a call runs on: the one asked for, Haiku when none is given, and
 * Haiku with a note when the call sends a picture to a text-only model.
 */
export function pickWriterModel(asked: unknown, needsVision: boolean): { model: WriterModel; note?: string } {
  const model: WriterModel = isWriterModel(asked) ? asked : "haiku";
  if (needsVision && !WRITER_MODELS[model].vision) {
    return { model: "haiku", note: `${WRITER_MODELS[model].label} cannot see pictures: Haiku 5.5 wrote this` };
  }
  return { model };
}

/** The routes a call may use: only the chosen provider's, or all of them (fal first) when none is chosen. */
export function writerRoutes(model: WriterModel, provider?: WriterProvider): WriterRoute[] {
  const routes = WRITER_MODELS[model].routes;
  return provider ? routes.filter((route) => route.provider === provider) : routes;
}

/** The model a provider runs for a writer model, in plain words ("Haiku 4.5" on Pika). */
export function cloudModelLabel(model: WriterModel, provider: WriterProvider): string {
  const route = writerRoutes(model, provider)[0];
  return (route?.label ?? WRITER_MODELS[model].label).replace(/\s*\((fal|Pika)\)$/, "");
}

/** What the extension lists in its model picker, with the model each cloud provider runs. */
export const writerModelList = () => WRITER_MODEL_KEYS.map((key) => {
  const { label, short, vision, local, hint } = WRITER_MODELS[key];
  const cloud = Object.fromEntries(WRITER_PROVIDERS.map((provider) => [provider, cloudModelLabel(key, provider)])) as Record<WriterProvider, string>;
  return { key, label, short, vision, local: Boolean(local), hint, cloud };
});

/** Longest custom system prompt the extension may send for one tool. */
export const WRITER_RULES_LIMIT = 60_000;
