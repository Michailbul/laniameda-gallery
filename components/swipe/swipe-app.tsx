"use client";
/* eslint-disable @next/next/no-img-element */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useConvex, useConvexAuth, useMutation, useQuery } from "convex/react";
import { ArrowDown, ArrowLeft, ArrowUp, ChevronLeft, Loader2, Sprout, Undo2, WifiOff } from "lucide-react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { InboxGate, Micro, display, mono } from "@/components/inbox/inbox-ui";
import { ZoomViewer } from "@/components/inbox/zoom-viewer";
import { SWIPE_DECK_SIZE, VERB_LABEL, seedKeyOf, type SwipeDeckMode, type SwipeVerb } from "@/lib/swipe";
import { SWIPE_COLORS, SwipeStage, type Gesture, type SwipeCardData } from "./swipe-card";
import { GrowSheet, HoldSheet, NoteSheet, WorldSheet, type SwipeDestination } from "./swipe-sheets";
import { newClientId, useSwipeQueue, type DecideOp } from "./use-swipe-queue";

type Rail = SwipeCardData["rail"][number];
type Tally = Partial<Record<SwipeVerb, { count: number; thumbs: string[] }>>;
type Step = { index: number; clientIds: string[]; verb: SwipeVerb; count: number; requeuedAt?: number };
type Deck = {
  mode: SwipeDeckMode; world?: string; label: string;
  cards: SwipeCardData[]; index: number; tally: Tally; steps: Step[]; seen: string[];
  exhausted: boolean; startedAt: number;
};
type Toast = { key: number; text: string; undo?: boolean; tone: "ok" | "error" };
type Sheet = { kind: "world" } | { kind: "grow" } | { kind: "hold"; frame: number } | { kind: "note"; frame: number } | null;

const DECK_KEY = "lm-swipe-deck-v1";
const DESTS_KEY = "lm-swipe-dests-v1";
const FLY_MS = 210;
const TOP_UP_AT = 6;

const readJson = <T,>(key: string): T | null => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) as T : null;
  } catch {
    return null;
  }
};
const writeJson = (key: string, value: unknown) => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch { /* storage blocked: the deck lives in memory */ }
};

const startOfToday = () => { const day = new Date(); day.setHours(0, 0, 0, 0); return day.getTime(); };

export function SwipeApp() {
  return <InboxGate title="Swipe" prompt="Sign in to sort the gallery">{(ownerUserId) => <Sorter ownerUserId={ownerUserId} />}</InboxGate>;
}

function Sorter({ ownerUserId }: { ownerUserId: string }) {
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const [deck, setDeck] = useState<Deck | null>(() => readJson<Deck>(DECK_KEY));
  const [screen, setScreen] = useState<"home" | "deck">("home");
  const [loading, setLoading] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const topping = useRef(false);

  const say = useCallback((text: string, options: { undo?: boolean; tone?: Toast["tone"] } = {}) => {
    clearTimeout(toastTimer.current);
    setToast({ key: Date.now(), text, undo: options.undo, tone: options.tone ?? "ok" });
    toastTimer.current = setTimeout(() => setToast(null), options.tone === "error" ? 6000 : 4000);
  }, []);
  const onRefused = useCallback((_clientId: string, message: string) => say(`Not saved: ${message}`, { tone: "error" }), [say]);
  const queue = useSwipeQueue(ownerUserId, onRefused);

  useEffect(() => { writeJson(DECK_KEY, deck); }, [deck]);

  const fetchCards = useCallback(async (mode: SwipeDeckMode, world: string | undefined, exclude: string[]) =>
    await convex.query(api.swipe.deck, {
      ownerUserId, mode, world, at: Math.random(), size: SWIPE_DECK_SIZE, now: Date.now(),
      exclude: exclude.slice(-240) as Id<"assets">[],
    }), [convex, ownerUserId]);

  const startDeck = useCallback(async (mode: SwipeDeckMode, label: string, world?: string) => {
    setLoading(label);
    try {
      const cards = await fetchCards(mode, world, []);
      setDeck({
        mode, world, label, cards, index: 0, tally: {}, steps: [], exhausted: cards.length < SWIPE_DECK_SIZE / 2,
        seen: cards.flatMap((card) => card.frames.map((frame) => frame.assetId)), startedAt: Date.now(),
      });
      setScreen("deck");
    } catch {
      say("No signal. The deck comes when the train surfaces.", { tone: "error" });
    } finally {
      setLoading(null);
    }
  }, [fetchCards, say]);

  // More cards before the deck runs out, never the ones already dealt.
  useEffect(() => {
    if (!deck || deck.exhausted || topping.current || !isAuthenticated) return;
    if (deck.cards.length - deck.index > TOP_UP_AT) return;
    topping.current = true;
    const { mode, world, seen, startedAt } = deck;
    fetchCards(mode, world, seen)
      .then((more) => setDeck((prev) => {
        if (!prev || prev.startedAt !== startedAt) return prev;
        const known = new Set(prev.seen);
        const fresh = more.filter((card) => card.frames.every((frame) => !known.has(frame.assetId)));
        return {
          ...prev, cards: [...prev.cards, ...fresh], exhausted: fresh.length === 0,
          seen: [...prev.seen, ...fresh.flatMap((card) => card.frames.map((frame) => frame.assetId))],
        };
      }))
      .catch(() => { /* no signal: try again on the next card */ })
      .finally(() => { topping.current = false; });
  }, [deck, fetchCards, isAuthenticated]);

  return <main className="relative mx-auto flex h-dvh w-full max-w-[560px] flex-col overflow-hidden"
    style={{ background: "var(--lm-paper)", color: "var(--lm-text-primary)", overscrollBehavior: "none" }}>
    {screen === "deck" && deck
      ? <DeckScreen ownerUserId={ownerUserId} deck={deck} setDeck={setDeck} queue={queue} say={say}
          onHome={() => setScreen("home")} onAgain={() => void startDeck(deck.mode, deck.label, deck.world)} />
      : <HomeScreen ownerUserId={ownerUserId} deck={deck} loading={loading} pending={queue.pending} online={queue.online}
          onStart={(mode, label, world) => void startDeck(mode, label, world)} onResume={() => setScreen("deck")} />}
    {toast && <div key={toast.key} role="status" className="pointer-events-none absolute inset-x-3 z-40 flex justify-center"
      style={{ bottom: "calc(118px + env(safe-area-inset-bottom))" }}>
      <div className="pointer-events-auto flex max-w-full items-center gap-3 px-3 py-2.5 text-[10.5px] font-bold uppercase tracking-[0.1em] shadow-2xl"
        style={{ ...mono, borderRadius: 4, background: toast.tone === "error" ? SWIPE_COLORS.drop : "var(--lm-ink)", color: "var(--lm-paper)" }}>
        <span className="truncate">{toast.text}</span>
        {toast.undo && <button type="button" className="shrink-0 underline underline-offset-4" onClick={() => window.dispatchEvent(new Event("lm-swipe-undo"))}>Undo</button>}
      </div>
    </div>}
  </main>;
}

/* ── Home: the decks ─────────────────────────────────────────────────────── */

function HomeScreen({ ownerUserId, deck, loading, pending, online, onStart, onResume }: {
  ownerUserId: string; deck: Deck | null; loading: string | null; pending: number; online: boolean;
  onStart: (mode: SwipeDeckMode, label: string, world?: string) => void; onResume: () => void;
}) {
  const { isAuthenticated } = useConvexAuth();
  const [since] = useState(startOfToday);
  const [now] = useState(() => Math.floor(Date.now() / 3_600_000) * 3_600_000);
  const overview = useQuery(api.swipe.overview, isAuthenticated ? { ownerUserId, since, now } : "skip");
  const left = deck ? Math.max(0, deck.cards.length - deck.index) : 0;

  return <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-10" style={{ paddingTop: "env(safe-area-inset-top)" }}>
    <header className="flex h-11 items-center justify-between px-2">
      <Link href="/" className="inline-flex h-10 items-center gap-1 px-2 text-[10px] font-bold uppercase tracking-[0.14em]" style={{ ...mono, color: "var(--lm-text-tertiary)" }}>
        <ChevronLeft size={15} aria-hidden />Gallery
      </Link>
      {!online && <span className="inline-flex items-center gap-1.5 px-2 text-[9.5px] font-bold uppercase tracking-[0.14em]" style={{ ...mono, color: SWIPE_COLORS.grow }}>
        <WifiOff size={12} aria-hidden />No signal</span>}
    </header>
    <div className="px-4 pt-1">
      <h1 className="text-[44px] font-black uppercase leading-[0.86] tracking-[-0.04em]" style={display}>Swipe</h1>
      <p className="mt-2.5 text-[10px] font-semibold uppercase tracking-[0.13em]" style={{ ...mono, color: "var(--lm-text-tertiary)" }}>
        {overview ? <>{overview.open.toLocaleString("en")} frames to sort · <b style={{ color: "var(--lm-text-primary)" }}>{overview.today}</b> today</> : "Counting frames…"}
      </p>
    </div>

    <div className="mx-3 mt-4 flex items-center gap-2.5 px-3 py-2.5 text-[9.5px] font-bold uppercase leading-snug tracking-[0.1em]"
      style={{ ...mono, borderRadius: 3, background: "var(--lm-surface-1)", color: "var(--lm-text-secondary)" }}>
      <span className="h-[7px] w-[7px] shrink-0 rounded-full" style={{ background: pending ? SWIPE_COLORS.grow : SWIPE_COLORS.yes }} />
      {pending ? `${pending} swipe${pending === 1 ? "" : "s"} waiting for signal. They go by themselves.` : "Every swipe is in the gallery"}
    </div>

    {deck && left > 0 && <button type="button" onClick={onResume}
      className="mx-3 mt-2 flex h-14 items-center justify-between px-4 text-left active:scale-[0.99]"
      style={{ borderRadius: 4, background: "var(--lm-ink)", color: "var(--lm-paper)" }}>
      <span>
        <span className="block text-[13px] font-black uppercase leading-none" style={display}>Carry on</span>
        <span className="mt-1 block text-[9px] font-bold uppercase tracking-[0.14em] opacity-70" style={mono}>{deck.label} · {left} left</span>
      </span>
      <ArrowLeft size={18} className="rotate-180" aria-hidden />
    </button>}

    <div className="mt-3 grid grid-cols-2 gap-1.5 px-3">
      <DeckTile wide label="Shuffle" sub={overview ? `Everything, at random · ${overview.open.toLocaleString("en")}` : "Everything, at random"}
        covers={overview?.covers.shuffle} busy={loading === "Shuffle"} onClick={() => onStart("shuffle", "Shuffle")} />
      <DeckTile label="Strays" sub={overview ? `${overview.strays} with the agents' pick` : "With the agents' pick"}
        covers={overview?.covers.strays} busy={loading === "Strays"} onClick={() => onStart("strays", "Strays")} />
      <DeckTile label="Looks" sub="Six frames, one look, one swipe"
        covers={overview?.covers.looks} busy={loading === "Looks"} onClick={() => onStart("looks", "Looks")} />
      <DeckTile wide label="New" sub={overview ? `Saved in the last two weeks · ${overview.newCount >= 1000 ? "1,000+" : overview.newCount}` : "Saved in the last two weeks"}
        covers={overview?.covers.new} busy={loading === "New"} onClick={() => onStart("new", "New")} />
    </div>

    {overview && overview.worlds.length > 0 && <>
      <Micro className="mt-6 block px-4">One world</Micro>
      <div className="mt-2 grid grid-cols-2 gap-1.5 px-3">
        {overview.worlds.map((world) => <button key={world.key} type="button" onClick={() => onStart("world", world.name, world.key)}
          className="overflow-hidden text-left active:scale-[0.98]" style={{ borderRadius: 4, background: "var(--lm-surface-1)" }}>
          <div className="relative w-full" style={{ aspectRatio: "16 / 8", background: "var(--lm-surface-2)" }}>
            {world.cover && <img src={world.cover} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />}
            {loading === world.name && <span className="absolute inset-0 grid place-items-center" style={{ background: "rgba(10,9,8,.5)" }}><Loader2 size={16} className="animate-spin" /></span>}
          </div>
          <div className="truncate px-2 pt-1.5 text-[11.5px] font-black uppercase leading-tight" style={display}>{world.name}</div>
          <div className="px-2 pb-2 pt-0.5 text-[8.5px] font-semibold uppercase tracking-[0.12em]" style={{ ...mono, color: "var(--lm-text-tertiary)" }}>{world.open.toLocaleString("en")} to sort</div>
        </button>)}
      </div>
    </>}

    <div className="mt-6 px-4 text-[9px] font-semibold uppercase leading-relaxed tracking-[0.12em]" style={{ ...mono, color: "var(--lm-text-ghost)" }}>
      → yes · ← drop · ↑ public · ↓ later · tap = big · hold = more
    </div>
  </div>;
}

function DeckTile({ label, sub, covers, wide, busy, onClick }: {
  label: string; sub: string; covers?: string[]; wide?: boolean; busy?: boolean; onClick: () => void;
}) {
  const count = wide ? 5 : 3;
  const tiles = (covers ?? []).slice(0, count);
  return <button type="button" onClick={onClick} disabled={busy}
    className={`overflow-hidden text-left active:scale-[0.98] ${wide ? "col-span-2" : ""}`} style={{ borderRadius: 4, background: "var(--lm-surface-1)" }}>
    <div className="relative grid gap-px" style={{ gridTemplateColumns: `repeat(${count}, 1fr)`, aspectRatio: wide ? "5 / 1.25" : "3 / 1.4", background: "var(--lm-surface-2)" }}>
      {tiles.map((url) => <img key={url} src={url} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />)}
      {busy && <span className="absolute inset-0 grid place-items-center" style={{ background: "rgba(10,9,8,.5)" }}><Loader2 size={16} className="animate-spin" /></span>}
    </div>
    <div className="px-2.5 pt-2 text-[14px] font-black uppercase leading-none tracking-[-0.01em]" style={display}>{label}</div>
    <div className="px-2.5 pb-2.5 pt-1 text-[8.5px] font-semibold uppercase leading-snug tracking-[0.12em]" style={{ ...mono, color: "var(--lm-text-tertiary)" }}>{sub}</div>
  </button>;
}

/* ── The deck ────────────────────────────────────────────────────────────── */

type Queue = ReturnType<typeof useSwipeQueue>;

function DeckScreen({ ownerUserId, deck, setDeck, queue, say, onHome, onAgain }: {
  ownerUserId: string; deck: Deck; setDeck: React.Dispatch<React.SetStateAction<Deck | null>>; queue: Queue;
  say: (text: string, options?: { undo?: boolean; tone?: Toast["tone"] }) => void; onHome: () => void; onAgain: () => void;
}) {
  const { isAuthenticated } = useConvexAuth();
  const live = useQuery(api.swipe.destinations, isAuthenticated ? { ownerUserId } : "skip");
  const access = useQuery(api.swipe.access, isAuthenticated ? { ownerUserId } : "skip");
  const [cached] = useState(() => readJson<SwipeDestination[]>(DESTS_KEY) ?? []);
  const destinations = live ?? cached;
  useEffect(() => { if (live) writeJson(DESTS_KEY, live); }, [live]);
  const addNote = useMutation(api.assetComments.addAssetComment);

  const [fly, setFly] = useState<Gesture | null>(null);
  const [out, setOut] = useState<Set<string>>(new Set());
  const [sheet, setSheet] = useState<Sheet>(null);
  const [zoom, setZoom] = useState<number | null>(null);
  const card = deck.cards[deck.index] as SwipeCardData | undefined;
  const curator = access?.curator ?? true;

  // The next three cards load while this one is judged.
  useEffect(() => {
    for (const next of deck.cards.slice(deck.index + 1, deck.index + 4)) {
      for (const frame of next.frames) {
        const url = next.kind === "look" ? frame.small : frame.src;
        if (url) { const image = new Image(); image.decoding = "async"; image.src = url; }
      }
    }
  }, [deck.cards, deck.index]);

  const proposed: Rail | undefined = card?.rail[0];
  const now = card?.rail.find((entry) => entry.role === "now") ?? (proposed?.role === "proposed" && proposed.kind !== "archive" && card?.home.key === proposed.key ? proposed : undefined);
  const publicTarget = proposed && proposed.kind !== "archive" ? proposed : now;

  const decide = useCallback((verb: SwipeVerb, target?: { key: string; name: string; newName?: string }) => {
    if (!card) return;
    const frames = card.frames.filter((frame) => !out.has(frame.assetId));
    if (frames.length === 0) {
      if (verb === "later") setDeck((prev) => prev && { ...prev, index: prev.index + 1 });
      else say("Every frame is out. Swipe down to skip the look.");
      if (verb === "later") setOut(new Set());
      return;
    }
    const at = Date.now();
    const ops: DecideOp[] = frames.map((frame) => ({
      kind: "decide", clientId: newClientId(), assetId: frame.assetId, verb, target: target?.key, targetName: target?.newName, at,
    }));
    queue.enqueue(ops);
    const advance = verb !== "character";
    setDeck((prev) => {
      if (!prev) return prev;
      let cards = prev.cards;
      let requeuedAt: number | undefined;
      if (verb === "later" && cards.filter((entry) => entry.id === card.id).length < 2) {
        requeuedAt = cards.length;
        cards = [...cards, card];
      }
      const entry = prev.tally[verb] ?? { count: 0, thumbs: [] };
      const thumbs = [...entry.thumbs, ...frames.map((frame) => frame.small || frame.src)].slice(-6);
      return {
        ...prev, cards, index: advance ? prev.index + 1 : prev.index,
        tally: { ...prev.tally, [verb]: { count: entry.count + frames.length, thumbs } },
        steps: [...prev.steps, { index: prev.index, clientIds: ops.map((op) => op.clientId), verb, count: frames.length, requeuedAt }].slice(-80),
      };
    });
    if (advance) setOut(new Set());
    const where = verb === "drop" ? "" : target?.newName ?? target?.name;
    say(`${VERB_LABEL[verb]}${where ? ` · ${where}` : ""}${frames.length > 1 ? ` · ${frames.length} frames` : ""}`, { undo: true });
  }, [card, out, queue, say, setDeck]);

  const throwCard = useCallback((gesture: Gesture, then: () => void) => {
    setFly(gesture);
    setTimeout(() => { then(); setFly(null); }, FLY_MS);
  }, []);

  const onGesture = useCallback((gesture: Gesture) => {
    if (!card || fly) return;
    if (gesture === "left") return throwCard("left", () => decide("drop"));
    if (gesture === "down") return throwCard("down", () => decide("later"));
    if (gesture === "up") {
      if (!curator) { say("Only the curator makes frames public.", { tone: "error" }); return; }
      return throwCard("up", () => decide("public", publicTarget ? { key: publicTarget.key, name: publicTarget.name } : undefined));
    }
    if (!proposed) { setSheet({ kind: "world" }); return; }
    if (proposed.action === "drop") return throwCard("right", () => decide("drop"));
    throwCard("right", () => decide(proposed.action === "grow" ? "grow" : "file", { key: proposed.key, name: proposed.name }));
  }, [card, curator, decide, fly, proposed, publicTarget, say, throwCard]);

  const undo = useCallback(() => {
    const step = deck.steps.at(-1);
    if (!step) { say("Nothing to undo"); return; }
    queue.takeBack(step.clientIds);
    setDeck((prev) => {
      if (!prev) return prev;
      const cards = step.requeuedAt !== undefined && prev.cards[step.requeuedAt]?.id === prev.cards[step.index]?.id
        ? prev.cards.filter((_, index) => index !== step.requeuedAt) : prev.cards;
      const entry = prev.tally[step.verb];
      const tally = entry ? { ...prev.tally, [step.verb]: { count: Math.max(0, entry.count - step.count), thumbs: entry.thumbs.slice(0, -step.count) } } : prev.tally;
      return { ...prev, cards, index: step.index, tally, steps: prev.steps.slice(0, -1) };
    });
    setOut(new Set());
    say(`Undone · ${VERB_LABEL[step.verb]}`);
  }, [deck.steps, queue, say, setDeck]);

  useEffect(() => {
    const onUndo = () => undo();
    window.addEventListener("lm-swipe-undo", onUndo);
    return () => window.removeEventListener("lm-swipe-undo", onUndo);
  }, [undo]);

  // A keyboard works too: arrows swipe, Z or Backspace undoes.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (sheet || zoom !== null || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA"].includes(target.tagName)) return;
      const map: Record<string, Gesture> = { ArrowRight: "right", ArrowLeft: "left", ArrowUp: "up", ArrowDown: "down" };
      if (map[event.key]) { event.preventDefault(); onGesture(map[event.key]); }
      else if (event.key === "z" || event.key === "Backspace") { event.preventDefault(); undo(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onGesture, sheet, undo, zoom]);

  const labels = useMemo<Record<Gesture, { text: string; color: string }>>(() => ({
    right: proposed?.action === "drop" ? { text: "Drop", color: SWIPE_COLORS.drop }
      : { text: proposed ? `Yes · ${proposed.name}` : "Which world?", color: SWIPE_COLORS.yes },
    left: { text: "Drop", color: SWIPE_COLORS.drop },
    up: { text: "Public", color: SWIPE_COLORS.public },
    down: { text: "Later", color: SWIPE_COLORS.later },
  }), [proposed]);

  const total = Math.max(deck.cards.length, deck.index);
  const zoomFrame = card && zoom !== null ? card.frames[zoom] : undefined;
  const holdFrame = card && sheet && (sheet.kind === "hold" || sheet.kind === "note") ? card.frames[sheet.frame] : undefined;

  return <div className="flex min-h-0 flex-1 flex-col" style={{ paddingTop: "env(safe-area-inset-top)" }}>
    <header className="flex h-11 shrink-0 items-center justify-between px-1">
      <button type="button" onClick={onHome} aria-label="Decks" className="grid h-10 w-10 place-items-center" style={{ color: "var(--lm-text-secondary)" }}><ChevronLeft size={20} /></button>
      <div className="flex min-w-0 items-center gap-2 text-[10px] font-bold uppercase tracking-[0.14em]" style={mono}>
        <span className="truncate">{deck.label}</span>
        <span style={{ color: "var(--lm-text-tertiary)" }}>· {Math.min(deck.index + 1, total)} / {total}{deck.exhausted ? "" : "+"}</span>
        {queue.pending > 0 && <span title={`${queue.pending} waiting for signal`} className="h-[6px] w-[6px] rounded-full" style={{ background: SWIPE_COLORS.grow }} />}
      </div>
      <button type="button" onClick={undo} aria-label="Undo" disabled={deck.steps.length === 0} className="grid h-10 w-10 place-items-center disabled:opacity-25" style={{ color: "var(--lm-text-secondary)" }}><Undo2 size={18} /></button>
    </header>
    <div className="mx-3 h-[2px] shrink-0" style={{ background: "var(--lm-border)" }}>
      <i className="block h-full" style={{ width: `${total ? Math.min(100, (deck.index / total) * 100) : 0}%`, background: "var(--lm-ink)", transition: "width 200ms" }} />
    </div>

    {!card
      ? <DoneScreen deck={deck} loadingMore={!deck.exhausted} onAgain={onAgain} onHome={onHome} />
      : <>
        <div className="mt-2.5 shrink-0">
          {card.kind === "look" && card.look && <div className="px-3 pb-2">
            <div className="truncate text-[15px] font-black uppercase leading-tight tracking-[-0.01em]" style={display}>{card.look.name}</div>
            <div className="mt-1 text-[8.5px] font-semibold uppercase tracking-[0.12em]" style={{ ...mono, color: "var(--lm-text-tertiary)" }}>
              {card.home.name} · {card.frames.length - out.size} of {card.look.count} frames · tap one to leave it out
            </div>
          </div>}
          <SwipeStage key={card.id + deck.index} card={card} labels={labels} out={out} fly={fly} maxHeight="min(60dvh, calc(100dvh - 360px))"
            onGesture={onGesture}
            onTap={(frame) => {
              if (card.kind === "look") {
                const id = card.frames[frame]?.assetId;
                if (!id) return;
                setOut((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
              } else setZoom(frame);
            }}
            onHold={(frame) => card.kind === "look" ? setZoom(frame) : setSheet({ kind: "hold", frame })} />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2">
          {card.why && <p className="px-3 pt-2.5 text-[10px] leading-[1.45]" style={{ ...mono, color: "var(--lm-text-secondary)" }}>
            <b style={{ color: SWIPE_COLORS.grow }}>Agents:</b> {card.why}
          </p>}
          {card.looksLike && <>
            <Micro className="block px-3 pb-1.5 pt-3" style={{ fontSize: 8.5 }}>Looks like · {card.looksLike.label}</Micro>
            <div className="flex gap-[3px] px-3">
              {card.looksLike.thumbs.map((url) => <img key={url} src={url} alt="" loading="lazy" decoding="async"
                className="h-10 min-w-0 flex-1 object-cover" style={{ borderRadius: 1 }} />)}
            </div>
          </>}
          <Micro className="block px-3 pb-1.5 pt-3" style={{ fontSize: 8.5 }}>Where it lives</Micro>
          <div className="grid grid-cols-2 gap-1.5 px-3">
            {card.rail.map((entry) => <RailChip key={entry.key} entry={entry} onClick={() => {
              if (entry.action === "drop") return throwCard("left", () => decide("drop"));
              throwCard("right", () => decide(entry.action === "grow" ? "grow" : "file", { key: entry.key, name: entry.name }));
            }} />)}
            <button type="button" onClick={() => setSheet({ kind: "world" })}
              className="h-[46px] text-[9.5px] font-bold uppercase tracking-[0.14em] active:scale-[0.97]"
              style={{ ...mono, borderRadius: 3, background: "var(--lm-surface-1)", color: "var(--lm-text-secondary)" }}>Other world…</button>
          </div>
        </div>

        <div className="grid shrink-0 grid-cols-4 gap-1.5 px-2.5 pt-2" style={{ paddingBottom: "max(14px, env(safe-area-inset-bottom))" }}>
          <BarButton icon={<ArrowLeft size={16} />} label="Drop" color={SWIPE_COLORS.drop} onClick={() => onGesture("left")} />
          <BarButton icon={<ArrowDown size={16} />} label="Later" color={SWIPE_COLORS.later} onClick={() => onGesture("down")} />
          <BarButton icon={<Sprout size={16} />} label="Grow" color={SWIPE_COLORS.grow} onClick={() => setSheet({ kind: "grow" })} />
          <BarButton icon={<ArrowUp size={16} />} label="Public" color={SWIPE_COLORS.public} onClick={() => onGesture("up")} disabled={!curator} />
        </div>
      </>}

    {sheet?.kind === "world" && <WorldSheet destinations={destinations} current={card?.home.key} onClose={() => setSheet(null)}
      onPick={(dest) => { setSheet(null); throwCard("right", () => decide("file", { key: dest.key, name: dest.name })); }} />}
    {sheet?.kind === "grow" && <GrowSheet destinations={destinations} onClose={() => setSheet(null)}
      proposed={card?.rail.find((entry) => entry.role === "proposed" && entry.kind === "seed")?.key}
      onPick={(dest) => { setSheet(null); throwCard("right", () => decide(dest.kind === "world" ? "file" : "grow", { key: dest.key, name: dest.name })); }}
      onNew={(name) => { setSheet(null); throwCard("right", () => decide("grow", { key: seedKeyOf(name), name, newName: name })); }} />}
    {sheet?.kind === "hold" && holdFrame && <HoldSheet assetId={holdFrame.assetId} thumb={holdFrame.small || holdFrame.src} isCurator={curator}
      onClose={() => setSheet(null)}
      onCharacter={() => { setSheet(null); decide("character"); }}
      onBest={() => { setSheet(null); throwCard("up", () => decide("best", publicTarget ? { key: publicTarget.key, name: publicTarget.name } : undefined)); }}
      onNote={() => setSheet({ kind: "note", frame: sheet.frame })} />}
    {sheet?.kind === "note" && holdFrame && <NoteSheet onClose={() => setSheet(null)}
      onSave={async (body) => { await addNote({ ownerUserId, assetId: holdFrame.assetId, body }); say("Note saved · an agent picks it up"); }} />}
    {zoomFrame && <ZoomViewer assetId={zoomFrame.assetId} kind={zoomFrame.kind} url={zoomFrame.video ?? zoomFrame.full} thumbUrl={zoomFrame.src}
      width={zoomFrame.w} height={zoomFrame.h} onClose={() => setZoom(null)} />}
  </div>;
}

function RailChip({ entry, onClick }: { entry: Rail; onClick: () => void }) {
  const proposed = entry.role === "proposed";
  const subColor = proposed ? SWIPE_COLORS.grow : entry.role === "now" ? SWIPE_COLORS.yes : "var(--lm-text-tertiary)";
  return <button type="button" onClick={onClick} className="flex h-[46px] min-w-0 items-center gap-2 pl-[5px] pr-2 text-left active:scale-[0.97]"
    style={{
      borderRadius: 3,
      background: proposed ? "rgba(255,140,66,.07)" : "var(--lm-surface-1)",
      border: proposed ? `1px dashed ${SWIPE_COLORS.grow}` : "1px solid transparent",
    }}>
    {entry.cover
      ? <img src={entry.cover} alt="" loading="lazy" decoding="async" className="h-9 w-9 shrink-0 object-cover" style={{ borderRadius: 2 }} />
      : <span className="grid h-9 w-9 shrink-0 place-items-center text-[14px] font-black" style={{ ...mono, borderRadius: 2, background: "var(--lm-surface-2)", color: entry.kind === "archive" ? SWIPE_COLORS.drop : "var(--lm-text-tertiary)" }}>
        {entry.kind === "archive" ? "←" : entry.name.slice(0, 1)}</span>}
    <span className="min-w-0">
      <span className="block truncate text-[10.5px] font-extrabold uppercase leading-[1.05]" style={display}>{entry.name}</span>
      <span className="mt-1 block truncate text-[7.5px] font-semibold uppercase tracking-[0.12em]" style={{ ...mono, color: subColor }}>
        {entry.sub}{proposed ? " → yes" : ""}
      </span>
    </span>
  </button>;
}

function BarButton({ icon, label, color, onClick, disabled }: { icon: ReactNode; label: string; color: string; onClick: () => void; disabled?: boolean }) {
  return <button type="button" onClick={onClick} disabled={disabled}
    className="flex h-[58px] flex-col items-center justify-center gap-1.5 active:scale-[0.96] disabled:opacity-30"
    style={{ borderRadius: 4, background: "var(--lm-surface-1)" }}>
    <span style={{ color }}>{icon}</span>
    <span className="text-[9px] font-extrabold uppercase tracking-[0.13em]" style={mono}>{label}</span>
  </button>;
}

const TALLY_ORDER: SwipeVerb[] = ["file", "grow", "public", "best", "drop", "later", "character"];

function DoneScreen({ deck, loadingMore, onAgain, onHome }: { deck: Deck; loadingMore: boolean; onAgain: () => void; onHome: () => void }) {
  const swipes = deck.steps.length;
  if (loadingMore) {
    return <div className="grid flex-1 place-items-center">
      <span className="inline-flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.14em]" style={{ ...mono, color: "var(--lm-text-tertiary)" }}>
        <Loader2 size={14} className="animate-spin" />Dealing more</span>
    </div>;
  }
  return <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pt-6" style={{ paddingBottom: "max(18px, env(safe-area-inset-bottom))" }}>
    <h2 className="px-1 text-[46px] font-black uppercase leading-[0.84] tracking-[-0.04em]" style={display}>All<br />done</h2>
    <p className="mt-3 px-1 text-[10px] font-semibold uppercase tracking-[0.13em]" style={{ ...mono, color: "var(--lm-text-tertiary)" }}>
      {deck.label} · {swipes} swipe{swipes === 1 ? "" : "s"}
    </p>
    <div className="mt-5 grid gap-1.5">
      {TALLY_ORDER.map((verb) => {
        const entry = deck.tally[verb];
        if (!entry?.count) return null;
        return <div key={verb} className="grid grid-cols-[84px_1fr_auto] items-center gap-2 p-1.5" style={{ borderRadius: 3, background: "var(--lm-surface-1)" }}>
          <span className="pl-1 text-[9px] font-extrabold uppercase tracking-[0.14em]" style={mono}>{VERB_LABEL[verb]}</span>
          <span className="flex gap-0.5 overflow-hidden">{entry.thumbs.slice(-5).map((url, index) =>
            <img key={`${url}-${index}`} src={url} alt="" className="h-5 w-[34px] shrink-0 object-cover" style={{ borderRadius: 1 }} />)}</span>
          <span className="pr-1 text-[15px] font-extrabold" style={mono}>{entry.count}</span>
        </div>;
      })}
    </div>
    <button type="button" onClick={onAgain} className="mt-5 h-[50px] text-[12px] font-black uppercase tracking-[0.16em] active:scale-[0.99]"
      style={{ ...mono, borderRadius: 4, background: "var(--lm-ink)", color: "var(--lm-paper)" }}>Deal another</button>
    <button type="button" onClick={onHome} className="mt-1.5 h-[46px] text-[11px] font-bold uppercase tracking-[0.16em]"
      style={{ ...mono, borderRadius: 4, border: "1px solid var(--lm-border-strong)", color: "var(--lm-text-secondary)" }}>Decks</button>
  </div>;
}
