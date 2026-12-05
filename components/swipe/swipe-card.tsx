"use client";
/* eslint-disable @next/next/no-img-element */

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { FunctionReturnType } from "convex/server";
import { Check } from "lucide-react";
import type { api } from "@/convex/_generated/api";
import { CopyChip, display, mono } from "@/components/inbox/inbox-ui";
import { shortAssetId } from "@/lib/inbox";

export type SwipeCardData = FunctionReturnType<typeof api.swipe.deck>[number];
export type SwipeFrame = SwipeCardData["frames"][number];
/** Where a throw lands: four edges, two top corners (the nearest worlds) and Grow bottom left. */
export type Sector = "right" | "left" | "up" | "down" | "upRight" | "upLeft" | "downLeft";
export type ThrowTarget = { label: string; sub?: string; icon?: ReactNode; cover?: string; color: string };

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
type Start = { x: number; y: number; t: number; frame: number; moved: boolean; held: boolean; timer?: ReturnType<typeof setTimeout> };

/** The sector a drag points at, or null when it is too short to mean anything. */
export const sectorOf = (dx: number, dy: number, ms: number, has: (sector: Sector) => boolean): Sector | null => {
  const distance = Math.hypot(dx, dy);
  const speed = distance / Math.max(ms, 1);
  const angle = (Math.atan2(-dy, dx) * 180) / Math.PI; // 0 right, 90 up
  const near = (deg: number) => Math.abs(((angle - deg + 540) % 360) - 180) <= 22.5;
  if (near(0)) return distance > 80 || (distance > 36 && speed > 0.6) ? "right" : null;
  if (near(180)) return distance > 80 || (distance > 36 && speed > 0.6) ? "left" : null;
  // Corners, up and Grow ask for a real pull: they file, publish or open a choice.
  if (distance < 95) return null;
  if (near(45)) return has("upRight") ? "upRight" : null;
  if (near(135)) return has("upLeft") ? "upLeft" : null;
  if (near(90)) return distance > 120 && has("up") ? "up" : null;
  if (near(-135)) return has("downLeft") ? "downLeft" : null;
  return "down";
};

export const FLY: Record<Sector, Drag> = {
  right: { dx: 560, dy: 30 }, left: { dx: -560, dy: 30 }, up: { dx: 0, dy: -1000 }, down: { dx: 0, dy: 900 },
  upRight: { dx: 460, dy: -760 }, upLeft: { dx: -460, dy: -760 }, downLeft: { dx: -460, dy: 760 },
};

const useBox = () => {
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

const LOOK_TILE = 10 / 16;
const lookSize = (count: number, boxW: number, boxH: number) => {
  const rows = Math.ceil(count / 2);
  const gap = 3;
  let width = boxW;
  let height = rows * ((width - gap) / 2) * LOOK_TILE + (rows - 1) * gap;
  if (height > boxH) { width = width * (boxH / height); height = boxH; }
  return { w: Math.round(width), h: Math.round(height) };
};

/**
 * The card under the thumb, the next one waiting behind it, and the glass
 * targets that light up while it is dragged. Tap opens it big (a look:
 * leaves a frame out); hold opens the menu.
 */
export function SwipeStage({ card, next, targets, out, fly, onThrow, onTap, onHold }: {
  card: SwipeCardData;
  next?: SwipeCardData;
  targets: Partial<Record<Sector, ThrowTarget>>;
  out: Set<string>;
  fly: Sector | null;
  onThrow: (sector: Sector) => void;
  onTap: (frameIndex: number) => void;
  onHold: (frameIndex: number) => void;
}) {
  const [ref, box] = useBox();
  const start = useRef<Start | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [missing, setMissing] = useState<Set<number>>(new Set());

  useEffect(() => () => { if (start.current?.timer) clearTimeout(start.current.timer); }, []);

  const has = (sector: Sector) => Boolean(targets[sector]);
  const frameAt = (target: EventTarget | null) => {
    const el = target instanceof Element ? target.closest<HTMLElement>("[data-frame]") : null;
    return el ? Number(el.dataset.frame) : 0;
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || fly) return;
    const frame = frameAt(event.target);
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* a pointer the browser no longer tracks */ }
    const timer = setTimeout(() => {
      if (!start.current || start.current.moved) return;
      start.current.held = true;
      navigator.vibrate?.(12);
      onHold(frame);
    }, HOLD_MS);
    start.current = { x: event.clientX, y: event.clientY, t: performance.now(), frame, moved: false, held: false, timer };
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
    if (!s.moved) { onTap(s.frame); return; }
    const sector = sectorOf(event.clientX - s.x, event.clientY - s.y, performance.now() - s.t, has);
    if (sector) onThrow(sector);
  };

  // What the drag points at right now (no speed: a slow drag still lights its target).
  const hot: Sector | null = fly ?? (drag ? sectorOf(drag.dx, drag.dy, 1e9, has) : null);
  const shown = fly ? FLY[fly] : drag;
  const progress = fly ? 1 : drag ? Math.min(1, Math.hypot(drag.dx, drag.dy) / 140) : 0;
  const isLook = card.kind === "look";
  const frame = card.frames[0];
  const inner = { w: Math.max(0, box.w - 20), h: Math.max(0, box.h - 16) };
  const size = isLook ? lookSize(card.frames.length, inner.w, inner.h) : fit(frame.w, frame.h, inner.w, inner.h);
  const nextFrame = next?.frames[0];
  const nextSize = next ? (next.kind === "look" ? lookSize(next.frames.length, inner.w, inner.h) : fit(nextFrame!.w, nextFrame!.h, inner.w, inner.h)) : null;
  const glow = hot && targets[hot] ? targets[hot]!.color : null;

  const cardStyle: CSSProperties = {
    width: size.w, height: size.h,
    transform: shown ? `translate(${shown.dx}px, ${shown.dy}px) rotate(${(shown.dx / 24).toFixed(2)}deg)` : undefined,
    transition: fly ? `transform ${FLY_MS}ms cubic-bezier(.4,0,.2,1), opacity ${FLY_MS}ms ease-in` : drag ? "none" : "transform 200ms cubic-bezier(.2,.8,.2,1)",
    opacity: fly ? 0.15 : 1,
    touchAction: "none", WebkitTouchCallout: "none", userSelect: "none",
    borderRadius: 16,
    boxShadow: glow ? `0 0 0 2px ${glow}, 0 0 34px ${glow}55, 0 22px 50px rgba(0,0,0,.6)` : "0 22px 50px rgba(0,0,0,.55)",
  };

  return <div ref={ref} className="relative min-h-0 flex-1">
    {/* The next card waits behind, growing as this one leaves. */}
    {next && nextSize && nextFrame && <div aria-hidden className="pointer-events-none absolute left-1/2 top-1/2 overflow-hidden"
      style={{
        width: nextSize.w, height: nextSize.h, borderRadius: 16,
        transform: `translate(-50%, -50%) scale(${0.93 + 0.07 * progress})`, opacity: 0.45 + 0.55 * progress,
        transition: drag ? "none" : "transform 200ms, opacity 200ms", background: "#000",
      }}>
      <img src={next.kind === "look" ? nextFrame.small : nextFrame.src} alt="" draggable={false} className="h-full w-full object-cover" style={{ filter: `brightness(${0.55 + 0.45 * progress})` }} />
    </div>}

    <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
      <div className="relative overflow-hidden select-none" style={cardStyle}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={(event) => end(event)}
        onPointerCancel={(event) => end(event, true)} onContextMenu={(event) => event.preventDefault()}>
        {isLook ? (
          <div className="grid h-full w-full grid-cols-2 content-start gap-[3px]" style={{ background: "rgba(0,0,0,.35)" }}>
            {card.frames.map((entry, index) => {
              const left = out.has(entry.assetId);
              return <div key={entry.assetId} data-frame={index} className="relative overflow-hidden" style={{ aspectRatio: "16 / 10", background: "#000" }}>
                {missing.has(index) ? <Missing /> : <img src={entry.small || entry.src} alt="" draggable={false} decoding="async"
                  onError={() => setMissing((prev) => new Set(prev).add(index))}
                  className="pointer-events-none h-full w-full object-cover transition-opacity duration-150" style={{ opacity: left ? 0.2 : 1 }} />}
                {left && <span className="absolute right-1 top-1 rounded-full px-2 py-1 text-[8.5px] font-black uppercase leading-none tracking-[0.12em]" style={{ ...mono, ...GLASS }}>Out</span>}
              </div>;
            })}
          </div>
        ) : (
          <div data-frame={0} className="h-full w-full" style={{ background: "#000" }}>
            {missing.has(0) ? <Missing />
              : frame.video
                ? <video key={frame.assetId} src={frame.video} poster={frame.src || undefined} autoPlay muted loop playsInline preload="auto"
                    onError={() => setMissing((prev) => new Set(prev).add(0))} className="pointer-events-none block h-full w-full object-contain" />
                : <img key={frame.assetId} src={frame.src} alt="" width={frame.w} height={frame.h} draggable={false} decoding="async" fetchPriority="high"
                    onError={() => setMissing((prev) => new Set(prev).add(0))} className="pointer-events-none block h-full w-full object-contain" />}
          </div>
        )}
        {!isLook && <span className="absolute right-2 top-2" onPointerDown={(event) => event.stopPropagation()}>
          <CopyChip value={`asset:${frame.assetId}`} label={shortAssetId(frame.assetId)} />
        </span>}
        {!isLook && (frame.isPublic || frame.isFeatured) && <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full px-2 py-[5px] text-[8.5px] font-black uppercase leading-none tracking-[0.12em]"
          style={{ ...mono, ...GLASS, color: SWIPE_COLORS.public }}>
          <Check size={10} aria-hidden />{frame.isFeatured ? "Best work" : "Public"}
        </span>}
      </div>
    </div>

    <Targets targets={targets} hot={hot} visible={Boolean(drag) && !fly} />
  </div>;
}

const PLACE: Record<Sector, CSSProperties> = {
  up: { left: "50%", top: 6, transform: "translateX(-50%)" },
  upLeft: { left: 8, top: 58 },
  upRight: { right: 8, top: 58 },
  left: { left: 8, top: "50%", transform: "translateY(-50%)" },
  right: { right: 8, top: "50%", transform: "translateY(-50%)" },
  downLeft: { left: 8, bottom: 6 },
  down: { right: 8, bottom: 6 },
};

function Targets({ targets, hot, visible }: { targets: Partial<Record<Sector, ThrowTarget>>; hot: Sector | null; visible: boolean }) {
  return <div aria-hidden className="pointer-events-none absolute inset-0" style={{ opacity: visible ? 1 : 0, transition: "opacity 140ms" }}>
    {(Object.keys(PLACE) as Sector[]).map((sector) => {
      const target = targets[sector];
      if (!target) return null;
      const on = hot === sector;
      const base = PLACE[sector].transform ?? "";
      return <div key={sector} className="absolute flex max-w-[46%] items-center gap-2 rounded-[18px] py-1.5 pl-1.5 pr-3"
        style={{
          ...GLASS, ...PLACE[sector],
          transform: `${base} scale(${on ? 1.12 : 1})`, transition: "transform 120ms, box-shadow 120ms",
          boxShadow: on ? `inset 0 1px 0 rgba(255,255,255,.6), 0 0 0 2px ${target.color}, 0 0 26px ${target.color}88` : GLASS.boxShadow,
        }}>
        {target.cover
          ? <img src={target.cover} alt="" className="h-8 w-8 shrink-0 object-cover" style={{ borderRadius: 10 }} />
          : <span className="grid h-8 w-8 shrink-0 place-items-center text-[15px] font-black" style={{ color: target.color }}>{target.icon}</span>}
        <span className="min-w-0">
          <span className="block truncate text-[11px] font-extrabold uppercase leading-tight" style={display}>{target.label}</span>
          {target.sub && <span className="mt-0.5 block truncate text-[7.5px] font-bold uppercase tracking-[0.13em] opacity-70" style={mono}>{target.sub}</span>}
        </span>
      </div>;
    })}
  </div>;
}

function Missing() {
  return <div className="grid h-full min-h-[100px] w-full place-items-center text-[10px] font-bold uppercase tracking-[0.14em]"
    style={{ ...mono, color: "rgba(255,255,255,.4)" }}>Picture missing</div>;
}
