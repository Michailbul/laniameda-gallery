import type { ReviewSection } from "@/lib/review-client";

// A film can open on its own scene: a full-screen loop with the title
// standing in it (components/review/film-hero). The plain address shows it to
// everyone; a link that already names a place, a round or a frame skips it.
export type FilmSection = "film" | "fantasies" | "storyboard";

/** The words in the hero's menu, and the part of the review each one opens. */
export const FILM_SECTIONS: Record<FilmSection, ReviewSection> = {
  film: "locations",
  fantasies: "fantasies",
  storyboard: "scenes",
};

const FILM_HEROES = new Set(["cassandra"]);

export const hasFilmHero = (slug: string) => FILM_HEROES.has(slug.trim().toLowerCase());

/** The review's query for a menu word ("s=fantasies"). */
export const filmSearch = (section: FilmSection) => `s=${FILM_SECTIONS[section]}`;
