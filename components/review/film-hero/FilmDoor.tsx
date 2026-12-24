"use client";

import { useState, type ComponentProps } from "react";
import { filmSearch, type FilmSection } from "@/lib/review-hero";
import { SignIn } from "../SignIn";
import { FilmHero } from "./FilmHero";

// Signed out on a film with its own opening scene: the scene, and the usual
// sign-in card behind the button. The menu word that opened the card decides
// which part of the review opens after signing in.
type Props = Omit<ComponentProps<typeof SignIn>, "next"> & { openAtStart: boolean };

export function FilmDoor({ openAtStart, ...signIn }: Props) {
  const [section, setSection] = useState<FilmSection>("film");
  return (
    <FilmHero mode="door" openAtStart={openAtStart} onSection={setSection}>
      <SignIn {...signIn} next={filmSearch(section)} />
    </FilmHero>
  );
}
