"use client";

/* eslint-disable @next/next/no-img-element */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useAction } from "convex/react";
import { Dialog } from "radix-ui";
import { ArrowRight, Clock, CornerDownLeft, Globe, Loader2, Plus, Search, X } from "lucide-react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import { collectionNameMatches } from "@/lib/collection-worlds";
import { Cover, sizeLabel } from "./cover-wall";
import { paletteSearchArgs, rememberedSearch } from "./search-page";
import type { HomeCollection, HomeModel, HomePlace } from "./types";

type Piece = FunctionReturnType<typeof api.semanticSearch.searchAssetsPage>["results"][number];
type Row = {
  id: string;
  group: string;
  layout: "row" | "piece" | "cover";
  onPick: () => void;
  body: ReactNode;
  label: string;
};

const TYPING_PAUSE_MS = 220;
const MAX_PLACES = 7;
const MAX_PIECES = 14;

/** Names that start with the words come first, worlds before folders, big before small. */
const matchCollections = (all: HomeCollection[], text: string) => {
  const needle = text.trim().toLowerCase();
  const rank = (entry: HomeCollection) => {
    const name = entry.name.toLowerCase();
    const starts = name === needle ? 0 : name.startsWith(needle) ? 1 : name.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(needle)) ? 2 : 3;
    return starts * 4 + (entry.isWorld ? 0 : entry.parentId ? 2 : 1);
  };
  return all
    .filter((entry) => collectionNameMatches(entry.name, text))
    .sort((left, right) => rank(left) - rank(right) || right.childCount + right.count - (left.childCount + left.count))
    .slice(0, MAX_PLACES);
};

/** The live pieces for what is typed. Keeps the last answer up while the next loads. */
function usePieces(model: HomeModel, ownerUserId: string, steps: string[], everywhere: boolean, open: boolean) {
  const run = useAction(api.semanticSearch.searchAssetsPage);
  const { folders, scope } = model.search;
  const args = useMemo(
    () => (open && steps.length > 0 ? paletteSearchArgs({ ownerUserId, steps, folders, scope: everywhere ? null : scope }) : null),
    [everywhere, folders, open, ownerUserId, scope, steps],
  );
  const key = args ? JSON.stringify(args) : "";
  const [answer, setAnswer] = useState<{ key: string; pieces: Piece[]; failed?: boolean }>({ key: "", pieces: [] });
  useEffect(() => {
    if (!key) return;
    let stale = false;
    const timer = window.setTimeout(() => {
      rememberedSearch(JSON.parse(key) as NonNullable<typeof args>, run)
        .then(({ results }) => { if (!stale) setAnswer({ key, pieces: results }); })
        .catch(() => { if (!stale) setAnswer({ key, pieces: [], failed: true }); });
    }, TYPING_PAUSE_MS);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [key, run]);
  return {
    asked: Boolean(key),
    pieces: key ? answer.pieces : [],
    loading: Boolean(key) && answer.key !== key,
    failed: Boolean(key) && answer.key === key && Boolean(answer.failed),
  };
}

export function SearchPalette({ model, ownerUserId, open, onOpenChange, onOpenPiece }: {
  model: HomeModel;
  ownerUserId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenPiece: (assetId: string) => void;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="home home-scrim" />
        <Dialog.Content className="home home-palette" aria-describedby={undefined} onOpenAutoFocus={(event) => event.preventDefault()}>
          <Dialog.Title className="sr-only">Search</Dialog.Title>
          <PaletteBody model={model} ownerUserId={ownerUserId} close={() => onOpenChange(false)} onOpenPiece={onOpenPiece} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function PaletteBody({ model, ownerUserId, close, onOpenPiece }: {
  model: HomeModel; ownerUserId: string; close: () => void; onOpenPiece: (assetId: string) => void;
}) {
  const { search } = model;
  const [text, setText] = useState("");
  // The kept steps are edited here and only reach the grid with Enter.
  const [steps, setSteps] = useState(search.steps);
  const [everywhere, setEverywhere] = useState(false);
  const [picked, setPicked] = useState<{ key: string; index: number }>({ key: "", index: 0 });
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  useEffect(() => input.current?.focus(), []);

  const typed = text.trim();
  const thread = useMemo(() => (typed ? [...steps, typed] : steps), [steps, typed]);
  const scope = everywhere ? null : search.scope;
  const live = usePieces(model, ownerUserId, thread, everywhere, true);
  const words = thread.join(", ");

  const rows: Row[] = [];
  const add = (row: Row) => rows.push(row);
  const leave = (action: () => void) => () => { action(); close(); };
  const show = (options?: { everywhere?: boolean }) => leave(() => search.run(thread, { everywhere: options?.everywhere ?? everywhere }));

  const placeRow = (entry: HomeCollection, group: string): Row => {
    const parent = entry.parentId ? model.all.find((other) => other.id === entry.parentId) : undefined;
    return {
      id: `open-${entry.id}`, group, layout: "row", label: entry.name, onPick: leave(() => model.open(entry.id)),
      body: (
        <>
          <span className="home-row-cover"><Cover covers={entry.covers} eager /></span>
          <span className="home-row-name">{entry.name}{parent ? <small>in {parent.name}</small> : null}</span>
          <span className="home-row-side">{sizeLabel(entry)}</span>
        </>
      ),
    };
  };
  const pageRow = (place: HomePlace, group: string): Row => ({
    id: `page-${place.key}`, group, layout: "row", label: place.label,
    onPick: leave(() => (place.href ? window.location.assign(place.href) : place.onOpen?.())),
    body: <><span className="home-row-icon"><place.icon aria-hidden /></span><span className="home-row-name">{place.label}{place.hint ? <small>{place.hint}</small> : null}</span></>,
  });

  if (typed) {
    const places = matchCollections(model.all, typed);
    const strong = places[0] && !places[0].parentId && places[0].name.toLowerCase().startsWith(typed.toLowerCase()) ? places[0] : null;
    const piecesRow: Row = {
      id: "show", group: "Pieces", layout: "row", label: `Show pieces for ${words}`, onPick: show(),
      body: (
        <>
          <span className="home-row-icon"><Search aria-hidden /></span>
          <span className="home-row-name">Show pieces for “{words}”{scope ? <small>in {scope.name}</small> : null}</span>
          <span className="home-row-side">{live.loading ? <Loader2 className="home-spin" aria-hidden /> : <kbd className="home-kbd"><CornerDownLeft aria-hidden /></kbd>}</span>
        </>
      ),
    };
    const everywhereRow: Row | null = scope
      ? {
          id: "show-all", group: "Pieces", layout: "row", label: "Search every world", onPick: show({ everywhere: true }),
          body: <><span className="home-row-icon"><Globe aria-hidden /></span><span className="home-row-name">Search every world for “{words}”</span><span className="home-row-side"><kbd className="home-kbd">⌘ ↵</kbd></span></>,
        }
      : null;
    // A world whose name starts with the words is what Enter opens; otherwise Enter shows pieces.
    if (strong) places.forEach((entry) => add(placeRow(entry, "Worlds and collections")));
    add(piecesRow);
    if (everywhereRow) add(everywhereRow);
    const filters = model.filters.items.filter((entry) => entry.kind === "tag" && !entry.missingFolder && collectionNameMatches(entry.label, typed)).slice(0, 3);
    for (const entry of filters) {
      add({
        id: `filter-${entry._id}`, group: "Pieces", layout: "row", label: `Only ${entry.label}`,
        onPick: leave(() => { if (!model.filters.selected.includes(entry._id)) model.filters.toggle(entry._id); }),
        body: <><span className="home-row-icon"><Plus aria-hidden /></span><span className="home-row-name">Only {entry.label.toLowerCase()}</span><span className="home-row-side">{entry.count?.toLocaleString("en-US")}</span></>,
      });
    }
    for (const piece of live.pieces.slice(0, MAX_PIECES)) {
      add({
        id: `piece-${piece._id}`, group: "Best matches", layout: "piece", label: piece.promptText?.slice(0, 80) || "Piece",
        onPick: leave(() => onOpenPiece(piece._id)),
        body: <img src={piece.thumbUrl ?? piece.url ?? ""} alt="" loading="lazy" decoding="async" />,
      });
    }
    if (!strong) places.forEach((entry) => add(placeRow(entry, "Worlds and collections")));
    [...model.main, ...model.library, ...model.tools, ...model.account, ...model.archivedPages]
      .filter((place) => collectionNameMatches(place.label, typed)).slice(0, 3)
      .forEach((place) => add(pageRow(place, "Pages")));
  } else {
    if (steps.length > 0) {
      add({
        id: "show", group: "Search", layout: "row", label: `Show pieces for ${words}`, onPick: show(),
        body: <><span className="home-row-icon"><Search aria-hidden /></span><span className="home-row-name">Show pieces for “{words}”</span><span className="home-row-side"><kbd className="home-kbd"><CornerDownLeft aria-hidden /></kbd></span></>,
      });
    }
    if (search.steps.length > 0 && steps.length === 0) {
      add({
        id: "clear", group: "Search", layout: "row", label: "Clear the search", onPick: leave(search.clear),
        body: <><span className="home-row-icon"><X aria-hidden /></span><span className="home-row-name">Clear the search</span><span className="home-row-side"><kbd className="home-kbd"><CornerDownLeft aria-hidden /></kbd></span></>,
      });
    }
    search.history.slice(0, 5).forEach((past, index) =>
      add({
        id: `past-${index}`, group: "Recent", layout: "row", label: past.join(", "), onPick: leave(() => search.run(past)),
        body: <><span className="home-row-icon"><Clock aria-hidden /></span><span className="home-row-name">{past.join(", ")}</span></>,
      }),
    );
    model.worlds.slice(0, 12).forEach((entry) =>
      add({
        id: `world-${entry.id}`, group: "Worlds", layout: "cover", label: entry.name, onPick: leave(() => model.open(entry.id)),
        body: <><Cover covers={entry.covers} eager /><span>{entry.name}</span></>,
      }),
    );
  }

  // The highlight belongs to one list: a new list starts from its first row.
  const listKey = `${words}|${typed ? "typed" : "idle"}|${everywhere}`;
  // Before anything is typed nothing is chosen: a stray Enter opens nothing.
  const index = picked.key === listKey ? Math.min(picked.index, rows.length - 1) : typed || steps.length > 0 ? 0 : -1;
  const move = (next: number) => {
    const clamped = Math.max(0, Math.min(rows.length - 1, next));
    setPicked({ key: listKey, index: clamped });
    list.current?.querySelector(`[data-index="${clamped}"]`)?.scrollIntoView({ block: "nearest" });
  };
  /** Up and down in a picture block go by line, not by one. */
  const moveLine = (direction: 1 | -1) => {
    const row = rows[index];
    if (!row) return move(direction > 0 ? 0 : rows.length - 1);
    if (row.layout === "row") return move(index + direction);
    const here = list.current?.querySelector(`[data-index="${index}"]`)?.getBoundingClientRect();
    if (!here) return move(index + direction);
    for (let next = index + direction; next >= 0 && next < rows.length; next += direction) {
      const box = list.current?.querySelector(`[data-index="${next}"]`)?.getBoundingClientRect();
      if (!box) break;
      const otherLine = direction > 0 ? box.top >= here.bottom - 4 : box.bottom <= here.top + 4;
      if (otherLine && (rows[next]!.group !== row.group || (box.left <= here.left + here.width / 2 && box.right >= here.left + here.width / 2) || (direction > 0 && next === rows.length - 1))) return move(next);
    }
    return move(direction > 0 ? rows.length - 1 : 0);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") { event.preventDefault(); moveLine(1); }
    else if (event.key === "ArrowUp") { event.preventDefault(); moveLine(-1); }
    else if ((event.key === "ArrowRight" || event.key === "ArrowLeft") && rows[index]?.layout !== "row" && index > 0) {
      event.preventDefault();
      move(index + (event.key === "ArrowRight" ? 1 : -1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      if ((event.metaKey || event.ctrlKey) && thread.length > 0) show({ everywhere: true })();
      else rows[index]?.onPick();
    } else if (event.key === "Backspace" && text === "") {
      if (steps.length > 0) { event.preventDefault(); setSteps(steps.slice(0, -1)); }
      else if (scope) { event.preventDefault(); setEverywhere(true); }
    } else if (event.key === "Escape" && text !== "") {
      event.preventDefault();
      event.stopPropagation();
      setText("");
    }
  };

  const groups = rows.reduce<Array<{ label: string; layout: Row["layout"]; rows: Array<{ row: Row; index: number }> }>>((all, row, at) => {
    const open = all.at(-1);
    if (open && open.label === row.group && open.layout === row.layout) open.rows.push({ row, index: at });
    else all.push({ label: row.group, layout: row.layout, rows: [{ row, index: at }] });
    return all;
  }, []);

  return (
    <>
      <div className="home-palette-field">
        <Search aria-hidden />
        {scope ? (
          <button type="button" className="home-chip" data-kind="place" onClick={() => { setEverywhere(true); input.current?.focus(); }} aria-label={`Search every world, not only ${scope.name}`}>
            In {scope.name}<X aria-hidden />
          </button>
        ) : null}
        {steps.map((step, at) => (
          <button key={`${at}-${step}`} type="button" className="home-chip" aria-label={`Remove ${step}`}
            onClick={() => { setSteps(steps.filter((_, other) => other !== at)); input.current?.focus(); }}>
            {step}<X aria-hidden />
          </button>
        ))}
        <input
          ref={input} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={onKeyDown}
          role="combobox" aria-expanded aria-controls={listId} aria-activedescendant={rows[index] ? `${listId}-${index}` : undefined}
          aria-label="Search pieces, worlds and pages" autoComplete="off" spellCheck={false} enterKeyHint="search"
          placeholder={steps.length > 0 ? "Narrow it down" : scope ? `Search ${scope.name}` : "Search pieces, worlds, anything"}
        />
        <button type="button" className="home-kbd home-palette-close" onClick={close} aria-label="Close search">Esc</button>
      </div>
      <div ref={list} id={listId} role="listbox" aria-label="Results" className="home-palette-list">
        {groups.map((group) => (
          <section key={`${group.label}-${group.rows[0]!.index}`} aria-label={group.label} data-layout={group.layout}>
            <h3>{group.label}</h3>
            <div className="home-palette-rows">
              {group.rows.map(({ row, index: at }) => (
                <div key={row.id} id={`${listId}-${at}`} role="option" aria-selected={at === index} aria-label={row.label} data-index={at}
                  className={`home-palette-${row.layout}`} onPointerMove={() => { if (at !== index) setPicked({ key: listKey, index: at }); }} onClick={row.onPick}>
                  {row.body}
                </div>
              ))}
            </div>
          </section>
        ))}
        {typed && live.asked && !live.loading && live.pieces.length === 0 ? (
          <p className="home-palette-note">{live.failed ? "Search is not answering right now. Try again in a moment." : `No pieces match “${words}”${scope ? ` in ${scope.name}` : ""}.`}</p>
        ) : null}
      </div>
      <div className="home-palette-foot" aria-hidden>
        <span><kbd className="home-kbd">↑</kbd><kbd className="home-kbd">↓</kbd> choose</span>
        <span><kbd className="home-kbd">↵</kbd> open</span>
        {search.scope ? <span><kbd className="home-kbd">⌘ ↵</kbd> every world</span> : null}
        <span className="home-palette-tip">Try “rainy street, no cars” <ArrowRight aria-hidden /></span>
      </div>
    </>
  );
}
