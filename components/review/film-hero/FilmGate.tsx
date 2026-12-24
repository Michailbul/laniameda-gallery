"use client";

import { useState, type ComponentProps } from "react";
import { filmSearch } from "@/lib/review-hero";
import { ReviewApp } from "../ReviewApp";
import { FilmHero } from "./FilmHero";

// Signed in at the plain address: the film's opening scene first. The review
// mounts only once the wave covers the screen, so its keys (like, drop,
// archive) can never fire behind the scene and it costs nothing until then.
// Its data came with the page, so it opens without waiting.
type Props = { review: ComponentProps<typeof ReviewApp> };

export function FilmGate({ review }: Props) {
  const [search, setSearch] = useState<string | null>(null);
  const [heroGone, setHeroGone] = useState(false);
  return (
    <>
      {search === null ? null : <ReviewApp {...review} initialSearch={search} />}
      {heroGone ? null : (
        <FilmHero mode="enter" onEnter={(section) => setSearch(filmSearch(section))} onGone={() => setHeroGone(true)} />
      )}
    </>
  );
}
