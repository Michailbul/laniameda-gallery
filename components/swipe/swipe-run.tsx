"use client";
/* eslint-disable @next/next/no-img-element */

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import Link from "next/link";
import type { FunctionReturnType } from "convex/server";
import { useConvex, useConvexAuth, useMutation, useQuery } from "convex/react";
import { ArrowDown, Check, ChevronLeft, Copy, ExternalLink, Loader2, Sparkles, Undo2, X } from "lucide-react";
import { api } from "@/convex/_generated/api";
import { display, mono } from "@/components/inbox/inbox-ui";
import { mjQueuePath } from "@/lib/gallery-routes";
import { threadIdOf } from "@/lib/mj-queue";
import { Dealing, GLASS, SWIPE_COLORS, useBox, type Say, type SwipeFrame } from "./swipe-card";
import { newClientId, type DecideOp, type SwipeQueue } from "./use-swipe-queue";

type Grid = FunctionReturnType<typeof api.swipeRun.gridDeck>[number];
type Answer = "pick" | "all" | "none" | "later";
type Step = { index: number; clientIds: string[] };

const GAP = 6;
const EDGE = 6;
const HOLD_MS = 260;
const FLASH_MS = 300;

/** Cells as big as the box allows for n frames of one shape: the column count that gives each the most room. */
export const gridLayout = (boxW: number, boxH: number, ratio: number, count: number) => {
  let best = { cols: 1, w: 0, h: 0 };
  for (let cols = 1; cols <= count; cols += 1) {
    const rows = Math.ceil(count / cols);
    const cellW = (boxW - (cols - 1) * GAP) / cols;
    const cellH = (boxH - (rows - 1) * GAP) / rows;
    const w = Math.min(cellW, cellH * ratio);
    if (w > best.w + 0.5) best = { cols, w, h: w / ratio };
  }
  return { cols: best.cols, w: Math.floor(best.w), h: Math.floor(best.h) };
};

const ratioOf = (frame: SwipeFrame) => (frame.w > 0 && frame.h > 0 ? frame.w / frame.h : 1);
const isShown = (frame: SwipeFrame) => frame.isPublic || frame.isFeatured;

/* ── Pick one: the frames of one Midjourney job, tap the best ────────────── */

/**
 * One Midjourney grid at a time. Tap the best frame: it stays, the others go
 * to the archive (the tray brings them back), except frames already public,
 * which always stay. Keep all, drop all or later from the bar. Hold to look.
 */
export function GridScreen({ ownerUserId, queue, say, goal, onHome, onDone }: {
  ownerUserId: string; queue: SwipeQueue; say: Say; goal: number; onHome: () => void; onDone: () => void;
}) {
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const [grids, setGrids] = useState<Grid[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [index, setIndex] = useState(0);
  const [steps, setSteps] = useState<Step[]>([]);
  const [flash, setFlash] = useState<Set<string> | null>(null);
  const [peek, setPeek] = useState<SwipeFrame | null>(null);
  const [ref, box] = useBox();
  const busy = useRef(false);
  const finished = useRef(false);
  const press = useRef<{ frame: SwipeFrame; x: number; y: number; moved: boolean; held: boolean; timer?: ReturnType<typeof setTimeout> } | null>(null);

  useEffect(() => {
    if (!isAuthenticated || grids) return;
    let live = true;
    convex.query(api.swipeRun.gridDeck, { ownerUserId, at: Math.random(), size: goal })
      .then((rows) => { if (live) setGrids(rows); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [convex, goal, grids, isAuthenticated, ownerUserId]);

  const grid = grids?.[index];
  const done = grids !== null && grids.length > 0 && index >= grids.length;
  useEffect(() => {
    if (done && !finished.current) { finished.current = true; onDone(); }
  }, [done, onDone]);

  // The next grid loads while this one is judged.
  useEffect(() => {
    for (const frame of grids?.[index + 1]?.frames ?? []) {
      if (frame.src) { const image = new Image(); image.decoding = "async"; image.src = frame.src; }
    }
  }, [grids, index]);

  const answer = useCallback((kind: Answer, chosen?: string) => {
    if (!grid || busy.current) return;
    busy.current = true;
    const at = Date.now();
    const ops: DecideOp[] = kind === "later" ? [] : grid.frames.map((frame) => {
      // A frame already public is never dropped from here.
      const keep = kind === "all" || frame.assetId === chosen || isShown(frame);
      return { kind: "decide", clientId: newClientId(), assetId: frame.assetId, verb: keep ? "keep" : "drop", target: keep ? grid.home.key : undefined, at };
    });
    if (ops.length) queue.enqueue(ops);
    setSteps((prev) => [...prev, { index, clientIds: ops.map((op) => op.clientId) }].slice(-60));
    const kept = ops.filter((op) => op.verb === "keep");
    setFlash(new Set(kept.map((op) => op.assetId as string)));
    navigator.vibrate?.(8);
    const dropped = ops.length - kept.length;
    say(kind === "later" ? "Later" : `Kept ${kept.length}${dropped ? ` · dropped ${dropped}` : ""}`, { undo: kind !== "later" });
    setTimeout(() => { setFlash(null); setIndex((value) => value + 1); busy.current = false; }, kind === "later" ? 0 : FLASH_MS);
  }, [grid, index, queue, say]);

  const undo = useCallback(() => {
    const step = steps.at(-1);
    if (!step || busy.current) { if (!step) say("Nothing to undo"); return; }
    if (step.clientIds.length) queue.takeBack(step.clientIds);
    setSteps((prev) => prev.slice(0, -1));
    setIndex(step.index);
    finished.current = false;
    say("Undone");
  }, [queue, say, steps]);

  useEffect(() => {
    const onUndo = () => undo();
    window.addEventListener("lm-swipe-undo", onUndo);
    return () => window.removeEventListener("lm-swipe-undo", onUndo);
  }, [undo]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!grid || peek || event.metaKey || event.ctrlKey || event.altKey) return;
      const number = Number.parseInt(event.key, 10);
      if (number >= 1 && number <= grid.frames.length) { event.preventDefault(); answer("pick", grid.frames[number - 1].assetId); }
      else if (event.key === "ArrowRight") { event.preventDefault(); answer("all"); }
      else if (event.key === "ArrowLeft") { event.preventDefault(); answer("none"); }
      else if (event.key === "ArrowDown") { event.preventDefault(); answer("later"); }
      else if (event.key === "z" || event.key === "Backspace") { event.preventDefault(); undo(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [answer, grid, peek, undo]);

  const layout = useMemo(() => (grid && box.w > 20 && box.h > 20
    ? gridLayout(box.w - 2 * EDGE, box.h - EDGE, ratioOf(grid.frames[0]), grid.frames.length) : null), [box.h, box.w, grid]);

  const down = (frame: SwipeFrame) => (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* the browser dropped the pointer */ }
    const timer = setTimeout(() => {
      if (!press.current || press.current.moved) return;
      press.current.held = true;
      navigator.vibrate?.(10);
      setPeek(frame);
    }, HOLD_MS);
    press.current = { frame, x: event.clientX, y: event.clientY, moved: false, held: false, timer };
  };
  const move = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const p = press.current;
    if (p && !p.moved && Math.hypot(event.clientX - p.x, event.clientY - p.y) > 12) { p.moved = true; clearTimeout(p.timer); }
  };
  const up = (cancelled: boolean) => () => {
    const p = press.current;
    press.current = null;
    if (!p) return;
    clearTimeout(p.timer);
    if (p.held) { setPeek(null); return; }
    if (!cancelled && !p.moved) answer("pick", p.frame.assetId);
  };

  const total = grids?.length ?? 0;
  const ambient = grid?.frames[0]?.small || grid?.frames[0]?.src;

  return <div data-theme="dark" className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
    {ambient && <img key={ambient} src={ambient} alt="" aria-hidden className="pointer-events-none absolute inset-0 h-full w-full object-cover"
      style={{ filter: "blur(40px) saturate(140%) brightness(.32)", transform: "scale(1.3)" }} />}
    <style>{"@keyframes lmGridIn{from{opacity:0;transform:scale(.97)}to{opacity:1;transform:none}}"}</style>

    <div className="relative z-10 flex min-h-0 flex-1 flex-col" style={{ paddingTop: "max(8px, env(safe-area-inset-top))" }}>
      <header className="flex h-11 shrink-0 items-center justify-between gap-2 px-3">
        <button type="button" onClick={onHome} className="inline-flex h-8 min-w-0 items-center gap-1.5 rounded-full pl-2 pr-3.5 text-[9.5px] font-bold uppercase tracking-[0.14em]" style={{ ...mono, ...GLASS }}>
          <ChevronLeft size={14} aria-hidden className="shrink-0" />
          <span>Pick one</span>
          {total > 0 && <span className="shrink-0 opacity-60">{Math.min(index + 1, total)} / {total}</span>}
          {queue.pending > 0 && <span className="h-[6px] w-[6px] shrink-0 rounded-full" style={{ background: SWIPE_COLORS.grow }} />}
        </button>
        <button type="button" onClick={undo} aria-label="Undo" disabled={steps.length === 0}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-full disabled:opacity-30" style={GLASS}><Undo2 size={15} /></button>
      </header>
      <p className="shrink-0 px-4 pb-2 text-[9px] font-bold uppercase tracking-[0.14em] opacity-60" style={mono}>
        {grid?.fresh ? "New grid · " : ""}Tap the best · the rest go to the archive
      </p>

      <div ref={ref} className="relative min-h-0 flex-1" style={{ touchAction: "none" }}>
        {grids === null
          ? (failed ? <Empty text="No signal. The grids come when the train surfaces." onClick={onHome} action="Back" /> : <Dealing />)
          : grids.length === 0
            ? <Empty text="No grids wait for you. Every frame of every grid is answered." onClick={onDone} action="Next" />
            : grid && layout
              ? <div key={grid.job} className="absolute flex flex-wrap content-center items-center justify-center"
                style={{ gap: GAP, inset: `0 ${EDGE}px ${EDGE}px`, animation: "lmGridIn 200ms ease-out" }}>
                <div className="flex flex-wrap justify-center" style={{ gap: GAP, width: layout.cols * layout.w + (layout.cols - 1) * GAP }}>
                  {grid.frames.map((frame, slot) => {
                    const kept = flash?.has(frame.assetId);
                    const style: CSSProperties = {
                      width: layout.w, height: layout.h, borderRadius: 12, background: "#000", WebkitTouchCallout: "none", userSelect: "none",
                      transition: "opacity 220ms ease, transform 220ms ease, box-shadow 220ms ease",
                      opacity: flash && !kept ? 0.22 : 1,
                      transform: flash && kept ? "scale(1.015)" : "none",
                      boxShadow: flash && kept ? `0 0 0 2px ${SWIPE_COLORS.yes}, 0 18px 40px rgba(0,0,0,.5)` : "0 14px 34px rgba(0,0,0,.45)",
                    };
                    return <button key={frame.assetId} type="button" aria-label={`Keep frame ${slot + 1}`} className="relative shrink-0 overflow-hidden" style={style}
                      onPointerDown={down(frame)} onPointerMove={move} onPointerUp={up(false)} onPointerCancel={up(true)} onContextMenu={(event) => event.preventDefault()}
                      onClick={(event) => { if (event.detail === 0) answer("pick", frame.assetId); }}>
                      {frame.src
                        ? <img src={frame.src} alt="" width={frame.w} height={frame.h} draggable={false} decoding="async" fetchPriority={slot < 2 ? "high" : undefined}
                          className="pointer-events-none block h-full w-full object-contain" />
                        : <video src={frame.video} muted loop playsInline autoPlay className="pointer-events-none block h-full w-full object-contain" />}
                      {isShown(frame) && <span className="absolute left-1.5 top-1.5 rounded-full px-2 py-1 text-[8px] font-bold uppercase tracking-[0.12em]"
                        style={{ ...mono, ...GLASS, color: SWIPE_COLORS.public }}>Public · stays</span>}
                      {flash && !kept && <span className="absolute inset-0 grid place-items-center" style={{ color: SWIPE_COLORS.drop }}><X size={34} strokeWidth={2.6} /></span>}
                    </button>;
                  })}
                </div>
              </div>
              : <Dealing />}
      </div>

      <div className="flex shrink-0 items-end justify-center gap-7 px-3 pt-2" style={{ paddingBottom: "max(14px, env(safe-area-inset-bottom))" }}>
        <Round big label="Drop all" color={SWIPE_COLORS.drop} disabled={!grid} onClick={() => answer("none")}><X size={26} strokeWidth={2.6} /></Round>
        <Round label="Later" color={SWIPE_COLORS.later} disabled={!grid} onClick={() => answer("later")}><ArrowDown size={17} strokeWidth={2.4} /></Round>
        <Round big label="Keep all" color={SWIPE_COLORS.yes} disabled={!grid} onClick={() => answer("all")}><Check size={28} strokeWidth={2.8} /></Round>
      </div>
    </div>

    {peek && <div className="pointer-events-none fixed inset-0 z-50 grid place-items-center" style={{ background: "rgba(5,5,5,.96)" }}>
      {peek.src ? <img src={peek.full || peek.src} alt="" className="max-h-full max-w-full object-contain" />
        : <video src={peek.video} muted loop playsInline autoPlay className="max-h-full max-w-full object-contain" />}
    </div>}
  </div>;
}

function Round({ children, label, color, onClick, big, disabled }: { children: ReactNode; label: string; color: string; onClick: () => void; big?: boolean; disabled?: boolean }) {
  const size = big ? 62 : 44;
  return <span className="flex flex-col items-center gap-1.5">
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label} title={label}
      className="grid shrink-0 place-items-center rounded-full transition-transform active:scale-90 disabled:opacity-30"
      style={{ ...GLASS, width: size, height: size, color }}>{children}</button>
    {big && <span className="text-[8px] font-bold uppercase tracking-[0.14em] opacity-55" style={mono}>{label}</span>}
  </span>;
}

function Empty({ text, action, onClick }: { text: string; action: string; onClick: () => void }) {
  return <div className="flex h-full flex-col items-center justify-center gap-4 px-8 text-center">
    <p className="text-[11px] font-bold uppercase leading-relaxed tracking-[0.13em] opacity-70" style={mono}>{text}</p>
    <button type="button" onClick={onClick} className="h-11 rounded-full px-6 text-[10px] font-black uppercase tracking-[0.16em]" style={{ ...mono, background: "#fff", color: "#0a0908" }}>{action}</button>
  </div>;
}

/* ── The reward: the frame of the day ────────────────────────────────────── */

const dayLabel = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/**
 * The end of the run: one frame, full screen. The top of the ladder, or a
 * frame he loved and has not seen in a while. Copy its prompt, grow it (a
 * draft in the Midjourney queue; he sends it), or open it in the gallery.
 */
export function RevealScreen({ ownerUserId, day, since, say, onHome }: {
  ownerUserId: string; day: string; since: number; say: Say; onHome: () => void;
}) {
  const { isAuthenticated } = useConvexAuth();
  const today = useQuery(api.swipeRun.today, isAuthenticated ? { ownerUserId, day, since } : "skip");
  const complete = useMutation(api.swipeRun.completeDay);
  const queueItems = useMutation(api.mjQueue.queueItems);
  const [streak, setStreak] = useState<number | null>(null);
  const [growing, setGrowing] = useState(false);
  const [grown, setGrown] = useState<string | null>(null);

  // Finishing counts toward the streak; safe to send again after a tunnel.
  useEffect(() => {
    if (!isAuthenticated) return;
    let live = true;
    complete({ ownerUserId, day }).then((result) => { if (live) setStreak(result.streak); }).catch(() => { /* counted next time there is signal */ });
    return () => { live = false; };
  }, [complete, day, isAuthenticated, ownerUserId]);

  const run = today?.run;
  const frame = run?.frame;
  const shownStreak = streak ?? today?.streak ?? 0;

  const copy = async () => {
    if (!run?.prompt) return;
    try { await navigator.clipboard.writeText(run.prompt); say("Prompt copied"); } catch { say("Copy failed", { tone: "error" }); }
  };

  const grow = async () => {
    if (!frame || growing) return;
    if (grown) { window.location.href = grown; return; }
    setGrowing(true);
    try {
      const grow = run?.grow;
      const result = await queueItems({
        ownerUserId, batch: `Frame of the day · ${dayLabel(day)}`, world: run?.worldKey, createdBy: "swipe",
        items: [{
          ingestKey: `swipe-day:${day}`, title: "Frame of the day", prompt: grow?.prose ?? "",
          params: grow?.params || undefined, profileCodes: grow?.profiles.length ? grow.profiles : undefined,
          imagePrompts: [{ assetId: frame.assetId }],
          note: grow?.filledFrom ? `Codes filled in from the ${grow.filledFrom} style` : grow?.coded ? undefined : "No style codes on this frame: pick its look before sending",
        }],
      });
      setGrown(mjQueuePath({ world: result.worldKey, thread: threadIdOf(result.batchKey) }));
      say("In the Midjourney queue · send it from the Mac");
    } catch {
      say("Not queued: no signal", { tone: "error" });
    } finally {
      setGrowing(false);
    }
  };

  const ambient = frame?.small || frame?.src;
  return <div data-theme="dark" className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
    {ambient && <img src={ambient} alt="" aria-hidden className="pointer-events-none absolute inset-0 h-full w-full object-cover"
      style={{ filter: "blur(44px) saturate(150%) brightness(.4)", transform: "scale(1.3)" }} />}
    <style>{"@keyframes lmReveal{from{opacity:0;transform:scale(.94);filter:blur(18px)}to{opacity:1;transform:none;filter:none}}"}</style>

    <div className="relative z-10 flex min-h-0 flex-1 flex-col" style={{ paddingTop: "max(8px, env(safe-area-inset-top))", paddingBottom: "max(14px, env(safe-area-inset-bottom))" }}>
      <header className="flex h-11 shrink-0 items-center justify-between gap-2 px-3">
        <button type="button" onClick={onHome} className="inline-flex h-8 items-center gap-1 rounded-full pl-2 pr-3.5 text-[9.5px] font-bold uppercase tracking-[0.14em]" style={{ ...mono, ...GLASS }}>
          <ChevronLeft size={14} aria-hidden />Swipe
        </button>
        <span className="text-[9.5px] font-bold uppercase tracking-[0.14em] opacity-70" style={mono}>{dayLabel(day)}</span>
      </header>

      <div className="relative min-h-0 flex-1 px-2.5">
        {today === undefined ? <Dealing />
          : !frame ? <Empty text="Run finished. No frame of the day yet: like or battle a few frames and one will come." action="Back" onClick={onHome} />
            : <div className="grid h-full place-items-center">
              <img src={frame.full || frame.src} alt="" decoding="async" fetchPriority="high"
                className="max-h-full max-w-full object-contain" style={{ borderRadius: 16, boxShadow: "0 24px 60px rgba(0,0,0,.55)", animation: "lmReveal 700ms cubic-bezier(.2,.8,.2,1)" }} />
            </div>}
      </div>

      <div className="shrink-0 px-4 pt-3">
        <h1 className="text-[34px] font-black uppercase leading-[0.86] tracking-[-0.035em]" style={display}>Frame of<br />the day</h1>
        {run?.reason && <p className="mt-2 text-[12.5px] font-semibold" style={{ color: "#FFF4EA" }}>{run.reason}{run.world ? ` · ${run.world}` : ""}</p>}
        <div className="mt-2.5 flex items-center gap-2">
          <span className="flex gap-1">{(today?.week ?? []).map((entry) => {
            const lit = entry.done || (entry.day === day && streak !== null);
            return <span key={entry.day} className="h-2 w-2 rounded-full" style={{ background: lit ? "#E8A838" : "rgba(255,255,255,.18)" }} />;
          })}</span>
          <span className="text-[9.5px] font-bold uppercase tracking-[0.14em] opacity-80" style={mono}>{shownStreak} day{shownStreak === 1 ? "" : "s"} in a row</span>
        </div>
        <div className="mt-3.5 grid grid-cols-3 gap-2">
          <Pill onClick={() => void copy()} disabled={!run?.prompt}><Copy size={14} />Prompt</Pill>
          <Pill onClick={() => void grow()} disabled={!frame} strong>{growing ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}{grown ? "Queue" : "Grow it"}</Pill>
          {frame ? <Link href={`/?asset=${frame.assetId}`} className="flex h-11 items-center justify-center gap-1.5 rounded-full text-[9.5px] font-black uppercase tracking-[0.14em]" style={{ ...mono, ...GLASS }}>
            <ExternalLink size={14} />Open</Link> : <Pill onClick={() => undefined} disabled><ExternalLink size={14} />Open</Pill>}
        </div>
        <button type="button" onClick={onHome} className="mt-2 h-11 w-full rounded-full text-[10px] font-bold uppercase tracking-[0.16em] opacity-80" style={mono}>Done</button>
      </div>
    </div>
  </div>;
}

function Pill({ children, onClick, disabled, strong }: { children: ReactNode; onClick: () => void; disabled?: boolean; strong?: boolean }) {
  return <button type="button" onClick={onClick} disabled={disabled}
    className="flex h-11 items-center justify-center gap-1.5 rounded-full text-[9.5px] font-black uppercase tracking-[0.14em] active:scale-[0.97] disabled:opacity-35"
    style={{ ...mono, ...(strong ? { background: "#fff", color: "#0a0908" } : GLASS) }}>{children}</button>;
}
