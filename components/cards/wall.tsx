"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useRef, type MouseEvent } from "react";
import { WALL_GAP, cardShape, columnCount, isPoster, masonry } from "@/lib/spark-cards";
import { Words, classes, langOf, scoped, type SparkCard, type SparkMarks } from "./words";

export type CardAction = "id" | "copy" | "keep" | "hide" | "note" | "open";

const WallCard = memo(function WallCard({ card, kept, hidden, dimmed, comment }: {
  card: SparkCard; kept: boolean; hidden: boolean; dimmed: boolean; comment: string;
}) {
  return <article className={classes("sc-card", scoped(cardShape(card)), kept && "sc-kept", dimmed && "sc-gone")}
    data-id={card.cardKey} tabIndex={0} lang={langOf(card)}>
    <Words card={card} />
    {comment && <div className="sc-cmt">{comment}</div>}
    <div className="sc-foot">
      <button type="button" className="sc-cid" data-a="id" tabIndex={-1} title="Copy ID">{card.cardKey}</button>
      {card.standout && <span className="sc-dot" title="Standout" />}
      <button type="button" className="sc-src" data-a="note" tabIndex={-1} title={`${card.sourceLabel} · ${card.date}`}>from {card.sourceKey} ↗</button>
      <button type="button" className="sc-cp" data-a="copy" tabIndex={-1}>COPY</button>
      <button type="button" className="sc-x" data-a="hide" tabIndex={-1} title={hidden ? "Bring back (2)" : "Hide (2)"} aria-label={hidden ? "Bring back" : "Hide"}>{hidden ? "↺" : "✕"}</button>
      <button type="button" className="sc-k" data-a="keep" tabIndex={-1} aria-pressed={kept}>{kept ? "KEPT" : "KEEP"}</button>
    </div>
  </article>;
});

/**
 * The masonry wall. Cards are measured, dealt left to right into the shortest
 * column and placed absolutely, so reading order stays the order in the page.
 * Marking a card changes only that card; a taller one (a new comment) moves
 * its own column and nothing else.
 */
export function Wall({ cards, marks, columns, viewKey, showHidden, headerBottom, onAction, onHover }: {
  cards: SparkCard[]; marks: ReadonlyMap<string, SparkMarks>; columns: number;
  /** Changes when the filters or the order change: the wall starts again from the top. */
  viewKey: number;
  showHidden: boolean; headerBottom: () => number;
  onAction: (cardKey: string, action: CardAction) => void; onHover: (cardKey: string | null) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const laid = useRef<{ width: number; count: number; viewKey: number; columns: HTMLElement[][]; heights: Map<HTMLElement, number> }>(
    { width: 0, count: 0, viewKey: -1, columns: [], heights: new Map() });
  const cardsRef = useRef(cards);

  /** Tops from the recorded heights, column by column. */
  const stack = useCallback(() => {
    const { columns: dealt, heights, width } = laid.current;
    let tallest = 0;
    dealt.forEach((column, index) => {
      let top = 0;
      for (const el of column) {
        el.style.left = `${index * (width + WALL_GAP)}px`;
        el.style.top = `${top}px`;
        top += (heights.get(el) ?? 0) + WALL_GAP;
      }
      tallest = Math.max(tallest, top - WALL_GAP);
    });
    if (box.current) box.current.style.height = `${Math.max(0, tallest)}px`;
  }, []);

  /** Measures and deals every card again. `hold` keeps the card being read where it is on the screen. */
  const arrange = useCallback((hold: boolean) => {
    const wall = box.current;
    if (!wall) return;
    const els = [...wall.children] as HTMLElement[];
    let anchor: HTMLElement | undefined;
    let before = 0;
    if (hold && window.scrollY > 40) {
      const edge = headerBottom() + 30;
      anchor = els.find((el) => { const rect = el.getBoundingClientRect(); return rect.bottom > edge && rect.top < window.innerHeight; });
      before = anchor?.getBoundingClientRect().top ?? 0;
    }
    const count = columnCount(wall.clientWidth, columns);
    const width = (wall.clientWidth - WALL_GAP * (count - 1)) / count;
    wall.style.setProperty("--cw", `${width}px`);
    const heights = new Map(els.map((el) => [el, el.getBoundingClientRect().height]));
    const dealt = masonry(els.map((el, index) => ({ height: heights.get(el)!, poster: isPoster(cardsRef.current[index]) })), count);
    laid.current = { ...laid.current, width, count, heights, columns: dealt.map((column) => column.map((index) => els[index])) };
    stack();
    if (anchor) window.scrollBy(0, anchor.getBoundingClientRect().top - before);
  }, [columns, headerBottom, stack]);

  useLayoutEffect(() => {
    cardsRef.current = cards;
    const fresh = laid.current.viewKey !== viewKey;
    laid.current.viewKey = viewKey;
    arrange(!fresh);
    if (fresh && window.scrollY > 0) window.scrollTo(0, 0);
  }, [arrange, cards, viewKey]);

  // A comment or a late font changes a card's height: restack, same columns.
  // Only cards near the screen carry the glass blur; hundreds of blurred layers would drag the scroll.
  useEffect(() => {
    const wall = box.current;
    if (!wall) return;
    const sizes = new ResizeObserver((entries) => {
      let moved = false;
      for (const { target } of entries) {
        const el = target as HTMLElement;
        const height = el.getBoundingClientRect().height;
        if (Math.abs((laid.current.heights.get(el) ?? height) - height) < 0.5) continue;
        laid.current.heights.set(el, height);
        moved = true;
      }
      if (moved) stack();
    });
    const near = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) (target as HTMLElement).toggleAttribute("data-near", isIntersecting);
    }, { rootMargin: "500px 0px" });
    for (const el of wall.children) { sizes.observe(el); near.observe(el); }
    return () => { sizes.disconnect(); near.disconnect(); };
  }, [cards, stack]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onResize = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const wall = box.current;
        if (!wall) return;
        const count = columnCount(wall.clientWidth, columns);
        const width = (wall.clientWidth - WALL_GAP * (count - 1)) / count;
        if (count !== laid.current.count || Math.abs(width - laid.current.width) > 0.5) arrange(true);
      }, 90);
    };
    window.addEventListener("resize", onResize);
    // Deal once more when the real font is in: line breaks move with it.
    let live = true;
    if (document.fonts.status !== "loaded") void document.fonts.ready.then(() => { if (live) arrange(true); });
    return () => { live = false; clearTimeout(timer); window.removeEventListener("resize", onResize); };
  }, [arrange, columns]);

  const onClick = (event: MouseEvent) => {
    const target = event.target as HTMLElement;
    const card = target.closest<HTMLElement>("[data-id]")?.dataset.id;
    if (!card) return;
    const action = target.closest<HTMLElement>("[data-a]")?.dataset.a as CardAction | undefined;
    if (action) onAction(card, action);
    else if (!target.closest(".sc-foot") && !String(window.getSelection())) onAction(card, "open");
  };

  return <div ref={box} className="sc-wall" onClick={onClick}
    onMouseOver={(event) => onHover((event.target as HTMLElement).closest<HTMLElement>("[data-id]")?.dataset.id ?? null)}
    onMouseLeave={() => onHover(null)}>
    {cards.map((card) => {
      const mark = marks.get(card.cardKey);
      const hidden = mark?.hiddenAt !== undefined;
      return <WallCard key={card.cardKey} card={card} kept={mark?.keptAt !== undefined} hidden={hidden} dimmed={hidden && !showHidden} comment={(mark?.comment ?? "").trim()} />;
    })}
  </div>;
}
