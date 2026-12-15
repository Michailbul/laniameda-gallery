"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { HeroRotation } from "./world-brand";
import { WorldWordmark } from "./world-wordmark";
import { WorldLayers } from "./world-layers";

const subscribeMedia = (query: string) => (notify: () => void) => {
  const list = window.matchMedia(query);
  list.addEventListener("change", notify);
  return () => list.removeEventListener("change", notify);
};
const TALL = "(max-aspect-ratio: 6 / 5)";
const REDUCE = "(prefers-reduced-motion: reduce)";
const subscribeTall = subscribeMedia(TALL);
const subscribeReduce = subscribeMedia(REDUCE);
const useMedia = (subscribe: (notify: () => void) => () => void, query: string) =>
  useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);

type NetworkInformation = { saveData?: boolean; effectiveType?: string };
const leanLink = () => {
  const connection = (navigator as Navigator & { connection?: NetworkInformation }).connection;
  return Boolean(connection?.saveData || /(^|-)(2g|3g)$/.test(connection?.effectiveType ?? ""));
};
const noop = () => () => {};

export function WorldRotation({
  slug,
  name,
  rotation,
  active,
  settled,
}: {
  slug: string;
  name: string;
  rotation: HeroRotation;
  /** The hero is on screen. */
  active: boolean;
  /** The page has settled: later frames may load. */
  settled: boolean;
}) {
  const tall = useMedia(subscribeTall, TALL);
  const reduce = useMedia(subscribeReduce, REDUCE);
  const lean = useSyncExternalStore(noop, leanLink, () => false);
  const slides = rotation.slides.filter((slide) => !(tall && slide.wide));
  const { seconds } = rotation;
  const count = slides.length;

  const [selected, setSelected] = useState(slides[0].base);
  const [pending, setPending] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [failed, setFailed] = useState(false);
  const [visible, setVisible] = useState(true);
  const current = slides.find((slide) => slide.base === selected) ?? slides[0];
  const index = slides.indexOf(current);
  const next = slides[(index + 1) % count];
  const incoming = slides.find((slide) => slide.base === pending && slide !== current);
  const autoplay = count > 1 && !reduce && !lean;
  const running = autoplay && !paused && active && visible && settled && !incoming;

  useEffect(() => {
    const update = () => setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);

  useEffect(() => {
    if (!running) return;
    const timer = window.setTimeout(() => setPending(next.base), seconds * 1000);
    return () => window.clearTimeout(timer);
  }, [running, next.base, seconds]);

  function choose(step: number) {
    setFailed(false);
    setPaused(true);
    setPending(slides[(index + step + count) % count].base);
  }

  return (
    <>
      {slides.map((slide) => slide === current || slide === incoming ? (
        <div key={slide.base} className="wp-slide" aria-hidden data-on={slide === current}>
          <WorldLayers
            hero={slide}
            active={active && visible && slide === current}
            onReady={() => {
              if (slide !== incoming) return;
              setSelected(slide.base);
              setPending(null);
            }}
            onFailure={() => {
              if (slide !== incoming) return;
              setPending(null);
              setPaused(true);
              setFailed(true);
            }}
          />
        </div>
      ) : null)}
      <WorldWordmark
        slug={slug} as="h1"
        name={name}
        className="wp-opening-mark"
        style={{
          left: `${current.title.x}%`,
          top: `${current.title.t}%`,
          width: `min(${current.title.w + 3}vw, 40svh)`,
        }}
      />
      {count > 1 && (
        <div className="wp-turns" role="group" aria-label="Opening frames">
          <button type="button" aria-label="Previous frame" onClick={() => choose(-1)}>←</button>
          <span aria-live="polite" aria-busy={!!incoming}>
            {failed ? "Retry" : incoming ? "···" : String(index + 1).padStart(2, "0")}
            <span aria-hidden> / </span>{String(count).padStart(2, "0")}
            <span className="sr-only">{failed ? "Frame unavailable" : current.label}</span>
          </span>
          <button type="button" aria-label="Next frame" onClick={() => choose(1)}>→</button>
          {autoplay && (
            <button type="button" aria-label={paused ? "Play opening" : "Pause opening"}
              onClick={() => { setPaused(!paused); setFailed(false); setPending(null); }}>
              {paused ? "▷" : "Ⅱ"}
            </button>
          )}
        </div>
      )}
    </>
  );
}
