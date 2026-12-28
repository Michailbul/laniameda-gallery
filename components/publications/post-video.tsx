"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Maximize, Pause, Play, Volume2, VolumeX } from "lucide-react";

// Two ways a film shows on /publications. On the wall it is a poster that
// plays, muted, while the pointer rests on it; leaving drops the download (the
// files run to 130 MB). Opened, it is the real thing: sound, pause, jump, full
// screen, always whole and in its own shape.

const HOVER_DELAY = 220;

export function HoverVideo({ src, poster, playing, alt }: { src: string; poster?: string; playing: boolean; alt: string }) {
  const [armed, setArmed] = useState(false);
  const [ready, setReady] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => setArmed(true), HOVER_DELAY);
    return () => { clearTimeout(timer); setArmed(false); setReady(false); };
  }, [playing]);
  useEffect(() => {
    const el = video.current;
    if (!armed || !el) return;
    if (!el.getAttribute("src")) el.src = src;
    void el.play().catch(() => undefined);
    // Without this the browser keeps downloading a film nobody is watching.
    return () => { el.pause(); el.removeAttribute("src"); el.load(); };
  }, [armed, src]);
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {poster ? <img src={poster} alt={alt} loading="lazy" decoding="async" draggable={false} /> : null}
      {armed ? <video ref={video} src={src} muted loop playsInline preload="auto" data-ready={ready || undefined} onPlaying={() => setReady(true)} /> : null}
      {playing && armed && !ready ? <Loader2 size={18} className="pr-wait" aria-hidden /> : null}
    </>
  );
}

const clock = (seconds: number) => {
  const s = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
};

const VOLUME_KEY = "publications.volume";
const storedVolume = () => {
  const value = Number(localStorage.getItem(VOLUME_KEY) ?? 1);
  return value > 0 && value <= 1 ? value : 1;
};

/**
 * The open film. Every control reads the element's own state, so the page's
 * keys (Space, M, the arrows) can act on the <video> directly.
 */
export function Player({ src, poster, over, autoPlay = true, children }: {
  src: string; poster?: string; over?: boolean; autoPlay?: boolean; children?: React.ReactNode;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const seek = useRef<HTMLInputElement>(null);
  const time = useRef<HTMLSpanElement>(null);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(true);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [silent, setSilent] = useState(false);
  const [failed, setFailed] = useState(false);

  // The bar follows the film without re-rendering the page on every frame.
  const paint = useCallback(() => {
    const el = video.current;
    if (!el || !seek.current || !time.current) return;
    const total = el.duration || 0;
    seek.current.max = String(total || 1);
    if (document.activeElement !== seek.current || !seek.current.dataset.drag) seek.current.value = String(el.currentTime);
    seek.current.style.setProperty("--p", `${total ? (el.currentTime / total) * 100 : 0}%`);
    time.current.textContent = `${clock(el.currentTime)} / ${clock(total)}`;
  }, []);

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    if (!el.getAttribute("src")) el.src = src;
    let raf = 0;
    const loop = () => { paint(); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    el.volume = storedVolume();
    // Opening a post is a click, so sound is allowed. A pasted link is not:
    // then it starts muted and the sound button is lit.
    if (autoPlay) {
      el.play().catch((error: unknown) => {
        if ((error as Error)?.name !== "NotAllowedError") return;
        el.muted = true;
        void el.play().catch(() => undefined);
      });
    }
    return () => { cancelAnimationFrame(raf); el.pause(); el.removeAttribute("src"); el.load(); };
  }, [src, autoPlay, paint]);

  const toggle = () => {
    const el = video.current;
    if (!el) return;
    if (el.paused) void el.play().catch(() => undefined);
    else el.pause();
  };
  const full = () => {
    const el = video.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (wrap.current?.requestFullscreen) void wrap.current.requestFullscreen();
    else el?.webkitEnterFullscreen?.();
  };

  return (
    <div ref={wrap} className="pr-player" data-over={over || undefined}>
      <div className="pr-screen">
        <video ref={video} key={src} src={src} poster={poster} loop playsInline preload="auto" onClick={toggle}
          onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onPlaying={() => setWaiting(false)}
          onWaiting={() => setWaiting(true)} onLoadedData={() => setWaiting(false)} onError={(event) => { if (event.currentTarget.getAttribute("src")) setFailed(true); }}
          onVolumeChange={(event) => { setMuted(event.currentTarget.muted); setVolume(event.currentTarget.volume); }}
          onTimeUpdate={(event) => {
            // Chrome counts the sound bytes it decodes; an empty track barely has any.
            const el = event.currentTarget as HTMLVideoElement & { webkitAudioDecodedByteCount?: number };
            if (el.webkitAudioDecodedByteCount === undefined || el.currentTime < 1.5) return;
            setSilent(el.webkitAudioDecodedByteCount / el.currentTime < 1500);
          }} />
        {children}
        {failed ? <span className="pr-failed">This film did not load. <a href={src} target="_blank" rel="noreferrer">Open the file</a></span>
          : waiting && playing ? <Loader2 size={26} className="pr-wait" aria-label="Loading" /> : null}
        {!playing && !failed ? <button type="button" className="pr-bigplay" aria-label="Play" onClick={toggle}><Play size={30} fill="currentColor" aria-hidden /></button> : null}
      </div>
      <div className="pr-controls">
        <button type="button" onClick={toggle} aria-label={playing ? "Pause" : "Play"} title="Space">{playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}</button>
        <input ref={seek} className="pr-seek" type="range" min={0} max={1} step={0.01} defaultValue={0} aria-label="Jump to"
          onPointerDown={(event) => { event.currentTarget.dataset.drag = "1"; }}
          onPointerUp={(event) => { delete event.currentTarget.dataset.drag; event.currentTarget.blur(); }}
          onInput={(event) => { if (video.current) { video.current.currentTime = Number(event.currentTarget.value); paint(); } }} />
        <span ref={time} className="pr-time">0:00 / 0:00</span>
        {silent ? <span className="pr-time" title="The film itself has no sound">No sound</span> : null}
        <button type="button" data-lit={muted || undefined} aria-label={muted ? "Sound on" : "Sound off"} title="M"
          onClick={() => { const el = video.current; if (!el) return; el.muted = !el.muted; if (!el.muted && el.volume === 0) el.volume = 1; }}>
          {muted || volume === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}{muted ? <span>Sound on</span> : null}
        </button>
        <input className="pr-seek pr-volume" type="range" min={0} max={1} step={0.05} value={muted ? 0 : volume} aria-label="Volume"
          style={{ ["--p" as string]: `${(muted ? 0 : volume) * 100}%` }}
          onChange={(event) => {
            const el = video.current; const next = Number(event.target.value);
            if (!el) return;
            el.volume = next; el.muted = next === 0;
            if (next) localStorage.setItem(VOLUME_KEY, String(next));
          }} />
        <button type="button" onClick={full} aria-label="Full screen" title="F" data-full><Maximize size={16} /></button>
      </div>
    </div>
  );
}
