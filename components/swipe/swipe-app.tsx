"use client";
/* eslint-disable @next/next/no-img-element */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useConvex, useConvexAuth, useMutation, useQuery } from "convex/react";
import { ArrowDown, ArrowLeft, Check, ChevronDown, ChevronLeft, Loader2, Sprout, Star, Undo2, WifiOff, X } from "lucide-react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { InboxGate, display, mono } from "@/components/inbox/inbox-ui";
import { ZoomViewer } from "@/components/inbox/zoom-viewer";
import { SWIPE_DECK_SIZE, VERB_LABEL, seedKeyOf, type SwipeDeckMode, type SwipeVerb } from "@/lib/swipe";
import { FLY_MS, GLASS, SWIPE_COLORS, SwipeStage, type Sector, type SwipeCardData, type ThrowTarget } from "./swipe-card";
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

// Agents' notes can carry record ids; Michael reads only the words.
const plainWhy = (text: string) => text
  .replace(/\b(?:asset:)?[a-z0-9]{24,}\b/g, "")
  .replace(/\s{2,}/g, " ")
  .replace(/[\s:;,·-]+$/, "")
  .trim();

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

  const ambient = overview?.covers.shuffle[0];

  return <div data-theme="dark" className="relative min-h-0 flex-1 overflow-hidden" style={{ background: "#0a0908", color: "#fff" }}>
    {ambient && <img src={ambient} alt="" aria-hidden className="pointer-events-none absolute inset-0 h-full w-full object-cover"
      style={{ filter: "blur(40px) saturate(140%) brightness(.42)", transform: "scale(1.2)" }} />}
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
          {overview ? <>{overview.open.toLocaleString("en")} frames to sort · <b className="opacity-100">{overview.today}</b> today</> : "Counting frames…"}
        </p>
      </div>

      {deck && left > 0 && <button type="button" onClick={onResume}
        className="mx-3 mt-4 flex h-14 w-[calc(100%-24px)] items-center justify-between rounded-full pl-6 pr-5 text-left active:scale-[0.99]"
        style={{ background: "#fff", color: "#0a0908", boxShadow: "0 10px 30px rgba(0,0,0,.4)" }}>
        <span>
          <span className="block text-[14px] font-black uppercase leading-none" style={display}>Carry on</span>
          <span className="mt-1 block text-[9px] font-bold uppercase tracking-[0.14em] opacity-60" style={mono}>{deck.label} · {left} left</span>
        </span>
        <ArrowLeft size={18} className="rotate-180" aria-hidden />
      </button>}

      <div className="mt-4 grid grid-cols-2 gap-2 px-3">
        <DeckTile wide label="Shuffle" sub={overview ? `Everything, at random · ${overview.open.toLocaleString("en")}` : "Everything, at random"}
          covers={overview?.covers.shuffle} busy={loading === "Shuffle"} onClick={() => onStart("shuffle", "Shuffle")} />
        <DeckTile label="Strays" sub={overview ? `${overview.strays} with the agents' pick` : "With the agents' pick"}
          covers={overview?.covers.strays} busy={loading === "Strays"} onClick={() => onStart("strays", "Strays")} />
        <DeckTile label="Looks" sub="One look, one swipe"
          covers={overview?.covers.looks} busy={loading === "Looks"} onClick={() => onStart("looks", "Looks")} />
        <DeckTile wide label="New" sub={overview ? `Saved in the last two weeks · ${overview.newCount >= 1000 ? "1,000+" : overview.newCount}` : "Saved in the last two weeks"}
          covers={overview?.covers.new} busy={loading === "New"} onClick={() => onStart("new", "New")} />
      </div>

      {overview && overview.worlds.length > 0 && <>
        <div className="mt-7 px-4 text-[9.5px] font-bold uppercase tracking-[0.16em] opacity-60" style={mono}>One world</div>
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
        → yes · ← drop · ↑ public · ↓ later · tap = big · hold = more
      </div>
    </div>
  </div>;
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

  const [fly, setFly] = useState<Sector | null>(null);
  const [out, setOut] = useState<Set<string>>(new Set());
  const [sheet, setSheet] = useState<Sheet>(null);
  const [zoom, setZoom] = useState<number | null>(null);
  const card = deck.cards[deck.index] as SwipeCardData | undefined;
  const nextCard = deck.cards[deck.index + 1] as SwipeCardData | undefined;
  const curator = access?.curator ?? true;

  // The next three cards load while this one is judged.
  useEffect(() => {
    for (const next of deck.cards.slice(deck.index + 1, deck.index + 4)) {
      for (const frame of next.frames) {
        for (const url of next.kind === "look" ? [frame.small] : [frame.src, frame.small]) {
          if (url) { const image = new Image(); image.decoding = "async"; image.src = url; }
        }
      }
    }
  }, [deck.cards, deck.index]);

  const proposed: Rail | undefined = card?.rail[0];
  const now = card?.rail.find((entry) => entry.role === "now") ?? (proposed && proposed.kind !== "archive" && card?.home.key === proposed.key ? proposed : undefined);
  const publicTarget = proposed && proposed.kind !== "archive" ? proposed : now;
  // Right is always yes, left always drop, as on Tinder. When the agents say
  // drop, yes keeps the frame where it is.
  const agentsDrop = proposed?.action === "drop";
  const yes = agentsDrop ? now : proposed;
  // The two top corners: the other places it could live, nearest first.
  const corners = (card?.rail ?? []).filter((entry) => entry.kind !== "archive" && entry.action !== "drop" && entry !== yes).slice(0, 2);

  const decide = useCallback((verb: SwipeVerb, target?: { key: string; name: string; newName?: string }) => {
    if (!card) return;
    const frames = card.frames.filter((frame) => !out.has(frame.assetId));
    if (frames.length === 0) {
      if (verb === "later") { setDeck((prev) => prev && { ...prev, index: prev.index + 1 }); setOut(new Set()); }
      else say("Every frame is out. Throw it down to skip the look.");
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

  const throwCard = useCallback((sector: Sector, then: () => void) => {
    setFly(sector);
    navigator.vibrate?.(8);
    setTimeout(() => { then(); setFly(null); }, FLY_MS);
  }, []);

  const onThrow = useCallback((sector: Sector) => {
    if (!card || fly) return;
    switch (sector) {
      case "left": return throwCard("left", () => decide("drop"));
      case "down": return throwCard("down", () => decide("later"));
      case "downLeft": return setSheet({ kind: "grow" });
      case "up":
        if (!curator) return say("Only the curator makes frames public.", { tone: "error" });
        return throwCard("up", () => decide("public", publicTarget ? { key: publicTarget.key, name: publicTarget.name } : undefined));
      case "upRight":
      case "upLeft": {
        const entry = corners[sector === "upRight" ? 0 : 1];
        if (!entry) return;
        return throwCard(sector, () => decide(entry.action === "grow" ? "grow" : "file", { key: entry.key, name: entry.name }));
      }
      case "right":
        if (!yes) return setSheet({ kind: "world" });
        return throwCard("right", () => decide(yes.action === "grow" ? "grow" : "file", { key: yes.key, name: yes.name }));
    }
  }, [card, corners, curator, decide, fly, publicTarget, say, throwCard, yes]);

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

  // A keyboard works too: arrows throw, Z or Backspace undoes.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (sheet || zoom !== null || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA"].includes(target.tagName)) return;
      const map: Record<string, Sector> = { ArrowRight: "right", ArrowLeft: "left", ArrowUp: "up", ArrowDown: "down", "1": "upRight", "2": "upLeft", g: "downLeft" };
      if (map[event.key]) { event.preventDefault(); onThrow(map[event.key]); }
      else if (event.key === "z" || event.key === "Backspace") { event.preventDefault(); undo(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onThrow, sheet, undo, zoom]);

  const targets = useMemo<Partial<Record<Sector, ThrowTarget>>>(() => {
    if (!card) return {};
    const right: ThrowTarget = !yes ? { label: "Which world?", sub: "Pick one", icon: <Check size={16} />, color: SWIPE_COLORS.yes }
      : { label: yes.name, sub: yes.key === card.home.key ? "Keep it here" : "Agents' pick", cover: yes.cover, color: SWIPE_COLORS.yes };
    const corner = (entry: Rail | undefined): ThrowTarget | undefined => entry && { label: entry.name, sub: entry.sub, cover: entry.cover, color: SWIPE_COLORS.yes };
    return {
      right,
      left: { label: "Drop", sub: agentsDrop ? proposed?.sub ?? "Archive" : "Archive", icon: <X size={16} />, color: SWIPE_COLORS.drop },
      up: curator ? { label: "Public", sub: "On the site", icon: <Star size={15} />, color: SWIPE_COLORS.public } : undefined,
      down: { label: "Later", icon: <ArrowDown size={16} />, color: SWIPE_COLORS.later },
      downLeft: { label: "Grow", sub: "A new world", icon: <Sprout size={16} />, color: SWIPE_COLORS.grow },
      upRight: corner(corners[0]),
      upLeft: corner(corners[1]),
    };
  }, [agentsDrop, card, corners, curator, proposed, yes]);

  const total = Math.max(deck.cards.length, deck.index);
  const zoomFrame = card && zoom !== null ? card.frames[zoom] : undefined;
  const holdFrame = card && sheet && (sheet.kind === "hold" || sheet.kind === "note") ? card.frames[sheet.frame] : undefined;
  const ambient = card?.frames[0]?.small || card?.frames[0]?.src;
  const kept = card ? card.frames.length - out.size : 0;
  const why = card?.why ? plainWhy(card.why) : "";
  const sub = !card ? "" : card.kind === "look"
    ? `${card.look?.name ?? "One look"} · ${kept} of ${card.look?.count ?? card.frames.length} · tap one to leave it out`
    : card.stray ? (agentsDrop ? "Stray · agents say drop" : proposed && proposed.role === "proposed" && proposed.key !== card.home.key ? `Stray · agents say ${proposed.name}` : "Stray")
      : card.home.group ?? "";

  return <div data-theme="dark" className="relative flex min-h-0 flex-1 flex-col overflow-hidden" style={{ background: "#0a0908", color: "#fff" }}>
    {ambient && <img key={ambient} src={ambient} alt="" aria-hidden className="pointer-events-none absolute inset-0 h-full w-full object-cover"
      style={{ filter: "blur(36px) saturate(150%) brightness(.5)", transform: "scale(1.3)", animation: "lmSwipeFade 260ms ease-out" }} />}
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

      {!card
        ? <DoneScreen deck={deck} loadingMore={!deck.exhausted} onAgain={onAgain} onHome={onHome} />
        : <>
          <SwipeStage key={card.id + deck.index} card={card} next={nextCard} targets={targets} out={out} fly={fly}
            onThrow={onThrow}
            onTap={(frame) => {
              if (card.kind === "look") {
                const id = card.frames[frame]?.assetId;
                if (!id) return;
                setOut((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
              } else setZoom(frame);
            }}
            onHold={(frame) => card.kind === "look" ? setZoom(frame) : setSheet({ kind: "hold", frame })} />

          <div className="shrink-0 px-4 pt-1">
            <button type="button" onClick={() => setSheet({ kind: "world" })} className="flex max-w-full items-center gap-1.5 text-left" aria-label={`World: ${card.home.name}. Change it`}>
              <span className="truncate text-[24px] font-black uppercase leading-none tracking-[-0.025em]" style={display}>{card.home.name}</span>
              <ChevronDown size={18} className="shrink-0 opacity-60" aria-hidden />
            </button>
            {sub && <div className="mt-1.5 truncate text-[9px] font-bold uppercase tracking-[0.13em] opacity-70" style={mono}>{sub}</div>}
            {why && <p className="mt-2 line-clamp-2 rounded-[14px] px-3 py-1.5 text-[12px] leading-snug" style={GLASS}>{why}</p>}
          </div>

          <div className="flex shrink-0 items-center justify-center gap-3 px-3 pt-3" style={{ paddingBottom: "max(16px, env(safe-area-inset-bottom))" }}>
            <Round big label="Drop" color={SWIPE_COLORS.drop} onClick={() => onThrow("left")}><X size={26} strokeWidth={2.6} /></Round>
            <Round label="Later" color={SWIPE_COLORS.later} onClick={() => onThrow("down")}><ArrowDown size={18} strokeWidth={2.4} /></Round>
            <Round label="Grow" color={SWIPE_COLORS.grow} onClick={() => onThrow("downLeft")}><Sprout size={18} strokeWidth={2.2} /></Round>
            <Round label="Public" color={SWIPE_COLORS.public} onClick={() => onThrow("up")} disabled={!curator}><Star size={18} strokeWidth={2.4} /></Round>
            <Round big label={yes ? `Yes · ${yes.name}` : "Yes · pick a world"} color={SWIPE_COLORS.yes} onClick={() => onThrow("right")}>
              <Check size={26} strokeWidth={2.8} /></Round>
          </div>
        </>}
    </div>

    {sheet?.kind === "world" && <WorldSheet destinations={destinations} current={card?.home.key} onClose={() => setSheet(null)}
      onPick={(dest) => { setSheet(null); throwCard("right", () => decide("file", { key: dest.key, name: dest.name })); }} />}
    {sheet?.kind === "grow" && <GrowSheet destinations={destinations} onClose={() => setSheet(null)}
      proposed={card?.rail.find((entry) => entry.role === "proposed" && entry.kind === "seed")?.key}
      onPick={(dest) => { setSheet(null); throwCard("downLeft", () => decide(dest.kind === "world" ? "file" : "grow", { key: dest.key, name: dest.name })); }}
      onNew={(name) => { setSheet(null); throwCard("downLeft", () => decide("grow", { key: seedKeyOf(name), name, newName: name })); }} />}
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

function Round({ children, label, color, onClick, big, disabled }: { children: ReactNode; label: string; color: string; onClick: () => void; big?: boolean; disabled?: boolean }) {
  const size = big ? 62 : 46;
  return <button type="button" onClick={onClick} disabled={disabled} aria-label={label} title={label}
    className="grid shrink-0 place-items-center rounded-full transition-transform active:scale-90 disabled:opacity-30"
    style={{ ...GLASS, width: size, height: size, color }}>{children}</button>;
}

const TALLY_ORDER: SwipeVerb[] = ["file", "grow", "public", "best", "drop", "later", "character"];

function DoneScreen({ deck, loadingMore, onAgain, onHome }: { deck: Deck; loadingMore: boolean; onAgain: () => void; onHome: () => void }) {
  const swipes = deck.steps.length;
  if (loadingMore) {
    return <div className="grid flex-1 place-items-center">
      <span className="inline-flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.14em] opacity-60" style={mono}>
        <Loader2 size={14} className="animate-spin" />Dealing more</span>
    </div>;
  }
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
    <button type="button" onClick={onAgain} className="mt-5 h-[52px] rounded-full text-[12px] font-black uppercase tracking-[0.16em] active:scale-[0.99]"
      style={{ ...mono, background: "#fff", color: "#0a0908" }}>Deal another</button>
    <button type="button" onClick={onHome} className="mt-2 h-[48px] rounded-full text-[11px] font-bold uppercase tracking-[0.16em]"
      style={{ ...mono, ...GLASS }}>Decks</button>
  </div>;
}
