import type { SocialFormat, SocialPlatform, SocialStatus } from "./social-publications";

// What a queued post looks like once it is live, as plain rules the review page
// (/publications) draws from. They follow what the publishing tools send: the
// caption as written, hashtags under it on Instagram only (YouTube takes them
// as hidden tags, X and LinkedIn never get them).

type PostLook = { platform: SocialPlatform; format: SocialFormat };
export type Tab = "review" | "ready" | "posted" | "all" | "archived";
export type GroupBy = "platform" | "project" | "status";

/** "tall" fills a phone (reel, short); "feed" sits in a timeline with its text. */
export const postShape = ({ platform, format }: PostLook): "tall" | "feed" =>
  format === "reel" || format === "trial_reel" || format === "short" || (platform === "youtube_shorts" && format !== "video") ? "tall" : "feed";

const TAB_STATUSES: Record<Tab, readonly SocialStatus[] | null> = {
  review: ["draft", "review"],
  ready: ["approved", "handoff_muse", "scheduled"],
  posted: ["published"],
  archived: ["archived"],
  all: null,
};
export const inTab = (tab: Tab, status: SocialStatus) => TAB_STATUSES[tab]?.includes(status) ?? status !== "archived";

export const parseHashtags = (value: string): string[] => {
  const seen = new Set<string>();
  for (const part of value.split(/[\s,]+/)) {
    const tag = part.replace(/^#+/, "").trim();
    if (tag) seen.add(tag);
  }
  return [...seen];
};

/** The text exactly as it is posted. */
export const postedText = (platform: SocialPlatform, caption: string, hashtags: readonly string[] = []) => {
  const body = caption.trim();
  if (platform !== "instagram" || !hashtags.length) return body;
  return `${body}\n\n${hashtags.map((tag) => `#${tag.replace(/^#/, "")}`).join(" ")}`.trim();
};

/** How long the main text may be, and what being over it means. */
export const TEXT_LIMIT: Record<SocialPlatform, { max: number; over: string }> = {
  instagram: { max: 2200, over: "Too long for Instagram" },
  x: { max: 280, over: "Needs X Premium" },
  linkedin: { max: 3000, over: "Too long for LinkedIn" },
  youtube_shorts: { max: 5000, over: "Too long for YouTube" },
  threads: { max: 500, over: "Too long for Threads" },
  bluesky: { max: 300, over: "Too long for Bluesky" },
  mastodon: { max: 500, over: "Too long for most Mastodon servers" },
};

/** Where a timeline cuts the text and puts "more"; null shows it all. */
export const foldText = (platform: SocialPlatform, text: string): string | null => {
  const rule = { instagram: [125, 2], linkedin: [210, 3], x: [280, 12], threads: [500, 12], youtube_shorts: [160, 3], bluesky: [300, 12], mastodon: [500, 12] }[platform];
  const [chars, lines] = rule;
  const byLine = text.split("\n").slice(0, lines).join("\n");
  const cut = byLine.length > chars ? byLine.slice(0, chars).replace(/\s+\S*$/, "") : byLine;
  return cut.trimEnd().length < text.trimEnd().length ? cut.trimEnd() : null;
};

/** Instagram gives every slide the shape of the first, between 3:4 and 1.91:1. */
export const carouselShape = (firstAspect: number) => Math.min(1.91, Math.max(0.75, firstAspect));

export const groupPosts = <T extends PostLook & { status: SocialStatus; worldName?: string; projectSlug?: string }>(
  items: readonly T[],
  by: GroupBy,
  order: readonly string[] = [],
): { key: string; tall: T[]; feed: T[] }[] => {
  const groups = new Map<string, { key: string; tall: T[]; feed: T[] }>();
  for (const item of items) {
    const key = by === "platform" ? item.platform : by === "status" ? item.status : item.projectSlug || item.worldName || "";
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { key, tall: [], feed: [] }));
    group[postShape(item)].push(item);
  }
  const rank = (key: string) => (order.includes(key) ? order.indexOf(key) : order.length);
  return [...groups.values()].sort((a, b) => rank(a.key) - rank(b.key));
};
