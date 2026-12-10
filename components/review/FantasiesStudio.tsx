"use client";
/* eslint-disable @next/next/no-img-element -- served on a second domain via rewrite, so plain <img> only. */

import { memo } from "react";
import { Clapperboard, MapPin, Sparkles, UserRound, ArrowLeft, Layers } from "lucide-react";
import {
  mediaUrl,
  slugOf,
  thumbAtLeast,
  type ReviewFolder,
  type ReviewItem,
  type ReviewStyle,
} from "@/lib/review-client";

// Fantasies Anthology Studio (Michael, 10 Dec 2026):
// Children's fantasies are limitless standalone anthology worlds where characters
// can jump from one story to another. Each Fantasy World is segregated as its own
// realm containing Locations, Characters, and Scenes — and multiple visual style
// suggestions to compare side-by-side.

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
  covers: string[];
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
    const coversByStyle = new Map<string, string>();
    const fallbackCovers: string[] = [];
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
        if (item.archived) continue;
        const src = thumbAtLeast(item.thumbs, 600)?.src;
        if (!src) continue;
        const styleKey = item.styleId ?? "none";
        if (!coversByStyle.has(styleKey)) coversByStyle.set(styleKey, src);
        else if (fallbackCovers.length < 6 && !fallbackCovers.includes(src)) fallbackCovers.push(src);
      }
    }

    const covers = [...coversByStyle.values(), ...fallbackCovers].slice(0, 3);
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
      covers,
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

// ------------------------------------------------------------ Anthology Hub

type HubProps = {
  worlds: FantasyWorld[];
  totalFrames: number;
  totalStyles: number;
  mediaBase: string;
  onSelectWorld: (worldSlug: string) => void;
  onSelectFolder: (folderSlug: string) => void;
};

export const FantasiesAnthologyHub = memo(function FantasiesAnthologyHub({
  worlds,
  totalFrames,
  totalStyles,
  mediaBase,
  onSelectWorld,
  onSelectFolder,
}: HubProps) {
  return (
    <section className="rv-fan-hub" aria-label="Fantasy Anthology Worlds">
      <div className="rv-fan-hero">
        <div className="rv-fan-hero-badge">
          <Sparkles size={13} strokeWidth={2} />
          <span>Limitless Imagination · Anthology Worlds</span>
        </div>
        <h2 className="rv-fan-hero-title">Casandra&apos;s Fantasies</h2>
        <p className="rv-fan-hero-copy">
          Endless standalone worlds born from how Casandra sees life — each with its own locations, characters, scenes,
          and multiple visual style directions. Characters jump freely between worlds for an infinite multi-series universe.
        </p>
        <div className="rv-fan-hero-stats">
          <span><b>{worlds.length}</b> Anthology Worlds</span>
          <span><b>{totalFrames}</b> Frames</span>
          <span><b>{totalStyles}</b> Style Directions</span>
          <span><b>3</b> Layers · Locations · Characters · Scenes</span>
        </div>
      </div>

      <div className="rv-fan-cards">
        {worlds.map((world, index) => (
          <article key={world.slug} className="rv-fan-card" data-empty={world.counts.total === 0 ? "" : undefined}>
            <button
              type="button"
              className="rv-fan-card-main"
              onClick={() => onSelectWorld(world.slug)}
            >
              <div className="rv-fan-collage" data-n={Math.min(3, world.covers.length)}>
                {world.covers.length > 0 ? (
                  world.covers.map((src, i) => (
                    <img
                      key={`${world.slug}-${i}`}
                      src={mediaUrl(mediaBase, src)}
                      alt=""
                      decoding="async"
                      loading={index < 4 ? "eager" : "lazy"}
                    />
                  ))
                ) : (
                  <div className="rv-fan-collage-empty">
                    <Sparkles size={20} strokeWidth={1.6} />
                  </div>
                )}
                <span className="rv-fan-card-idx">0{index + 1}</span>
                <span className="rv-fan-card-tot">{world.counts.total} frames</span>
                {world.fresh ? <span className="rv-fan-card-dot" title="New feedback" /> : null}
              </div>

              <div className="rv-fan-card-body">
                <div className="rv-fan-card-top">
                  <h3>{world.name}</h3>
                  {world.styles.length > 0 ? (
                    <span className="rv-fan-style-cnt">
                      <Layers size={11} />
                      {world.styles.length} {world.styles.length === 1 ? "style" : "styles"}
                    </span>
                  ) : null}
                </div>
                {world.note ? <p className="rv-fan-card-note">{world.note}</p> : null}

                {world.styles.length > 0 ? (
                  <div className="rv-fan-style-pills">
                    {world.styles.slice(0, 4).map((st) => (
                      <span key={st.id} className="rv-fan-pill">
                        {st.label}
                        <i>{st.count}</i>
                      </span>
                    ))}
                    {world.styles.length > 4 ? (
                      <span className="rv-fan-pill more">+{world.styles.length - 4} more</span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </button>

            <div className="rv-fan-card-facets" role="group" aria-label={`${world.name} sections`}>
              {FANTASY_FACETS.map((facet) => {
                const target = world.byFacet[facet][0];
                const count = world.counts[facet];
                return (
                  <button
                    key={facet}
                    type="button"
                    className="rv-fan-facet-chip"
                    disabled={!target}
                    data-empty={count === 0 ? "" : undefined}
                    onClick={() => target && onSelectFolder(target.slug)}
                  >
                    <FacetIcon facet={facet} size={12} />
                    <span>{FANTASY_FACET_LABEL[facet]}</span>
                    <b>{count}</b>
                  </button>
                );
              })}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
});

// ------------------------------------------------------------ Single Fantasy World Header

type WorldHeaderProps = {
  world: FantasyWorld;
  activeFacet: FantasyFacet | "all";
  onBackAll: () => void;
  onSelectAll: () => void;
  onSelectFacet: (folderSlug: string) => void;
};

export const FantasyWorldHeader = memo(function FantasyWorldHeader({
  world,
  activeFacet,
  onBackAll,
  onSelectAll,
  onSelectFacet,
}: WorldHeaderProps) {
  return (
    <div className="rv-fan-whead">
      <div className="rv-fan-whead-top">
        <button type="button" className="rv-fan-back" onClick={onBackAll}>
          <ArrowLeft size={13} />
          All Fantasies
        </button>
        <span className="rv-fan-whead-badge">
          <Sparkles size={11} />
          Fantasy World · {world.styles.length} {world.styles.length === 1 ? "Style Suggestion" : "Style Suggestions"}
        </span>
      </div>

      {world.note ? <p className="rv-fan-whead-note">{world.note}</p> : null}

      <div className="rv-fan-facetbar" role="tablist" aria-label={`${world.name} layers`}>
        <button
          type="button"
          role="tab"
          aria-selected={activeFacet === "all"}
          className="rv-fan-ftab"
          onClick={onSelectAll}
        >
          <Sparkles size={13} />
          <span>Everything</span>
          <b>{world.counts.total}</b>
        </button>
        {FANTASY_FACETS.map((facet) => {
          const target = world.byFacet[facet][0];
          const count = world.counts[facet];
          const active = activeFacet === facet;
          return (
            <button
              key={facet}
              type="button"
              role="tab"
              aria-selected={active}
              disabled={!target}
              className="rv-fan-ftab"
              data-empty={count === 0 ? "" : undefined}
              onClick={() => target && onSelectFacet(target.slug)}
            >
              <FacetIcon facet={facet} size={13} />
              <span>{FANTASY_FACET_LABEL[facet]}</span>
              <b>{count}</b>
            </button>
          );
        })}
      </div>
    </div>
  );
});
