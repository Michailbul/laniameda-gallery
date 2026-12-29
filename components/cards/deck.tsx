"use client";

import { useEffect, useLayoutEffect, useRef, useState, type Ref } from "react";
import { deckTextSize, isPoster } from "@/lib/spark-cards";
import type { Song } from "./spotify-player";
import { Words, classes, langOf, type SparkCard } from "./words";

/** One place in the deck; `stamp` changes with every flip, so the same card can flip in again. */
export type DeckPlace = { ids: string[]; index: number; direction: 1 | -1; stamp: number };

/** The three things a remix throws together. A locked one stays while the others change. */
export type Axis = "words" | "image" | "music";
export type Locks = Record<Axis, boolean>;

function Lock({ axis, locks, onLock }: { axis: Axis; locks: Locks; onLock: (axis: Axis) => void }) {
  return <button type="button" className={classes("sc-lock", locks[axis] && "sc-on")} aria-pressed={locks[axis]} aria-label={`Lock ${axis}`}
    title={locks[axis] ? `Let the ${axis} change again` : `Keep the ${axis} while the rest changes`} onClick={() => onLock(axis)}>{locks[axis] ? "LOCKED" : "LOCK"}</button>;
}

export function Deck({ ref, card, place, kept, hidden, showHidden, inert, photosOn, locks, song, hasSongs, actions }: {
  ref: Ref<HTMLElement>; card: SparkCard; place: DeckPlace; kept: boolean; hidden: boolean; showHidden: boolean; inert: boolean;
  photosOn: boolean; locks: Locks; song: Song | null; hasSongs: boolean;
  actions: {
    flip: (by: 1 | -1) => void; remix: () => void; lock: (axis: Axis) => void; newPhoto: () => void; newSong: () => void; songs: () => void;
    keep: () => void; hide: () => void; note: () => void; save: () => void; copy: () => void; exit: () => void; peek: () => void;
  };
}) {
  const stage = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLElement>(null);
  const shade = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState(0);
  const poster = isPoster(card);
  const withSong = song !== null;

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
    // The shade ends where the controls and the player begin.
    const top = rect.top - 80, bottom = Math.min(rect.top + Math.min(rect.height, window.innerHeight) + 80, box.getBoundingClientRect().bottom);
    Object.assign(shadow.style, {
      left: `${rect.left - 90}px`, top: `${top}px`, width: `${rect.width + 180}px`,
      height: `${Math.max(0, bottom - top)}px`, opacity: isPoster(card) ? "0" : "1",
    });
    el.dataset.flip = place.direction < 0 ? "left" : "right";
  }, [card, place.stamp, place.direction, viewport, withSong]);

  return <section ref={ref} className="sc-deck" role="dialog" aria-modal="true" aria-label="Deck" aria-owns={withSong ? "sc-dock" : undefined} tabIndex={-1} inert={inert}
    // Mouse clicks leave no focus behind on the buttons, so Space keeps flipping.
    onClick={(event) => { if (event.detail && (event.target as HTMLElement).closest("button")) event.currentTarget.focus(); }}>
    <div ref={shade} className={classes("sc-shade", card.kind !== "line" && "sc-read")} />
    <div className="sc-d-prog"><i style={{ width: `${((place.index + 1) / place.ids.length) * 100}%` }} /></div>
    <div className="sc-d-top">
      <div className="sc-d-info">
        <b>{place.index + 1} / {place.ids.length}</b>
        {card.standout && <span className="sc-dot" />}
        <button type="button" title="Open the full note (O)" onClick={actions.note}>{card.sourceLabel} · {card.date} ↗</button>
      </div>
      <div className="sc-d-tools">
        <button type="button" className="sc-act" title="Your songs and saved combos" onClick={actions.songs}>SONGS</button>
        {photosOn && <button type="button" className="sc-act" title="See the whole photo" onClick={actions.peek}>PEEK<i>P</i></button>}
        <button type="button" className="sc-act" onClick={actions.exit}>EXIT<i>ESC</i></button>
      </div>
    </div>
    <div ref={stage} className="sc-d-stage">
      <article key={place.stamp} ref={page} lang={langOf(card)}
        className={classes("sc-d-card", `sc-${card.kind}`, poster && "sc-poster", kept && "sc-kept", hidden && !showHidden && "sc-gone")}>
        <Words card={card} />
      </article>
    </div>
    <div className={classes("sc-d-bar", withSong && "sc-with-song")}>
      <div className="sc-axes">
        <div className="sc-axis" role="group" aria-label="Words">
          <button type="button" className="sc-back1" title="The words before (←)" aria-label="The words before" onClick={() => actions.flip(-1)}>←</button>
          <button type="button" title="New random words (W or →)" onClick={() => actions.flip(1)}>WORDS ↻<i>W</i></button>
          <Lock axis="words" locks={locks} onLock={actions.lock} />
        </div>
        <div className="sc-axis" role="group" aria-label="Image">
          <button type="button" title="New random gallery image (B)" onClick={actions.newPhoto}>IMAGE ↻<i>B</i></button>
          <Lock axis="image" locks={locks} onLock={actions.lock} />
        </div>
        <div className="sc-axis" role="group" aria-label="Music">
          {hasSongs
            ? <><button type="button" title={song ? `Now: ${song.title}. New random song (M)` : "Random song (M)"} onClick={actions.newSong}>MUSIC ↻<i>M</i></button>
              <Lock axis="music" locks={locks} onLock={actions.lock} /></>
            : <button type="button" title="Paste Spotify links (M)" onClick={actions.songs}>ADD SONGS<i>M</i></button>}
        </div>
        <button type="button" className="sc-big sc-solid sc-remix" title="Change everything that is not locked" onClick={actions.remix}>REMIX<i>SPACE</i></button>
      </div>
      <div className="sc-d-ctl">
        <button type="button" className="sc-big" title={hidden ? "Bring back (2)" : "Hide (2)"} aria-label={hidden ? "Bring back" : "Hide"} onClick={actions.hide}>{hidden ? "↺" : "✕"}</button>
        <button type="button" className={classes("sc-big sc-keepbig", kept && "sc-on")} title="Keep these words (1)" aria-pressed={kept} onClick={actions.keep}>{kept ? "KEPT" : "KEEP"}</button>
        <button type="button" className="sc-big sc-save" title="Save these words, this image and this song together" onClick={actions.save}>SAVE COMBO<i>S</i></button>
        <button type="button" className="sc-big" title="Copy the words with links to the image and the song" onClick={actions.copy}>COPY COMBO</button>
      </div>
    </div>
  </section>;
}
