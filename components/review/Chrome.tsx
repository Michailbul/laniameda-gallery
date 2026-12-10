"use client";
/* eslint-disable @next/next/no-img-element -- this page is also served on another domain through a rewrite, so it uses plain <img>, never next/image. */

import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  KIND_LABEL, SECTION_LABEL, SECTION_SINGULAR, mediaUrl,
  type FeedbackFilter, type FrameKind, type GridSize, type ReviewFolder, type ReviewMode, type ReviewSection, type ReviewStyle, type ReviewVersion, type Verdict,
} from "@/lib/review-client";
import { Faces, type Person } from "./people";
import type { StyleMark } from "./Grid";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Eye, EyeOff, Menu, Plus } from "./icons";
import { Sparkles } from "lucide-react";
import { AllFoldersIcon, FolderIcon } from "./folder-icons";
import { Floating, usePopover } from "./Floating";
import { StyleTalk } from "./StyleTalk";
import {
  FANTASY_FACET_LABEL,
  FacetIcon,
  fantasyFacetOf,
  type FantasyWorld,
} from "./FantasiesStudio";

// The page chrome: the folder nav on the left and the bar on top (rounds as
// milestones in the middle, then styles, the feedback filter and frame
// size). Plain words only; no recipes or codes.

// ------------------------------------------------------------ sidebar

export type AreaGroup = { area: string; folders: ReviewFolder[] };

type SidebarProps = {
  title: string;
  subtitle?: string;
  sections: ReviewSection[];
  section: ReviewSection;
  sectionCounts: Record<ReviewSection, number>;
  areas: AreaGroup[];
  folder: ReviewFolder | null;
  folderCounts: Map<string, number>;
  freshFolders: Set<string>;
  fantasyWorlds: FantasyWorld[];
  activeFantasyWorld: string;
  onSection: (section: ReviewSection) => void;
  onFolder: (slug: string) => void;
  onFantasyWorld: (worldSlug: string) => void;
  footer: ReactNode;
  /** Owner only: frames dragged from the grid land in this folder. */
  onDropFrames?: (folderId: string) => void;
  /** Owner only: "+ New location" at the end of the list. */
  onNewFolder?: () => void;
};

/** The drag type of frames dragged from the grid (owner). */
export const FRAMES_DRAG = "application/x-rv-frames";

export const Sidebar = memo(function Sidebar(props: SidebarProps) {
  const {
    title,
    subtitle,
    sections,
    section,
    sectionCounts,
    areas,
    folder,
    folderCounts,
    freshFolders,
    fantasyWorlds,
    activeFantasyWorld,
    onSection,
    onFolder,
    onFantasyWorld,
    footer,
    onDropFrames,
    onNewFolder,
  } = props;
  const sectionTotal = sectionCounts[section] ?? 0;
  const hasFantasies = sections.includes("fantasies");
  const coreSections = hasFantasies ? sections.filter((value) => value !== "fantasies") : sections;
  const inFantasies = section === "fantasies";
  const fantasiesTotal = sectionCounts.fantasies ?? 0;
  // The folder a drag is over: it lights up as the drop target.
  const [dropOver, setDropOver] = useState<string | null>(null);
  const dropProps = (folderId: string) =>
    onDropFrames
      ? {
          "data-drop": dropOver === folderId ? "" : undefined,
          onDragOver: (event: React.DragEvent) => {
            if (!event.dataTransfer.types.includes(FRAMES_DRAG)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            if (dropOver !== folderId) setDropOver(folderId);
          },
          onDragLeave: (event: React.DragEvent) => {
            if (!(event.currentTarget as Element).contains(event.relatedTarget as Node | null)) setDropOver((current) => (current === folderId ? null : current));
          },
          onDrop: (event: React.DragEvent) => {
            if (!event.dataTransfer.types.includes(FRAMES_DRAG)) return;
            event.preventDefault();
            setDropOver(null);
            onDropFrames(folderId);
          },
        }
      : {};
  return (
    <aside className="rv-side" aria-label="Folders">
      <div className="rv-brand">
        <h1>{title}</h1>
        <p>{inFantasies ? "Fantasies · Anthology Studio" : subtitle?.trim() || "Art direction review"}</p>
      </div>

      {coreSections.length > 1 ? (
        <div className="rv-seg" role="group" aria-label="Section" data-count={coreSections.length}>
          {coreSections.map((value) => (
            <button key={value} type="button" aria-pressed={value === section} onClick={() => onSection(value)}>
              {SECTION_LABEL[value]}
              <b>{sectionCounts[value] ?? 0}</b>
            </button>
          ))}
        </div>
      ) : null}

      {hasFantasies ? (
        <button
          type="button"
          className="rv-fan-portal"
          aria-pressed={inFantasies}
          onClick={() => onSection("fantasies")}
        >
          <span className="rv-fan-portal-glow" aria-hidden="true" />
          <span className="rv-fan-portal-ic" aria-hidden="true">
            <Sparkles size={15} strokeWidth={2} />
          </span>
          <span className="rv-fan-portal-tx">
            <strong>Fantasies</strong>
            <small>{fantasyWorlds.length} anthology {fantasyWorlds.length === 1 ? "world" : "worlds"}</small>
          </span>
          <span className="rv-fan-portal-cnt">{fantasiesTotal}</span>
        </button>
      ) : null}

      {inFantasies ? (
        <nav className="rv-nav rv-fan-nav" aria-label="Fantasy worlds">
          <button
            type="button"
            className="rv-folder rv-folder-all rv-fan-all"
            aria-current={folder === null && !activeFantasyWorld}
            data-empty={sectionTotal === 0 ? "" : undefined}
            onClick={() => onFantasyWorld("")}
          >
            <Sparkles className="ic" size={15} strokeWidth={1.8} aria-hidden="true" />
            All fantasies
            <span className="n">{sectionTotal}</span>
          </button>

          {fantasyWorlds.map((world) => {
            const worldActive = activeFantasyWorld === world.slug && folder === null;
            const worldHasActiveChild = Boolean(folder && world.folders.some((row) => row.id === folder.id));
            return (
              <div
                key={world.slug}
                className="rv-fan-group"
                data-open={worldActive || worldHasActiveChild ? "" : undefined}
                role="group"
                aria-label={world.name}
              >
                <button
                  type="button"
                  className="rv-fan-wbtn"
                  aria-current={worldActive}
                  data-empty={world.counts.total === 0 ? "" : undefined}
                  onClick={() => onFantasyWorld(world.slug)}
                >
                  <span className="rv-fan-wdot" aria-hidden="true" />
                  <span className="nm">{world.name}</span>
                  {world.fresh ? <span className="dot" title="New feedback" /> : null}
                  <span className="n">{world.counts.total}</span>
                </button>
                <div className="rv-fan-subs">
                  {world.folders.map((row) => {
                    const count = folderCounts.get(row.id) ?? 0;
                    const current = folder?.id === row.id;
                    const facet = fantasyFacetOf(row);
                    return (
                      <button
                        key={row.id}
                        type="button"
                        className="rv-folder rv-fan-sub"
                        aria-current={current}
                        data-empty={count === 0 ? "" : undefined}
                        onClick={() => onFolder(row.slug)}
                        {...dropProps(row.id)}
                      >
                        <FacetIcon facet={facet} size={13} />
                        <span className="nm">{FANTASY_FACET_LABEL[facet]}</span>
                        {freshFolders.has(row.id) ? <span className="dot" title="New feedback" /> : null}
                        <span className="n">{count}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
          {onNewFolder ? (
            <button type="button" className="rv-folder rv-folder-new" onClick={onNewFolder}>
              <Plus size={14} className="ic" />
              New fantasy folder
            </button>
          ) : null}
        </nav>
      ) : (
        <nav className="rv-nav">
          <button
            type="button"
            className="rv-folder rv-folder-all"
            aria-current={folder === null}
            data-empty={sectionTotal === 0 ? "" : undefined}
            onClick={() => onFolder("")}
          >
            <AllFoldersIcon />
            All {SECTION_LABEL[section].toLowerCase()}
            <span className="n">{sectionTotal}</span>
          </button>
          {areas.map((group) => (
            <div key={group.area || "-"} role="group" aria-label={group.area || SECTION_LABEL[section]}>
              {group.area ? <div className="rv-area">{group.area}</div> : null}
              {group.folders.map((row) => {
                const count = folderCounts.get(row.id) ?? 0;
                const current = folder?.id === row.id;
                return (
                  <div key={row.id}>
                    <button
                      type="button"
                      className="rv-folder"
                      aria-current={current}
                      data-empty={count === 0 ? "" : undefined}
                      onClick={() => onFolder(row.slug)}
                      {...dropProps(row.id)}
                    >
                      <FolderIcon name={row.icon} section={row.section} />
                      <span className="nm">{row.name}</span>
                      {freshFolders.has(row.id) ? <span className="dot" title="New feedback" /> : null}
                      <span className="n">{count}</span>
                    </button>
                    {current && (row.note || row.scenes?.length) ? (
                      <div className="rv-folder-note">
                        {row.note}
                        {row.scenes?.length ? <span className="sc">Scenes {row.scenes.join(" · ")}</span> : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ))}
          {onNewFolder ? (
            <button type="button" className="rv-folder rv-folder-new" onClick={onNewFolder}>
              <Plus size={14} className="ic" />
              New {SECTION_SINGULAR[section].toLowerCase()}
            </button>
          ) : null}
        </nav>
      )}

      <div className="rv-side-foot">{footer}</div>
    </aside>
  );
});

// ------------------------------------------------------------ top bar

/** "Locations · Styles": the two ways to read a round. */
export function ModeSwitch({ mode, folderLabel, onMode }: { mode: ReviewMode; folderLabel: string; onMode: (mode: ReviewMode) => void }) {
  return (
    <div className="rv-mode" role="group" aria-label="View the round by" data-tour="mode">
      <button type="button" aria-pressed={mode === "folders"} onClick={() => onMode("folders")}>{folderLabel}</button>
      <button type="button" aria-pressed={mode === "styles"} onClick={() => onMode("styles")}>Styles</button>
    </div>
  );
}


/**
 * "All · Stylistic · References": which kind of frame is on screen (Michael,
 * 10 Dec 2026). The art director also gets the eye: references hidden from
 * everyone else, or shown, kept on the project.
 */
export function KindSwitch({ kind, counts, onKind, hidden, onHidden }: {
  kind: FrameKind;
  counts: Record<FrameKind, number>;
  onKind: (kind: FrameKind) => void;
  /** Owner only: references are hidden from producers and the director. */
  hidden?: boolean;
  onHidden?: (hidden: boolean) => void;
}) {
  return (
    <div className="rv-mode rv-kind" role="group" aria-label="Kind of frame" data-tour="kind">
      <button type="button" aria-pressed={kind === "all"} onClick={() => onKind("all")}>All</button>
      <button type="button" aria-pressed={kind === "stylistic"} onClick={() => onKind("stylistic")} title="The looks · Midjourney and Niji">
        {KIND_LABEL.final}<span className="c">{counts.stylistic}</span>
      </button>
      <button type="button" aria-pressed={kind === "references"} onClick={() => onKind("references")} title="Compositions, angles and details · Seedream">
        {KIND_LABEL.concept}<span className="c">{counts.references}</span>
      </button>
      {onHidden ? (
        <button
          type="button"
          className="eye"
          data-off={hidden ? "" : undefined}
          aria-pressed={Boolean(hidden)}
          aria-label={hidden ? "References are hidden from producers. Show them." : "Producers see references. Hide them."}
          title={hidden ? "Only you see references · click to show them to producers" : "Producers see references · click to hide them"}
          onClick={() => onHidden(!hidden)}
        >
          {hidden ? <EyeOff size={13} /> : <Eye size={13} />}
        </button>
      ) : null}
    </div>
  );
}

export const FILTER_SHORT: Record<FeedbackFilter, string> = {
  all: "All",
  liked: "Liked",
  disliked: "Disliked",
  commented: "Comments",
  todo: "To review",
  new: "New",
  feedback: "His feedback",
  archived: "Discarded",
  approved: "Approved",
  waiting: "Waiting",
};

const filterOptions = (isOwner: boolean, director: string, draft: boolean): Array<[FeedbackFilter, string]> =>
  isOwner
    ? [
        ["all", "All frames"],
        // The owner's own decisions, in the round he is preparing.
        ...(draft ? ([["waiting", "Waiting for you"], ["approved", "Approved"]] as Array<[FeedbackFilter, string]>) : []),
        ["feedback", `Only ${director}'s feedback`],
        ["new", "New feedback"],
        ["liked", `Liked by ${director}`],
        ["disliked", `Disliked by ${director}`],
        ["commented", "With comments"],
        ["todo", "Nobody has looked yet"],
        ["archived", "Discarded (2)"],
      ]
    : [
        ["all", "All frames"],
        ["liked", "Liked"],
        ["disliked", "Disliked"],
        ["commented", "With comments"],
        ["todo", "Not reviewed yet"],
      ];

export type StyleChip = ReviewStyle & { count: number; slug: string; roundCount: number };

/** Michael's rule: a style holds at least this many frames in a round. */
export const STYLE_MIN_FRAMES = 8;

type TopBarProps = {
  mediaBase: string;
  styles: StyleChip[];
  style: string;
  allCount: number;
  onStyle: (slug: string) => void;
  filter: FeedbackFilter;
  filterCounts: Record<FeedbackFilter, number>;
  onFilter: (filter: FeedbackFilter) => void;
  isOwner: boolean;
  directorName: string;
  versions: ReviewVersion[];
  versionId?: string;
  onRound: (version: ReviewVersion) => void;
  roundMessage?: { key: string; title: string; note?: string } | null;
  size: GridSize;
  onSize: (size: GridSize) => void;
  onMenu: () => void;
  menuLabel: string;
  /** Owner only: the style menu (remove from the next round). */
  onRemoveStyle?: (style: StyleChip) => void;
  /** Style likes: your own verdict and everyone's faces, per style id. */
  styleMarks: Map<string, StyleMark>;
  people: Map<string, Person>;
  /** Anyone who may vote: like or dislike a whole style (again = clear). */
  onStyleVerdict?: (styleId: string, verdict: Verdict) => void;
  // The notification bell (top right corner).
  bell?: ReactNode;
  // "Locations · Styles": the folder view or the style book.
  modeSwitch?: ReactNode;
  // "All · Stylistic · References".
  kindSwitch?: ReactNode;
  /** Owner only: "+ New style" at the end of the carousel. */
  onNewStyle?: () => void;
  /** "How it works": plays the tour. */
  onTour?: () => void;
};

/**
 * The style carousel's navigation (Michael, 17 Nov 2026: "improve the styles
 * thumbnail carousel for better and more convenient navigation", same
 * layout): arrows and a soft fade on a side with more styles, the mouse
 * wheel scrolls it sideways, and the chosen style slides into view.
 */
function useCarousel(selected: string, count: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setEdges((current) => (current.left === left && current.right === right ? current : { left, right }));
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    const onWheel = (event: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      event.preventDefault();
      el.scrollLeft += event.deltaY;
    };
    el.addEventListener("scroll", measure, { passive: true });
    el.addEventListener("wheel", onWheel, { passive: false });
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      el.removeEventListener("scroll", measure);
      el.removeEventListener("wheel", onWheel);
      observer.disconnect();
    };
  }, [measure, count]);
  // The chosen style slides into view (keys , and . step through them).
  useEffect(() => {
    const el = ref.current;
    const chip = el?.querySelector<HTMLElement>('.rv-style[aria-pressed="true"]');
    if (!el || !chip) return;
    const box = el.getBoundingClientRect();
    const at = chip.getBoundingClientRect();
    if (at.left < box.left + 40 || at.right > box.right - 40) {
      el.scrollTo({ left: el.scrollLeft + at.left - box.left - (box.width - at.width) / 2, behavior: "smooth" });
    }
  }, [selected]);
  const page = (direction: number) => {
    const el = ref.current;
    if (el) el.scrollBy({ left: direction * el.clientWidth * 0.8, behavior: "smooth" });
  };
  return { ref, edges, page };
}

export const TopBar = memo(function TopBar(props: TopBarProps) {
  const {
    mediaBase, styles, style, allCount, onStyle, filter, filterCounts, onFilter, isOwner, directorName,
    roundMessage, size, onSize, onMenu, menuLabel, onRemoveStyle, styleMarks, people, onStyleVerdict, bell, modeSwitch, kindSwitch, onNewStyle, onTour,
  } = props;
  const newStyle = onNewStyle ? (
    <button type="button" className="rv-style rv-style-new" onClick={onNewStyle}>
      <span className="cv"><Plus size={16} /></span>
      <span className="lb"><b>New style</b><span>name it, then fill it</span></span>
    </button>
  ) : null;
  const [styleMenu, setStyleMenu, styleMenuRef, styleMenuPop] = usePopover();
  const [menuStyle, setMenuStyle] = useState<StyleChip | null>(null);
  const openStyleMenu = (row: StyleChip, anchor: HTMLButtonElement | null) => {
    if (!anchor) return;
    styleMenuRef.current = anchor;
    setMenuStyle(row);
    setStyleMenu(true);
  };
  const [filterOpen, setFilterOpen, filterRef, filterPop] = usePopover();
  const [keysOpen, setKeysOpen, keysRef, keysPop] = usePopover();
  const draftShown = Boolean(props.versions.find((row) => row.id === props.versionId)?.isDraft);
  const options = filterOptions(isOwner, directorName, draftShown);
  const covers = styles.filter((row) => row.cover).slice(0, 4);
  const { ref: carouselRef, edges: carouselEdges, page: pageCarousel } = useCarousel(style, styles.length);

  return (
    <header className="rv-top">
      <div className="rv-bar">
        <div className="rv-bar-l">
          <button type="button" className="rv-btn rv-menu-btn" onClick={onMenu} aria-label="Folders">
            <Menu size={13} />
            {menuLabel}
          </button>
        </div>
        <div />
        <div className="rv-bar-r">
          {bell}
          <button
            type="button"
            ref={keysRef}
            className="rv-btn round"
            data-tour="help"
            aria-label="How it works and keys"
            aria-expanded={keysOpen}
            onClick={() => setKeysOpen(!keysOpen)}
          >
            ?
          </button>
          {keysOpen ? (
            <Floating anchorRef={keysRef} popRef={keysPop} placement="bottom-end" className="rv-keysheet" label="Keys">
              {onTour ? (
                <button type="button" className="rv-keys-tour" onClick={() => { setKeysOpen(false); onTour(); }}>
                  <b>How it works</b>
                  <span>A one-minute tour of the page</span>
                </button>
              ) : null}
              <div className="rv-pop-h" style={{ padding: "4px 0 12px" }}>Keys on the frame under the pointer</div>
              <dl>
                <dt><kbd>1</kbd></dt><dd>Like</dd>
                {isOwner ? (<><dt><kbd>D</kbd><kbd>2</kbd></dt><dd>Archive (again brings it back)</dd></>) : (<><dt><kbd>2</kbd></dt><dd>Dislike</dd></>)}
                <dt><kbd>C</kbd></dt><dd>Comment</dd>
                <dt><kbd>O</kbd><kbd>↵</kbd></dt><dd>Open large</dd>
                <dt><kbd>←</kbd><kbd>→</kbd></dt><dd>Next and previous frame</dd>
                <dt><kbd>[</kbd><kbd>]</kbd></dt><dd>Earlier or later round</dd>
                <dt><kbd>,</kbd><kbd>.</kbd></dt><dd>Previous and next style</dd>
                <dt><kbd>−</kbd><kbd>+</kbd></dt><dd>Smaller or larger frames</dd>
                <dt><kbd>⌘</kbd><kbd>click</kbd></dt><dd>Select frames</dd>
                <dt><kbd>⇧</kbd><kbd>drag</kbd></dt><dd>Select with a box</dd>
                <dt><kbd>⌘</kbd><kbd>A</kbd></dt><dd>Select all on screen</dd>
                {isOwner ? (<><dt><kbd>3</kbd>–<kbd>9</kbd></dt><dd>Put in list A–G</dd></>) : null}
                <dt><kbd>Esc</kbd></dt><dd>Close, clear the selection</dd>
              </dl>
            </Floating>
          ) : null}
        </div>
      </div>
      {roundMessage ? (
        <div key={roundMessage.key} className="rv-roundmsg" role="status">
          <b>{roundMessage.title}</b>
          {roundMessage.note}
        </div>
      ) : null}

      <div className="rv-stylebar">
        {styles.length > 0 ? (
          <div className="rv-carousel" data-l={carouselEdges.left ? "" : undefined} data-r={carouselEdges.right ? "" : undefined}>
          {carouselEdges.left ? (
            <button type="button" className="rv-car-arrow l" aria-label="Earlier styles" onClick={() => pageCarousel(-1)}>
              <ChevronLeft size={14} />
            </button>
          ) : null}
          {carouselEdges.right ? (
            <button type="button" className="rv-car-arrow r" aria-label="More styles" onClick={() => pageCarousel(1)}>
              <ChevronRight size={14} />
            </button>
          ) : null}
          <div ref={carouselRef} className="rv-styles" role="group" aria-label="Styles" data-vote={onStyleVerdict ? "" : undefined}>
            {styles.length > 1 ? (
              <button type="button" className="rv-style" aria-pressed={style === ""} onClick={() => onStyle("")}>
                <span className="cv mosaic">
                  {covers.map((row) => (
                    <img key={row.id} src={mediaUrl(mediaBase, row.cover)} alt="" decoding="async" fetchPriority="low" />
                  ))}
                </span>
                <span className="lb">
                  <b>All styles</b>
                  <span>{allCount} frames</span>
                </span>
              </button>
            ) : null}
            {styles.map((row, chipIndex) => {
              const short = onRemoveStyle && row.roundCount < STYLE_MIN_FRAMES;
              const mark = styleMarks.get(row.id);
              return (
                <div
                  key={row.id}
                  className="rv-style-wrap"
                  data-mine={mark?.mine}
                  data-menu={styleMenu && menuStyle?.id === row.id ? "" : undefined}
                  onContextMenu={onRemoveStyle ? (event) => {
                    event.preventDefault();
                    openStyleMenu(row, event.currentTarget.querySelector<HTMLButtonElement>(".rv-style-more"));
                  } : undefined}
                >
                  <button
                    type="button"
                    className="rv-style"
                    aria-pressed={style === row.slug}
                    data-empty={row.count === 0 ? "" : undefined}
                    onClick={() => onStyle(style === row.slug ? "" : row.slug)}
                  >
                    <span className="cv">
                      {row.cover ? <img src={mediaUrl(mediaBase, row.cover)} alt="" decoding="async" fetchPriority="low" /> : null}
                      {mark?.mine ? <span className="mk" title={mark.mine === "like" ? "You like this style" : "You dislike this style"} /> : null}
                    </span>
                    <span className="lb">
                      <span className="nm">
                        <b>{row.label}</b>
                        {mark?.faces ? <Faces people={people} faces={mark.faces} max={3} small /> : null}
                      </span>
                      <span className="ct">
                        {row.count} {row.count === 1 ? "frame" : "frames"}
                        {short ? <span className="need" title={`A style needs at least ${STYLE_MIN_FRAMES} frames; ${row.roundCount} in this round`}>needs {STYLE_MIN_FRAMES}</span> : null}
                      </span>
                    </span>
                  </button>
                  {onStyleVerdict ? (
                    <span className="rv-style-vote" data-tour={chipIndex === 0 ? "style-vote" : undefined}>
                      <button
                        type="button"
                        className="like"
                        aria-pressed={mark?.mine === "like"}
                        title={mark?.mine === "like" ? "Click again to clear" : `Like ${row.label} as a style`}
                        onClick={() => onStyleVerdict(row.id, "like")}
                      >
                        Like
                      </button>
                      <button
                        type="button"
                        className="dislike"
                        aria-pressed={mark?.mine === "dislike"}
                        title={mark?.mine === "dislike" ? "Click again to clear" : `Dislike ${row.label} as a style`}
                        onClick={() => onStyleVerdict(row.id, "dislike")}
                      >
                        Dislike
                      </button>
                      <StyleTalk styleId={row.id} label={row.label} tourTarget={chipIndex === 0} />
                    </span>
                  ) : null}
                  {onRemoveStyle ? (
                    <button
                      type="button"
                      className="rv-style-more"
                      aria-label={`${row.label}: style menu`}
                      aria-haspopup="menu"
                      onClick={(event) => openStyleMenu(row, event.currentTarget)}
                    >
                      ⋯
                    </button>
                  ) : null}
                </div>
              );
            })}
            {newStyle}
          </div>
          </div>
        ) : (
          <div className="rv-styles">{newStyle}</div>
        )}

        {styleMenu && menuStyle && onRemoveStyle ? (
          <Floating anchorRef={styleMenuRef} popRef={styleMenuPop} placement="bottom-start" role="menu" label={`${menuStyle.label} style`}>
            <div className="rv-pop-h">{menuStyle.label} · {menuStyle.roundCount} {menuStyle.roundCount === 1 ? "frame" : "frames"} in this round</div>
            <button
              type="button"
              role="menuitem"
              className="rv-opt"
              onClick={() => {
                setStyleMenu(false);
                onRemoveStyle(menuStyle);
              }}
            >
              <span className="ck" />
              Remove style from next round
            </button>
          </Floating>
        ) : null}

        <div className="rv-tools">
          {kindSwitch}
          {modeSwitch}
          <button
            type="button"
            ref={filterRef}
            className="rv-btn"
            data-on={filter !== "all" ? "" : undefined}
            aria-haspopup="menu"
            aria-expanded={filterOpen}
            onClick={() => setFilterOpen(!filterOpen)}
          >
            <span className="sub">Show</span> {FILTER_SHORT[filter]}
            {isOwner && filterCounts.new > 0 ? <span className="rv-badge">{filterCounts.new}</span> : null}
            <ChevronDown size={11} />
          </button>
          {filterOpen ? (
            <Floating anchorRef={filterRef} popRef={filterPop} placement="bottom-end" role="menu">
              {options.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={filter === value}
                  className="rv-opt"
                  onClick={() => {
                    onFilter(value);
                    setFilterOpen(false);
                  }}
                >
                  <span className="ck">{filter === value ? <Check size={13} /> : null}</span>
                  {label}
                  <span className="r">{filterCounts[value]}</span>
                </button>
              ))}
            </Floating>
          ) : null}
          <div className="rv-size" role="group" aria-label="Frame size">
            {(["s", "m", "l"] as GridSize[]).map((value) => (
              <button key={value} type="button" aria-pressed={size === value} onClick={() => onSize(value)} title={`${value.toUpperCase()} frames`}>
                {value.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      </div>
    </header>
  );
});
