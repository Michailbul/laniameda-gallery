"use client";

import { Clapperboard, MapPin, UserRound } from "lucide-react";
import { slugOf, type ReviewFolder, type ReviewItem, type ReviewStyle } from "@/lib/review-client";

// Fantasies (Michael, 10 Dec 2026): Casandra's daydreams are standalone worlds
// (Robbery, Pirate Crabs ...), each with its own Locations, Characters and
// Scenes, and each shown in several looks. Characters can jump between worlds.
//
// Redesign (Michael, 15 Dec 2026): the tab reads exactly like the main page
// (same rail, same headings, same edge-to-edge frames); only the colours change
// (night violet, [data-realm="fantasies"] in review.css). No hero, no cards.

export type FantasyFacet = "locations" | "characters" | "scenes";

export const FANTASY_FACETS: readonly FantasyFacet[] = ["locations", "characters", "scenes"];

export const FANTASY_FACET_LABEL: Record<FantasyFacet, string> = {
  locations: "Locations",
  characters: "Characters",
  scenes: "Scenes",
};

const LEGACY_AREAS = new Set(["locations", "characters", "scenes", "fantasies", ""]);

/** Determine whether a folder inside section="fantasies" holds Locations, Characters, or Scenes. */
export function fantasyFacetOf(folder: ReviewFolder): FantasyFacet {
  const slug = folder.slug.toLowerCase();
  const name = folder.name.toLowerCase();
  const area = (folder.area ?? "").trim().toLowerCase();
  if (
    slug.includes("character") ||
    slug.endsWith("-chars") ||
    slug.endsWith("-cast") ||
    name === "characters" ||
    name.includes("character") ||
    name.includes("cast")
  ) {
    return "characters";
  }
  if (
    slug.startsWith("r12-") ||
    slug.endsWith("-shots") ||
    slug.endsWith("-scenes") ||
    slug.includes("boardmatic") ||
    name === "scenes" ||
    name.includes("shot idea") ||
    name.includes("scene") ||
    area === "scenes"
  ) {
    return "scenes";
  }
  return "locations";
}

/** Resolve the Fantasy World title a folder belongs to (prefers folder.area when set to a world name). */
export function fantasyWorldNameOf(folder: ReviewFolder): string {
  const area = (folder.area ?? "").trim();
  if (area && !LEGACY_AREAS.has(area.toLowerCase())) return area;
  return folder.name
    .replace(/\s*·\s*(shot ideas|locations|characters|scenes)$/i, "")
    .replace(/\s+fantasy$/i, "")
    .trim() || folder.name;
}

export type FantasyWorldStyle = {
  id: string;
  label: string;
  slug: string;
  count: number;
};

export type FantasyWorld = {
  slug: string;
  name: string;
  note?: string;
  folders: ReviewFolder[];
  byFacet: Record<FantasyFacet, ReviewFolder[]>;
  counts: { total: number; locations: number; characters: number; scenes: number };
  styles: FantasyWorldStyle[];
  /** 1-based place in the list, shown as "01" in the rail and the heading. */
  index: number;
  fresh: boolean;
};

const FACET_ORDER: Record<FantasyFacet, number> = { locations: 0, characters: 1, scenes: 2 };

export function buildFantasyWorlds(
  folders: ReviewFolder[],
  itemsByFolder: Map<string, ReviewItem[]>,
  styles: ReviewStyle[],
  freshFolders: Set<string>,
): FantasyWorld[] {
  const fantasyFolders = folders.filter((f) => f.section === "fantasies");
  if (fantasyFolders.length === 0) return [];

  const styleMeta = new Map(styles.map((s, order) => [s.id as string, { style: s, order }]));
  const grouped = new Map<string, { name: string; folders: ReviewFolder[] }>();

  for (const folder of fantasyFolders) {
    const name = fantasyWorldNameOf(folder);
    const key = slugOf(name) || folder.slug;
    let bucket = grouped.get(key);
    if (!bucket) {
      bucket = { name, folders: [] };
      grouped.set(key, bucket);
    }
    bucket.folders.push(folder);
  }

  const worlds: FantasyWorld[] = [];
  for (const [slug, bucket] of grouped) {
    const sortedFolders = [...bucket.folders].sort(
      (a, b) => FACET_ORDER[fantasyFacetOf(a)] - FACET_ORDER[fantasyFacetOf(b)] || a.order - b.order,
    );
    const byFacet: Record<FantasyFacet, ReviewFolder[]> = { locations: [], characters: [], scenes: [] };
    const counts = { total: 0, locations: 0, characters: 0, scenes: 0 };
    const styleCounts = new Map<string, number>();
    let note: string | undefined;
    let fresh = false;

    for (const folder of sortedFolders) {
      const facet = fantasyFacetOf(folder);
      byFacet[facet].push(folder);
      if (!note && folder.note?.trim()) note = folder.note.trim();
      if (freshFolders.has(folder.id)) fresh = true;
      const items = itemsByFolder.get(folder.id) ?? [];
      counts[facet] += items.length;
      counts.total += items.length;
      for (const item of items) {
        if (item.styleId) styleCounts.set(item.styleId, (styleCounts.get(item.styleId) ?? 0) + 1);
      }
    }

    const worldStyles: FantasyWorldStyle[] = [...styleCounts.entries()]
      .map(([id, count]) => {
        const meta = styleMeta.get(id);
        return meta ? { id, label: meta.style.label, slug: slugOf(meta.style.label), count, order: meta.order } : null;
      })
      .filter((row): row is FantasyWorldStyle & { order: number } => Boolean(row))
      .sort((a, b) => a.order - b.order)
      .map(({ id, label, slug: styleSlug, count }) => ({ id, label, slug: styleSlug, count }));

    worlds.push({
      slug,
      name: bucket.name,
      note,
      folders: sortedFolders,
      byFacet,
      counts,
      styles: worldStyles,
      index: worlds.length + 1,
      fresh,
    });
  }

  return worlds;
}

export function FacetIcon({ facet, size = 14 }: { facet: FantasyFacet; size?: number }) {
  if (facet === "characters") return <UserRound className="ic" size={size} strokeWidth={1.8} aria-hidden="true" />;
  if (facet === "scenes") return <Clapperboard className="ic" size={size} strokeWidth={1.8} aria-hidden="true" />;
  return <MapPin className="ic" size={size} strokeWidth={1.8} aria-hidden="true" />;
}


/**
 * A fantasy folder's name without its world: "Robbery · Boardmatic · Leone"
 * reads "Boardmatic · Leone" under Robbery. A folder named only for its world
 * reads as its layer (Locations, Characters, Scenes).
 */
export function fantasyFolderLabel(folder: ReviewFolder, worldName: string): string {
  const world = worldName.trim().toLowerCase();
  let name = folder.name.trim();
  if (world && name.toLowerCase().startsWith(world)) name = name.slice(world.length);
  name = name.replace(/^[\s·:\-–—]+/, "").replace(/\s+fantasy$/i, "").trim();
  if (!name || name.toLowerCase() === "shot ideas") return FANTASY_FACET_LABEL[fantasyFacetOf(folder)];
  return name;
}

/** "57 locations · 10 characters · 33 scenes", empty layers left out. */
export function fantasyLayersLine(world: FantasyWorld): string {
  return FANTASY_FACETS.filter((facet) => world.counts[facet] > 0)
    .map((facet) => `${world.counts[facet]} ${FANTASY_FACET_LABEL[facet].toLowerCase()}`)
    .join(" · ");
}

/** "01", "02" ... */
export const fantasyIndexLabel = (world: FantasyWorld) => String(world.index).padStart(2, "0");
