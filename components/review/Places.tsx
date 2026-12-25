"use client";
/* eslint-disable @next/next/no-img-element -- this page is also served on another domain through a rewrite, so it uses plain <img>, never next/image. */

import { useEffect, useMemo, useRef, useState } from "react";
import {
  SECTION_LABEL, SECTION_SINGULAR, mediaUrl, thumbAtLeast,
  type ReviewFolder, type ReviewItem, type ReviewSection,
} from "@/lib/review-client";
import { MAIN_CAST, type CharacterNav } from "@/lib/review-characters";
import { fantasyFolderLabel, type FantasyWorld } from "./FantasiesStudio";
import { ChevronDown, ChevronLeft, ChevronRight, Plus } from "./icons";
import { FRAMES_DRAG, type AreaGroup } from "./Chrome";

// Moving between places. "All" of a section is a wall of covers (Covers.tsx);
// everywhere else, and once the covers have scrolled away, every place stays in
// one row of names at the top (Michael, 25 Dec 2026: "at every moment in time
// choose a different location"). The end of a place is a door to the next one.

export type Stop = {
  key: string;
  label: string;
  count: number;
  current: boolean;
  kind: "all" | "cast" | "folder" | "world";
  artKey?: string;
  fresh?: boolean;
  empty?: boolean;
  dropId?: string;
  sub?: boolean;
  cover?: ReviewItem;
  go: () => void;
};

export type Places = {
  /** Every place with pictures, in order (All first). */
  list: Stop[];
  /** Places with no pictures yet. */
  empties: Stop[];
  current?: Stop;
  prev?: Stop;
  next?: Stop;
};

type PlacesInput = {
  section: ReviewSection;
  sectionTotal: number;
  characters?: CharacterNav;
  mainCast: boolean;
  showArchive: boolean;
  areas: AreaGroup[];
  folder: ReviewFolder | null;
  folderCounts: Map<string, number>;
  freshFolders: Set<string>;
  fantasyWorlds: FantasyWorld[];
  activeFantasyWorld: string;
  onFolder: (slug: string) => void;
  onFantasyWorld: (worldSlug: string) => void;
  coverOf: (folderId: string) => ReviewItem | undefined;
};

export function usePlaces(input: PlacesInput): Places {
  const {
    section, sectionTotal, characters, mainCast, showArchive, areas, folder, folderCounts, freshFolders,
    fantasyWorlds, activeFantasyWorld, onFolder, onFantasyWorld, coverOf,
  } = input;
  return useMemo<Places>(() => {
    const list: Stop[] = [];
    const empties: Stop[] = [];
    const keep = (stop: Stop) => (stop.empty && !stop.current ? empties : list).push(stop);
    if (section === "fantasies") {
      const worldCover = (world: FantasyWorld) => world.folders.map((row) => coverOf(row.id)).find(Boolean);
      list.push({ key: "all", label: "All fantasies", count: sectionTotal, kind: "all", current: folder === null && !activeFantasyWorld, cover: fantasyWorlds.map(worldCover).find(Boolean), go: () => onFantasyWorld("") });
      for (const world of fantasyWorlds) {
        const open = activeFantasyWorld === world.slug;
        keep({ key: world.slug, label: world.name, count: world.counts.total, kind: "world", artKey: world.slug, fresh: world.fresh, empty: world.counts.total === 0, current: open && folder === null, cover: worldCover(world), go: () => onFantasyWorld(world.slug) });
        if (open) {
          for (const row of world.folders) {
            const count = folderCounts.get(row.id) ?? 0;
            keep({ key: row.id, label: fantasyFolderLabel(row, world.name), count, kind: "folder", sub: true, artKey: world.slug, fresh: freshFolders.has(row.id), empty: count === 0, current: folder?.id === row.id, dropId: row.id, cover: coverOf(row.id), go: () => onFolder(row.slug) });
          }
        }
      }
    } else {
      const folders = areas.flatMap((group) => group.folders);
      if (characters?.hasRoster) {
        list.push({ key: "cast", label: "Main cast", count: characters.castCount, kind: "cast", artKey: "main-cast", current: mainCast, cover: [...characters.cast.values()].map((rows) => rows[0]).find(Boolean), go: () => onFolder(MAIN_CAST) });
      }
      list.push({
        key: "all", label: `All ${SECTION_LABEL[section].toLowerCase()}`, count: sectionTotal, kind: "all", current: folder === null && !mainCast && !showArchive,
        cover: folders.map((row) => (folderCounts.get(row.id) ? coverOf(row.id) : undefined)).find(Boolean), go: () => onFolder(""),
      });
      for (const row of folders) {
        const count = characters?.hasRoster && !showArchive ? characters.cast.get(row.id)?.length ?? folderCounts.get(row.id) ?? 0 : folderCounts.get(row.id) ?? 0;
        keep({ key: row.id, label: row.name, count, kind: "folder", artKey: row.slug, fresh: freshFolders.has(row.id), empty: count === 0, current: folder?.id === row.id, dropId: row.id, cover: count ? coverOf(row.id) : undefined, go: () => onFolder(row.slug) });
      }
    }
    const current = list.find((stop) => stop.current);
    // Previous and next walk neighbours of the same kind: scene to scene, fantasy
    // to fantasy, and inside a fantasy its own folders. "All" is not a neighbour.
    const row = list.filter((stop) => stop.kind !== "all" && Boolean(stop.sub) === Boolean(current?.sub));
    const at = current ? row.indexOf(current) : -1;
    return { list, empties, current, prev: at > 0 ? row[at - 1] : undefined, next: at >= 0 ? row[at + 1] : undefined };
  }, [section, sectionTotal, characters, mainCast, showArchive, areas, folder, folderCounts, freshFolders, fantasyWorlds, activeFantasyWorld, onFolder, onFantasyWorld, coverOf]);
}

/** Frames dragged from the grid land on a place (owner). */
export function useDrop(onDropFrames?: (folderId: string) => void) {
  const [over, setOver] = useState<string | null>(null);
  return (folderId?: string) =>
    onDropFrames && folderId
      ? {
          "data-drop": over === folderId ? "" : undefined,
          onDragOver: (event: React.DragEvent) => {
            if (!event.dataTransfer.types.includes(FRAMES_DRAG)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            if (over !== folderId) setOver(folderId);
          },
          onDragLeave: (event: React.DragEvent) => {
            if (!(event.currentTarget as Element).contains(event.relatedTarget as Node | null)) setOver((current) => (current === folderId ? null : current));
          },
          onDrop: (event: React.DragEvent) => {
            if (!event.dataTransfer.types.includes(FRAMES_DRAG)) return;
            event.preventDefault();
            setOver(null);
            onDropFrames(folderId);
          },
        }
      : {};
}

const thumbOf = (mediaBase: string, item: ReviewItem | undefined, min: number) => {
  const thumb = item ? thumbAtLeast(item.thumbs, min) : undefined;
  return thumb ? mediaUrl(mediaBase, thumb.src) : "";
};

/** The group of frames on screen while scrolling "All": the bar names it. */
function useGroupInView(on: boolean) {
  const [group, setGroup] = useState<{ title: string; prev?: Element; next?: Element } | null>(null);
  useEffect(() => {
    if (!on) return;
    let raf = 0;
    const read = () => {
      raf = 0;
      const heads = [...document.querySelectorAll(".rv-content .rv-sec")];
      let at = -1;
      heads.forEach((el, i) => { if (el.getBoundingClientRect().top < 160) at = i; });
      const el = heads[at];
      const title = el?.querySelector("h3")?.textContent ?? "";
      // Above the first group the title stays empty and "next" is the first group.
      setGroup((current) => (current && current.title === title && current.next === heads[at + 1] ? current : heads.length ? { title, prev: heads[at - 1], next: heads[at + 1] } : null));
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(read); };
    raf = requestAnimationFrame(read);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { window.removeEventListener("scroll", onScroll); cancelAnimationFrame(raf); };
  }, [on]);
  return on ? group : null;
}

type BarProps = {
  places: Places;
  section: ReviewSection;
  mediaBase: string;
  onDropFrames?: (folderId: string) => void;
  onNewFolder?: () => void;
};

/**
 * Every place by name, always on screen (Michael, 25 Dec 2026: "at every moment in
 * time choose a different location"). All names are visible: they wrap, never scroll
 * sideways. On "All" the covers do this job, so there the row comes in once they
 * have scrolled away, and it marks the group on screen.
 */
export function PlaceRow({ places, onDropFrames, behindCovers }: Pick<BarProps, "places" | "onDropFrames"> & { behindCovers: boolean }) {
  const { list, current, prev, next } = places;
  const drop = useDrop(onDropFrames);
  const group = useGroupInView(behindCovers);
  const [top, setTop] = useState(52);
  const [shown, setShown] = useState(false);
  const rowRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const read = () => {
      const head = document.querySelector<HTMLElement>(".rv-top")?.offsetHeight ?? 52;
      setTop(head);
      const covers = document.querySelector(".rv-lc");
      setShown(Boolean(covers && covers.getBoundingClientRect().bottom < head + 24));
    };
    read();
    window.addEventListener("scroll", read, { passive: true });
    window.addEventListener("resize", read);
    return () => { window.removeEventListener("scroll", read); window.removeEventListener("resize", read); };
  }, [behindCovers]);
  const activeKey = behindCovers ? list.find((stop) => group?.title && stop.label === group.title)?.key ?? current?.key : current?.key;
  // On a phone the names are one line: keep the active one in sight.
  useEffect(() => {
    const row = rowRef.current?.querySelector<HTMLElement>(".names");
    const active = row?.querySelector<HTMLElement>('[aria-current="true"]');
    if (row && active && row.scrollWidth > row.clientWidth) row.scrollTo({ left: active.offsetLeft - row.clientWidth / 2 + active.offsetWidth / 2, behavior: "smooth" });
  }, [activeKey, shown]);
  const hidden = behindCovers && !shown;
  const stops = [...list.filter((stop) => stop.kind === "all"), ...list.filter((stop) => stop.kind !== "all")];
  return (
    <nav ref={rowRef} className="rv-prow" aria-label="Places" data-float={behindCovers ? "" : undefined} data-hidden={hidden ? "" : undefined} inert={hidden} style={{ top }}>
      <div className="names">
        {stops.map((stop) => (
          <button
            key={stop.key}
            type="button"
            aria-current={stop.key === activeKey}
            data-sub={stop.sub ? "" : undefined}
            onClick={() => { stop.go(); window.scrollTo({ top: 0 }); }}
            {...drop(stop.dropId)}
          >
            {stop.kind === "all" ? "All" : stop.label}
            {stop.fresh ? <span className="dot" title="New feedback" /> : null}
          </button>
        ))}
      </div>
      {behindCovers ? null : (
        <div className="steps">
          <button type="button" disabled={!prev} aria-label={prev ? `Previous: ${prev.label}` : "Previous"} title={prev?.label} onClick={() => prev?.go()}><ChevronLeft size={18} /></button>
          <button type="button" disabled={!next} aria-label={next ? `Next: ${next.label}` : "Next"} title={next?.label} onClick={() => next?.go()}><ChevronRight size={18} /></button>
        </div>
      )}
    </nav>
  );
}

/** Under the covers of "All" (owner): what the covers cannot show. Places with no pictures yet, and a new one. */
export function PlacesExtra({ places, section, onDropFrames, onNewFolder }: Pick<BarProps, "places" | "section" | "onDropFrames" | "onNewFolder">) {
  const drop = useDrop(onDropFrames);
  const [open, setOpen] = useState(false);
  const { empties } = places;
  if (!empties.length && !onNewFolder) return null;
  return (
    <div className="rv-lc-extra">
      {empties.length ? (
        <button type="button" className="rv-pp-empty" aria-expanded={open} onClick={() => setOpen(!open)}>
          {empties.length} without pictures <ChevronDown size={13} />
        </button>
      ) : null}
      {onNewFolder ? (
        <button type="button" className="rv-pp-empty" onClick={onNewFolder}>
          <Plus size={13} /> {section === "fantasies" ? "New fantasy folder" : `New ${SECTION_SINGULAR[section].toLowerCase()}`}
        </button>
      ) : null}
      {open ? (
        <div className="list">
          {empties.map((stop) => (
            <button key={stop.key} type="button" className="rv-pp-empty" onClick={stop.go} {...drop(stop.dropId)}>
              {stop.label}
              {stop.fresh ? <span className="dot" title="New feedback" /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** At the end of a place: the next one as a wide door. */
export function NextDoor({ places, mediaBase }: { places: Places; mediaBase: string }) {
  const { next, current } = places;
  if (!current || current.kind === "all" || !next) return null;
  const src = thumbOf(mediaBase, next.cover, 1280);
  return (
    <button type="button" className="rv-door" onClick={next.go}>
      <span className="cv">{src ? <img src={src} alt="" decoding="async" /> : null}</span>
      <span className="t">
        <small>Next</small>
        <b>{next.label}</b>
        <span className="n">{next.count} {next.count === 1 ? "frame" : "frames"}</span>
      </span>
      <ChevronRight size={22} />
    </button>
  );
}
