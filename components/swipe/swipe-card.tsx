"use client";
/* eslint-disable @next/next/no-img-element */

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import type { FunctionReturnType } from "convex/server";
import { Check } from "lucide-react";
import type { api } from "@/convex/_generated/api";
import { CopyChip, RADIUS, display, mono } from "@/components/inbox/inbox-ui";
import { shortAssetId } from "@/lib/inbox";

export type SwipeCardData = FunctionReturnType<typeof api.swipe.deck>[number];
export type SwipeFrame = SwipeCardData["frames"][number];
export type Gesture = "right" | "left" | "up" | "down";

export const SWIPE_COLORS = {
  yes: "#79b791",
  drop: "#e5484d",
  public: "var(--lm-coral)",
  later: "var(--lm-text-tertiary)",
  grow: "#ff8c42",
} as const;

const DRAG_THRESHOLD = 7;
const HOLD_MS = 460;
const FLY_MS = 210;

type Drag = { dx: number; dy: number };
type Start = { x: number; y: number; t: number; frame: number; moved: boolean; held: boolean; timer?: ReturnType<typeof setTimeout> };

const gestureOf = (dx: number, dy: number, ms: number): Gesture | null => {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  const speed = Math.hypot(dx, dy) / Math.max(ms, 1);
  if (ax >= ay) {
    if (ax > 90 || (ax > 40 && speed > 0.65)) return dx > 0 ? "right" : "left";
    return null;
  }
  // Up publishes, so it asks for a longer pull than the others.
  if (dy < 0 && (ay > 120 || (ay > 60 && speed > 0.8))) return "up";
  if (dy > 0 && (ay > 90 || (ay > 40 && speed > 0.65))) return "down";
  return null;
};

/**
 * The picture (or the six of a look) under the thumb. Drag it: right yes,
 * left drop, up public, down later. Tap opens it big (a look: leaves a frame
 * out); hold opens the menu.
 */
export function SwipeStage({ card, labels, out, onGesture, onTap, onHold, fly, maxHeight }: {
  card: SwipeCardData;
  labels: Record<Gesture, { text: string; color: string }>;
  out: Set<string>;
  onGesture: (gesture: Gesture) => void;
  onTap: (frameIndex: number) => void;
  onHold: (frameIndex: number) => void;
  /** Set by the parent to throw the card off screen before it changes. */
  fly: Gesture | null;
  maxHeight: string;
}) {
  const start = useRef<Start | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [missing, setMissing] = useState<Set<number>>(new Set());

  useEffect(() => () => { if (start.current?.timer) clearTimeout(start.current.timer); }, []);

  const frameAt = (target: EventTarget | null) => {
    const el = target instanceof Element ? target.closest<HTMLElement>("[data-frame]") : null;
    return el ? Number(el.dataset.frame) : 0;
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || fly) return;
    const frame = frameAt(event.target);
    event.currentTarget.setPointerCapture(event.pointerId);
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
    if (s.held || cancelled) { setDrag(null); return; }
    if (!s.moved) { setDrag(null); onTap(s.frame); return; }
    const gesture = gestureOf(event.clientX - s.x, event.clientY - s.y, performance.now() - s.t);
    if (gesture) onGesture(gesture);
    setDrag(null);
  };

  const flyTo: Record<Gesture, Drag> = { right: { dx: 520, dy: 40 }, left: { dx: -520, dy: 40 }, up: { dx: 0, dy: -900 }, down: { dx: 0, dy: 700 } };
  const shown = fly ? flyTo[fly] : drag;
  const leaning: Gesture | null = fly ?? (drag ? lean(drag) : null);
  const strength = fly ? 1 : drag ? Math.min(1, Math.max(Math.abs(drag.dx), Math.abs(drag.dy)) / 110) : 0;
  const transform = shown ? `translate(${shown.dx}px, ${shown.dy}px) rotate(${(shown.dx / 22).toFixed(2)}deg)` : undefined;
  const style: CSSProperties = {
    transform,
    transition: fly ? `transform ${FLY_MS}ms cubic-bezier(.4,0,.2,1), opacity ${FLY_MS}ms ease-in` : drag ? "none" : "transform 180ms cubic-bezier(.2,.8,.2,1)",
    opacity: fly ? 0.2 : 1,
    touchAction: "none",
    WebkitTouchCallout: "none",
    userSelect: "none",
  };

  const isLook = card.kind === "look";
  const frame = card.frames[0];

  return <div className="relative select-none" onPointerDown={onPointerDown} onPointerMove={onPointerMove}
    onPointerUp={(event) => end(event)} onPointerCancel={(event) => end(event, true)}
    onContextMenu={(event) => event.preventDefault()} style={style}>
    {isLook ? (
      <div className="grid grid-cols-2 gap-[3px]" style={{ background: "var(--lm-paper)" }}>
        {card.frames.map((entry, index) => {
          const left = out.has(entry.assetId);
          return <div key={entry.assetId} data-frame={index} className="relative overflow-hidden" style={{ aspectRatio: "16 / 10", background: "#000" }}>
            {missing.has(index)
              ? <MissingPicture />
              : <img src={entry.small || entry.src} alt="" draggable={false} decoding="async"
                  onError={() => setMissing((prev) => new Set(prev).add(index))}
                  className="pointer-events-none h-full w-full object-cover transition-opacity duration-150" style={{ opacity: left ? 0.22 : 1 }} />}
            {left && <span className="absolute right-1 top-1 px-1.5 py-1 text-[9px] font-black uppercase leading-none tracking-[0.12em]"
              style={{ ...mono, borderRadius: RADIUS, background: "rgba(10,9,8,.86)", color: "var(--lm-text-secondary)" }}>Out</span>}
          </div>;
        })}
      </div>
    ) : (
      <div data-frame={0} className="relative grid place-items-center overflow-hidden" style={{ background: "#000", maxHeight }}>
        {missing.has(0) ? <div style={{ aspectRatio: `${frame.w} / ${frame.h}`, width: "100%", maxHeight }}><MissingPicture /></div>
          : frame.video
            ? <video key={frame.assetId} src={frame.video} poster={frame.src || undefined} autoPlay muted loop playsInline preload="auto"
                onError={() => setMissing((prev) => new Set(prev).add(0))}
                className="pointer-events-none block h-auto w-full object-contain" style={{ maxHeight, aspectRatio: `${frame.w} / ${frame.h}` }} />
            : <img key={frame.assetId} src={frame.src} alt="" draggable={false} decoding="async" fetchPriority="high"
                onError={() => setMissing((prev) => new Set(prev).add(0))}
                className="pointer-events-none block h-auto w-full object-contain" style={{ maxHeight, aspectRatio: `${frame.w} / ${frame.h}` }} />}
        <span className="absolute bottom-1.5 left-1.5 px-1.5 py-[5px] text-[9px] font-bold uppercase leading-none tracking-[0.1em]"
          style={{ ...mono, borderRadius: RADIUS, background: "rgba(10,9,8,.8)", color: "var(--lm-text-primary)" }}>
          {card.stray ? "Stray · " : "Now · "}{card.home.name}{card.home.group ? ` · ${card.home.group}` : ""}
        </span>
        <span className="absolute right-1.5 top-1.5" onPointerDown={(event) => event.stopPropagation()}>
          <CopyChip value={`asset:${frame.assetId}`} label={shortAssetId(frame.assetId)} />
        </span>
        {(frame.isPublic || frame.isFeatured) && <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 px-1.5 py-[5px] text-[9px] font-black uppercase leading-none tracking-[0.12em]"
          style={{ ...mono, borderRadius: RADIUS, background: "var(--lm-coral)", color: "var(--lm-paper)" }}>
          <Check size={10} aria-hidden />{frame.isFeatured ? "Best work" : "Public"}
        </span>}
      </div>
    )}
    {leaning && strength > 0.15 && <Stamp label={labels[leaning]} strength={strength} gesture={leaning} />}
  </div>;
}

const lean = (drag: Drag): Gesture | null => {
  if (Math.hypot(drag.dx, drag.dy) < 18) return null;
  if (Math.abs(drag.dx) >= Math.abs(drag.dy)) return drag.dx > 0 ? "right" : "left";
  return drag.dy < 0 ? "up" : "down";
};

function Stamp({ label, strength, gesture }: { label: { text: string; color: string }; strength: number; gesture: Gesture }) {
  const place: Record<Gesture, CSSProperties> = {
    right: { left: 14, top: 14, transform: "rotate(-8deg)" },
    left: { right: 14, top: 14, transform: "rotate(8deg)" },
    up: { left: "50%", bottom: 18, transform: "translateX(-50%)" },
    down: { left: "50%", top: 18, transform: "translateX(-50%)" },
  };
  return <span aria-hidden className="pointer-events-none absolute max-w-[80%] truncate px-2.5 py-1.5 text-[22px] font-black uppercase leading-none tracking-[0.01em]"
    style={{ ...display, ...place[gesture], opacity: Math.min(1, strength * 1.3), color: label.color, border: "3px solid currentColor", borderRadius: 4, background: "rgba(10,9,8,.55)" }}>
    {label.text}
  </span>;
}

function MissingPicture() {
  return <div className="grid h-full min-h-[120px] w-full place-items-center text-[10px] font-bold uppercase tracking-[0.14em]"
    style={{ ...mono, color: "var(--lm-text-ghost)", background: "var(--lm-surface-1)" }}>Picture missing</div>;
}
