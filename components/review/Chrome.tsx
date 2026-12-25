"use client";
/* eslint-disable @next/next/no-img-element -- this page is also served on another domain through a rewrite, so it uses plain <img>, never next/image. */

import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  SECTION_LABEL, mediaUrl,
  type FeedbackFilter, type GridSize, type ReviewFolder, type ReviewItem, type ReviewSection, type ReviewStyle, type ReviewVersion, type Verdict,
} from "@/lib/review-client";
import { Faces, type Person } from "./people";
import type { StyleMark } from "./Grid";
import { Check, ChevronDown, ChevronLeft, Close, Plus } from "./icons";
import { Floating, usePopover } from "./Floating";
import { StyleTalk } from "./StyleTalk";
import { Milestones } from "./Milestones";

// The page chrome, in the gallery's version-two language: one slim bar on
// top (back, project, sections, quiet tools), then one line of folders, and
// the tools of what is open (style, filter, round) beside its title. No
// side panel. Plain words only; no recipes or codes.

export type AreaGroup = { area: string; folders: ReviewFolder[] };

/** The drag type of frames dragged from the grid (owner). */
export const FRAMES_DRAG = "application/x-rv-frames";

/** A popover that stays open while you work in the popovers it opens (who can open it, style talk). */
function usePanel<T extends HTMLElement = HTMLButtonElement>() {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<T>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element;
      if (anchorRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      if (target.closest?.(".rv-pop, .rv-dialog-back, .rv-cmp, [role='dialog']")) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.querySelector(".rv-pop:not(.rv-panel)")) return;
      setOpen(false);
      anchorRef.current?.focus();
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return [open, setOpen, anchorRef, panelRef] as const;
}

// ------------------------------------------------------------ the bar

type BarProps = {
  title: string;
  /** The gallery, for the owner; nothing for the director. */
  backHref?: string;
  sections: ReviewSection[];
  section: ReviewSection;
  sectionCounts: Record<ReviewSection, number>;
  onSection: (section: ReviewSection) => void;
  children: ReactNode;
};

export const ReviewBar = memo(function ReviewBar({ title, backHref, sections, section, sectionCounts, onSection, children }: BarProps) {
  return (
    <header className="rv-top">
      <div className="rv-bar">
        {backHref ? (
          <a className="rv-back" href={backHref} aria-label="Back to the gallery" title="Back to the gallery">
            <ChevronLeft size={15} />
          </a>
        ) : null}
        <h1 className="rv-brand">{title}</h1>
        {sections.length > 1 ? (
          <nav className="rv-tabs" aria-label="Section">
            {sections.map((value) => (
              <button key={value} type="button" aria-pressed={value === section} onClick={() => onSection(value)}>
                {SECTION_LABEL[value]}
                <span className="n">{sectionCounts[value] ?? 0}</span>
              </button>
            ))}
          </nav>
        ) : null}
        <div className="rv-bar-r">{children}</div>
      </div>
    </header>
  );
});

/** Small, medium or large frames. */
export function SizeSwitch({ size, onSize }: { size: GridSize; onSize: (size: GridSize) => void }) {
  return (
    <div className="rv-size" role="group" aria-label="Frame size">
      {(["s", "m", "l"] as GridSize[]).map((value) => (
        <button key={value} type="button" aria-pressed={size === value} onClick={() => onSize(value)} title={`${value === "s" ? "Small" : value === "m" ? "Medium" : "Large"} frames`}>
          {value.toUpperCase()}
        </button>
      ))}
    </div>
  );
}

/** "?": the tour and the keys. */
export function HelpMenu({ isOwner, draftShown, onTour }: { isOwner: boolean; draftShown: boolean; onTour?: () => void }) {
  const [open, setOpen, ref, pop] = usePopover();
  return (
    <>
      <button
        type="button"
        ref={ref}
        className="rv-icon-btn"
        data-tour="help"
        aria-label="How it works and keys"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        ?
      </button>
      {open ? (
        <Floating anchorRef={ref} popRef={pop} placement="bottom-end" className="rv-keysheet" label="Keys">
          {onTour ? (
            <button type="button" className="rv-keys-tour" onClick={() => { setOpen(false); onTour(); }}>
              <b>How it works</b>
              <span>A one-minute tour of the page</span>
            </button>
          ) : null}
          <div className="rv-pop-h">Keys on the frame under the pointer</div>
          <dl>
            {isOwner ? draftShown ? (
              <><dt><kbd>1</kbd></dt><dd>Promote or keep private</dd>
              <dt><kbd>D</kbd><kbd>2</kbd></dt><dd>Drop or restore from Archive</dd></>
            ) : null : (
              <><dt><kbd>1</kbd></dt><dd>Like</dd><dt><kbd>2</kbd></dt><dd>Dislike</dd></>
            )}
            <dt><kbd>C</kbd></dt><dd>Comment</dd>
            <dt><kbd>O</kbd><kbd>↵</kbd></dt><dd>Open large</dd>
            <dt><kbd>←</kbd><kbd>→</kbd></dt><dd>Next and previous frame</dd>
            <dt><kbd>[</kbd><kbd>]</kbd></dt><dd>Earlier or later round</dd>
            <dt><kbd>−</kbd><kbd>+</kbd></dt><dd>Smaller or larger frames</dd>
            <dt><kbd>⌘</kbd><kbd>click</kbd></dt><dd>Select frames</dd>
            <dt><kbd>⇧</kbd><kbd>drag</kbd></dt><dd>Select with a box</dd>
            <dt><kbd>⌘</kbd><kbd>A</kbd></dt><dd>Select all on screen</dd>
            {isOwner ? (<><dt><kbd>3</kbd>–<kbd>9</kbd></dt><dd>Put in list A–G</dd></>) : null}
            <dt><kbd>Esc</kbd></dt><dd>Close, clear the selection</dd>
          </dl>
        </Floating>
      ) : null}
    </>
  );
}

/** The person signed in: name, sign out, preview and dev switches. */
export function AccountMenu({ initial, label, children }: { initial: string; label: string; children: ReactNode }) {
  const [open, setOpen, ref, pop] = usePopover();
  return (
    <>
      <button type="button" ref={ref} className="rv-account" aria-label={`${label}: account`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {initial.slice(0, 1).toUpperCase()}
      </button>
      {open ? (
        <Floating anchorRef={ref} popRef={pop} placement="bottom-end" className="rv-account-menu" label="Account">
          {children}
        </Floating>
      ) : null}
    </>
  );
}

/** What the director liked and wrote: one control, one panel (owner). */
export function FeedbackButton({ fresh, total, children }: { fresh: number; total: number; children: ReactNode }) {
  const [open, setOpen, ref, panel] = usePanel();
  const host = open && typeof document !== "undefined" ? document.querySelector(".rv") : null;
  return (
    <>
      <button
        type="button"
        ref={ref}
        className="rv-btn rv-fb-btn"
        data-on={fresh > 0 ? "" : undefined}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen(!open)}
      >
        Feedback
        {fresh > 0 ? <span className="rv-badge">{fresh} new</span> : total > 0 ? <span className="n">{total}</span> : null}
      </button>
      {host ? createPortal(
        <div ref={panel} className="rv-pop rv-panel" role="dialog" aria-label="Feedback">
          <div className="rv-panel-h">
            <b>Feedback</b>
            <button type="button" className="rv-icon-btn" aria-label="Close" onClick={() => { setOpen(false); ref.current?.focus(); }}>
              <Close size={13} />
            </button>
          </div>
          {children}
        </div>,
        host,
      ) : null}
    </>
  );
}

/** A place on the wall of covers. */
export type WallTile = { key: string; name: string; count: number; fresh?: boolean; cover?: ReviewItem; dropId?: string; go: () => void };

// ------------------------------------------------------------ filter

export const FILTER_SHORT: Record<FeedbackFilter, string> = {
  all: "All",
  liked: "Liked",
  disliked: "Disliked",
  commented: "Comments",
  todo: "To review",
  new: "New",
  feedback: "Feedback",
  archived: "Archive",
  approved: "Promoted",
  waiting: "Private",
};

const filterOptions = (isOwner: boolean, director: string, draft: boolean): Array<[FeedbackFilter, string]> =>
  isOwner
    ? [
        ["all", "All frames"],
        // The owner's own decisions, in the round he is preparing.
        ...(draft ? ([["waiting", "Private"], ["approved", "Promoted"]] as Array<[FeedbackFilter, string]>) : []),
        ["feedback", `Only ${director}'s feedback`],
        ["new", "New feedback"],
        ["liked", `Liked by ${director}`],
        ["disliked", `Disliked by ${director}`],
        ["commented", "With comments"],
        ["todo", "Nobody has looked yet"],
        ["archived", "Archive"],
      ]
    : [
        ["all", "All frames"],
        ["liked", "Liked"],
        ["disliked", "Disliked"],
        ["commented", "With comments"],
        ["todo", "Not reviewed yet"],
      ];

/** "Filter": all frames, or one of its variants; what is on stays visible and removable. */
export function FilterMenu({ filter, filterCounts, onFilter, isOwner, directorName, draftShown }: {
  filter: FeedbackFilter;
  filterCounts: Record<FeedbackFilter, number>;
  onFilter: (filter: FeedbackFilter) => void;
  isOwner: boolean;
  directorName: string;
  draftShown: boolean;
}) {
  const [open, setOpen, ref, pop] = usePopover();
  const options = filterOptions(isOwner, directorName, draftShown);
  const label = options.find(([value]) => value === filter)?.[1] ?? FILTER_SHORT[filter];
  return (
    <span className="rv-filter">
      <button
        type="button"
        ref={ref}
        className="rv-btn"
        data-on={filter !== "all" ? "" : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {filter === "all" ? "Filter" : label}
        {filter === "all" && filterCounts.new > 0 ? <span className="rv-badge">{filterCounts.new} new</span> : null}
        <ChevronDown size={12} />
      </button>
      {filter !== "all" ? (
        <button type="button" className="rv-chip-x" aria-label={`Clear: ${label}`} title="Show all frames" onClick={() => onFilter("all")}>
          <Close size={11} />
        </button>
      ) : null}
      {open ? (
        <Floating anchorRef={ref} popRef={pop} placement="bottom-end" role="menu" label="Filter">
          {options.map(([value, text]) => (
            <button
              key={value}
              type="button"
              role="menuitemradio"
              aria-checked={filter === value}
              className="rv-opt"
              onClick={() => {
                onFilter(value);
                setOpen(false);
              }}
            >
              <span className="ck">{filter === value ? <Check size={13} /> : null}</span>
              {text}
              <span className="r">{filterCounts[value]}</span>
            </button>
          ))}
        </Floating>
      ) : null}
    </span>
  );
}

// ------------------------------------------------------------ style

export type StyleChip = ReviewStyle & { count: number; slug: string; roundCount: number };

/** Michael's rule: a style holds at least this many frames in a round. */
export const STYLE_MIN_FRAMES = 8;

type StyleProps = {
  mediaBase: string;
  castSheets: boolean;
  styles: StyleChip[];
  style: string;
  allCount: number;
  onStyle: (slug: string) => void;
  /** Owner only: the style menu (remove from the next round). */
  onRemoveStyle?: (style: StyleChip) => void;
  styleMarks: Map<string, StyleMark>;
  people: Map<string, Person>;
  onStyleVerdict?: (styleId: string, verdict: Verdict) => void;
  /** Owner only: "New style". */
  onNewStyle?: () => void;
};

/**
 * One "Style" button instead of the strip of thumbnails: it opens a sheet
 * of covers with a search, each with its likes, talk and menu. A chosen
 * style shows on the button with an × to go back to all.
 */
export const StylePicker = memo(function StylePicker(props: StyleProps) {
  const { mediaBase, castSheets, styles, style, allCount, onStyle, onRemoveStyle, styleMarks, people, onStyleVerdict, onNewStyle } = props;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [styleMenu, setStyleMenu, styleMenuRef, styleMenuPop] = usePopover();
  const [menuStyle, setMenuStyle] = useState<StyleChip | null>(null);
  const active = styles.find((row) => row.slug === style);
  const shown = query.trim()
    ? styles.filter((row) => row.label.toLowerCase().includes(query.trim().toLowerCase()))
    : styles;
  const covers = styles.filter((row) => row.cover).slice(0, 4);

  const close = () => {
    setOpen(false);
    setQuery("");
    buttonRef.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.querySelector(".rv-pop:not(.rv-panel)")) return;
      event.stopPropagation();
      setOpen(false);
      setQuery("");
      buttonRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  const pick = (slug: string) => {
    onStyle(slug);
    close();
  };
  const host = open && typeof document !== "undefined" ? document.querySelector(".rv") : null;
  if (styles.length === 0 && !onNewStyle) return null;

  return (
    <span className="rv-stylepick">
      <button
        type="button"
        ref={buttonRef}
        className="rv-btn rv-style-btn"
        data-on={active ? "" : undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {active?.cover ? <img className="th" src={mediaUrl(mediaBase, active.cover)} alt="" /> : null}
        {active ? active.label : styles.length ? `Style · ${styles.length}` : "Style"}
        <ChevronDown size={12} />
      </button>
      {active ? (
        <button type="button" className="rv-chip-x" aria-label={`Show every style, not only ${active.label}`} title="Every style" onClick={() => onStyle("")}>
          <Close size={11} />
        </button>
      ) : null}
      {host ? createPortal(
        <>
          <div className="rv-sheet-scrim" onClick={close} />
          <div className="rv-sheet" role="dialog" aria-modal="true" aria-label="Styles">
            <div className="rv-sheet-h">
              <input
                className="rv-input"
                autoFocus
                value={query}
                placeholder={`Find one of ${styles.length} styles`}
                aria-label="Find a style"
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && shown[0]) pick(shown[0].slug);
                }}
              />
              <button type="button" className="rv-icon-btn" aria-label="Close" onClick={close}>
                <Close size={13} />
              </button>
            </div>
            <div className="rv-sheet-grid rv-styles" role="group" aria-label="Styles" data-vote={onStyleVerdict ? "" : undefined}>
              {styles.length > 1 && !query.trim() ? (
                <button type="button" className="rv-style" aria-pressed={style === ""} onClick={() => pick("")}>
                  <span className="cv mosaic">
                    {covers.map((row) => (
                      <img key={row.id} src={mediaUrl(mediaBase, row.cover)} alt="" decoding="async" fetchPriority="low" />
                    ))}
                  </span>
                  <span className="lb">
                    <b>Every style</b>
                    <span>{allCount} frames</span>
                  </span>
                </button>
              ) : null}
              {shown.map((row, chipIndex) => {
                const short = !castSheets && onRemoveStyle && row.roundCount < STYLE_MIN_FRAMES;
                const mark = styleMarks.get(row.id);
                return (
                  <div key={row.id} className="rv-style-wrap" data-mine={mark?.mine} data-menu={styleMenu && menuStyle?.id === row.id ? "" : undefined}>
                    <button
                      type="button"
                      className="rv-style"
                      aria-pressed={style === row.slug}
                      data-empty={row.count === 0 ? "" : undefined}
                      onClick={() => pick(style === row.slug ? "" : row.slug)}
                    >
                      <span className="cv">
                        {row.cover ? <img src={mediaUrl(mediaBase, row.cover)} alt="" decoding="async" fetchPriority="low" /> : null}
                      </span>
                      <span className="lb">
                        <span className="nm">
                          <b>{row.label}</b>
                          {mark?.faces ? <Faces people={people} faces={mark.faces} max={3} small /> : null}
                        </span>
                        <span className="ct">
                          {row.count} {row.count === 1 ? "frame" : "frames"}
                          {mark?.mine ? <span className="mine">{mark.mine === "like" ? "You like it" : "You dislike it"}</span> : null}
                          {short ? <span className="need" title={`A style needs at least ${STYLE_MIN_FRAMES} frames; ${row.roundCount} in this round`}>needs {STYLE_MIN_FRAMES}</span> : null}
                        </span>
                      </span>
                    </button>
                    {onStyleVerdict || onRemoveStyle ? (
                      <span className="rv-style-vote" data-tour={chipIndex === 0 ? "style-vote" : undefined}>
                        {onStyleVerdict ? (
                          <>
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
                          </>
                        ) : null}
                        {onRemoveStyle ? (
                          <button
                            type="button"
                            className="rv-style-more"
                            aria-label={`${row.label}: style menu`}
                            aria-haspopup="menu"
                            onClick={(event) => {
                              styleMenuRef.current = event.currentTarget;
                              setMenuStyle(row);
                              setStyleMenu(true);
                            }}
                          >
                            ⋯
                          </button>
                        ) : null}
                      </span>
                    ) : null}
                  </div>
                );
              })}
              {onNewStyle && !query.trim() ? (
                <button type="button" className="rv-style rv-style-new" onClick={() => { close(); onNewStyle(); }}>
                  <span className="cv"><Plus size={16} /></span>
                  <span className="lb"><b>New style</b><span>Name it, then fill it</span></span>
                </button>
              ) : null}
              {shown.length === 0 ? <div className="rv-sheet-none">No style matches</div> : null}
            </div>
          </div>
          {styleMenu && menuStyle && onRemoveStyle ? (
            <Floating anchorRef={styleMenuRef} popRef={styleMenuPop} placement="bottom-end" role="menu" label={`${menuStyle.label} style`}>
              <div className="rv-pop-h">{menuStyle.label} · {menuStyle.roundCount} {menuStyle.roundCount === 1 ? "frame" : "frames"} in this round</div>
              <button
                type="button"
                role="menuitem"
                className="rv-opt"
                onClick={() => {
                  setStyleMenu(false);
                  close();
                  onRemoveStyle(menuStyle);
                }}
              >
                Remove style from next round
              </button>
            </Floating>
          ) : null}
        </>,
        host,
      ) : null}
    </span>
  );
});

// ------------------------------------------------------------ rounds

type RoundProps = {
  versions: ReviewVersion[];
  shownId?: string;
  isOwner: boolean;
  directorName: string;
  onPick: (version: ReviewVersion) => void;
  /** The rare actions (add frames, throw away the next round). */
  actions?: Array<{ label: string; run: () => void; danger?: boolean }>;
};

/** The round on screen, one quiet button; the older rounds and the rare actions in its menu. */
export function RoundMenu({ versions, shownId, isOwner, directorName, onPick, actions = [] }: RoundProps) {
  const [open, setOpen, ref, pop] = usePanel();
  const shown = versions.find((row) => row.id === shownId);
  const label = !shown ? "Rounds" : shown.isDraft ? `Next round ${shown.label}` : shown.isCurrent ? `Round ${shown.label}` : `Earlier round ${shown.label}`;
  const host = open && typeof document !== "undefined" ? document.querySelector(".rv") : null;
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const toggle = () => {
    const rect = ref.current?.getBoundingClientRect();
    if (rect) setPos({ top: rect.bottom + 8, right: Math.max(8, window.innerWidth - rect.right) });
    setOpen(!open);
  };
  return (
    <>
      <button type="button" ref={ref} className="rv-btn rv-round-btn" data-draft={shown?.isDraft ? "" : undefined} aria-haspopup="dialog" aria-expanded={open} onClick={toggle}>
        {label}
        <ChevronDown size={12} />
      </button>
      {host && pos ? createPortal(
        <div ref={pop} className="rv-pop rv-panel rv-rounds" role="dialog" aria-label="Rounds" style={{ top: pos.top, right: pos.right }}>
          <div className="rv-pop-h">Rounds</div>
          <Milestones versions={versions} shownId={shownId} isOwner={isOwner} directorName={directorName} onPick={(version) => { setOpen(false); onPick(version); }} />
          {actions.length ? (
            <div className="rv-rounds-acts">
              {actions.map((row) => (
                <button key={row.label} type="button" className="rv-opt" data-danger={row.danger ? "" : undefined} onClick={() => { setOpen(false); row.run(); }}>
                  {row.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>,
        host,
      ) : null}
    </>
  );
}
