"use client";
/* eslint-disable @next/next/no-img-element -- this page is also served on another domain through a rewrite, so it uses plain <img> with srcset, never next/image. */

import { memo, useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { KIND_LABEL, KIND_LINE, LIST_COLORS, mediaUrl, srcSetOf, thumbAtLeast, type ListKey, type ReviewItem, type Verdict } from "@/lib/review-client";
import { Check } from "./icons";
import { CopyText, RecipeSpec, type StyleRecipeRows } from "./Recipe";
import { Avatar, Faces, facesTitle, type Person } from "./people";
import { StyleTalk } from "./StyleTalk";

// The frames. Rows are justified in CSS (review.css, .rv-grid/.rv-t): every
// frame keeps its aspect ratio, a row shares one height, and the server
// render is already the final layout (no measuring, no shift). Events are
// delegated to the grid root: one listener set, memoised tiles.

export type GridGroup = {
  key: string;
  title?: string;
  kicker?: string;
  // Set when the section is one style (a folder shown in all styles).
  styleId?: string;
  /** Owner only: the style's one-line look, under its heading. */
  line?: string;
  /** Owner only: the style's main recipe (keywords, model, moodboards, profiles, settings), under its heading. */
  recipe?: StyleRecipeRows[number]["recipes"][number];
  items: ReviewItem[];
  /** Split the frames into References (Seedream) and Stylistic (Midjourney / Niji) bands. */
  stages?: boolean;
};

// References and stylistic frames (Michael, 8 and 10 Dec 2026): inside every
// folder and style, the Seedream references (compositions, angles, details)
// sit apart from the Midjourney / Niji looks.
const STAGE_BANDS = [
  { key: "concept", title: KIND_LABEL.concept, line: KIND_LINE.concept },
  { key: "final", title: KIND_LABEL.final, line: KIND_LINE.final },
  { key: "other", title: "Unmarked", line: "Neither model says; select and set its kind" },
] as const;
const stageKey = (item: ReviewItem) => item.stage ?? "other";

// A whole style's feedback: your own verdict and everyone's faces
// ("who:like,who:dislike", reviewers plus you).
export type StyleMark = { mine?: Verdict; faces: string };

export type TileMark = {
  // The frame's state for this viewer: their own verdict (director), or the
  // director's (owner). Drives the outline and the dimming.
  verdict?: Verdict;
  mine?: Verdict;
  // Everyone's verdicts as "who:like,who:dislike" (a string keeps tiles memoised).
  faces: string;
  comments: number;
  fresh: boolean;
  // Owner lists the frame is in, e.g. "AC".
  lists: string;
  // Owner only: archived (D), grayed out in place until the page reloads.
  archived?: boolean;
  // Owner only, in the round he is preparing: approved (goes out when sent).
  // Undefined anywhere else.
  approved?: boolean;
};

export type TileAction = "like" | "dislike" | "approve" | "archive" | "comment" | "copy";

type GridProps = {
  groups: GridGroup[];
  castLayout?: "single" | "compare" | "overview";
  marks: Map<string, TileMark>;
  people: Map<string, Person>;
  selected: Set<string>;
  mediaBase: string;
  canVote: boolean;
  isOwner: boolean;
  /** Owner, in the draft round: Approve (1) and the APPROVED pill. */
  approving?: boolean;
  size: "s" | "m" | "l";
  targetRef: MutableRefObject<string | null>;
  onAct: (action: TileAction, assetId: string, tile: HTMLElement) => void;
  onOpen: (assetId: string) => void;
  onToggle: (assetId: string) => void;
  onRange: (assetId: string) => void;
  onBox: (ids: Set<string>) => void;
  onClear: () => void;
  onSelectGroup?: (ids: string[]) => void;
  styleMarks?: Map<string, StyleMark>;
  /** Owner only: a style's Midjourney parameter line, copied from its section header. */
  styleCopy?: Map<string, string>;
  /** Anyone who may vote: like or dislike a whole style (again = clear). */
  onStyleVerdict?: (styleId: string, verdict: Verdict) => void;
  /**
   * Set when the frames on screen span several styles: each frame's style
   * (the world style's name for the owner, the review label for anyone
   * else), shown on the tile on hover only.
   */
  styleNames?: Map<string, string>;
  /** Owner only: frames can be dragged onto a folder in the left nav. */
  onDragFrames?: (ids: string[], data: DataTransfer) => void;
  onDragEnd?: () => void;
};

const PER_ROW = { s: 5, m: 3, l: 2 } as const;
const PER_ROW_NARROW = { s: 3, m: 2, l: 1 } as const;
const SIDE = 312; // sidebar + content padding, in px

// Typical aspect ratio of a group (wide shots ~1.78, portraits ~0.67),
// kept between 1.2 and 2.4 so portrait folders get taller rows.
const baseRatio = (items: ReviewItem[]) => {
  if (items.length === 0) return 1.7778;
  const ratios = items.map((item) => item.width / Math.max(1, item.height)).sort((a, b) => a - b);
  const median = ratios[Math.floor(ratios.length / 2)]!;
  // A section that holds any portrait frame gets portrait-height rows. Sized
  // for its 16:9 majority, a character folder showed its 3:4 frames as
  // slivers ~140px wide (Michael, 5 Dec 2026: "we cannot see the images properly").
  const hasPortrait = ratios[0]! < 0.95;
  return Math.min(hasPortrait ? 1.2 : 2.4, Math.max(1.2, median));
};

// How wide a tile is on screen, for the browser to pick a thumb.
const sizesFor = (ratio: number, base: number, size: GridProps["size"]) => {
  const share = ratio / base;
  const wide = Math.min(1, (share / PER_ROW[size]) * 1.08);
  const narrow = Math.min(1, (share / PER_ROW_NARROW[size]) * 1.08);
  return `(max-width: 900px) ${Math.round(narrow * 100)}vw, calc((100vw - ${SIDE}px) * ${wide.toFixed(3)})`;
};

function sheetSizes(layout: GridProps["castLayout"], size: GridProps["size"]) {
  if (!layout) return undefined;
  if (size === "l" || layout === "single") return `(max-width: 900px) 100vw, calc(100vw - ${SIDE}px)`;
  if (size === "s" && layout === "overview") return "(max-width: 1099px) 50vw, calc(25vw - 78px)";
  return "(max-width: 720px) 100vw, (max-width: 900px) 50vw, calc(50vw - 156px)";
}

// The first frames load at once (the first at high priority: it is the
// largest paint); the rest load lazily as they near the screen.
const EAGER = 2;
const HIGH = 1;
// Frames past the first screens skip rendering until they come near (content-visibility).
const NEAR = 12;
// Very large views render in steps so a click never waits on hundreds of tiles.
const STEP = 120;

type Placed = { item: ReviewItem; position: number };

/** The frames of a section, in Concept / Final bands when the group asks for them and any frame has a stage. */
function bandsOf(group: GridGroup, items: Placed[]): Array<{ key: string; title?: string; line?: string; count: number; items: Placed[] }> {
  if (!group.stages || !group.items.some((item) => item.stage)) return [{ key: "all", count: items.length, items }];
  return STAGE_BANDS
    .map((band) => ({
      key: band.key, title: band.title, line: band.line,
      count: group.items.filter((item) => stageKey(item) === band.key).length,
      items: items.filter(({ item }) => stageKey(item) === band.key),
    }))
    .filter((band) => band.items.length > 0);
}

export function Grid(props: GridProps) {
  const { groups, marks, people, selected, mediaBase, canVote, isOwner, approving = false, size, targetRef, onAct, onOpen, onToggle, onRange, onBox, onClear, onSelectGroup, styleMarks, styleCopy, onStyleVerdict, styleNames, onDragFrames, onDragEnd } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const suppressClick = useRef(false);
  const selectedRef = useRef(selected);
  useEffect(() => {
    selectedRef.current = selected;
  }, [selected]);

  const total = groups.reduce((sum, group) => sum + group.items.length, 0);
  const castSizes = sheetSizes(props.castLayout, size);
  const [limit, setLimit] = useState(STEP);
  const groupsKey = groups.map((group) => `${group.key}:${group.items.length}`).join("|");
  const [limitKey, setLimitKey] = useState(groupsKey);
  if (limitKey !== groupsKey) {
    setLimitKey(groupsKey);
    setLimit(STEP);
  }
  const moreRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = moreRef.current;
    if (!node) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setLimit((value) => value + STEP);
    }, { rootMargin: "1200px 0px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [limit, total]);

  // ------------------------------------------------------------ pointer

  const onPointerOver = useCallback((event: React.PointerEvent) => {
    const tile = (event.target as Element).closest<HTMLElement>("[data-id]");
    const id = tile?.dataset.id ?? null;
    if (id === targetRef.current) return;
    document.querySelector(".rv-t[data-active]")?.removeAttribute("data-active");
    targetRef.current = id;
  }, [targetRef]);

  const onPointerLeave = useCallback(() => {
    targetRef.current = null;
  }, [targetRef]);

  const onClick = useCallback((event: React.MouseEvent) => {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    const target = event.target as Element;
    const tile = target.closest<HTMLElement>("[data-id]");
    if (!tile) return;
    const id = tile.dataset.id!;
    const action = target.closest<HTMLElement>("[data-act]")?.dataset.act as TileAction | undefined;
    if (action) {
      event.stopPropagation();
      onAct(action, id, tile);
      return;
    }
    if (event.metaKey || event.ctrlKey) onToggle(id);
    else if (event.shiftKey) onRange(id);
    else onOpen(id);
  }, [onAct, onOpen, onRange, onToggle]);

  // Box selection: drag from empty space, or Shift + drag from anywhere.
  const onPointerDown = useCallback((event: React.PointerEvent) => {
    if (event.button !== 0 || event.pointerType === "touch") return;
    const target = event.target as Element;
    if (target.closest("button, a, input, textarea, select, [data-nodrag]")) return;
    const onTile = Boolean(target.closest("[data-id]"));
    if (onTile && !event.shiftKey) return;
    const root = rootRef.current;
    const box = boxRef.current;
    if (!root || !box) return;

    const additive = event.shiftKey || event.metaKey || event.ctrlKey;
    const startX = event.pageX;
    const startY = event.pageY;
    let pointerX = event.clientX;
    let pointerY = event.clientY;
    let dragging = false;
    let frame = 0;
    let scrollFrame = 0;
    const base = additive ? new Set(selectedRef.current) : new Set<string>();
    const tiles = [...root.querySelectorAll<HTMLElement>("[data-id]")].map((element) => {
      const rect = element.getBoundingClientRect();
      return {
        id: element.dataset.id!,
        left: rect.left + window.scrollX,
        top: rect.top + window.scrollY,
        right: rect.right + window.scrollX,
        bottom: rect.bottom + window.scrollY,
      };
    });

    const update = () => {
      frame = 0;
      const x = pointerX + window.scrollX;
      const y = pointerY + window.scrollY;
      const left = Math.min(startX, x);
      const right = Math.max(startX, x);
      const top = Math.min(startY, y);
      const bottom = Math.max(startY, y);
      box.style.display = "block";
      box.style.left = `${left - window.scrollX}px`;
      box.style.top = `${top - window.scrollY}px`;
      box.style.width = `${right - left}px`;
      box.style.height = `${bottom - top}px`;
      const next = new Set(base);
      for (const tile of tiles) {
        if (tile.right >= left && tile.left <= right && tile.bottom >= top && tile.top <= bottom) next.add(tile.id);
      }
      onBox(next);
    };

    const autoScroll = () => {
      scrollFrame = 0;
      if (!dragging) return;
      const edge = 56;
      let delta = 0;
      if (pointerY > window.innerHeight - edge) delta = Math.min(24, (pointerY - (window.innerHeight - edge)) / 2);
      else if (pointerY < edge + 70) delta = -Math.min(24, (edge + 70 - pointerY) / 2);
      if (delta !== 0) {
        window.scrollBy(0, delta);
        if (!frame) frame = requestAnimationFrame(update);
        scrollFrame = requestAnimationFrame(autoScroll);
      }
    };

    const move = (moveEvent: PointerEvent) => {
      pointerX = moveEvent.clientX;
      pointerY = moveEvent.clientY;
      if (!dragging) {
        if (Math.abs(moveEvent.pageX - startX) + Math.abs(moveEvent.pageY - startY) < 6) return;
        dragging = true;
        root.closest(".rv")?.setAttribute("data-dragging", "");
        window.getSelection()?.removeAllRanges();
      }
      if (!frame) frame = requestAnimationFrame(update);
      if (!scrollFrame) scrollFrame = requestAnimationFrame(autoScroll);
    };

    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      if (frame) cancelAnimationFrame(frame);
      if (scrollFrame) cancelAnimationFrame(scrollFrame);
      box.style.display = "none";
      root.closest(".rv")?.removeAttribute("data-dragging");
      if (dragging) {
        suppressClick.current = true;
        window.setTimeout(() => { suppressClick.current = false; }, 0);
      } else if (!onTile && !additive) {
        onClear();
      }
    };

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }, [onBox, onClear]);

  // Drag frames to a folder in the left nav (owner): the frame under the
  // pointer, or every selected frame when it is one of them. Shift + drag
  // stays the box selection.
  const onDragStart = useCallback((event: React.DragEvent) => {
    const tile = (event.target as Element).closest<HTMLElement>("[data-id]");
    if (!onDragFrames || !tile || event.shiftKey) {
      event.preventDefault();
      return;
    }
    const id = tile.dataset.id!;
    const current = selectedRef.current;
    const ids = current.has(id) ? [...current] : [id];
    onDragFrames(ids, event.dataTransfer);
  }, [onDragFrames]);

  // Keep the two cast pictures level even when a style has a long recipe.
  // The votes and copy button belong to that style in either layout.
  const styleControls = (group: GridGroup) => {
    if (!group.styleId || !group.title) return null;
    const copy = styleCopy?.get(group.styleId);
    return (
      <>
        <StyleVote
          styleId={group.styleId}
          label={group.title}
          mark={styleMarks?.get(group.styleId)}
          people={people}
          onVote={onStyleVerdict}
        />
        {copy ? <CopyText value={copy} label="Copy MJ" className="rv-sec-copy" /> : null}
      </>
    );
  };

  // ------------------------------------------------------------ render

  const sections: Array<{ group: GridGroup; base: number; items: Array<{ item: ReviewItem; position: number }> }> = [];
  let rendered = 0;
  for (const group of groups) {
    if (rendered >= limit) break;
    const items = group.items.slice(0, limit - rendered).map((item, offset) => ({ item, position: rendered + offset }));
    rendered += items.length;
    sections.push({ group, base: baseRatio(group.items), items });
  }

  return (
    <div
      ref={rootRef}
      className="rv-groups"
      onPointerOver={onPointerOver}
      onPointerLeave={onPointerLeave}
      onPointerDown={onPointerDown}
      onClick={onClick}
      onDragStart={onDragFrames ? onDragStart : undefined}
      onDragEnd={onDragFrames ? onDragEnd : undefined}
    >
      {sections.map(({ group, base, items }) => (
        <section key={group.key} className="rv-sec" data-single={group.items.length === 1 ? "" : undefined}>
          {group.title ? (
            <div className="rv-sec-h">
              <h3>{group.title}</h3>
              <span className="n">{group.items.length}</span>
              {group.kicker ? <span className="n">{group.kicker}</span> : null}
              {!props.castLayout && styleControls(group)}
              <span className="line" />
              {onSelectGroup && canVote ? (
                <button type="button" onClick={() => onSelectGroup(group.items.map((item) => item.assetId))}>
                  Select
                </button>
              ) : null}
            </div>
          ) : null}
          {group.line ? <p className="rv-sec-line" title={group.line}>{group.line}</p> : null}
          {group.recipe && !props.castLayout ? <RecipeSpec recipe={group.recipe} showWords={false} /> : null}
          {bandsOf(group, items).map((band) => (
            <div key={band.key} className="rv-band" data-stage={band.key}>
              <div className="rv-grid" style={{ "--base": base.toFixed(4) } as React.CSSProperties}>
                {band.items.map(({ item, position }) => {
                  const mark = marks.get(item.assetId);
                  return (
                    <Tile
                      key={item.id}
                      item={item}
                      mediaBase={mediaBase}
                      sizes={castSizes ?? sizesFor(item.width / Math.max(1, item.height), base, size)}
                      eager={position < EAGER}
                      high={position < HIGH}
                      far={position >= NEAR}
                      verdict={mark?.verdict}
                      mine={mark?.mine}
                      faces={mark?.faces ?? ""}
                      lists={mark?.lists ?? ""}
                      people={people}
                      comments={mark?.comments ?? 0}
                      fresh={mark?.fresh ?? false}
                      archived={mark?.archived ?? false}
                      approved={mark?.approved ?? false}
                      approving={approving}
                      selected={selected.has(item.assetId)}
                      canVote={canVote}
                      isOwner={isOwner}
                      draggable={Boolean(onDragFrames)}
                      // A section that is one style already says it in its heading.
                      styleName={item.styleId && !group.styleId ? styleNames?.get(item.styleId) : undefined}
                    />
                  );
                })}
              </div>
            </div>
          ))}
          {props.castLayout && group.styleId ? (
            <div className="rv-cast-actions" data-nodrag="">
              {styleControls(group)}
              {group.recipe ? (
                <details>
                  <summary>Midjourney recipe</summary>
                  <RecipeSpec recipe={group.recipe} showWords={false} />
                </details>
              ) : null}
            </div>
          ) : null}
        </section>
      ))}
      {rendered < total ? <div ref={moreRef} style={{ height: 1 }} /> : null}
      <div ref={boxRef} className="rv-box" />
    </div>
  );
}

/** "Like style · Dislike style" as quiet text, with the faces of who did. */
export function StyleVote({ styleId, label, mark, people, onVote }: {
  styleId: string;
  label: string;
  mark?: StyleMark;
  people: Map<string, Person>;
  onVote?: (styleId: string, verdict: Verdict) => void;
}) {
  const mine = mark?.mine;
  return (
    <span className="rv-svote" data-nodrag="">
      {onVote ? (
        <>
          <button
            type="button"
            className="like"
            aria-pressed={mine === "like"}
            title={mine === "like" ? `You like ${label} as a style. Click to clear.` : `Like ${label} as a style`}
            onClick={(event) => { event.stopPropagation(); onVote(styleId, "like"); }}
          >
            Like style
          </button>
          <button
            type="button"
            className="dislike"
            aria-pressed={mine === "dislike"}
            title={mine === "dislike" ? `You dislike ${label} as a style. Click to clear.` : `Dislike ${label} as a style`}
            onClick={(event) => { event.stopPropagation(); onVote(styleId, "dislike"); }}
          >
            Dislike style
          </button>
        </>
      ) : null}
      <StyleTalk styleId={styleId} label={label} />
      {mark?.faces ? <Faces people={people} faces={mark.faces} small /> : null}
    </span>
  );
}

type TileProps = {
  item: ReviewItem;
  mediaBase: string;
  sizes: string;
  eager: boolean;
  high: boolean;
  far: boolean;
  verdict?: Verdict;
  mine?: Verdict;
  faces: string;
  lists: string;
  people: Map<string, Person>;
  comments: number;
  fresh: boolean;
  archived: boolean;
  approved: boolean;
  approving: boolean;
  selected: boolean;
  canVote: boolean;
  isOwner: boolean;
  draggable?: boolean;
  styleName?: string;
};

const MAX_FACES = 4;

const Tile = memo(function Tile(props: TileProps) {
  const { item, mediaBase, sizes, eager, high, far, verdict, mine, faces, lists, people, comments, fresh, archived, approved, approving, selected, canVote, isOwner, draggable, styleName } = props;
  const ratio = item.width / Math.max(1, item.height);
  const poster = thumbAtLeast(item.thumbs, 960);
  const [playing, setPlaying] = useState(false);
  const isVideo = item.kind === "video";
  const faceList = faces
    ? faces.split(",").map((entry) => {
        const [who, value] = entry.split(":");
        return { person: people.get(who!), verdict: value as Verdict };
      })
    : [];
  // Likes first, then dislikes; a few faces and a count for the rest.
  faceList.sort((a, b) => (a.verdict === b.verdict ? 0 : a.verdict === "like" ? -1 : 1));
  const shown = faceList.slice(0, MAX_FACES);

  return (
    <div
      className="rv-t"
      data-id={item.assetId}
      data-v={verdict}
      data-sel={selected ? "" : undefined}
      data-arch={archived ? "" : undefined}
      data-ok={approved && !archived ? "" : undefined}
      data-far={far ? "" : undefined}
      draggable={draggable || undefined}
      style={{ "--ar": ratio.toFixed(4) } as React.CSSProperties}
      onPointerEnter={isVideo ? () => setPlaying(true) : undefined}
      onPointerLeave={isVideo ? () => setPlaying(false) : undefined}
    >
      {poster ? (
        <img
          src={mediaUrl(mediaBase, poster.src)}
          srcSet={srcSetOf(mediaBase, item.thumbs)}
          sizes={sizes}
          width={item.width}
          height={item.height}
          alt={item.code}
          loading={eager ? "eager" : "lazy"}
          fetchPriority={high ? "high" : undefined}
          decoding="async"
          draggable={false}
        />
      ) : null}
      {isVideo && playing && item.original ? (
        <video src={mediaUrl(mediaBase, item.original)} muted loop autoPlay playsInline preload="auto" />
      ) : null}

      <div className="rv-t-top">
        <button type="button" className="rv-chip rv-code" data-act="copy" title="Copy this frame's code">
          {item.code}
        </button>
        {/* In the round he is preparing, the owner reads APPROVED (or nothing) instead. */}
        {item.isNew && !approving && !item.held ? <span className="rv-chip new">New</span> : null}
        {archived ? <span className="rv-chip arch">Discarded · 2 restores</span> : null}
      </div>

      <div className="rv-t-marks">
        {isOwner && lists
          ? [...lists].map((key) => (
              <span key={key} className="rv-chip list" style={{ "--c": LIST_COLORS[key as ListKey] } as React.CSSProperties}>{key}</span>
            ))
          : null}
        {fresh ? <span className="rv-fresh" title="New feedback since you last looked" /> : null}
        {shown.length ? (
          <span className="rv-avs" title={facesTitle(faceList)}>
            {shown.map((face, index) => <Avatar key={`${face.person?.who ?? index}`} person={face.person} verdict={face.verdict} />)}
            {faceList.length > MAX_FACES ? <span className="rv-chip" style={{ marginLeft: 4 }}>+{faceList.length - MAX_FACES}</span> : null}
          </span>
        ) : null}
        {comments > 0 ? (
          <span className="rv-chip" title={`${comments} ${comments === 1 ? "comment" : "comments"}`}>
            {comments} {comments === 1 ? "comment" : "comments"}
          </span>
        ) : null}
        {selected ? (
          <span className="rv-t-check">
            <Check size={13} />
          </span>
        ) : null}
      </div>

      {styleName ? <span className={`rv-chip rv-t-style${canVote ? " up" : ""}`}>{styleName}</span> : null}

      {approved && !archived ? <span className="rv-t-ok">Approved</span> : null}

      {isOwner ? (
        <OwnerActs approving={approving} approved={approved} archived={archived} />
      ) : canVote ? (
        <div className="rv-t-acts">
          <button type="button" className="rv-act like" data-act="like" aria-pressed={mine === "like"}>
            <kbd>1</kbd>
            <span>{mine === "like" ? "Liked" : "Like"}</span>
          </button>
          <button type="button" className="rv-act dislike" data-act="dislike" aria-pressed={mine === "dislike"}>
            <kbd>2</kbd>
            <span>{mine === "dislike" ? "Disliked" : "Dislike"}</span>
          </button>
          <button type="button" className="rv-act" data-act="comment">
            <kbd>C</kbd>
            <span>Comment</span>
          </button>
        </div>
      ) : null}
    </div>
  );
});

/**
 * The art director's hover hint on a frame, as small plain text with tiny
 * keycaps, no pills (Michael, 16 Nov 2026): 1 APPROVE (APPROVED, in the like
 * colour, once approved) · 2 DISCARD (RESTORE once discarded) · C COMMENT.
 * Approve shows only in the round he is preparing. The style book's tiles
 * use it too.
 */
export function OwnerActs({ approving, approved, archived }: { approving: boolean; approved: boolean; archived: boolean }) {
  return (
    <div className="rv-t-acts rv-oacts">
      {approving ? (
        <button type="button" className="rv-oact approve" data-act="approve" aria-pressed={approved && !archived} title={approved && !archived ? "Approved: it goes out when you send the round. 1 takes it back." : "Approve: it goes out when you send the round"}>
          <kbd>1</kbd>
          <span>{approved && !archived ? "Approved" : "Approve"}</span>
        </button>
      ) : null}
      <button type="button" className="rv-oact discard" data-act="archive" aria-pressed={archived} title={archived ? "Bring it back" : "Discard: producers never see it; the gallery's Archive keeps it"}>
        <kbd>2</kbd>
        <span>{archived ? "Restore" : "Discard"}</span>
      </button>
      <button type="button" className="rv-oact" data-act="comment">
        <kbd>C</kbd>
        <span>Comment</span>
      </button>
    </div>
  );
}
