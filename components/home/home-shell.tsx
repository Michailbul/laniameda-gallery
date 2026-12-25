"use client";

import { useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import "@/app/tokens.css";
import "./home.css";
import "./surfaces.css";
import { BesideContext, HomeContext } from "./home-context";
import { MobileHome } from "./mobile";
import { OPEN_SEARCH } from "./page-parts";
import { SearchPalette } from "./search-palette";
import { ShortcutsDialog, typingIn } from "./shortcuts";
import type { HomeModel } from "./types";

/**
 * A version draws everything around the grid. It must render `children` (the
 * grid, or a library view) inside its one scrolling element, marked
 * data-home-scroll.
 */
export type HomePageProps = { model: HomeModel; children: ReactNode };

const Blank = () => <div className="home-blank" aria-busy="true" />;
const HomePage = dynamic(() => import("./home-page").then((m) => m.HomePage), { ssr: false, loading: Blank });

/**
 * How much of the screen's left side the version's own panel takes. The
 * dashboard's floating bars and toasts centre in what is left.
 */
export function useHomeLeft(width: string) {
  useLayoutEffect(() => {
    document.documentElement.style.setProperty("--home-left", width);
    return () => { document.documentElement.style.removeProperty("--home-left"); };
  }, [width]);
}

const scrollMemory = new Map<string, number>();
let steppedBackAt = -Infinity;
if (typeof window !== "undefined") {
  // Capture phase: set before the dashboard answers the same event.
  window.addEventListener("popstate", () => { steppedBackAt = performance.now(); }, true);
}

/** A place opened anew starts at its top; a place returned to is where it was left. */
function useScrollMemory(place: string) {
  useLayoutEffect(() => {
    const scroller = document.querySelector<HTMLElement>("[data-home-scroll]");
    if (!scroller) return;
    // Going back can change nothing here (a closed piece): only a fresh step counts.
    const wanted = performance.now() - steppedBackAt < 1500 ? (scrollMemory.get(place) ?? 0) : 0;
    steppedBackAt = -Infinity;
    scroller.scrollTop = wanted;
    // The grid grows as its pages arrive: keep asking until it is tall enough
    // or the owner scrolls on their own.
    let frame = 0;
    const until = performance.now() + 2500;
    const settle = () => {
      if (Math.abs(scroller.scrollTop - wanted) < 2 || performance.now() > until) return;
      scroller.scrollTop = wanted;
      frame = requestAnimationFrame(settle);
    };
    if (wanted > 0) frame = requestAnimationFrame(settle);
    const stop = () => cancelAnimationFrame(frame);
    const remember = () => scrollMemory.set(place, scroller.scrollTop);
    scroller.addEventListener("scroll", remember, { passive: true });
    scroller.addEventListener("wheel", stop, { passive: true });
    scroller.addEventListener("touchstart", stop, { passive: true });
    return () => {
      stop();
      scroller.removeEventListener("scroll", remember);
      scroller.removeEventListener("wheel", stop);
      scroller.removeEventListener("touchstart", stop);
    };
  }, [place]);
}

export function HomeShell({ model, ownerUserId, phone, place, onOpenPiece, blocked, children }: {
  model: HomeModel;
  ownerUserId: string;
  phone: boolean;
  /** Names what is on screen; a change of place is a change of page. */
  place: string;
  onOpenPiece: (assetId: string) => void;
  /** A piece is open full screen: its own keys win. */
  blocked: boolean;
  children: ReactNode;
}) {
  const [searching, setSearching] = useState(false);
  const [besideCount, setBesideCount] = useState(0);
  const beside = useMemo(() => ({ count: besideCount, set: setBesideCount }), [besideCount]);
  useScrollMemory(place);

  useEffect(() => {
    document.documentElement.dataset.home = "main";
    return () => { delete document.documentElement.dataset.home; };
  }, []);

  // ⌘F and ⌘K anywhere, / outside a text field. Pressing ⌘F again while the
  // search is open closes it and lets the browser's own find open.
  useEffect(() => {
    const show = () => setSearching(true);
    const onKey = (event: KeyboardEvent) => {
      const chord = (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey;
      const key = event.key.toLowerCase();
      if (chord && (key === "f" || key === "k")) {
        if (searching) {
          setSearching(false);
          if (key === "k") event.preventDefault();
          return;
        }
        event.preventDefault();
        setSearching(true);
      } else if (event.key === "/" && !chord && !event.altKey && !blocked && !searching && !typingIn(event.target)) {
        event.preventDefault();
        setSearching(true);
      }
    };
    window.addEventListener(OPEN_SEARCH, show);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener(OPEN_SEARCH, show);
      window.removeEventListener("keydown", onKey);
    };
  }, [blocked, searching]);

  return (
    <HomeContext value={model}>
      <BesideContext value={beside}>
        {phone ? <MobileHome model={model}>{children}</MobileHome> : <HomePage model={model}>{children}</HomePage>}
      </BesideContext>
      <SearchPalette model={model} ownerUserId={ownerUserId} open={searching} onOpenChange={setSearching} onOpenPiece={onOpenPiece} />
      <ShortcutsDialog />
    </HomeContext>
  );
}
