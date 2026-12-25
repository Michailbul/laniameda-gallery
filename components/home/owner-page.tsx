"use client";

import { useEffect, useLayoutEffect, type ReactNode } from "react";
import "@/app/tokens.css";
import "./home.css";
import "./surfaces.css";
import "./owner-pages.css";

/**
 * The owner's own pages reached from the new top bar and profile menu
 * (Settings, Publications, Agent keys, Midjourney queue, Swipe, Tasks,
 * Decisions). They wear the main page's tokens and type:
 * html[data-home="page"]. Public pages never use this.
 */
export function OwnerPage({ children }: { children: ReactNode }) {
  // Set before paint, and once more after the main page's own cleanup (a
  // passive effect that runs later in the same step) has cleared it.
  useLayoutEffect(() => {
    document.documentElement.dataset.home = "page";
  }, []);
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.home = "page";
    return () => {
      if (root.dataset.home === "page") delete root.dataset.home;
    };
  }, []);
  return <>{children}</>;
}
