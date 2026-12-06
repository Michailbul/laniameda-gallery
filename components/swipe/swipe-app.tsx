"use client";
/* eslint-disable @next/next/no-img-element */

import { Suspense, lazy, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import type { FunctionReturnType } from "convex/server";
import { useConvex, useConvexAuth, useMutation, useQuery } from "convex/react";
import { ArrowDown, ArrowLeft, Check, ChevronLeft, Loader2, Lock, Trophy, Undo2, WifiOff, X } from "lucide-react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { InboxGate, display, mono } from "@/components/inbox/inbox-ui";
import { ZoomViewer } from "@/components/inbox/zoom-viewer";
import { RUN_GOALS, SWIPE_DECK_SIZE, VERB_LABEL, pragueDay, seedKeyOf, type SwipeDeckMode, type SwipeVerb } from "@/lib/swipe";
import { Dealing, FLY_MS, GLASS, SWIPE_COLORS, SwipeStage, readJson, writeJson, type Say, type Sector, type Stamps, type SwipeCardData } from "./swipe-card";
import { GrowSheet, HoldSheet, NoteSheet, WorldSheet, type SwipeDestination } from "./swipe-sheets";
import { newClientId, useSwipeQueue, type DecideOp, type SwipeQueue } from "./use-swipe-queue";

// Battle, the Ladder, Pick one and the frame of the day load only when opened
// (React.lazy: no extra first-load chunk).
const BattleScreen = lazy(() => import("./swipe-battle").then((mod) => ({ default: mod.BattleScreen })));
const LadderScreen = lazy(() => import("./swipe-battle").then((mod) => ({ default: mod.LadderScreen })));
const GridScreen = lazy(() => import("./swipe-run").then((mod) => ({ default: mod.GridScreen })));
const RevealScreen = lazy(() => import("./swipe-run").then((mod) => ({ default: mod.RevealScreen })));

type Tally = Partial<Record<SwipeVerb, { count: number; thumbs: string[] }>>;
type Step = { index: number; clientIds: string[]; verb: SwipeVerb; count: number; requeuedAt?: number };
type Deck = {
  mode: SwipeDeckMode; world?: string; label: string;
  cards: SwipeCardData[]; index: number; tally: Tally; steps: Step[]; seen: string[];
  exhausted: boolean; startedAt: number;
  /** Stop one of the daily run: a fixed deck, then on to Pick one. */
  run?: boolean;
};
/** The daily run: which stop today is at (4 = finished). */
type Run = { day: string; stop: 1 | 2 | 3 | 4 };
type Toast = { key: number; text: string; undo?: boolean; tone: "ok" | "error" };
type Sheet = { kind: "world" } | { kind: "grow" } | { kind: "hold" } | { kind: "note" } | null;
type Screen = { kind: "home" } | { kind: "deck" } | { kind: "battle"; world?: string; label: string; goal?: number }
  | { kind: "ladder"; world?: string } | { kind: "grids" } | { kind: "reveal" };

const DECK_KEY = "lm-swipe-deck-v2";
const DESTS_KEY = "lm-swipe-dests-v1";
const RUN_KEY = "lm-swipe-run-v1";
const TOP_UP_AT = 6;

const startOfToday = () => { const day = new Date(); day.setHours(0, 0, 0, 0); return day.getTime(); };

export function SwipeApp() {
  return <InboxGate title="Swipe" prompt="Sign in to sort the gallery">{(ownerUserId) => <Sorter ownerUserId={ownerUserId} />}</InboxGate>;
}

function Sorter({ ownerUserId }: { ownerUserId: string }) {
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const [deck, setDeck] = useState<Deck | null>(() => readJson<Deck>(DECK_KEY));
  const [screen, setScreen] = useState<Screen>({ kind: "home" });
  const [loading, setLoading] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const topping = useRef(false);

  const say = useCallback<Say>((text, options = {}) => {
    clearTimeout(toastTimer.current);
    setToast({ key: Date.now(), text, undo: options.undo, tone: options.tone ?? "ok" });
    toastTimer.current = setTimeout(() => setToast(null), options.tone === "error" ? 6000 : 3200);
  }, []);
  const onRefused = useCallback((_clientId: string, message: string) => say(`Not saved: ${message}`, { tone: "error" }), [say]);
  const queue = useSwipeQueue(ownerUserId, onRefused);

  useEffect(() => { writeJson(DECK_KEY, deck); }, [deck]);

  const fetchCards = useCallback(async (mode: SwipeDeckMode, world: string | undefined, exclude: string[]) =>
    await convex.query(api.swipe.deck, {
      ownerUserId, mode, world, at: Math.random(), size: SWIPE_DECK_SIZE, now: Date.now(),
      exclude: exclude.slice(-240) as Id<"assets">[],
    }), [convex, ownerUserId]);

  /** Deals a deck and opens it; returns how many cards came (-1 with no signal). */
  const startDeck = useCallback(async (mode: SwipeDeckMode, label: string, world?: string, run?: boolean) => {
    setLoading(label);
    try {
      const cards = await fetchCards(mode, world, []);
      if (run && cards.length === 0) return 0;
      setDeck({
        mode, world, label, cards, index: 0, tally: {}, steps: [], run,
        // A run's deck is today's portion: it does not top itself up.
        exhausted: run || cards.length < SWIPE_DECK_SIZE / 2,
        seen: cards.map((card) => card.id), startedAt: Date.now(),
      });
      setScreen({ kind: "deck" });
      return cards.length;
    } catch {
      say("No signal. The deck comes when the train surfaces.", { tone: "error" });
      return -1;
    } finally {
      setLoading(null);
    }
  }, [fetchCards, say]);

  /* The daily run: new saves, Pick one, ten battles, the frame of the day. */
  const [day, setDay] = useState(() => pragueDay(Date.now()));
  const [since, setSince] = useState(startOfToday);
  const [run, setRun] = useState<Run | null>(() => readJson<Run>(RUN_KEY));
  const today = run && run.day === day ? run : null;
  useEffect(() => { writeJson(RUN_KEY, run); }, [run]);
  // Past midnight the run starts over.
  useEffect(() => {
    const tick = setInterval(() => { const now = pragueDay(Date.now()); if (now !== day) { setDay(now); setSince(startOfToday()); } }, 60_000);
    return () => clearInterval(tick);
  }, [day]);
  const startDayMutation = useMutation(api.swipeRun.startDay);

  const goStop = useCallback(async (stop: Run["stop"]) => {
    setRun({ day, stop });
    if (stop === 1) {
      if ((await startDeck("inbox", "New saves", undefined, true)) === 0) await goStop(2);
      return;
    }
    if (stop === 2) { setScreen({ kind: "grids" }); return; }
    if (stop === 3) { setScreen({ kind: "battle", label: "Battle", goal: RUN_GOALS.battles }); return; }
    setScreen({ kind: "reveal" });
  }, [day, startDeck]);

  const startRun = useCallback(() => {
    startDayMutation({ ownerUserId, day }).catch(() => { /* the frame is chosen when the run is finished */ });
    const stop = today?.stop ?? 1;
    const left = deck ? deck.cards.length - deck.index : 0;
    if (stop === 1 && deck?.run && left > 0 && deck.startedAt >= since) { setScreen({ kind: "deck" }); return; }
    void goStop(stop);
  }, [day, deck, goStop, ownerUserId, since, startDayMutation, today?.stop]);
  // A run deck dealt to its end: stop one is done (Next opens Pick one).
  const finishInbox = useCallback(() => setRun((prev) => (prev && prev.day === day && prev.stop === 1 ? { day, stop: 2 } : prev)), [day]);

  // More cards before the deck runs out, never the ones already dealt.
  useEffect(() => {
    if (!deck || deck.exhausted || topping.current || !isAuthenticated) return;
    if (deck.cards.length - deck.index > TOP_UP_AT) return;
    topping.current = true;
    const { mode, world, seen, startedAt } = deck;
    fetchCards(mode, world, seen.filter((id) => !id.startsWith("look:")))
      .then((more) => setDeck((prev) => {
        if (!prev || prev.startedAt !== startedAt) return prev;
        const known = new Set(prev.seen);
        const fresh = more.filter((card) => !known.has(card.id));
        return { ...prev, cards: [...prev.cards, ...fresh], exhausted: fresh.length === 0, seen: [...prev.seen, ...fresh.map((card) => card.id)] };
      }))
      .catch(() => { /* no signal: try again on the next card */ })
      .finally(() => { topping.current = false; });
  }, [deck, fetchCards, isAuthenticated]);

  const home = useCallback(() => setScreen({ kind: "home" }), []);

  return <main className="relative mx-auto flex h-dvh w-full max-w-[560px] flex-col overflow-hidden"
    style={{ background: "#0a0908", color: "#fff", overscrollBehavior: "none" }}>
    {screen.kind === "deck" && deck
      ? <DeckScreen ownerUserId={ownerUserId} deck={deck} setDeck={setDeck} queue={queue} say={say}
          onHome={home} onAgain={() => void startDeck(deck.mode, deck.label, deck.world, deck.run).then((count) => { if (count === 0) say("No more new saves · on to Pick one"); })}
          onFinished={deck.run ? finishInbox : undefined} onNext={deck.run ? () => void goStop(2) : undefined} />
      : screen.kind === "grids"
        ? <Suspense fallback={<Dealing />}><GridScreen ownerUserId={ownerUserId} queue={queue} say={say} goal={RUN_GOALS.grids}
            onHome={home} onDone={() => void goStop(3)} /></Suspense>
      : screen.kind === "reveal"
        ? <Suspense fallback={<Dealing />}><RevealScreen ownerUserId={ownerUserId} day={day} since={since} say={say} onHome={home} /></Suspense>
      : screen.kind === "battle"
        ? <Suspense fallback={<Dealing />}><BattleScreen key={screen.goal ? "run" : screen.world ?? "all"} ownerUserId={ownerUserId} world={screen.world} label={screen.label} queue={queue} say={say}
            goal={screen.goal} onDone={screen.goal ? () => void goStop(4) : undefined}
            onHome={home} onLadder={() => setScreen({ kind: "ladder", world: screen.world })} /></Suspense>
        : screen.kind === "ladder"
          ? <Suspense fallback={<Dealing />}><LadderScreen ownerUserId={ownerUserId} world={screen.world} onHome={home}
              onWorld={(world) => setScreen({ kind: "ladder", world })}
              onBattle={() => setScreen({ kind: "battle", world: screen.world, label: "Battle" })}
              onBottom={(world, label) => void startDeck("bottom", label, world)} loading={loading} /></Suspense>
          : <HomeScreen ownerUserId={ownerUserId} deck={deck} loading={loading} pending={queue.pending} online={queue.online}
              day={day} since={since} stop={today?.stop ?? 1} onRun={startRun} onReveal={() => setScreen({ kind: "reveal" })}
              onStart={(mode, label, world) => void startDeck(mode, label, world)} onResume={() => setScreen({ kind: "deck" })}
              onBattle={(world, label) => setScreen({ kind: "battle", world, label })} onLadder={() => setScreen({ kind: "ladder" })} />}
    {toast && <div key={toast.key} role="status" className="pointer-events-none absolute inset-x-3 z-40 flex justify-center"
      style={{ top: "calc(58px + env(safe-area-inset-top))" }}>
      <div className="pointer-events-auto flex max-w-full items-center gap-3 rounded-full py-2 pl-4 pr-2 text-[10.5px] font-bold uppercase tracking-[0.1em] shadow-2xl"
        style={{ ...mono, ...GLASS, ...(toast.tone === "error" ? { background: SWIPE_COLORS.drop, color: "#1a0b0b" } : {}) }}>
        <span className="truncate">{toast.text}</span>
        {toast.undo && <button type="button" className="shrink-0 rounded-full px-3 py-1.5" style={{ background: "rgba(255,255,255,.9)", color: "#0a0908" }}
          onClick={() => window.dispatchEvent(new Event("lm-swipe-undo"))}>Undo</button>}
      </div>
    </div>}
  </main>;
}

/* ── Home ────────────────────────────────────────────────────────────────── */

function HomeScreen({ ownerUserId, deck, loading, pending, online, day, since, stop, onRun, onReveal, onStart, onResume, onBattle, onLadder }: {
  ownerUserId: string; deck: Deck | null; loading: string | null; pending: number; online: boolean;
  day: string; since: number; stop: Run["stop"]; onRun: () => void; onReveal: () => void;
  onStart: (mode: SwipeDeckMode, label: string, world?: string) => void; onResume: () => void;
  onBattle: (world: string | undefined, label: string) => void; onLadder: () => void;
}) {
  const { isAuthenticated } = useConvexAuth();
  const [now] = useState(() => Math.floor(Date.now() / 3_600_000) * 3_600_000);
  const overview = useQuery(api.swipe.overview, isAuthenticated ? { ownerUserId, since, now } : "skip");
  const today = useQuery(api.swipeRun.today, isAuthenticated ? { ownerUserId, day, since } : "skip");
  // New saves into the inbox (and their grids) on every visit.
  const refresh = useMutation(api.swipeRun.refresh);
  useEffect(() => { if (isAuthenticated) refresh({ ownerUserId }).catch(() => { /* next visit */ }); }, [isAuthenticated, ownerUserId, refresh]);
  const left = deck && !deck.run ? Math.max(0, deck.cards.length - deck.index) : 0;
  const ambient = overview?.covers.battle[0] ?? overview?.covers.shuffle[0];
  const battle = overview?.covers.battle ?? [];

  return <div data-theme="dark" className="relative min-h-0 flex-1 overflow-hidden">
    {ambient && <img src={ambient} alt="" aria-hidden className="pointer-events-none absolute inset-0 h-full w-full object-cover"
      style={{ filter: "blur(40px) saturate(140%) brightness(.38)", transform: "scale(1.2)" }} />}
    <div className="relative h-full overflow-y-auto pb-10" style={{ paddingTop: "env(safe-area-inset-top)" }}>
      <header className="flex h-12 items-center justify-between px-3 pt-1">
        <Link href="/" className="inline-flex h-8 items-center gap-1 rounded-full pl-2 pr-3.5 text-[9.5px] font-bold uppercase tracking-[0.14em]" style={{ ...mono, ...GLASS }}>
          <ChevronLeft size={14} aria-hidden />Gallery
        </Link>
        <span className="inline-flex h-8 items-center gap-2 rounded-full px-3.5 text-[9.5px] font-bold uppercase tracking-[0.12em]" style={{ ...mono, ...GLASS }}
          title={pending ? "They go by themselves when there is signal." : undefined}>
          {!online ? <WifiOff size={12} aria-hidden style={{ color: SWIPE_COLORS.grow }} />
            : <span className="h-[7px] w-[7px] rounded-full" style={{ background: pending ? SWIPE_COLORS.grow : SWIPE_COLORS.yes }} />}
          {pending ? `${pending} waiting` : !online ? "No signal" : "All saved"}
        </span>
      </header>

      <div className="px-4 pt-3">
        <h1 className="text-[48px] font-black uppercase leading-[0.84] tracking-[-0.045em]" style={display}>Swipe</h1>
        <p className="mt-3 text-[10px] font-semibold uppercase tracking-[0.13em] opacity-70" style={mono}>
          {overview ? <>{overview.open.toLocaleString("en")} to sort · <b className="opacity-100">{overview.today}</b> swiped · <b className="opacity-100">{overview.battles}</b> battles today</> : "Counting frames…"}
        </p>
      </div>

      <TodayCard today={today} stop={today?.run?.completed ? 4 : stop} battleThumbs={overview?.covers.battle ?? []}
        busy={loading === "New saves"} onRun={onRun} onReveal={onReveal} />

      {deck && left > 0 && <button type="button" onClick={onResume}
        className="mx-3 mt-4 flex h-14 w-[calc(100%-24px)] items-center justify-between rounded-full pl-6 pr-5 text-left active:scale-[0.99]"
        style={{ background: "#fff", color: "#0a0908", boxShadow: "0 10px 30px rgba(0,0,0,.4)" }}>
        <span>
          <span className="block text-[14px] font-black uppercase leading-none" style={display}>Carry on</span>
          <span className="mt-1 block text-[9px] font-bold uppercase tracking-[0.14em] opacity-60" style={mono}>{deck.label} · {left} left</span>
        </span>
        <ArrowLeft size={18} className="rotate-180" aria-hidden />
      </button>}

      {/* Battle: two frames, tap the better one. */}
      <button type="button" onClick={() => onBattle(undefined, "All worlds")}
        className="relative mx-3 mt-4 block w-[calc(100%-24px)] overflow-hidden text-left active:scale-[0.99]"
        style={{ borderRadius: 22, aspectRatio: "16 / 10", background: "rgba(255,255,255,.06)", boxShadow: "0 10px 28px rgba(0,0,0,.35)" }}>
        <span className="absolute inset-0 grid grid-rows-2 gap-[3px]">
          {battle.slice(0, 2).map((url) => <img key={url} src={url} alt="" decoding="async" className="h-full w-full object-cover" />)}
        </span>
        <span className="absolute left-1/2 top-1/2 grid h-10 w-10 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full text-[12px] font-black"
          style={{ ...display, background: "#FFF4EA", color: "#191919", boxShadow: "0 6px 20px rgba(0,0,0,.45)" }}>VS</span>
        <span className="absolute inset-x-0 bottom-0 h-1/2" style={{ background: "linear-gradient(transparent, rgba(0,0,0,.8))" }} />
        <span className="absolute inset-x-3 bottom-3">
          <span className="block text-[24px] font-black uppercase leading-none tracking-[-0.02em]" style={display}>Battle</span>
          <span className="mt-1.5 block text-[8.5px] font-bold uppercase tracking-[0.13em] opacity-75" style={mono}>Tap the better one · the winner stays</span>
        </span>
      </button>
      {overview && overview.worlds.length > 0 && <div className="mt-2 flex gap-1.5 overflow-x-auto px-3 pb-1" style={{ scrollbarWidth: "none" }}>
        {overview.worlds.map((world) => <button key={world.key} type="button" onClick={() => onBattle(world.key, world.name)}
          className="flex h-10 shrink-0 items-center gap-2 rounded-full py-1 pl-1 pr-3.5 active:scale-[0.97]" style={GLASS}>
          {world.cover ? <img src={world.cover} alt="" loading="lazy" className="h-8 w-8 rounded-full object-cover" /> : <span className="h-8 w-8 rounded-full" style={{ background: "rgba(255,255,255,.1)" }} />}
          <span className="text-[10px] font-extrabold uppercase tracking-[0.06em]" style={display}>{world.name}</span>
        </button>)}
      </div>}

      <button type="button" onClick={onLadder}
        className="mx-3 mt-3 flex h-[72px] w-[calc(100%-24px)] items-center gap-3 overflow-hidden rounded-[22px] p-2 pr-4 text-left active:scale-[0.99]" style={GLASS}>
        <span className="flex h-full shrink-0 gap-[3px] overflow-hidden rounded-[15px]">
          {(overview?.covers.ladder.length ? overview.covers.ladder : [undefined]).map((url, index) => url
            ? <img key={url} src={url} alt="" loading="lazy" className="h-full w-12 object-cover" />
            : <span key={index} className="grid h-full w-14 place-items-center" style={{ background: "rgba(255,255,255,.08)" }}><Trophy size={18} style={{ color: "#E8A838" }} /></span>)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[18px] font-black uppercase leading-none tracking-[-0.02em]" style={display}>Ladder</span>
          <span className="mt-1.5 block text-[8.5px] font-bold uppercase tracking-[0.13em] opacity-70" style={mono}>Best and worst by score</span>
        </span>
        <ArrowLeft size={16} className="shrink-0 rotate-180 opacity-70" aria-hidden />
      </button>

      <div className="mt-7 px-4 text-[9.5px] font-bold uppercase tracking-[0.16em] opacity-60" style={mono}>Keep or drop</div>
      <div className="mt-2.5 grid grid-cols-2 gap-2 px-3">
        <DeckTile wide label="Shuffle" sub={overview ? `Everything, at random · ${overview.open.toLocaleString("en")}` : "Everything, at random"}
          covers={overview?.covers.shuffle} busy={loading === "Shuffle"} onClick={() => onStart("shuffle", "Shuffle")} />
        <DeckTile label="Clean up" sub={overview ? `Strays · ${overview.cleanup.toLocaleString("en")}` : "Strays"}
          covers={overview?.covers.cleanup} busy={loading === "Clean up"} onClick={() => onStart("cleanup", "Clean up")} />
        <DeckTile label="New" sub={overview ? `Last two weeks · ${overview.newCount >= 1000 ? "1,000+" : overview.newCount}` : "Last two weeks"}
          covers={overview?.covers.new} busy={loading === "New"} onClick={() => onStart("new", "New")} />
      </div>

      <div className="mt-7 px-4 text-[9.5px] font-bold uppercase tracking-[0.16em] opacity-60" style={mono}>Grow or not</div>
      <div className="mt-2.5 grid grid-cols-2 gap-2 px-3">
        <DeckTile wide label="World seeds" sub={overview ? `Looks that could be worlds · ${overview.seeds}` : "Looks that could be worlds"}
          covers={overview?.covers.seeds} busy={loading === "World seeds"} onClick={() => onStart("seeds", "World seeds")} />
      </div>

      {overview && overview.worlds.length > 0 && <>
        <div className="mt-7 px-4 text-[9.5px] font-bold uppercase tracking-[0.16em] opacity-60" style={mono}>One world · keep or drop</div>
        <div className="mt-2.5 grid grid-cols-2 gap-2 px-3">
          {overview.worlds.map((world) => <button key={world.key} type="button" onClick={() => onStart("world", world.name, world.key)}
            className="relative overflow-hidden text-left active:scale-[0.98]" style={{ borderRadius: 18, aspectRatio: "4 / 3", background: "rgba(255,255,255,.06)" }}>
            {world.cover && <img src={world.cover} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover" />}
            <span className="absolute inset-x-0 bottom-0 h-3/5" style={{ background: "linear-gradient(transparent, rgba(0,0,0,.78))" }} />
            <span className="absolute inset-x-2.5 bottom-2.5">
              <span className="block truncate text-[13px] font-black uppercase leading-none tracking-[-0.01em]" style={display}>{world.name}</span>
              <span className="mt-1 block text-[8.5px] font-bold uppercase tracking-[0.13em] opacity-70" style={mono}>{world.open.toLocaleString("en")} to sort</span>
            </span>
            {loading === world.name && <span className="absolute inset-0 grid place-items-center" style={{ background: "rgba(10,9,8,.5)" }}><Loader2 size={16} className="animate-spin" /></span>}
          </button>)}
        </div>
      </>}

      <div className="mt-7 px-4 text-[9px] font-semibold uppercase leading-relaxed tracking-[0.12em] opacity-45" style={mono}>
        → yes · ← no · ↓ later · tap = big · hold = more
      </div>
    </div>
  </div>;
}

type Today = FunctionReturnType<typeof api.swipeRun.today>;

const dayName = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/**
 * Today's run at the top of Swipe: three stops with their pictures and
 * counts, the streak, and the frame of the day, blurred until the run is done.
 */
function TodayCard({ today, stop, battleThumbs, busy, onRun, onReveal }: {
  today: Today | undefined; stop: Run["stop"]; battleThumbs: string[]; busy: boolean; onRun: () => void; onReveal: () => void;
}) {
  const done = stop >= 4;
  const inbox = today?.inbox;
  const grids = today?.grids;
  const stops = [
    {
      label: "New saves", value: inbox ? Math.min(inbox.count, RUN_GOALS.inbox) : undefined, thumbs: inbox?.thumbs ?? [],
      sub: !inbox ? "" : inbox.count > RUN_GOALS.inbox || inbox.more ? `of ${inbox.count}${inbox.more ? "+" : ""}` : inbox.count ? "keep or drop" : "all clear",
    },
    {
      label: "Pick one", value: grids ? Math.min(grids.count, RUN_GOALS.grids) : undefined, thumbs: grids?.thumbs ?? [],
      sub: !grids ? "" : grids.count > RUN_GOALS.grids ? `of ${grids.count.toLocaleString("en")} grids` : grids.count ? "grids" : "all clear",
    },
    { label: "Battle", value: RUN_GOALS.battles as number, thumbs: battleThumbs.slice(0, 2), sub: "the winner stays" },
  ];
  const frame = today?.run?.frame;
  const streak = today?.streak ?? 0;

  return <section className="mx-3 mt-4 rounded-[24px] p-2.5" style={{ background: "rgba(10,9,8,.55)", border: "1px solid rgba(255,255,255,.12)", boxShadow: "0 14px 36px rgba(0,0,0,.4)" }}>
    <div className="flex items-end justify-between gap-2 px-1 pt-0.5">
      <div className="min-w-0">
        <div className="text-[24px] font-black uppercase leading-none tracking-[-0.03em]" style={display}>Today</div>
        <div className="mt-1 text-[8.5px] font-bold uppercase tracking-[0.14em] opacity-60" style={mono}>{dayName(today?.day ?? "")} · your daily run</div>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <span className="flex gap-1" aria-hidden>{(today?.week ?? Array.from({ length: 7 }, (_, index) => ({ day: String(index), done: false }))).map((entry) =>
          <span key={entry.day} className="h-[7px] w-[7px] rounded-full" style={{ background: entry.done ? "#E8A838" : "rgba(255,255,255,.18)" }} />)}</span>
        <span className="text-[8.5px] font-bold uppercase tracking-[0.14em]" style={{ ...mono, color: streak ? "#E8A838" : "rgba(255,255,255,.55)" }}>
          {streak ? `${streak} day${streak === 1 ? "" : "s"} in a row` : "Start a streak"}</span>
      </div>
    </div>

    <div className="mt-2.5 grid grid-cols-3 gap-1.5">
      {stops.map((entry, index) => {
        const passed = stop > index + 1;
        const current = !done && stop === index + 1;
        const tiles = entry.thumbs.slice(0, entry.thumbs.length >= 4 ? 4 : Math.min(2, entry.thumbs.length));
        return <div key={entry.label} className="relative overflow-hidden" style={{
          borderRadius: 16, aspectRatio: "3 / 4", background: "rgba(255,255,255,.06)",
          boxShadow: current ? "0 0 0 1.5px rgba(255,255,255,.9)" : undefined,
        }}>
          <span className={`absolute inset-0 grid gap-px ${tiles.length >= 4 ? "grid-cols-2 grid-rows-2" : tiles.length === 2 ? "grid-rows-2" : ""}`}>
            {tiles.map((url) => <img key={url} src={url} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />)}
          </span>
          <span className="absolute inset-0" style={{ background: passed ? "rgba(10,9,8,.62)" : "linear-gradient(transparent 30%, rgba(0,0,0,.82))" }} />
          <span className="absolute left-2 top-2 grid h-5 w-5 place-items-center rounded-full text-[10px] font-black"
            style={{ ...display, ...(passed ? { background: SWIPE_COLORS.yes, color: "#0a0908" } : { background: "rgba(10,8,5,.7)", color: "#fff" }) }}>
            {passed ? <Check size={12} strokeWidth={3} /> : index + 1}
          </span>
          <span className="absolute inset-x-2 bottom-2">
            <span className="block text-[24px] font-black leading-none tracking-[-0.03em]" style={display}>{entry.value ?? "·"}</span>
            <span className="mt-1 block truncate text-[10px] font-black uppercase leading-none tracking-[-0.01em]" style={display}>{entry.label}</span>
            <span className="mt-1 block truncate text-[7.5px] font-bold uppercase tracking-[0.12em] opacity-65" style={mono}>{entry.sub}</span>
          </span>
        </div>;
      })}
    </div>

    {done
      ? <button type="button" onClick={onReveal} className="relative mt-1.5 block w-full overflow-hidden text-left active:scale-[0.99]"
        style={{ borderRadius: 16, aspectRatio: frame ? `${Math.max(1.4, frame.w / Math.max(1, frame.h))}` : "2 / 1", background: "rgba(255,255,255,.06)" }}>
        {frame && <img src={frame.small || frame.src} alt="" decoding="async" className="absolute inset-0 h-full w-full object-cover" />}
        <span className="absolute inset-x-0 bottom-0 h-1/2" style={{ background: "linear-gradient(transparent, rgba(0,0,0,.8))" }} />
        <span className="absolute inset-x-3 bottom-2.5 flex items-end justify-between gap-2">
          <span>
            <span className="block text-[16px] font-black uppercase leading-none" style={display}>Frame of the day</span>
            {today?.run?.reason && <span className="mt-1 block truncate text-[8.5px] font-bold uppercase tracking-[0.12em] opacity-75" style={mono}>{today.run.reason}</span>}
          </span>
          <ArrowLeft size={16} className="shrink-0 rotate-180" aria-hidden />
        </span>
      </button>
      : <>
        <div className="relative mt-1.5 flex h-14 items-center gap-3 overflow-hidden px-3" style={{ borderRadius: 16, background: "rgba(255,255,255,.06)" }}>
          {frame && <img src={frame.small || frame.src} alt="" aria-hidden decoding="async" className="absolute inset-0 h-full w-full object-cover"
            style={{ filter: "blur(16px) saturate(140%) brightness(.55)", transform: "scale(1.4)" }} />}
          <Lock size={15} className="relative shrink-0 opacity-85" aria-hidden />
          <span className="relative min-w-0">
            <span className="block text-[12px] font-black uppercase leading-none" style={display}>Frame of the day</span>
            <span className="mt-1 block text-[8px] font-bold uppercase tracking-[0.13em] opacity-70" style={mono}>Finish the run to see it</span>
          </span>
        </div>
        <button type="button" onClick={onRun} disabled={busy}
          className="mt-1.5 flex h-[52px] w-full items-center justify-between rounded-full pl-6 pr-5 text-left active:scale-[0.99]"
          style={{ background: "#fff", color: "#0a0908" }}>
          <span className="text-[13px] font-black uppercase leading-none" style={display}>
            {stop === 1 ? "Start today's run" : `Carry on · ${stops[stop - 1].label}`}</span>
          {busy ? <Loader2 size={17} className="animate-spin" /> : <ArrowLeft size={18} className="rotate-180" aria-hidden />}
        </button>
      </>}
  </section>;
}

function DeckTile({ label, sub, covers, wide, busy, onClick }: {
  label: string; sub: string; covers?: string[]; wide?: boolean; busy?: boolean; onClick: () => void;
}) {
  const count = wide ? 4 : 2;
  const tiles = (covers ?? []).slice(0, count);
  return <button type="button" onClick={onClick} disabled={busy}
    className={`relative overflow-hidden text-left active:scale-[0.98] ${wide ? "col-span-2" : ""}`}
    style={{ borderRadius: 22, aspectRatio: wide ? "2 / 1" : "1 / 1.15", background: "rgba(255,255,255,.06)", boxShadow: "0 10px 28px rgba(0,0,0,.35)" }}>
    <span className="absolute inset-0 grid gap-px" style={{ gridTemplateColumns: `repeat(${Math.max(1, tiles.length)}, 1fr)` }}>
      {tiles.map((url) => <img key={url} src={url} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />)}
    </span>
    <span className="absolute inset-x-0 bottom-0 h-1/2" style={{ background: "linear-gradient(transparent, rgba(0,0,0,.8))" }} />
    <span className="absolute inset-x-3 bottom-3">
      <span className="block text-[20px] font-black uppercase leading-none tracking-[-0.02em]" style={display}>{label}</span>
      <span className="mt-1.5 block text-[8.5px] font-bold uppercase leading-snug tracking-[0.13em] opacity-75" style={mono}>{sub}</span>
    </span>
    {busy && <span className="absolute inset-0 grid place-items-center" style={{ background: "rgba(10,9,8,.5)" }}><Loader2 size={18} className="animate-spin" /></span>}
  </button>;
}

/* ── The deck: one question, left no, right yes ──────────────────────────── */

const STAMPS: Record<SwipeCardData["ask"]["yes"], Stamps> = {
  keep: { right: "Keep", left: "Drop", down: "Later" },
  grow: { right: "Grow", left: "No", down: "Later" },
  file: { right: "Move", left: "No", down: "Later" },
};

function DeckScreen({ ownerUserId, deck, setDeck, queue, say, onHome, onAgain, onFinished, onNext }: {
  ownerUserId: string; deck: Deck; setDeck: React.Dispatch<React.SetStateAction<Deck | null>>; queue: SwipeQueue;
  say: Say; onHome: () => void; onAgain: () => void;
  /** The daily run: the deck dealt to its end, and the way on to Pick one. */
  onFinished?: () => void; onNext?: () => void;
}) {
  const { isAuthenticated } = useConvexAuth();
  const live = useQuery(api.swipe.destinations, isAuthenticated ? { ownerUserId } : "skip");
  const access = useQuery(api.swipe.access, isAuthenticated ? { ownerUserId } : "skip");
  const [cached] = useState(() => readJson<SwipeDestination[]>(DESTS_KEY) ?? []);
  const destinations = live ?? cached;
  useEffect(() => { if (live) writeJson(DESTS_KEY, live); }, [live]);
  const addNote = useMutation(api.assetComments.addAssetComment);

  const [fly, setFly] = useState<Sector | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [zoom, setZoom] = useState(false);
  const card = deck.cards[deck.index] as SwipeCardData | undefined;
  const nextCard = deck.cards[deck.index + 1] as SwipeCardData | undefined;
  const curator = access?.curator ?? true;

  // The next three cards load while this one is judged.
  useEffect(() => {
    for (const next of deck.cards.slice(deck.index + 1, deck.index + 4)) {
      for (const url of [next.frame.src, ...(next.ask.strip?.thumbs ?? [])]) {
        if (url) { const image = new Image(); image.decoding = "async"; image.src = url; }
      }
    }
  }, [deck.cards, deck.index]);

  const decide = useCallback((verb: SwipeVerb, target?: { key?: string; name?: string; newName?: string }) => {
    if (!card) return;
    const at = Date.now();
    // "Later" changes nothing in the gallery: the card just comes back.
    const ops: DecideOp[] = verb === "later" ? [] : card.members.map((assetId) => ({
      kind: "decide", clientId: newClientId(), assetId, verb, target: target?.key, targetName: target?.newName, at,
    }));
    if (ops.length) queue.enqueue(ops);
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
      const count = verb === "later" ? 1 : ops.length;
      return {
        ...prev, cards, index: advance ? prev.index + 1 : prev.index,
        tally: { ...prev.tally, [verb]: { count: entry.count + count, thumbs: [...entry.thumbs, card.frame.small || card.frame.src].slice(-6) } },
        steps: [...prev.steps, { index: prev.index, clientIds: ops.map((op) => op.clientId), verb, count, requeuedAt }].slice(-80),
      };
    });
    const where = verb === "grow" || verb === "file" ? target?.name : undefined;
    say(`${VERB_LABEL[verb]}${where ? ` · ${where}` : ""}${ops.length > 1 ? ` · ${ops.length} frames` : ""}`, { undo: verb !== "later" });
  }, [card, queue, say, setDeck]);

  const throwCard = useCallback((sector: Sector, then: () => void) => {
    setFly(sector);
    navigator.vibrate?.(8);
    setTimeout(() => { then(); setFly(null); }, FLY_MS);
  }, []);

  const onThrow = useCallback((sector: Sector) => {
    if (!card || fly) return;
    const { ask } = card;
    if (sector === "down") return throwCard("down", () => decide("later"));
    if (sector === "left") {
      // No to "Keep it?" drops it; no to "New world?" leaves it where it is.
      return throwCard("left", () => (ask.yes === "keep" ? decide("drop") : decide("keep", { key: card.home.key })));
    }
    if (ask.yes === "keep") return throwCard("right", () => decide("keep", { key: ask.target }));
    return throwCard("right", () => decide(ask.yes, { key: ask.target, name: ask.name, newName: ask.yes === "grow" && ask.target?.startsWith("seed:") ? ask.name : undefined }));
  }, [card, decide, fly, throwCard]);

  const undo = useCallback(() => {
    const step = deck.steps.at(-1);
    if (!step) { say("Nothing to undo"); return; }
    if (step.clientIds.length) queue.takeBack(step.clientIds);
    setDeck((prev) => {
      if (!prev) return prev;
      const cards = step.requeuedAt !== undefined && prev.cards[step.requeuedAt]?.id === prev.cards[step.index]?.id
        ? prev.cards.filter((_, index) => index !== step.requeuedAt) : prev.cards;
      const entry = prev.tally[step.verb];
      const tally = entry ? { ...prev.tally, [step.verb]: { count: Math.max(0, entry.count - step.count), thumbs: entry.thumbs.slice(0, -1) } } : prev.tally;
      return { ...prev, cards, index: step.index, tally, steps: prev.steps.slice(0, -1) };
    });
    say(`Undone · ${VERB_LABEL[step.verb]}`);
  }, [deck.steps, queue, say, setDeck]);

  useEffect(() => {
    const onUndo = () => undo();
    window.addEventListener("lm-swipe-undo", onUndo);
    return () => window.removeEventListener("lm-swipe-undo", onUndo);
  }, [undo]);

  // A keyboard works too: arrows throw, Z or Backspace undoes.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (sheet || zoom || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA"].includes(target.tagName)) return;
      const map: Record<string, Sector> = { ArrowRight: "right", ArrowLeft: "left", ArrowDown: "down" };
      if (map[event.key]) { event.preventDefault(); onThrow(map[event.key]); }
      else if (event.key === "z" || event.key === "Backspace") { event.preventDefault(); undo(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onThrow, sheet, undo, zoom]);

  const total = Math.max(deck.cards.length, deck.index);
  const ambient = card?.frame.small || card?.frame.src;
  const ask = card?.ask;
  const stamps = ask ? STAMPS[ask.yes] : STAMPS.keep;
  const single = (card?.members.length ?? 0) <= 1;

  return <div data-theme="dark" className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
    {ambient && <img key={ambient} src={ambient} alt="" aria-hidden className="pointer-events-none absolute inset-0 h-full w-full object-cover"
      style={{ filter: "blur(36px) saturate(150%) brightness(.45)", transform: "scale(1.3)", animation: "lmSwipeFade 260ms ease-out" }} />}
    <style>{"@keyframes lmSwipeFade{from{opacity:0}to{opacity:1}}"}</style>

    <div className="relative z-10 flex min-h-0 flex-1 flex-col" style={{ paddingTop: "max(10px, env(safe-area-inset-top))" }}>
      <header className="flex h-11 shrink-0 items-center justify-between gap-2 px-3">
        <button type="button" onClick={onHome} aria-label="Decks" className="inline-flex h-8 min-w-0 items-center gap-1.5 rounded-full pl-2 pr-3.5 text-[9.5px] font-bold uppercase tracking-[0.14em]" style={{ ...mono, ...GLASS }}>
          <ChevronLeft size={14} aria-hidden className="shrink-0" />
          <span className="truncate">{deck.label}</span>
          <span className="shrink-0 opacity-60">{Math.min(deck.index + 1, total)} / {total}{deck.exhausted ? "" : "+"}</span>
          {queue.pending > 0 && <span title={`${queue.pending} waiting for signal`} className="h-[6px] w-[6px] shrink-0 rounded-full" style={{ background: SWIPE_COLORS.grow }} />}
        </button>
        <button type="button" onClick={undo} aria-label="Undo" disabled={deck.steps.length === 0}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-full disabled:opacity-30" style={GLASS}><Undo2 size={15} /></button>
      </header>

      {!card || !ask
        ? <DoneScreen deck={deck} loadingMore={!deck.exhausted} onAgain={onAgain} onHome={onHome} onFinished={onFinished} onNext={onNext} />
        : <>
          <SwipeStage key={card.id + deck.index} card={card} next={nextCard} stamps={stamps} fly={fly}
            onThrow={onThrow} onTap={() => setZoom(true)} onHold={() => (single ? setSheet({ kind: "hold" }) : setZoom(true))} />

          <div className="shrink-0 px-4 pt-2">
            <h2 className="text-[30px] font-black uppercase leading-[0.9] tracking-[-0.03em]" style={display}>{ask.question}</h2>
            {ask.name && ask.yes !== "keep" && <div className="mt-1.5 truncate text-[13px] font-bold" style={{ color: "#FFF4EA" }}>{ask.name}</div>}
            {ask.why && <p className="mt-1.5 line-clamp-2 text-[12px] leading-snug" style={{ color: "rgba(255,255,255,.62)" }}>{ask.why}</p>}
            {ask.strip && ask.strip.thumbs.length > 0 && <div className="mt-2 flex items-center gap-1.5">
              {ask.strip.thumbs.map((url) => <img key={url} src={url} alt="" className="h-11 w-11 shrink-0 object-cover" style={{ borderRadius: 9 }} />)}
              <span className="ml-1 min-w-0 text-[8.5px] font-bold uppercase leading-snug tracking-[0.12em] opacity-60" style={mono}>{ask.strip.label}</span>
            </div>}
          </div>

          <div className="flex shrink-0 items-end justify-center gap-7 px-3 pt-3" style={{ paddingBottom: "max(16px, env(safe-area-inset-bottom))" }}>
            <Round big label={stamps.left} color={SWIPE_COLORS.drop} onClick={() => onThrow("left")}><X size={28} strokeWidth={2.6} /></Round>
            <Round label="Later" color={SWIPE_COLORS.later} onClick={() => onThrow("down")}><ArrowDown size={17} strokeWidth={2.4} /></Round>
            <Round big label={stamps.right} color={SWIPE_COLORS.yes} onClick={() => onThrow("right")}><Check size={30} strokeWidth={2.8} /></Round>
          </div>
        </>}
    </div>

    {sheet?.kind === "world" && <WorldSheet destinations={destinations} current={card?.home.key} onClose={() => setSheet(null)}
      onPick={(dest) => { setSheet(null); throwCard("right", () => decide("file", { key: dest.key, name: dest.name })); }} />}
    {sheet?.kind === "grow" && <GrowSheet destinations={destinations} onClose={() => setSheet(null)} proposed={card?.ask.yes === "grow" ? card.ask.target : undefined}
      onPick={(dest) => { setSheet(null); throwCard("right", () => decide(dest.kind === "world" ? "file" : "grow", { key: dest.key, name: dest.name })); }}
      onNew={(name) => { setSheet(null); throwCard("right", () => decide("grow", { key: seedKeyOf(name), name, newName: name })); }} />}
    {sheet?.kind === "hold" && card && <HoldSheet assetId={card.frame.assetId} thumb={card.frame.small || card.frame.src} isCurator={curator}
      onClose={() => setSheet(null)}
      onWorld={() => setSheet({ kind: "world" })}
      onGrow={() => setSheet({ kind: "grow" })}
      onCharacter={() => { setSheet(null); decide("character"); }}
      onBest={() => { setSheet(null); throwCard("right", () => decide("best", card.home.key ? { key: card.home.key, name: card.home.name } : undefined)); }}
      onNote={() => setSheet({ kind: "note" })} />}
    {sheet?.kind === "note" && card && <NoteSheet onClose={() => setSheet(null)}
      onSave={async (body) => { await addNote({ ownerUserId, assetId: card.frame.assetId, body }); say("Note saved · an agent picks it up"); }} />}
    {zoom && card && <ZoomViewer assetId={card.frame.assetId} kind={card.frame.kind} url={card.frame.video ?? card.frame.full} thumbUrl={card.frame.src}
      width={card.frame.w} height={card.frame.h} onClose={() => setZoom(false)} />}
  </div>;
}

function Round({ children, label, color, onClick, big, disabled }: { children: ReactNode; label: string; color: string; onClick: () => void; big?: boolean; disabled?: boolean }) {
  const size = big ? 66 : 44;
  return <span className="flex flex-col items-center gap-1.5">
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label} title={label}
      className="grid shrink-0 place-items-center rounded-full transition-transform active:scale-90 disabled:opacity-30"
      style={{ ...GLASS, width: size, height: size, color }}>{children}</button>
    {big && <span className="text-[8px] font-bold uppercase tracking-[0.14em] opacity-55" style={mono}>{label}</span>}
  </span>;
}

const TALLY_ORDER: SwipeVerb[] = ["keep", "file", "grow", "public", "best", "drop", "later", "character"];

function DoneScreen({ deck, loadingMore, onAgain, onHome, onFinished, onNext }: {
  deck: Deck; loadingMore: boolean; onAgain: () => void; onHome: () => void; onFinished?: () => void; onNext?: () => void;
}) {
  const swipes = deck.steps.length;
  useEffect(() => { if (!loadingMore) onFinished?.(); }, [loadingMore, onFinished]);
  if (loadingMore) return <Dealing />;
  return <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pt-6" style={{ paddingBottom: "max(18px, env(safe-area-inset-bottom))" }}>
    <h2 className="px-1 text-[46px] font-black uppercase leading-[0.84] tracking-[-0.04em]" style={display}>All<br />done</h2>
    <p className="mt-3 px-1 text-[10px] font-semibold uppercase tracking-[0.13em] opacity-60" style={mono}>
      {deck.label} · {swipes} swipe{swipes === 1 ? "" : "s"}
    </p>
    <div className="mt-5 grid gap-1.5">
      {TALLY_ORDER.map((verb) => {
        const entry = deck.tally[verb];
        if (!entry?.count) return null;
        return <div key={verb} className="grid grid-cols-[84px_1fr_auto] items-center gap-2 rounded-[14px] p-1.5" style={GLASS}>
          <span className="pl-1.5 text-[9px] font-extrabold uppercase tracking-[0.14em]" style={mono}>{VERB_LABEL[verb]}</span>
          <span className="flex gap-0.5 overflow-hidden">{entry.thumbs.slice(-5).map((url, index) =>
            <img key={`${url}-${index}`} src={url} alt="" className="h-5 w-[34px] shrink-0 object-cover" style={{ borderRadius: 4 }} />)}</span>
          <span className="pr-1.5 text-[15px] font-extrabold" style={mono}>{entry.count}</span>
        </div>;
      })}
    </div>
    {onNext && <button type="button" onClick={onNext} className="mt-5 flex h-[52px] items-center justify-between rounded-full pl-6 pr-5 active:scale-[0.99]"
      style={{ background: "#fff", color: "#0a0908" }}>
      <span className="text-[13px] font-black uppercase leading-none" style={display}>Next · Pick one</span>
      <ArrowLeft size={18} className="rotate-180" aria-hidden />
    </button>}
    <button type="button" onClick={onAgain} className={`${onNext ? "mt-2" : "mt-5"} h-[52px] rounded-full text-[12px] font-black uppercase tracking-[0.16em] active:scale-[0.99]`}
      style={{ ...mono, ...(onNext ? GLASS : { background: "#fff", color: "#0a0908" }) }}>{onNext ? "More new saves" : "Deal another"}</button>
    <button type="button" onClick={onHome} className="mt-2 h-[48px] rounded-full text-[11px] font-bold uppercase tracking-[0.16em]"
      style={{ ...mono, ...GLASS }}>Decks</button>
  </div>;
}
