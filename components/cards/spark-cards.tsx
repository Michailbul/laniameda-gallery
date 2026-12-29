"use client";

import "@/app/tokens.css";
import "./cards.css";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import type { FunctionReference, FunctionReturnType } from "convex/server";
import { useConvex, useConvexAuth, useMutation, useQueries, type RequestForQueries } from "convex/react";
import type { OptimisticLocalStore } from "convex/browser";
import { api } from "@/convex/_generated/api";
import { InboxGate, errorText } from "@/components/inbox/inbox-ui";
import { FLASH_CHARS, naturalOrder, shuffled } from "@/lib/spark-cards";
import { comboText, drawSong } from "@/lib/spark-music";
import { createBackdrop, type Backdrop, type Photo } from "./backdrop";
import { Deck, type Axis, type DeckPlace, type Locks } from "./deck";
import type { DrawerTab, SparkCombo } from "./music-drawer";
import { NoteSheet, type NoteState } from "./note-sheet";
import type { Playing, Song, SparkTrack } from "./spotify-player";
import { Wall, type CardAction } from "./wall";
import { classes, type SparkCard, type SparkMarks } from "./words";

// Spotify and the drawer load when they are first asked for.
const MusicDock = dynamic(() => import("./spotify-player").then((module) => module.MusicDock), { ssr: false });
const MusicDrawer = dynamic(() => import("./music-drawer").then((module) => module.MusicDrawer), { ssr: false });

export function SparkCardsPage() {
  return <InboxGate title="Spark Cards" prompt="Sign in to open your cards">{(ownerUserId) => <SparkCards ownerUserId={ownerUserId} />}</InboxGate>;
}

/* ── What this browser remembers: how the page looks, never what is on it ── */

const LOOK_KEY = "lm-spark-cards-look-v1";
const MODES = ["soft", "vivid", "off"] as const;
type Mode = (typeof MODES)[number];
type Look = { columns: 2 | 3 | 4; mode: Mode; recent: string[] };

const readLook = (): Look => {
  const look: Look = { columns: 3, mode: "soft", recent: [] };
  try {
    const saved = JSON.parse(localStorage.getItem(LOOK_KEY) ?? "{}") as Partial<Look>;
    if (saved.columns === 2 || saved.columns === 3 || saved.columns === 4) look.columns = saved.columns;
    if (saved.mode && MODES.includes(saved.mode)) look.mode = saved.mode;
    if (Array.isArray(saved.recent)) look.recent = saved.recent.filter((id) => typeof id === "string");
  } catch { /* storage is off: the defaults are fine */ }
  return look;
};

/* ── Filters ── */

const KINDS = [["all", "All"], ["story", "Stories"], ["line", "Lines"], ["verse", "Lyrics"], ["monologue", "Monologues"]] as const;
const THEMES = [["all", "All"], ["love", "Love"], ["cinema", "Cinema"], ["art", "Art"], ["inner", "Inner"]] as const;
const LANGS = [["en", "EN"], ["ru", "RU"]] as const;
const COLUMNS = [2, 3, 4] as const;

type Filters = {
  kind: (typeof KINDS)[number][0]; theme: (typeof THEMES)[number][0]; lang: "" | "en" | "ru";
  source: string; standout: boolean; flash: boolean; view: "" | "kept" | "hidden"; q: string;
};
const OPEN: Filters = { kind: "all", theme: "all", lang: "", source: "all", standout: false, flash: false, view: "", q: "" };

const matches = (card: SparkCard, mark: SparkMarks | undefined, filters: Filters, q: string) => {
  const hidden = mark?.hiddenAt !== undefined;
  if (filters.view === "hidden" ? !hidden : hidden) return false;
  if (filters.view === "kept" && mark?.keptAt === undefined) return false;
  if (filters.kind !== "all" && card.kind !== filters.kind) return false;
  if (filters.source !== "all" && card.sourceKey !== filters.source) return false;
  if (filters.theme !== "all" && card.theme !== filters.theme) return false;
  if (filters.lang && card.lang !== filters.lang && card.lang !== "mixed") return false;
  if (filters.standout && !card.standout) return false;
  if (filters.flash && card.chars > FLASH_CHARS) return false;
  return !q || `${card.cardKey} ${card.sourceKey} ${card.hook ?? ""} ${card.text} ${card.sourceLabel} ${mark?.comment ?? ""}`.toLowerCase().includes(q);
};

const shorten = (label: string) => (label.length > 24 ? `${label.slice(0, 23).trimEnd()}…` : label);

/* ── Marks: painted at once, saved behind ── */

type MarkChange = (mark: SparkMarks) => SparkMarks;
const changeMark = (store: OptimisticLocalStore, ownerUserId: string, cardKey: string, change: MarkChange) => {
  const marks = store.getQuery(api.sparkCards.listMarks, { ownerUserId });
  if (!marks) return;
  const next = change(marks.find((mark) => mark.cardKey === cardKey) ?? { cardKey });
  store.setQuery(api.sparkCards.listMarks, { ownerUserId }, [...marks.filter((mark) => mark.cardKey !== cardKey), next]);
};

const LIST_MARKS = api.sparkCards.listMarks;
const LIST_TRACKS = api.sparkMusic.listTracks;
const LIST_COMBOS = api.sparkMusic.listCombos;

/** A live read of the owner's own rows. Through useQueries, so a failed read leaves the page standing. */
const useLive = <Query extends FunctionReference<"query", "public", { ownerUserId: string }>>(query: Query, ownerUserId: string, on: boolean): FunctionReturnType<Query> | undefined => {
  const request = useMemo(() => {
    const queries: RequestForQueries = {};
    if (on) queries.rows = { query, args: { ownerUserId } };
    return queries;
  }, [on, ownerUserId, query]);
  const result: unknown = useQueries(request).rows;
  return result instanceof Error ? undefined : (result as FunctionReturnType<Query> | undefined);
};

type DeckData = FunctionReturnType<typeof api.sparkCards.listDeck>;

function SparkCards({ ownerUserId }: { ownerUserId: string }) {
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const [data, setData] = useState<DeckData | "failed" | null>(null);
  const [attempt, setAttempt] = useState(0);

  // The words are read once per visit; only the marks stay subscribed.
  useEffect(() => {
    if (!isAuthenticated) return;
    let live = true;
    convex.query(api.sparkCards.listDeck, { ownerUserId })
      .then((deck) => { if (live) setData(deck); })
      .catch(() => { if (live) setData("failed"); });
    return () => { live = false; };
  }, [attempt, convex, isAuthenticated, ownerUserId]);

  const marks = useLive(LIST_MARKS, ownerUserId, isAuthenticated);
  if (data && data !== "failed" && data.cards.length > 0) return <Cards ownerUserId={ownerUserId} data={data} liveMarks={marks} />;
  return <div className="spark" data-bg="off">
    <div className="sc-empty" role="status">
      {data === "failed" ? <>The cards did not load<button type="button" onClick={() => { setData(null); setAttempt((count) => count + 1); }}>TRY AGAIN</button></>
        : data ? <>No cards here yet<Link href="/">← GALLERY</Link></>
        : "Laying out your cards…"}
    </div>
  </div>;
}

function Cards({ ownerUserId, data, liveMarks }: { ownerUserId: string; data: DeckData; liveMarks: SparkMarks[] | undefined }) {
  const convex = useConvex();
  const { cards, notebooks } = data;
  const byKey = useMemo(() => new Map(cards.map((card) => [card.cardKey, card])), [cards]);
  const perSource = useMemo(() => {
    const counts = new Map<string, number>();
    for (const card of cards) counts.set(card.sourceKey, (counts.get(card.sourceKey) ?? 0) + 1);
    return counts;
  }, [cards]);
  const natural = useMemo(() => naturalOrder(cards), [cards]);

  // Until the live marks land, the marks that came with the cards.
  const marks = useMemo(() => new Map<string, SparkMarks>((liveMarks ?? cards).map((mark) => [mark.cardKey, mark])), [cards, liveMarks]);
  const keptKeys = useMemo(() => cards.filter((card) => marks.get(card.cardKey)?.keptAt !== undefined).map((card) => card.cardKey), [cards, marks]);
  const hiddenKeys = useMemo(() => cards.filter((card) => marks.get(card.cardKey)?.hiddenAt !== undefined).map((card) => card.cardKey), [cards, marks]);

  const [filters, setFilters] = useState<Filters>(OPEN);
  const [order, setOrder] = useState<SparkCard[]>(natural);
  const [visible, setVisible] = useState<SparkCard[]>(() => natural.filter((card) => matches(card, marks.get(card.cardKey), OPEN, "")));
  const [viewKey, setViewKey] = useState(0);
  const isShuffled = order !== natural;

  const [look, setLook] = useState<Look>(readLook);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [peek, setPeek] = useState(false);
  const [spin, setSpin] = useState(0);
  const [deck, setDeck] = useState<DeckPlace | null>(null);
  const [note, setNote] = useState<{ cardKey: string; comment: boolean } | null>(null);
  const [notes, setNotes] = useState<Record<string, NoteState>>({});
  const [locks, setLocks] = useState<Locks>({ words: false, image: false, music: false });
  const [playing, setPlaying] = useState<Playing | null>(null);
  const [smallDock, setSmallDock] = useState(false);
  const [drawer, setDrawer] = useState<DrawerTab | null>(null);
  const tracks: SparkTrack[] | undefined = useLive(LIST_TRACKS, ownerUserId, true);
  const combos: SparkCombo[] | undefined = useLive(LIST_COMBOS, ownerUserId, drawer === "combos");
  const [toast, setToast] = useState<{ text: string; key: number; on: boolean }>({ text: "", key: 0, on: false });

  const head = useRef<HTMLElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const wallBox = useRef<HTMLElement>(null);
  const deckBox = useRef<HTMLElement>(null);
  const peekBox = useRef<HTMLElement>(null);
  const plateA = useRef<HTMLDivElement>(null);
  const plateB = useRef<HTMLDivElement>(null);
  const backdrop = useRef<Backdrop | null>(null);
  const hovered = useRef<string | null>(null);
  const returnFocus = useRef<Element | null>(null);
  const peekFocus = useRef<Element | null>(null);
  const heldP = useRef(0);
  const played = useRef<string[]>([]);
  /** A saved combo's photo, asked for before the photos were in. */
  const askedPhoto = useRef<Photo | null>(null);

  const say = (text: string) => setToast((last) => ({ text, key: last.key + 1, on: true }));
  useEffect(() => {
    if (!toast.on) return;
    const timer = setTimeout(() => setToast((last) => ({ ...last, on: false })), 1300);
    return () => clearTimeout(timer);
  }, [toast.key, toast.on]);

  /* ── The wall: what shows is decided when a filter changes, not when a card is marked, so nothing jumps ── */

  const show = (next: Filters, nextOrder: SparkCard[] = order) => {
    const q = next.q.trim().toLowerCase();
    const list = nextOrder.filter((card) => matches(card, marks.get(card.cardKey), next, q));
    setFilters(next); setOrder(nextOrder); setVisible(list); setViewKey((key) => key + 1);
    hovered.current = null;
    return list;
  };
  const filter = (change: Partial<Filters>) => show({ ...filters, ...change });
  const reset = () => show(OPEN, natural);
  const narrowed = isShuffled || (Object.keys(OPEN) as (keyof Filters)[]).some((key) => OPEN[key] !== filters[key]);
  const headerBottom = useCallback(() => head.current?.getBoundingClientRect().bottom ?? 0, []);
  const cardElement = (cardKey: string) => wallBox.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(cardKey)}"]`);

  /* ── Marks ── */

  const keepMutation = useMutation(api.sparkCards.toggleKeep);
  const hideMutation = useMutation(api.sparkCards.toggleHide);
  const commentMutation = useMutation(api.sparkCards.setComment);
  const saveKeep = useMemo(() => keepMutation.withOptimisticUpdate((store, args) => changeMark(store, args.ownerUserId, args.cardKey,
    (mark) => (args.kept ? { ...mark, keptAt: mark.keptAt ?? Date.now(), hiddenAt: undefined } : { ...mark, keptAt: undefined }))), [keepMutation]);
  const saveHide = useMemo(() => hideMutation.withOptimisticUpdate((store, args) => changeMark(store, args.ownerUserId, args.cardKey,
    (mark) => (args.hidden ? { ...mark, hiddenAt: mark.hiddenAt ?? Date.now(), keptAt: undefined } : { ...mark, hiddenAt: undefined }))), [hideMutation]);
  const saveComment = useMemo(() => commentMutation.withOptimisticUpdate((store, args) => changeMark(store, args.ownerUserId, args.cardKey,
    (mark) => ({ ...mark, comment: args.comment.trim() ? args.comment : undefined }))), [commentMutation]);

  const isKept = (cardKey: string) => marks.get(cardKey)?.keptAt !== undefined;
  const isHidden = (cardKey: string) => marks.get(cardKey)?.hiddenAt !== undefined;
  const refused = (error: unknown) => say(`Not saved: ${errorText(error, "try again")}`);

  const pulse = (el: Element | null | undefined) => {
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    el.animate([{ boxShadow: "0 0 0 0 rgba(242,97,87,.55)" }, { boxShadow: "0 0 0 12px rgba(242,97,87,0)" }], { duration: 380, easing: "ease-out" });
  };
  const keep = (cardKey: string) => {
    const kept = !isKept(cardKey);
    saveKeep({ ownerUserId, cardKey, kept }).catch(refused);
    if (kept) { pulse(cardElement(cardKey)); pulse(deckBox.current?.querySelector(".sc-d-card")); }
    say(kept ? "Kept" : "Removed from kept");
  };
  const hide = (cardKey: string) => {
    const hidden = !isHidden(cardKey);
    saveHide({ ownerUserId, cardKey, hidden }).catch(refused);
    say(hidden ? "Hidden" : "Back on the wall");
    return hidden;
  };
  const comment = (cardKey: string, text: string) =>
    saveComment({ ownerUserId, cardKey, comment: text }).then(() => true, (error: unknown) => { refused(error); return false; });

  const copy = (text: string, done: string) => {
    navigator.clipboard.writeText(text).then(() => say(done), () => say("Copy was blocked by the browser"));
  };
  const copyKept = () => {
    if (!keptKeys.length) { say("Nothing kept yet. Press 1 on a card"); return; }
    copy([...keptKeys].sort().map((cardKey) => {
      const card = byKey.get(cardKey)!, text = marks.get(cardKey)?.comment?.trim();
      return `=== ${cardKey} (from ${card.sourceKey} · ${card.date}) ===\n${card.hook ? `${card.hook}\n` : ""}${card.text}${text ? `\n[Note: ${text}]` : ""}`;
    }).join("\n\n"), `${keptKeys.length} kept card${keptKeys.length === 1 ? "" : "s"} copied`);
  };
  const exportPicks = () => {
    const out = {
      exportedAt: new Date().toISOString(),
      kept: [...keptKeys].sort().map((cardKey) => {
        const card = byKey.get(cardKey)!;
        return { id: cardKey, source_id: card.sourceKey, kind: card.kind, hook: card.hook ?? "", text: card.text, date: card.date, comment: marks.get(cardKey)?.comment ?? "" };
      }),
      hidden: [...hiddenKeys].sort(),
      comments: Object.fromEntries([...marks.values()].flatMap((mark) => (mark.comment ? [[mark.cardKey, mark.comment]] : []))),
    };
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 2)], { type: "application/json" }));
    link.download = "spark-cards-keeps.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 4000);
    say("Exported your picks");
  };

  /* ── The photo behind everything ── */

  useEffect(() => {
    try { localStorage.setItem(LOOK_KEY, JSON.stringify(look)); } catch { /* the look lasts for this visit */ }
  }, [look]);

  const photosOn = photos.length > 0;
  const mode: Mode = photosOn ? look.mode : "off";
  const photoOn = mode !== "off";
  const wantPhotos = look.mode !== "off";
  const wantsPool = wantPhotos || photosOn;

  // After the wall is up. Another hour deals another pool of the same mix.
  useEffect(() => {
    if (!wantsPool || photosOn) return;
    let live = true;
    convex.query(api.sparkCards.listBackdropPool, { ownerUserId, seed: Math.floor(Date.now() / 3_600_000) })
      .then((pool) => { if (live) setPhotos(pool); })
      .catch(() => { /* the cards read without a photo */ });
    return () => { live = false; };
  }, [convex, ownerUserId, photosOn, wantsPool]);

  const recentAtStart = useRef(look.recent);
  useEffect(() => {
    if (!photos.length || !plateA.current || !plateB.current) return;
    const engine = createBackdrop(plateA.current, plateB.current, {
      photos, recent: recentAtStart.current,
      onShow: (shown, recent) => { setPhoto(shown); setLook((last) => ({ ...last, recent })); },
    });
    backdrop.current = engine;
    const onResize = () => engine.resize();
    window.addEventListener("resize", onResize);
    if (askedPhoto.current) engine.show(askedPhoto.current);
    else void engine.next();
    askedPhoto.current = null;
    return () => { engine.stop(); backdrop.current = null; window.removeEventListener("resize", onResize); };
  }, [photos]);

  const sharp = photosOn && (peek || (photoOn && (deck !== null || mode === "vivid")));
  useEffect(() => { backdrop.current?.setSharp(sharp); }, [sharp, photos]);
  useEffect(() => { backdrop.current?.setWhole(peek); }, [peek, photos]);

  const setMode = (next: Mode) => {
    setLook((last) => ({ ...last, mode: next }));
    say(`Background ${next}`);
  };
  const cycleMode = () => setMode(MODES[(MODES.indexOf(look.mode) + 1) % MODES.length]);
  /** Asking for a photo while the background is off turns it back on. */
  const newPhoto = () => {
    setSpin((count) => count + 1);
    if (!wantPhotos && !peek) setMode("soft");
    void backdrop.current?.next();
  };
  const showPhoto = (wanted: Photo) => {
    if (!wantPhotos) setMode("soft");
    if (backdrop.current) backdrop.current.show(wanted);
    else askedPhoto.current = wanted;
  };
  const openPeek = (on: boolean) => {
    if (on === peek || (on && !photosOn)) return;
    if (on) peekFocus.current = document.activeElement;
    setPeek(on);
  };
  useEffect(() => {
    if (peek) { peekBox.current?.focus({ preventScroll: true }); return; }
    const back = peekFocus.current;
    peekFocus.current = null;
    if (back instanceof HTMLElement && back.isConnected && back !== document.body) back.focus({ preventScroll: true });
  }, [peek]);

  /* ── Music ── */

  const play = (song: Song) => {
    played.current = [...played.current.filter((id) => id !== song.spotifyId), song.spotifyId];
    setPlaying((last) => ({ song, stamp: (last?.stamp ?? 0) + 1 }));
  };
  const openDrawer = (tab: DrawerTab) => {
    if (!drawer && !note) returnFocus.current = document.activeElement;
    setDrawer(tab);
  };
  /** A song he has not heard this round. With no songs yet, the place to paste them. */
  const newSong = () => {
    if (!tracks) { say("Your songs are still loading"); return; }
    const drawn = drawSong(tracks, played.current);
    if (!drawn) { openDrawer("songs"); return; }
    if (tracks.length === 1 && playing) say("That is your only song. Add more in SONGS");
    played.current = drawn.played;
    play(drawn.song);
  };
  const toggleLock = (axis: Axis) => setLocks((last) => ({ ...last, [axis]: !last[axis] }));

  /* ── Deck ── */

  /** The cards on the wall in random order, from this one on: every step is a surprise, none comes twice, ← goes back. */
  const dealDeck = (cardKey?: string | null) => {
    const ids = shuffled(visible.map((card) => card.cardKey).filter((id) => id !== cardKey));
    setDeck((last) => ({ ids: cardKey ? [cardKey, ...ids] : ids, index: 0, direction: 1, stamp: (last?.stamp ?? 0) + 1 }));
  };
  const openDeck = (cardKey?: string | null) => {
    if (!visible.length) { say("No cards to flip through"); return; }
    dealDeck(cardKey);
  };
  const deckOpen = deck !== null;
  useEffect(() => { if (deckOpen) deckBox.current?.focus({ preventScroll: true }); }, [deckOpen]);
  const closeDeck = () => {
    if (!deck) return;
    const el = cardElement(deck.ids[deck.index]);
    setDeck(null);
    // Back on the wall, at the card the deck stopped on.
    requestAnimationFrame(() => {
      if (!el?.isConnected) return;
      const rect = el.getBoundingClientRect(), top = headerBottom();
      if (rect.top < top || rect.bottom > window.innerHeight - 30) window.scrollTo(0, window.scrollY + rect.top - top - 60);
      el.focus({ preventScroll: true });
    });
  };
  const flip = (by: 1 | -1) => {
    setDeck((last) => last && { ...last, index: (last.index + by + last.ids.length) % last.ids.length, direction: by, stamp: last.stamp + 1 });
  };
  /** Everything that is not locked, at once. */
  const remix = () => {
    const words = !locks.words, image = !locks.image && photoOn, music = !locks.music && !!tracks?.length && !(tracks.length === 1 && playing);
    if (words) flip(1);
    if (image) newPhoto();
    if (music) newSong();
    if (!words && !image && !music) say("Everything is locked. Unlock one to remix");
  };
  const hideInDeck = () => { if (deck && hide(deck.ids[deck.index])) flip(1); };
  const shuffle = () => {
    const list = show(filters, shuffled(cards));
    if (deck && list.length) setDeck({ ids: list.map((card) => card.cardKey), index: 0, direction: 1, stamp: deck.stamp + 1 });
    if (photoOn) void backdrop.current?.next();
    say("Shuffled");
  };

  /* ── Combos: these words, this photo, this song ── */

  const saveComboMutation = useMutation(api.sparkMusic.saveCombo);
  const saveCombo = () => {
    if (!deck) return;
    const assetId = photoOn ? photo?.assetId : undefined, spotifyId = playing?.song.spotifyId;
    if (!assetId && !spotifyId) { say("Add a photo or a song first"); return; }
    saveComboMutation({ ownerUserId, cardKey: deck.ids[deck.index], assetId, spotifyId })
      .then(({ created }) => say(created ? "Combo saved" : "This combo is already saved"), refused);
  };
  const copyCombo = (cardKey: string, shown: Photo | null, song: Song | null) => {
    const card = byKey.get(cardKey);
    if (!card) { say("This card is no longer here"); return; }
    copy(comboText({ hook: card.hook, text: card.text, imageUrl: shown ? new URL(shown.galleryUrl, window.location.origin).href : undefined, song }), "Combo copied");
  };
  const replay = (combo: SparkCombo) => {
    if (!byKey.has(combo.cardKey)) { say("This card is no longer here"); return; }
    dealDeck(combo.cardKey);
    if (combo.photo) showPhoto(combo.photo);
    else { askedPhoto.current = null; if (wantPhotos) setLook((last) => ({ ...last, mode: "off" })); }
    if (combo.song) play(combo.song);
    else setPlaying(null);
    setDrawer(null);
    requestAnimationFrame(() => deckBox.current?.focus({ preventScroll: true }));
  };

  /* ── Full note ── */

  const readNote = (sourceKey: string) => {
    const known = notes[sourceKey];
    if (known !== undefined && known !== "failed") return;
    setNotes((last) => ({ ...last, [sourceKey]: undefined }));
    convex.query(api.sparkCards.getSourceNote, { ownerUserId, sourceKey })
      .then((source) => setNotes((last) => ({ ...last, [sourceKey]: source })))
      .catch(() => setNotes((last) => ({ ...last, [sourceKey]: "failed" })));
  };
  const openNote = (cardKey: string, withComment = false) => {
    if (!note) returnFocus.current = document.activeElement;
    readNote(byKey.get(cardKey)!.sourceKey);
    setNote({ cardKey, comment: withComment });
  };
  const closeSheet = () => {
    setNote(null);
    setDrawer(null);
    requestAnimationFrame(() => {
      const back = deckOpen ? deckBox.current : returnFocus.current;
      if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
    });
  };
  const noteList = deck ? deck.ids : visible.map((card) => card.cardKey);
  const stepNote = (by: 1 | -1) => {
    if (!note || !noteList.length) return;
    const at = noteList.indexOf(note.cardKey);
    const index = at < 0 ? 0 : (at + by + noteList.length) % noteList.length;
    if (deck) setDeck({ ...deck, index, direction: by, stamp: deck.stamp + 1 });
    openNote(noteList[index]);
  };

  const act = (cardKey: string, action: CardAction) => {
    if (action === "copy") copy(byKey.get(cardKey)!.text, "Words copied");
    else if (action === "keep") keep(cardKey);
    else if (action === "hide") hide(cardKey);
    else if (action === "note") openNote(cardKey);
    else openDeck(cardKey);
  };

  /* ── Keys go by physical position, so they work on the Russian layout too ── */

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const active = document.activeElement as HTMLElement | null;
    // The feedback form opens over this page and keeps its own keys.
    if (active?.closest(".lmf-sheet")) return;
    const typing = /^(INPUT|TEXTAREA)$/.test(active?.tagName ?? "");
    const code = event.code;
    const go = (run: () => void) => { event.preventDefault(); run(); };
    if (code === "Escape") {
      if (peek) return go(() => openPeek(false));
      if (typing) return go(() => { active!.blur(); if (note || drawer) document.querySelector<HTMLElement>(".sc-sheet")?.focus(); });
      if (note || drawer) return go(closeSheet);
      if (deck) return go(closeDeck);
      return;
    }
    if (typing) return;
    const one = code === "Digit1" || code === "Numpad1", two = code === "Digit2" || code === "Numpad2";
    if (event.repeat && (one || two || ["KeyR", "KeyF", "KeyB", "KeyV", "KeyP", "KeyM", "KeyS", "Space"].includes(code))) return;

    if (note) {
      if (one) go(() => keep(note.cardKey));
      else if (two) go(() => { hide(note.cardKey); });
      else if (code === "ArrowRight") go(() => stepNote(1));
      else if (code === "ArrowLeft") go(() => stepNote(-1));
      else if (code === "KeyC") go(() => document.querySelector<HTMLElement>(".sc-m-field")?.focus());
      else if (code === "KeyO") go(closeSheet);
      return;
    }
    if (drawer) return;
    if (code === "KeyM") return go(newSong);
    if (code === "KeyP") return go(() => { heldP.current = peek ? 0 : event.timeStamp; openPeek(!peek); });
    if (code === "KeyB") return go(newPhoto);
    if (peek) return;
    if (code === "KeyV") return go(cycleMode);

    if (deck) {
      const cardKey = deck.ids[deck.index];
      const onButton = active?.tagName === "BUTTON" && active.matches(":focus-visible");
      if (code === "Space") { if (!onButton) go(event.shiftKey ? () => flip(-1) : remix); }
      else if (code === "ArrowRight" || code === "KeyW") go(() => flip(1));
      else if (code === "KeyS") go(saveCombo);
      else if (code === "ArrowLeft") go(() => flip(-1));
      else if (one) go(() => keep(cardKey));
      else if (two) go(hideInDeck);
      else if (code === "KeyR") go(shuffle);
      else if (code === "KeyO") go(() => openNote(cardKey));
      else if (code === "KeyC") go(() => openNote(cardKey, true));
      else if (code === "KeyF") go(closeDeck);
      return;
    }
    if (code === "Slash" || event.key === "/") return go(() => { search.current?.focus(); search.current?.select(); });
    if (code === "KeyR") return go(shuffle);
    const cardKey = hovered.current ?? active?.closest<HTMLElement>("[data-id]")?.dataset.id;
    if (code === "KeyF") return go(() => openDeck(cardKey));
    if (!cardKey) return;
    if (one) go(() => keep(cardKey));
    else if (two) go(() => { hide(cardKey); });
    else if (code === "KeyO") go(() => openNote(cardKey));
    else if (code === "KeyC") go(() => openNote(cardKey, true));
    else if (code === "Enter" && active?.dataset.id) go(() => openDeck(cardKey));
  });
  // A tap on P stays open; holding P shows the photo only while it is held.
  const onKeyUp = useEffectEvent((event: KeyboardEvent) => {
    if (event.code !== "KeyP" || !heldP.current) return;
    if (peek && event.timeStamp - heldP.current > 400) openPeek(false);
    heldP.current = 0;
  });
  useEffect(() => {
    const down = (event: KeyboardEvent) => onKeyDown(event);
    const up = (event: KeyboardEvent) => onKeyUp(event);
    document.addEventListener("keydown", down);
    document.addEventListener("keyup", up);
    return () => { document.removeEventListener("keydown", down); document.removeEventListener("keyup", up); };
  }, []);

  const covered = deckOpen || note !== null || peek || drawer !== null;
  useEffect(() => {
    if (!covered) return;
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = before; };
  }, [covered]);

  const deckCard = deck ? byKey.get(deck.ids[deck.index]) : undefined;
  const noteCard = note ? byKey.get(note.cardKey) : undefined;
  const notePosition = note ? noteList.indexOf(note.cardKey) : -1;
  // A note outside the biggest twenty joins the row while it is the filter.
  const strip = filters.source === "all" || notebooks.some((book) => book.sourceKey === filters.source) ? notebooks
    : [{ sourceKey: filters.source, label: cards.find((card) => card.sourceKey === filters.source)?.sourceLabel ?? filters.source, count: perSource.get(filters.source) ?? 0 }, ...notebooks];

  return <div className="spark" data-bg={mode} data-decked={deckOpen || undefined} data-peek={peek || undefined} data-drawer={drawer !== null || undefined} data-lock={covered || undefined}>
    <div className="sc-bg" aria-hidden>
      <div ref={plateA} className="sc-plate" /><div ref={plateB} className="sc-plate" />
      <div className="sc-veil sc-w" /><div className="sc-veil sc-d" />
    </div>

    <header ref={head} className="sc-head" inert={covered}>
      <div className="sc-row1">
        <div className="sc-grp">
          <Link href="/" className="sc-act sc-back">← Gallery</Link>
          <h1 className="sc-title">Spark Cards</h1>
          <span className="sc-count" aria-live="polite"><b>{visible.length}</b> / {cards.length}</span>
        </div>
        <div className="sc-grp">
          <div className="sc-grp">
            {KINDS.map(([value, label]) => <button key={value} type="button" className={classes("sc-tab", filters.kind === value && "sc-on")} aria-pressed={filters.kind === value}
              onClick={() => filter({ kind: value })}>{label}</button>)}
          </div>
          <span className="sc-sep" />
          <button type="button" className={classes("sc-tab sc-ember", filters.standout && "sc-on")} aria-pressed={filters.standout} onClick={() => filter({ standout: !filters.standout })}>Standouts</button>
          <button type="button" className={classes("sc-tab", filters.flash && "sc-on")} aria-pressed={filters.flash} title={`Cards under ${FLASH_CHARS} characters`} onClick={() => filter({ flash: !filters.flash })}>Flash</button>
          <span className="sc-sep" />
          <div className="sc-seg">
            {LANGS.map(([value, label]) => <button key={value} type="button" className={classes(filters.lang === value && "sc-on")} aria-pressed={filters.lang === value}
              onClick={() => filter({ lang: filters.lang === value ? "" : value })}>{label}</button>)}
          </div>
          <button type="button" className={classes("sc-act sc-reset", narrowed && "sc-show")} title="Clear every filter and go back to the original order" onClick={reset}>RESET</button>
        </div>
        <div className="sc-grp sc-right">
          <div className="sc-search">
            <input ref={search} type="search" placeholder="Search" aria-label="Search the words" autoComplete="off" spellCheck={false} value={filters.q} onChange={(event) => filter({ q: event.target.value })} />
            <span>/</span>
          </div>
          <button type="button" className="sc-act sc-flipbtn" onClick={() => openDeck()}>DECK<i>F</i></button>
          <button type="button" className={classes("sc-act", isShuffled && "sc-on")} aria-pressed={isShuffled} onClick={shuffle}>SHUFFLE<i>R</i></button>
          <div className="sc-seg sc-cols">
            {COLUMNS.map((count) => <button key={count} type="button" className={classes(look.columns === count && "sc-on")} aria-pressed={look.columns === count}
              onClick={() => setLook((last) => ({ ...last, columns: count }))}>{count}C</button>)}
          </div>
          <span className="sc-sep" />
          <button type="button" className={classes("sc-act sc-keptbtn", filters.view === "kept" && "sc-on")} aria-pressed={filters.view === "kept"} onClick={() => filter({ view: filters.view === "kept" ? "" : "kept" })}>KEPT {keptKeys.length}</button>
          <button type="button" className={classes("sc-act sc-hidbtn", filters.view === "hidden" && "sc-on")} aria-pressed={filters.view === "hidden"} onClick={() => filter({ view: filters.view === "hidden" ? "" : "hidden" })}>HIDDEN {hiddenKeys.length}</button>
          <button type="button" className="sc-act sc-teal" onClick={copyKept}>COPY KEPT</button>
          <button type="button" className="sc-act" onClick={exportPicks}>EXPORT</button>
        </div>
      </div>
      <div className="sc-row2">
        <div className="sc-notes">
          <button type="button" className={classes("sc-note", filters.source === "all" && "sc-on")} aria-pressed={filters.source === "all"} onClick={() => filter({ source: "all" })}>All Notes</button>
          {strip.map((book) => <button key={book.sourceKey} type="button" title={book.label} className={classes("sc-note", filters.source === book.sourceKey && "sc-on")} aria-pressed={filters.source === book.sourceKey}
            onClick={() => filter({ source: book.sourceKey })}>{shorten(book.label)}<span>{book.count}</span></button>)}
        </div>
        <div className="sc-vibe">
          {THEMES.map(([value, label]) => <button key={value} type="button" className={classes(filters.theme === value && "sc-on")} aria-pressed={filters.theme === value} onClick={() => filter({ theme: value })}>{label}</button>)}
        </div>
        <span className="sc-bgs">
          <button type="button" className="sc-act sc-music" title="Your songs and saved combos" onClick={() => openDrawer("songs")}>{tracks?.length === 0 ? "ADD SONGS" : tracks ? `MUSIC · ${tracks.length}` : "MUSIC"}</button>
          <button type="button" className="sc-act" title="New gallery photo behind the cards" onClick={newPhoto}>BG ↻<i>B</i></button>
          <button type="button" className="sc-act sc-mode" title="Photo strength: soft, vivid, off" onClick={cycleMode}>BG: {look.mode.toUpperCase().padEnd(5, "\u00a0")}<i>V</i></button>
        </span>
      </div>
    </header>

    <main ref={wallBox} className="sc-main" inert={covered}>
      {visible.length > 0
        ? <Wall cards={visible} marks={marks} columns={look.columns} viewKey={viewKey} showHidden={filters.view === "hidden"} headerBottom={headerBottom}
            onAction={act} onHover={(cardKey) => { hovered.current = cardKey; }} />
        : <div className="sc-empty">Nothing here with these filters<button type="button" onClick={reset}>SHOW ALL CARDS</button></div>}
    </main>

    <div className="sc-keys" inert={covered}>
      <div className="sc-hints">
        <span><b>1</b>keep</span><span><b>2</b>hide</span><span><b>O</b>full note</span><span><b>C</b>comment</span><span><b>F</b>deck</span>
        <span><b>R</b>shuffle</span><span><b>/</b>search</span><span><b>B</b>new bg</span><span><b>M</b>new song</span><span><b>V</b>bg mode</span><span><b>P</b>peek</span>
      </div>
      {photoOn && photo && <span className="sc-end">
        <button type="button" title="See the whole photo (P)" onClick={() => openPeek(true)}>{photo.badge} · PEEK</button>
        <a href={photo.galleryUrl} target="_blank" rel="noopener" title="Open in the gallery" aria-label="Open this photo in the gallery">↗</a>
      </span>}
    </div>

    <button type="button" className="sc-fab" title="New random gallery photo (B)" onClick={newPhoto}>
      <span key={spin} className={classes("sc-spin", spin > 0 && "sc-go")}>↻</span>NEW BG<i>B</i>
    </button>

    {deck && deckCard && <Deck ref={deckBox} card={deckCard} place={deck} kept={isKept(deckCard.cardKey)} hidden={isHidden(deckCard.cardKey)} showHidden={filters.view === "hidden"}
      inert={note !== null || peek || drawer !== null} photosOn={photoOn} locks={locks} song={playing?.song ?? null} hasSongs={tracks?.length !== 0}
      actions={{
        flip, remix, lock: toggleLock, newPhoto, newSong, songs: () => openDrawer("songs"),
        keep: () => keep(deckCard.cardKey), hide: hideInDeck, note: () => openNote(deckCard.cardKey),
        save: saveCombo, copy: () => copyCombo(deckCard.cardKey, photoOn ? photo : null, playing?.song ?? null),
        exit: closeDeck, peek: () => openPeek(true),
      }} />}

    {playing && <MusicDock playing={playing} small={smallDock && !deckOpen} locked={locks.music} onReturn={() => deckBox.current?.focus({ preventScroll: true })}
      actions={{ next: newSong, lock: () => toggleLock("music"), songs: () => openDrawer("songs"), resize: setSmallDock, stop: () => setPlaying(null) }} />}

    <section ref={peekBox} className="sc-peekbox" role="dialog" aria-modal="true" aria-label="Gallery photo" tabIndex={-1} inert={!peek}
      onClick={(event) => { if (!(event.target as HTMLElement).closest(".sc-p-bar")) openPeek(false); }}>
      <div className="sc-p-bar">
        <b>{photo?.badge}</b><span>{photo?.caption}</span>
        <button type="button" className="sc-act" onClick={newPhoto}>NEW PHOTO<i>B</i></button>
        <a className="sc-act" href={photo?.galleryUrl ?? "/"} target="_blank" rel="noopener">OPEN IN GALLERY ↗</a>
        <button type="button" className="sc-act" onClick={() => openPeek(false)}>BACK<i>P / ESC</i></button>
      </div>
    </section>

    {note && noteCard && <NoteSheet key={note.cardKey} card={noteCard} note={notes[noteCard.sourceKey]} total={perSource.get(noteCard.sourceKey) ?? 1}
      position={notePosition >= 0 ? `${notePosition + 1} / ${noteList.length}` : ""} kept={isKept(note.cardKey)} hidden={isHidden(note.cardKey)}
      comment={marks.get(note.cardKey)?.comment ?? ""} focusComment={note.comment} onComment={(text) => comment(note.cardKey, text)}
      actions={{
        step: stepNote, keep: () => keep(note.cardKey), hide: () => { hide(note.cardKey); },
        copy: () => copy(noteCard.text, "Words copied"), close: closeSheet,
        all: () => { setNote(null); setDeck(null); show({ ...OPEN, source: noteCard.sourceKey }); },
      }} />}

    {drawer && <MusicDrawer ownerUserId={ownerUserId} tab={drawer} tracks={tracks} combos={combos} byKey={byKey} playingId={playing?.song.spotifyId} say={say}
      actions={{ tab: setDrawer, play, replay, copy, copyCombo: (combo) => copyCombo(combo.cardKey, combo.photo, combo.song), close: closeSheet }} />}

    <div className={classes("sc-toast", toast.on && "sc-on")} role="status">{toast.text}</div>
  </div>;
}
