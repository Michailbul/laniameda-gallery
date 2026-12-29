"use client";

import { useEffect, useRef, useState } from "react";
import type { FunctionReturnType } from "convex/server";
import type { api } from "@/convex/_generated/api";
import { classes } from "./words";

export type SparkTrack = FunctionReturnType<typeof api.sparkMusic.listTracks>[number];
/** What it takes to play a song: one from the pool, or one kept in a saved combo. */
export type Song = Pick<SparkTrack, "spotifyId" | "spotifyUri" | "spotifyUrl" | "title" | "artist" | "coverUrl">;
/** `stamp` changes with every ask to play, so the same song can be asked for again. */
export type Playing = { song: Song; stamp: number };

/* ── Spotify's Embed IFrame API ── */

type Controller = { loadUri: (uri: string) => void; play: () => void; destroy: () => void };
type SpotifyApi = { createController: (slot: HTMLElement, options: { uri: string; width: string; height: string; theme: "dark" }, ready: (controller: Controller) => void) => void };
declare global { interface Window { onSpotifyIframeApiReady?: (api: SpotifyApi) => void } }

const API_URL = "https://open.spotify.com/embed/iframe-api/v1";
const API_WAIT_MS = 7000;
const HEIGHT = 80;

let loading: Promise<SpotifyApi | null> | null = null;
/** Spotify's script runs once per page; null when it is blocked. */
const loadApi = () => loading ??= new Promise((done) => {
  window.onSpotifyIframeApiReady = done;
  const script = document.createElement("script");
  script.src = API_URL;
  script.async = true;
  script.onerror = () => { script.remove(); loading = null; done(null); };
  document.head.append(script);
});

/** One player for the whole visit: a new song goes into the same frame. Without Spotify's script, the plain embed. */
function SpotifyPlayer({ playing }: { playing: Playing }) {
  const host = useRef<HTMLDivElement>(null);
  const controller = useRef<Controller | null>(null);
  const loaded = useRef("");
  const latest = useRef(playing);
  const [plain, setPlain] = useState(false);

  useEffect(() => {
    let live = true;
    const waited = new Promise<null>((done) => setTimeout(done, API_WAIT_MS, null));
    void Promise.race([loadApi(), waited]).then((spotify) => {
      if (!live || !host.current) return;
      if (!spotify) { setPlain(true); return; }
      // Spotify swaps this element for its own frame.
      const slot = document.createElement("div");
      host.current.append(slot);
      const { spotifyUri } = latest.current.song;
      loaded.current = spotifyUri;
      // "dark" is what the API turns into theme=0 in the address.
      spotify.createController(slot, { uri: spotifyUri, width: "100%", height: String(HEIGHT), theme: "dark" }, (made) => {
        if (!live) { made.destroy(); return; }
        controller.current = made;
        host.current?.querySelector("iframe")?.setAttribute("title", "Spotify player");
        const wanted = latest.current.song.spotifyUri;
        if (loaded.current !== wanted) { loaded.current = wanted; made.loadUri(wanted); }
        made.play();
      });
    });
    return () => { live = false; controller.current?.destroy(); controller.current = null; };
  }, []);

  useEffect(() => {
    latest.current = playing;
    const player = controller.current;
    if (!player) return;
    const { spotifyUri } = playing.song;
    if (loaded.current !== spotifyUri) { loaded.current = spotifyUri; player.loadUri(spotifyUri); }
    player.play();
  }, [playing]);

  return <div ref={host} className="sc-player">
    {plain && <iframe title="Spotify player" width="100%" height={HEIGHT} allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
      src={`https://open.spotify.com/embed/track/${playing.song.spotifyId}?utm_source=generator&theme=0`} />}
  </div>;
}

/**
 * The player's place on the page. It never moves in the document, because a
 * moved frame starts over: the wall and the deck only place it differently.
 */
export function MusicDock({ playing, small, locked, onReturn, actions }: {
  playing: Playing; small: boolean; locked: boolean;
  /** The pointer left Spotify's frame, which had taken the keyboard. */
  onReturn: () => void;
  actions: { next: () => void; lock: () => void; songs: () => void; resize: (small: boolean) => void; stop: () => void };
}) {
  return <aside id="sc-dock" className={classes("sc-dock", small && "sc-small")} aria-label="Music"
    onPointerLeave={() => { if (document.activeElement instanceof HTMLIFrameElement) { document.activeElement.blur(); window.focus(); onReturn(); } }}>
    <SpotifyPlayer playing={playing} />
    <div className="sc-dock-bar">
      {small && <button type="button" className="sc-dock-title" title="Show the player" onClick={() => actions.resize(false)}>♪ {playing.song.title}</button>}
      <button type="button" className="sc-act sc-lit" title="Another random song (M)" onClick={actions.next}>NEW SONG ↻<i>M</i></button>
      {!small && <>
        <button type="button" className={classes("sc-lock", locked && "sc-on")} aria-pressed={locked} title="Keep this song while the rest changes" onClick={actions.lock}>{locked ? "LOCKED" : "LOCK"}</button>
        <button type="button" className="sc-act" onClick={actions.songs}>SONGS</button>
        <button type="button" className="sc-dock-x sc-first" title="Make it small, the song plays on" aria-label="Make the player small" onClick={() => actions.resize(true)}>–</button>
      </>}
      <button type="button" className="sc-dock-x" title="Stop the music" aria-label="Stop the music" onClick={actions.stop}>✕</button>
    </div>
  </aside>;
}
