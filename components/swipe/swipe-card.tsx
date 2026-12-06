"use client";
/* eslint-disable @next/next/no-img-element */

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import type { FunctionReturnType } from "convex/server";
import { Check, Loader2 } from "lucide-react";
import type { api } from "@/convex/_generated/api";
import { CopyChip, display, mono } from "@/components/inbox/inbox-ui";
import { shortAssetId } from "@/lib/inbox";

export type SwipeCardData = FunctionReturnType<typeof api.swipe.deck>[number];
export type SwipeFrame = SwipeCardData["frame"];
/** Right says yes, left says no, down is "not sure". Nothing else. */
export type Sector = "right" | "left" | "down";
/** The word stamped on the card while it is dragged that way. */
export type Stamps = Record<Sector, string>;

export const SWIPE_COLORS = {
  yes: "#8fe0ae",
  drop: "#ff6b6f",
  public: "#ff8f7a",
  later: "rgba(255,255,255,.78)",
  grow: "#ffb27a",
} as const;

/** Liquid glass: frosted, bright rim, a highlight along the top edge. */
export const GLASS: CSSProperties = {
  background: "linear-gradient(150deg, rgba(255,255,255,.24), rgba(255,255,255,.07) 55%, rgba(255,255,255,.11))",
  backdropFilter: "blur(16px) saturate(190%)",
  WebkitBackdropFilter: "blur(16px) saturate(190%)",
  border: "1px solid rgba(255,255,255,.28)",
  boxShadow: "inset 0 1px 0 rgba(255,255,255,.5), inset 0 -1px 1px rgba(255,255,255,.08), 0 6px 18px rgba(0,0,0,.32)",
  color: "#fff",
};

const DRAG_THRESHOLD = 7;
const HOLD_MS = 460;
export const FLY_MS = 220;

type Drag = { dx: number; dy: number };
type Start = { x: number; y: number; t: number; moved: boolean; held: boolean; timer?: ReturnType<typeof setTimeout> };

/** The sector a drag points at, or null when it is too short to mean anything. */
export const sectorOf = (dx: number, dy: number, ms: number): Sector | null => {
  const distance = Math.hypot(dx, dy);
  const speed = distance / Math.max(ms, 1);
  const far = distance > 80 || (distance > 36 && speed > 0.6);
  if (Math.abs(dx) >= Math.abs(dy) * 0.8) return far ? (dx > 0 ? "right" : "left") : null;
  return dy > 0 && distance > 110 ? "down" : null;
};

export const FLY: Record<Sector, Drag> = { right: { dx: 560, dy: 30 }, left: { dx: -560, dy: 30 }, down: { dx: 0, dy: 900 } };

/** A box's live size, for laying frames out as big as it allows. */
export const useBox = () => {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, box] as const;
};

const fit = (w: number, h: number, boxW: number, boxH: number) => {
  if (!w || !h || !boxW || !boxH) return { w: 0, h: 0 };
  const scale = Math.min(boxW / w, boxH / h);
  return { w: Math.round(w * scale), h: Math.round(h * scale) };
};

/**
 * The card under the thumb and the next one waiting behind it. While it is
 * dragged a stamp says what letting go does. Tap opens it big; hold opens the
 * menu.
 */
export function SwipeStage({ card, next, stamps, fly, onThrow, onTap, onHold }: {
  card: SwipeCardData;
  next?: SwipeCardData;
  stamps: Stamps;
  fly: Sector | null;
  onThrow: (sector: Sector) => void;
  onTap: () => void;
  onHold: () => void;
}) {
  const [ref, box] = useBox();
  const start = useRef<Start | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => () => { if (start.current?.timer) clearTimeout(start.current.timer); }, []);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || fly) return;
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* a pointer the browser no longer tracks */ }
    const timer = setTimeout(() => {
      if (!start.current || start.current.moved) return;
      start.current.held = true;
      navigator.vibrate?.(12);
      onHold();
    }, HOLD_MS);
    start.current = { x: event.clientX, y: event.clientY, t: performance.now(), moved: false, held: false, timer };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const s = start.current;
    if (!s || s.held) return;
    const dx = event.clientX - s.x;
    const dy = event.clientY - s.y;
    if (!s.moved && Math.hypot(dx, dy) > DRAG_THRESHOLD) {
      s.moved = true;
      clearTimeout(s.timer);
    }
    if (s.moved) setDrag({ dx, dy });
  };

  const end = (event: ReactPointerEvent<HTMLDivElement>, cancelled = false) => {
    const s = start.current;
    start.current = null;
    if (!s) return;
    clearTimeout(s.timer);
    setDrag(null);
    if (s.held || cancelled) return;
    if (!s.moved) { onTap(); return; }
    const sector = sectorOf(event.clientX - s.x, event.clientY - s.y, performance.now() - s.t);
    if (sector) onThrow(sector);
  };

  // What the drag points at right now (no speed: a slow drag still shows its stamp).
  const hot: Sector | null = fly ?? (drag ? sectorOf(drag.dx, drag.dy, 1e9) : null);
  const shown = fly ? FLY[fly] : drag;
  const progress = fly ? 1 : drag ? Math.min(1, Math.hypot(drag.dx, drag.dy) / 140) : 0;
  const lean: Sector | null = hot ?? (drag ? (Math.abs(drag.dx) >= Math.abs(drag.dy) ? (drag.dx > 0 ? "right" : "left") : drag.dy > 0 ? "down" : null) : null);
  const frame = card.frame;
  const inner = { w: Math.max(0, box.w - 16), h: Math.max(0, box.h - 12) };
  const size = fit(frame.w, frame.h, inner.w, inner.h);
  const nextSize = next ? fit(next.frame.w, next.frame.h, inner.w, inner.h) : null;
  const color = lean ? STAMP_COLOR[lean] : null;

  const cardStyle: CSSProperties = {
    width: size.w, height: size.h,
    transform: shown ? `translate(${shown.dx}px, ${shown.dy}px) rotate(${(shown.dx / 22).toFixed(2)}deg)` : undefined,
    transition: fly ? `transform ${FLY_MS}ms cubic-bezier(.4,0,.2,1), opacity ${FLY_MS}ms ease-in` : drag ? "none" : "transform 200ms cubic-bezier(.2,.8,.2,1)",
    opacity: fly ? 0.15 : 1,
    touchAction: "none", WebkitTouchCallout: "none", userSelect: "none",
    borderRadius: 18,
    boxShadow: hot && color ? `0 0 0 2px ${color}, 0 0 34px ${color}55, 0 22px 50px rgba(0,0,0,.6)` : "0 22px 50px rgba(0,0,0,.55)",
  };

  return <div ref={ref} className="relative min-h-0 flex-1">
    {/* The next card waits behind, growing as this one leaves. */}
    {next && nextSize && <div aria-hidden className="pointer-events-none absolute left-1/2 top-1/2 overflow-hidden"
      style={{
        width: nextSize.w, height: nextSize.h, borderRadius: 18,
        transform: `translate(-50%, -50%) scale(${0.93 + 0.07 * progress})`, opacity: 0.45 + 0.55 * progress,
        transition: drag ? "none" : "transform 200ms, opacity 200ms", background: "#000",
      }}>
      <img src={next.frame.src} alt="" draggable={false} className="h-full w-full object-cover" style={{ filter: `brightness(${0.55 + 0.45 * progress})` }} />
    </div>}

    <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
      <div className="relative overflow-hidden select-none" style={cardStyle}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={(event) => end(event)}
        onPointerCancel={(event) => end(event, true)} onContextMenu={(event) => event.preventDefault()}>
        <div className="h-full w-full" style={{ background: "#000" }}>
          {missing ? <Missing />
            : frame.video
              ? <video key={frame.assetId} src={frame.video} poster={frame.src || undefined} autoPlay muted loop playsInline preload="auto"
                  onError={() => setMissing(true)} className="pointer-events-none block h-full w-full object-contain" />
              : <img key={frame.assetId} src={frame.src} alt="" width={frame.w} height={frame.h} draggable={false} decoding="async" fetchPriority="high"
                  onError={() => setMissing(true)} className="pointer-events-none block h-full w-full object-contain" />}
        </div>
        <span className="absolute right-2 top-2" onPointerDown={(event) => event.stopPropagation()}>
          <CopyChip value={`asset:${frame.assetId}`} label={shortAssetId(frame.assetId)} />
        </span>
        {(frame.isPublic || frame.isFeatured) && <span className="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-full px-2 py-[5px] text-[8.5px] font-black uppercase leading-none tracking-[0.12em]"
          style={{ ...mono, ...GLASS, color: SWIPE_COLORS.public }}>
          <Check size={10} aria-hidden />{frame.isFeatured ? "Best work" : "Public"}
        </span>}
        {lean && !fly && <Stamp text={stamps[lean]} color={STAMP_COLOR[lean]} sector={lean} strength={Math.min(1, progress * 1.6)} />}
      </div>
    </div>
  </div>;
}

const STAMP_COLOR: Record<Sector, string> = { right: SWIPE_COLORS.yes, left: SWIPE_COLORS.drop, down: "rgba(255,255,255,.9)" };

/** Big outlined word on the card: KEEP on the left edge for a right drag, DROP on the right for a left one. */
function Stamp({ text, color, sector, strength }: { text: string; color: string; sector: Sector; strength: number }) {
  const place: CSSProperties = sector === "right" ? { left: 14, top: 18, transform: "rotate(-14deg)" }
    : sector === "left" ? { right: 14, top: 18, transform: "rotate(14deg)" }
      : { left: "50%", bottom: 22, transform: "translateX(-50%)" };
  return <span aria-hidden className="pointer-events-none absolute whitespace-nowrap px-2.5 py-1 text-[26px] font-black uppercase leading-none tracking-[0.04em]"
    style={{ ...display, ...place, color, border: `3px solid ${color}`, borderRadius: 10, opacity: strength, textShadow: "0 2px 10px rgba(0,0,0,.45)", background: "rgba(0,0,0,.18)" }}>
    {text}
  </span>;
}

function Missing() {
  return <div className="grid h-full min-h-[100px] w-full place-items-center text-[10px] font-bold uppercase tracking-[0.14em]"
    style={{ ...mono, color: "rgba(255,255,255,.4)" }}>Picture missing</div>;
}

/** A toast line: what just happened, with Undo when it can be taken back. */
export type Say = (text: string, options?: { undo?: boolean; tone?: "ok" | "error" }) => void;

export const readJson = <T,>(key: string): T | null => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) as T : null;
  } catch {
    return null;
  }
};
export const writeJson = (key: string, value: unknown) => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch { /* storage blocked: it lives in memory */ }
};

export function Dealing() {
  return <div className="grid h-full flex-1 place-items-center">
    <span className="inline-flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.14em] opacity-60" style={mono}>
      <Loader2 size={14} className="animate-spin" />Dealing</span>
  </div>;
}
