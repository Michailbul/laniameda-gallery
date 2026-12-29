"use client";

import { useEffect, useLayoutEffect, useRef, useState, type Ref } from "react";
import { deckTextSize, isPoster } from "@/lib/spark-cards";
import { Words, classes, langOf, type SparkCard } from "./words";

/** One place in the deck; `stamp` changes with every flip, so the same card can flip in again. */
export type DeckPlace = { ids: string[]; index: number; direction: 1 | -1; stamp: number };

export function Deck({ ref, card, place, kept, hidden, showHidden, inert, autoPhoto, photosOn, actions }: {
  ref: Ref<HTMLElement>; card: SparkCard; place: DeckPlace; kept: boolean; hidden: boolean; showHidden: boolean; inert: boolean;
  autoPhoto: boolean; photosOn: boolean;
  actions: { flip: (by: 1 | -1) => void; keep: () => void; hide: () => void; note: () => void; copyId: () => void; exit: () => void; newPhoto: () => void; toggleAuto: () => void; peek: () => void };
}) {
  const stage = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLElement>(null);
  const shade = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState(0);
  const poster = isPoster(card);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onResize = () => { clearTimeout(timer); timer = setTimeout(() => setViewport((count) => count + 1), 90); };
    window.addEventListener("resize", onResize);
    return () => { clearTimeout(timer); window.removeEventListener("resize", onResize); };
  }, []);

  // Fit the words to the frame, then lay the shade behind them, sized to them.
  useLayoutEffect(() => {
    const el = page.current, box = stage.current, shadow = shade.current;
    if (!el || !box || !shadow) return;
    delete el.dataset.flip;
    box.scrollTop = 0;
    el.style.width = "";
    el.style.setProperty("--fs", `${deckTextSize(card)}px`);
    el.style.setProperty("--s", "1");
    for (let scale = 0.94; scale >= 0.6 && box.scrollHeight > box.clientHeight + 1; scale -= 0.06) el.style.setProperty("--s", String(scale));
    // Short lines and lyrics shrink to their own width, so the block sits in the true centre.
    if (!isPoster(card) && (card.kind === "line" || card.kind === "verse")) {
      const range = document.createRange();
      const left = el.getBoundingClientRect().left;
      let right = 0;
      for (const line of el.querySelectorAll(".sc-ln,.sc-hook")) {
        range.selectNodeContents(line);
        for (const rect of range.getClientRects()) right = Math.max(right, rect.right);
      }
      if (right > left) el.style.width = `${Math.ceil(right - left) + 2}px`;
    }
    const rect = el.getBoundingClientRect();
    Object.assign(shadow.style, {
      left: `${rect.left - 90}px`, top: `${rect.top - 80}px`, width: `${rect.width + 180}px`,
      height: `${Math.min(rect.height, window.innerHeight) + 160}px`, opacity: isPoster(card) ? "0" : "1",
    });
    el.dataset.flip = place.direction < 0 ? "left" : "right";
  }, [card, place.stamp, place.direction, viewport]);

  return <section ref={ref} className="sc-deck" role="dialog" aria-modal="true" aria-label="Deck" tabIndex={-1} inert={inert}
    // Mouse clicks leave no focus behind on the buttons, so Space keeps flipping.
    onClick={(event) => { if (event.detail && (event.target as HTMLElement).closest("button")) event.currentTarget.focus(); }}>
    <div ref={shade} className={classes("sc-shade", card.kind !== "line" && "sc-read")} />
    <div className="sc-d-prog"><i style={{ width: `${((place.index + 1) / place.ids.length) * 100}%` }} /></div>
    <div className="sc-d-top">
      <b>{place.index + 1} / {place.ids.length}</b>
      <div className="sc-d-tools">
        {photosOn && <>
          <button type="button" className={classes("sc-act sc-sw", autoPhoto && "sc-on")} aria-pressed={autoPhoto} title="Change the photo with every card" onClick={actions.toggleAuto}>AUTO BG</button>
          <button type="button" className="sc-act" title="New photo, same words" onClick={actions.newPhoto}>BG ↻<i>B</i></button>
          <button type="button" className="sc-act" title="See the whole photo" onClick={actions.peek}>PEEK<i>P</i></button>
        </>}
        <button type="button" className="sc-act" onClick={actions.exit}>EXIT<i>ESC</i></button>
      </div>
    </div>
    <div ref={stage} className="sc-d-stage">
      <article key={place.stamp} ref={page} lang={langOf(card)}
        className={classes("sc-d-card", `sc-${card.kind}`, poster && "sc-poster", kept && "sc-kept", hidden && !showHidden && "sc-gone")}>
        <Words card={card} />
      </article>
    </div>
    <div className="sc-d-bar">
      <div className="sc-d-info">
        {card.standout && <span className="sc-dot" />}
        <button type="button" title="Copy ID" onClick={actions.copyId}>{card.cardKey}</button>
        <button type="button" title="Open the full note (O)" onClick={actions.note}>from {card.sourceKey} · {card.sourceLabel} ↗</button>
      </div>
      <div className="sc-d-ctl">
        <button type="button" className="sc-big" aria-label="Previous card" onClick={() => actions.flip(-1)}>←</button>
        <button type="button" className="sc-big" aria-label={hidden ? "Bring back" : "Hide"} onClick={actions.hide}>{hidden ? "↺" : "✕"}</button>
        <button type="button" className={classes("sc-big sc-keepbig", kept && "sc-on")} aria-pressed={kept} onClick={actions.keep}>{kept ? "KEPT" : "KEEP"}</button>
        <button type="button" className="sc-big" aria-label="Next card" onClick={() => actions.flip(1)}>→</button>
      </div>
      <div className="sc-d-hint"><b>SPACE</b>next<b>1</b>keep<b>2</b>hide<b>O</b>note<b>R</b>shuffle</div>
    </div>
  </section>;
}
