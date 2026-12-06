"use client";
/* eslint-disable @next/next/no-img-element */

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import type { FunctionReturnType } from "convex/server";
import { useConvex, useConvexAuth, useQuery } from "convex/react";
import { ChevronLeft, Crown, Loader2, SkipForward, Swords, Trophy, Undo2 } from "lucide-react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { display, mono } from "@/components/inbox/inbox-ui";
import { ZoomViewer } from "@/components/inbox/zoom-viewer";
import { KING_RETIRES_AT } from "@/lib/swipe";
import { Dealing, GLASS, SWIPE_COLORS, readJson, useBox, writeJson, type Say } from "./swipe-card";
import { newClientId, type SwipeQueue } from "./use-swipe-queue";

type Entry = FunctionReturnType<typeof api.swipe.battlePool>[number];
type Slots = [Entry, Entry];
type King = 0 | 1 | null;
type Step = { clientId?: string; slots: Slots; king: King; streak: number; took: Entry[] };
type Arena = { scope: string; slots: Slots | null; king: King; streak: number; pool: Entry[]; seen: string[]; steps: Step[]; exhausted: boolean };
type Size = { w: number; h: number };

const ARENA_KEY = "lm-swipe-battle-v1";
const TOP_UP_AT = 8;
const HOLD_MS = 260;
const GAP = 8;
/** Room left at the screen edge so the rounded corners show. */
const EDGE = 6;

/**
 * Two frames as big as the screen allows, whatever their shapes. Stacked or
 * side by side, whichever leaves the smaller of the two bigger; the space is
 * shared so both get the same area, unless one already fills the width (or
 * height) and the other can take the rest.
 */
export const pairLayout = (boxW: number, boxH: number, ratios: [number, number]): { dir: "col" | "row"; sizes: [Size, Size] } => {
  const split = (along: number, lengthOf: (ratio: number) => number, weight: (ratio: number) => number) => {
    const room = along - GAP;
    const cap = ratios.map((ratio) => lengthOf(ratio)) as [number, number];
    if (cap[0] + cap[1] <= room) return cap;
    const weights = ratios.map(weight);
    const out = weights.map((value) => (room * value) / (weights[0] + weights[1])) as [number, number];
    for (const index of [0, 1] as const) {
      if (out[index] > cap[index]) { out[index] = cap[index]; out[1 - index] = Math.min(cap[1 - index], room - cap[index]); }
    }
    return out;
  };
  // Stacked: heights share the box height; each is at most the full width.
  const heights = split(boxH, (ratio) => boxW / ratio, (ratio) => 1 / Math.sqrt(ratio));
  const col: [Size, Size] = [0, 1].map((index) => ({ w: heights[index] * ratios[index], h: heights[index] })) as [Size, Size];
  // Side by side: widths share the box width; each is at most the full height.
  const widths = split(boxW, (ratio) => boxH * ratio, (ratio) => Math.sqrt(ratio));
  const row: [Size, Size] = [0, 1].map((index) => ({ w: widths[index], h: widths[index] / ratios[index] })) as [Size, Size];
  const area = (sizes: [Size, Size]) => sizes.map((size) => size.w * size.h);
  const [c0, c1] = area(col);
  const [r0, r1] = area(row);
  const useCol = Math.min(c0, c1) >= Math.min(r0, r1) * 0.98;
  const floor = (sizes: [Size, Size]) => sizes.map((size) => ({ w: Math.floor(size.w), h: Math.floor(size.h) })) as [Size, Size];
  return useCol ? { dir: "col", sizes: floor(col) } : { dir: "row", sizes: floor(row) };
};

const ratioOf = (entry: Entry) => (entry.frame.w > 0 && entry.frame.h > 0 ? entry.frame.w / entry.frame.h : 1);

/* ── Battle: king of the hill ────────────────────────────────────────────── */

/**
 * Two frames, tap the better one. The winner stays (the king) and a new
 * challenger takes the loser's place; a king retires after a run of wins.
 * Hold a frame to see it alone. No words on screen: the pictures are the page.
 */
export function BattleScreen({ ownerUserId, world, label, queue, say, onHome, onLadder, goal, onDone }: {
  ownerUserId: string; world?: string; label: string; queue: SwipeQueue; say: Say; onHome: () => void; onLadder: () => void;
  /** In the daily run: this many battles, then onDone. */
  goal?: number; onDone?: () => void;
}) {
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const scope = world ?? "all";
  const [arena, setState] = useState<Arena | null>(() => {
    const saved = readJson<Arena>(ARENA_KEY);
    return saved && saved.scope === scope && saved.slots ? saved : null;
  });
  // Taps can come faster than renders: every change reads the latest arena here.
  const latest = useRef(arena);
  const setArena = useCallback((next: (prev: Arena | null) => Arena | null) => {
    latest.current = next(latest.current);
    setState(latest.current);
  }, []);
  const [failed, setFailed] = useState(false);
  const [beat, setBeat] = useState<{ winner: 0 | 1; key: number } | null>(null);
  const [peek, setPeek] = useState<0 | 1 | null>(null);
  const [played, setPlayed] = useState(0);
  const finished = useRef(false);
  const [ref, box] = useBox();
  const fetching = useRef(false);
  const press = useRef<{ slot: 0 | 1; x: number; y: number; moved: boolean; held: boolean; timer?: ReturnType<typeof setTimeout> } | null>(null);

  useEffect(() => { if (arena) writeJson(ARENA_KEY, arena); }, [arena]);

  const fetchPool = useCallback(async (exclude: string[]) =>
    await convex.query(api.swipe.battlePool, { ownerUserId, world, at: Math.random(), exclude: exclude.slice(-300) as Id<"assets">[] }),
  [convex, ownerUserId, world]);

  // The first pair, and more challengers before the pool runs dry.
  useEffect(() => {
    if (!isAuthenticated || fetching.current) return;
    if (arena && (arena.exhausted || arena.pool.length >= TOP_UP_AT)) return;
    fetching.current = true;
    fetchPool(arena?.seen ?? [])
      .then((more) => setArena((prev) => {
        const seen = new Set(prev?.seen ?? []);
        const fresh = more.filter((entry) => !seen.has(entry.frame.assetId));
        if (!prev || !prev.slots) {
          if (fresh.length < 2) return { scope, slots: null, king: null, streak: 0, pool: fresh, seen: fresh.map((entry) => entry.frame.assetId), steps: [], exhausted: true };
          const [first, second, ...rest] = fresh;
          return { scope, slots: [first, second], king: null, streak: 0, pool: rest, seen: fresh.map((entry) => entry.frame.assetId), steps: [], exhausted: fresh.length < 4 };
        }
        return { ...prev, pool: [...prev.pool, ...fresh], seen: [...prev.seen, ...fresh.map((entry) => entry.frame.assetId)].slice(-600), exhausted: fresh.length === 0 };
      }))
      .catch(() => setFailed(true))
      .finally(() => { fetching.current = false; });
  }, [arena, fetchPool, isAuthenticated, scope, setArena]);

  // The next challengers load while this pair is judged.
  useEffect(() => {
    for (const entry of arena?.pool.slice(0, 4) ?? []) {
      const image = new Image(); image.decoding = "async"; image.src = entry.frame.src;
    }
  }, [arena?.pool]);

  const pick = useCallback((winner: 0 | 1) => {
    const prev = latest.current;
    if (!prev?.slots) return;
    const loser = (1 - winner) as 0 | 1;
    const clientId = newClientId();
    queue.enqueue([{ kind: "battle", clientId, winnerId: prev.slots[winner].frame.assetId, loserId: prev.slots[loser].frame.assetId, scope, at: Date.now() }]);
    const pool = [...prev.pool];
    const took: Entry[] = [];
    const slots: Slots | null = [...prev.slots] as Slots;
    let streak = prev.king === winner ? prev.streak + 1 : 1;
    let king: King = winner;
    const next = pool.shift();
    if (next) { slots[loser] = next; took.push(next); }
    if (next && streak >= KING_RETIRES_AT && pool.length > 0) {
      // A long reign ends: a fresh pair keeps the field moving.
      const fresh = pool.shift()!;
      slots[winner] = fresh;
      took.push(fresh);
      king = null;
      streak = 0;
    }
    const step: Step = { clientId, slots: prev.slots, king: prev.king, streak: prev.streak, took };
    setArena(() => ({ ...prev, slots: next ? slots : null, king, streak, pool, steps: [...prev.steps, step].slice(-60) }));
    setBeat({ winner, key: Date.now() });
    navigator.vibrate?.(6);
    setPlayed((count) => {
      const next = count + 1;
      if (goal && next >= goal && !finished.current) { finished.current = true; setTimeout(() => onDone?.(), 420); }
      return next;
    });
  }, [goal, onDone, queue, scope, setArena]);

  const skip = useCallback(() => {
    setArena((prev) => {
      if (!prev?.slots || prev.pool.length === 0) return prev;
      const slot: 0 | 1 = prev.king === 1 ? 0 : 1;
      const [next, ...pool] = prev.pool;
      const slots = [...prev.slots] as Slots;
      slots[slot] = next;
      return { ...prev, slots, pool, steps: [...prev.steps, { slots: prev.slots, king: prev.king, streak: prev.streak, took: [next] }].slice(-60) };
    });
  }, [setArena]);

  const undo = useCallback(() => {
    const step = latest.current?.steps.at(-1);
    if (!step) return;
    if (step.clientId) { queue.takeBack([step.clientId], "battle"); setPlayed((count) => Math.max(0, count - 1)); }
    setArena((prev) => prev && { ...prev, slots: step.slots, king: step.king, streak: step.streak, pool: [...step.took, ...prev.pool], steps: prev.steps.slice(0, -1) });
    say("Undone");
  }, [queue, say, setArena]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || peek !== null) return;
      if (["ArrowUp", "ArrowLeft", "1"].includes(event.key)) { event.preventDefault(); pick(0); }
      else if (["ArrowDown", "ArrowRight", "2"].includes(event.key)) { event.preventDefault(); pick(1); }
      else if (event.key === " " || event.key === "s") { event.preventDefault(); skip(); }
      else if (event.key === "z" || event.key === "Backspace") { event.preventDefault(); undo(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [peek, pick, skip, undo]);

  const slots = arena?.slots;
  const layout = useMemo(() => (slots && box.w > 20 && box.h > 20 ? pairLayout(box.w - 2 * EDGE, box.h - EDGE, [ratioOf(slots[0]), ratioOf(slots[1])]) : null), [box.h, box.w, slots]);

  const down = (slot: 0 | 1) => (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* a pointer the browser no longer tracks */ }
    const timer = setTimeout(() => {
      if (!press.current || press.current.moved) return;
      press.current.held = true;
      navigator.vibrate?.(10);
      setPeek(slot);
    }, HOLD_MS);
    press.current = { slot, x: event.clientX, y: event.clientY, moved: false, held: false, timer };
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
    if (!cancelled && !p.moved) pick(p.slot);
  };

  const ambient = slots && arena?.king !== null && arena?.king !== undefined ? slots[arena.king].frame.small : slots?.[0].frame.small;
  const peekEntry = peek !== null && slots ? slots[peek] : null;

  return <div data-theme="dark" className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
    {ambient && <img key={ambient} src={ambient} alt="" aria-hidden className="pointer-events-none absolute inset-0 h-full w-full object-cover"
      style={{ filter: "blur(40px) saturate(140%) brightness(.3)", transform: "scale(1.3)" }} />}
    <style>{"@keyframes lmBattleIn{from{opacity:0;transform:scale(.96)}to{opacity:1;transform:none}}@keyframes lmBattleWin{0%{box-shadow:0 0 0 0 rgba(143,224,174,.9)}100%{box-shadow:0 0 0 14px rgba(143,224,174,0)}}"}</style>

    <div className="relative z-10 flex min-h-0 flex-1 flex-col" style={{ paddingTop: "max(8px, env(safe-area-inset-top))", paddingBottom: "max(8px, env(safe-area-inset-bottom))" }}>
      <header className="flex h-11 shrink-0 items-center justify-between gap-2 px-2.5">
        <IconButton label={`Back · ${label}`} onClick={onHome}><ChevronLeft size={17} /></IconButton>
        <div className="flex items-center gap-2">
          <IconButton label="Skip this pair" onClick={skip} disabled={!slots || !arena?.pool.length}><SkipForward size={15} /></IconButton>
          {!goal && <IconButton label="Ladder" onClick={onLadder}><Trophy size={15} style={{ color: "#E8A838" }} /></IconButton>}
        </div>
        <span className="relative">
          <IconButton label="Undo" onClick={undo} disabled={!arena?.steps.length}><Undo2 size={15} /></IconButton>
          {queue.pending > 0 && <span className="absolute right-0 top-0 h-2 w-2 rounded-full" style={{ background: SWIPE_COLORS.grow }} />}
        </span>
      </header>

      {goal ? <div className="flex shrink-0 gap-1 px-3 pb-2" aria-label={`${Math.min(played, goal)} of ${goal} battles`}>
        {Array.from({ length: goal }).map((_, index) => <span key={index} className="h-[3px] flex-1 rounded-full transition-colors"
          style={{ background: index < played ? "#E8A838" : "rgba(255,255,255,.16)" }} />)}
      </div> : null}
      <div ref={ref} className="relative min-h-0 flex-1" style={{ touchAction: "none" }}>
        {!slots || !layout
          ? (failed && !arena ? <Empty text="No signal. Battle starts when the train surfaces." onHome={onHome} />
            : arena?.exhausted && !slots ? <Empty text="Not enough frames to battle here yet." onHome={onHome} /> : <Dealing />)
          : <div className={`absolute flex items-center justify-center ${layout.dir === "col" ? "flex-col" : "flex-row"}`} style={{ gap: GAP, inset: `0 ${EDGE}px ${EDGE}px` }}>
            {([0, 1] as const).map((slot) => {
              const entry = slots[slot];
              const size = layout.sizes[slot];
              const isKing = arena?.king === slot;
              const won = beat?.winner === slot;
              const style: CSSProperties = {
                width: size.w, height: size.h, borderRadius: 14, background: "#000",
                animation: won ? "lmBattleWin 420ms ease-out" : "lmBattleIn 200ms ease-out",
                boxShadow: isKing ? "0 0 0 1.5px rgba(232,168,56,.85), 0 18px 40px rgba(0,0,0,.5)" : "0 18px 40px rgba(0,0,0,.5)",
                WebkitTouchCallout: "none", userSelect: "none",
              };
              return <button key={`${entry.frame.assetId}-${won ? beat?.key : ""}`} type="button" aria-label={slot === 0 ? "This one" : "That one"}
                className="relative shrink-0 overflow-hidden" style={style}
                onPointerDown={down(slot)} onPointerMove={move} onPointerUp={up(false)} onPointerCancel={up(true)} onContextMenu={(event) => event.preventDefault()}
                onClick={(event) => { if (event.detail === 0) pick(slot); }}>
                <img src={entry.frame.src} alt="" width={entry.frame.w} height={entry.frame.h} draggable={false} decoding="async" fetchPriority="high"
                  className="pointer-events-none block h-full w-full object-contain" />
                {isKing && <span className="absolute left-2 top-2 inline-flex h-7 items-center gap-1 rounded-full px-2" style={{ ...GLASS, color: "#E8A838" }} aria-label={`King · ${arena?.streak ?? 0} wins`}>
                  <Crown size={13} strokeWidth={2.4} />
                  {Array.from({ length: Math.min(arena?.streak ?? 0, KING_RETIRES_AT) }).map((_, index) => <span key={index} className="h-1.5 w-1.5 rounded-full" style={{ background: "#E8A838" }} />)}
                </span>}
              </button>;
            })}
          </div>}
      </div>
    </div>

    {peekEntry && <div className="pointer-events-none fixed inset-0 z-50 grid place-items-center" style={{ background: "rgba(5,5,5,.96)" }}>
      <img src={peekEntry.frame.full || peekEntry.frame.src} alt="" className="max-h-full max-w-full object-contain" />
    </div>}
  </div>;
}

function IconButton({ children, label, onClick, disabled }: { children: React.ReactNode; label: string; onClick: () => void; disabled?: boolean }) {
  return <button type="button" onClick={onClick} disabled={disabled} aria-label={label} title={label}
    className="grid h-9 w-9 place-items-center rounded-full transition-transform active:scale-90 disabled:opacity-30" style={GLASS}>{children}</button>;
}

function Empty({ text, onHome }: { text: string; onHome: () => void }) {
  return <div className="flex h-full flex-col items-center justify-center gap-4 px-8 text-center">
    <p className="text-[11px] font-bold uppercase leading-relaxed tracking-[0.13em] opacity-70" style={mono}>{text}</p>
    <button type="button" onClick={onHome} className="h-11 rounded-full px-6 text-[10px] font-black uppercase tracking-[0.16em]" style={{ ...mono, ...GLASS }}>Back</button>
  </div>;
}

/* ── Ladder: best and worst by score ─────────────────────────────────────── */

export function LadderScreen({ ownerUserId, world, loading, onHome, onWorld, onBattle, onBottom }: {
  ownerUserId: string; world?: string; loading: string | null; onHome: () => void;
  onWorld: (world: string | undefined) => void; onBattle: () => void; onBottom: (world: string | undefined, label: string) => void;
}) {
  const { isAuthenticated } = useConvexAuth();
  const [side, setSide] = useState<"best" | "worst">("best");
  const rows = useQuery(api.swipe.ladder, isAuthenticated ? { ownerUserId, world, side, limit: 40 } : "skip");
  const dests = useQuery(api.swipe.destinations, isAuthenticated ? { ownerUserId } : "skip");
  const worlds = (dests ?? []).filter((dest) => dest.kind === "world");
  const worldName = worlds.find((dest) => dest.key === world)?.name;
  const [zoom, setZoom] = useState<number | null>(null);
  const zoomRow = zoom !== null ? rows?.[zoom] : undefined;
  const first = rows?.[0];
  const gold = side === "best";
  // Ranks read across: each next frame goes under the shorter column.
  const columns = useMemo(() => {
    const cols: [number[], number[]] = [[], []];
    const height = [0, 0];
    (rows ?? []).forEach((row, index) => {
      if (index === 0) return;
      const target = height[1] < height[0] ? 1 : 0;
      cols[target].push(index);
      height[target] += row.frame.h / Math.max(1, row.frame.w);
    });
    return cols;
  }, [rows]);

  const chip = (rank: number) => <span className="absolute left-1.5 top-1.5 grid h-6 min-w-6 place-items-center rounded-full px-1.5 text-[11px] font-black"
    style={{ ...display, background: gold && rank <= 3 ? "#E8A838" : "rgba(10,8,5,.72)", color: gold && rank <= 3 ? "#191919" : "#fff" }}>{rank}</span>;
  const score = (value: number) => <span className="absolute bottom-1.5 right-1.5 rounded-full px-2 py-1 text-[9px] font-bold" style={{ ...mono, background: "rgba(10,8,5,.72)" }}>{value.toLocaleString("en")}</span>;

  return <div data-theme="dark" className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
    <div className="relative z-10 flex min-h-0 flex-1 flex-col" style={{ paddingTop: "max(8px, env(safe-area-inset-top))" }}>
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 px-3">
        <button type="button" onClick={onHome} className="inline-flex h-8 items-center gap-1 rounded-full pl-2 pr-3.5 text-[9.5px] font-bold uppercase tracking-[0.14em]" style={{ ...mono, ...GLASS }}>
          <ChevronLeft size={14} aria-hidden />Ladder
        </button>
        <button type="button" onClick={onBattle} className="inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[9.5px] font-bold uppercase tracking-[0.14em]" style={{ ...mono, ...GLASS }}>
          <Swords size={13} aria-hidden />Battle{worldName ? ` · ${worldName}` : ""}
        </button>
      </header>

      <div className="flex shrink-0 gap-1.5 px-3 pt-1">
        {(["best", "worst"] as const).map((entry) => <button key={entry} type="button" onClick={() => setSide(entry)}
          className="h-8 rounded-full px-4 text-[9.5px] font-black uppercase tracking-[0.14em]"
          style={{ ...mono, ...(side === entry ? { background: "#FFF4EA", color: "#191919" } : { border: "1px solid rgba(255,255,255,.18)", color: "rgba(255,255,255,.7)" }) }}>{entry}</button>)}
      </div>
      <div className="flex shrink-0 gap-1.5 overflow-x-auto px-3 pb-1 pt-2" style={{ scrollbarWidth: "none" }}>
        {[{ key: undefined, name: "All worlds" }, ...worlds].map((entry) => <button key={entry.key ?? "all"} type="button" onClick={() => onWorld(entry.key)}
          className="h-7 shrink-0 rounded-full px-3 text-[9px] font-bold uppercase tracking-[0.12em]"
          style={{ ...mono, ...(world === entry.key ? { background: "rgba(255,255,255,.9)", color: "#0a0908" } : { background: "rgba(255,255,255,.07)", color: "rgba(255,255,255,.75)" }) }}>{entry.name}</button>)}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-2" style={{ paddingBottom: side === "worst" ? 96 : "max(18px, env(safe-area-inset-bottom))" }}>
        {rows === undefined ? <Dealing />
          : !first ? <div className="flex flex-col items-center gap-4 pt-16 text-center">
            <Trophy size={28} style={{ color: "#E8A838" }} />
            <p className="max-w-[240px] text-[11px] font-bold uppercase leading-relaxed tracking-[0.13em] opacity-70" style={mono}>No battles here yet. Every tap in Battle gives a frame its score.</p>
            <button type="button" onClick={onBattle} className="h-11 rounded-full px-6 text-[10px] font-black uppercase tracking-[0.16em]" style={{ ...mono, background: "#fff", color: "#0a0908" }}>Start a battle</button>
          </div>
            : <>
              <button type="button" onClick={() => setZoom(0)} className="relative block w-full overflow-hidden" style={{ borderRadius: 16, aspectRatio: `${first.frame.w} / ${first.frame.h}`, maxHeight: "56dvh", background: "#000" }}>
                <img src={first.frame.src} alt="" decoding="async" fetchPriority="high" className="h-full w-full object-contain" />
                {chip(1)}{score(first.rating)}
              </button>
              <div className="mt-1.5 flex items-start gap-1.5">
                {columns.map((column, col) => <div key={col} className="flex min-w-0 flex-1 flex-col gap-1.5">
                  {column.map((index) => {
                    const row = rows![index];
                    return <button key={row.frame.assetId} type="button" onClick={() => setZoom(index)}
                      className="relative block w-full overflow-hidden" style={{ borderRadius: 12, aspectRatio: `${row.frame.w} / ${row.frame.h}`, background: "rgba(255,255,255,.06)" }}>
                      <img src={row.frame.small || row.frame.src} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
                      {chip(index + 1)}{score(row.rating)}
                    </button>;
                  })}
                </div>)}
              </div>
            </>}
      </div>

      {side === "worst" && first && <div className="absolute inset-x-3 z-20" style={{ bottom: "max(14px, env(safe-area-inset-bottom))" }}>
        <button type="button" disabled={loading !== null} onClick={() => onBottom(world, worldName ? `Bottom · ${worldName}` : "Bottom")}
          className="flex h-[52px] w-full items-center justify-center gap-2 rounded-full text-[11px] font-black uppercase tracking-[0.16em] shadow-2xl"
          style={{ ...mono, background: "#fff", color: "#0a0908" }}>
          {loading ? <Loader2 size={15} className="animate-spin" /> : null}Keep or drop the bottom
        </button>
      </div>}
    </div>

    {zoomRow && <ZoomViewer assetId={zoomRow.frame.assetId} kind={zoomRow.frame.kind} url={zoomRow.frame.video ?? zoomRow.frame.full} thumbUrl={zoomRow.frame.src}
      width={zoomRow.frame.w} height={zoomRow.frame.h} onClose={() => setZoom(null)} />}
  </div>;
}
