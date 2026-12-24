"use client";
/* eslint-disable @next/next/no-img-element -- one picture with its own crop, also served on another domain */

import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { Rubik } from "next/font/google";
import type { FilmSection } from "@/lib/review-hero";
import { LETTERS, MARK_VIEWBOX, tipPath } from "./mark";
import plate from "./assets/plate.webp";
import plateSmall from "./assets/plate-1100.webp";
import still from "./assets/still.webp";
import front from "./assets/front.webp";
import depth from "./assets/depth.webp";
import move from "./assets/move.webp";
import "./film-hero.css";

// The film's opening scene. The server draws all of it (picture, title, menu,
// button), so the first paint is complete and the sign-in never waits for the
// moving parts; engine.ts arrives after that and brings it to life.

const sans = Rubik({ subsets: ["latin"], weight: "500", variable: "--fh-sans", display: "swap" });

const WORDS: Array<[FilmSection, string]> = [["film", "The film"], ["fantasies", "Fantasies"], ["storyboard", "Storyboard"]];
const at = (name: string, value: number) => ({ [name]: value }) as CSSProperties;

type Props = {
  /** door: the button opens the sign-in (children) on the water. enter: it opens the review. */
  mode: "door" | "enter";
  openAtStart?: boolean;
  onSection?: (section: FilmSection) => void;
  onEnter?: (section: FilmSection) => void;
  onGone?: () => void;
  children?: ReactNode;
};

export function FilmHero({ mode, openAtStart, children, ...events }: Props) {
  const root = useRef<HTMLElement>(null);
  const latest = useRef(events);
  useEffect(() => { latest.current = events; });

  useEffect(() => {
    let hero: { destroy: () => void } | undefined;
    let left = false;
    void import("./engine").then(({ mountFilmHero }) => {
      if (left || !root.current) return;
      hero = mountFilmHero<FilmSection>(root.current, {
        assets: { video: new URL("./assets/loop.mp4", import.meta.url).href, still: still.src, front: front.src, depth: depth.src, move: move.src },
        mode,
        openAtStart,
        onSection: (section) => latest.current.onSection?.(section),
        onEnter: (section) => latest.current.onEnter?.(section),
        onGone: () => latest.current.onGone?.(),
      });
    });
    return () => { left = true; hero?.destroy(); };
  }, [mode, openAtStart]);

  return (
    <section ref={root} className={`fh-root ${sans.variable}`} data-mode={mode}>
      <div className="fh-scene">
        <img
          className="fh-poster"
          src={plate.src}
          srcSet={`${plateSmall.src} 1100w, ${plate.src} 1920w`}
          sizes="max(102vw, 104vh)"
          alt=""
          fetchPriority="high"
          draggable={false}
        />
      </div>
      <nav className="fh-nav" aria-label="Casandra">
        {WORDS.map(([section, label], index) => (
          <button key={section} type="button" data-section={section} style={at("--n", index)}>{label}</button>
        ))}
      </nav>
      <h1 className="fh-title" aria-label="Casandra">
        <span className="fh-wash">
          <svg className="fh-mark" viewBox={MARK_VIEWBOX} aria-hidden="true" focusable="false">
            {LETTERS.map((d, index) => (
              <g key={index} className="fh-l" style={at("--i", index)}>
                <path d={d} />
                {index === 0 ? <path className="fh-tip" d={tipPath()} /> : null}
              </g>
            ))}
          </svg>
        </span>
      </h1>
      <button type="button" className="fh-go" aria-expanded={mode === "door" ? false : undefined}>
        <svg className="fh-go-shape" viewBox="0 0 280 62" preserveAspectRatio="none" aria-hidden="true">
          <path d="M9 0H270C277.5 9.9 276.5 21 268 31S262 53.3 275 62H9Q0 62 0 53V9Q0 0 9 0Z" />
        </svg>
        <span>Explore her stories</span>
      </button>
      <svg className="fh-sea" aria-hidden="true"><path /><path /><path /></svg>
      <div className="fh-door" inert>
        {children}
        <button type="button" className="fh-close" aria-label="Close">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 3 17 17M17 3 3 17" /></svg>
        </button>
      </div>
    </section>
  );
}
