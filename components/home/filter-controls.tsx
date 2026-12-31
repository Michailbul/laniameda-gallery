"use client";

import { useState, type ReactNode } from "react";
import { DropdownMenu, Popover } from "radix-ui";
import { ArrowDownWideNarrow, Check, ListFilter, Minus, Shuffle, SlidersHorizontal, X } from "lucide-react";
import type { SortOrder } from "@/components/gallery/filter-bar";
import type { HomeModel } from "./types";

const SORTS: Array<{ value: SortOrder; label: string; hint: string }> = [
  { value: "newest", label: "Newest", hint: "Last saved first" },
  { value: "featured", label: "Featured", hint: "Starred pieces lead" },
  { value: "shuffle", label: "Shuffle", hint: "A new mix each time" },
];

/**
 * What to show: one chip per kind of piece. A click shows only that kind; a
 * second chip narrows further. Alt-click leaves a kind out.
 */
export function FilterChips({ model, limit, className }: { model: HomeModel; /** Chips before "More". */ limit?: number; className?: string }) {
  const { filters } = model;
  const [all, setAll] = useState(false);
  const items = filters.items.filter((entry) => !entry.missingFolder && entry.kind === "tag");
  const isOn = (id: string) => filters.selected.includes(id) || filters.excluded.includes(id);
  const shown = all || limit === undefined ? items : items.filter((entry, index) => index < limit || isOn(entry._id));
  const kinds = [["image", "Images"], ["video", "Videos"]] as const;
  return (
    <div className={`home-chips ${className ?? ""}`} role="group" aria-label="Show only">
      {kinds.map(([kind, label]) => (
        <button key={kind} type="button" className="home-chip" aria-pressed={filters.mediaKind === kind} onClick={() => filters.setMediaKind(filters.mediaKind === kind ? null : kind)}>{label}</button>
      ))}
      <button type="button" className="home-chip" aria-pressed={filters.likedOnly} onClick={() => filters.setLikedOnly(!filters.likedOnly)}>Liked</button>
      <span className="home-chips-line" aria-hidden />
      {shown.map((entry) => {
        const excluded = filters.excluded.includes(entry._id);
        return (
          <button
            key={entry._id} type="button" className="home-chip" aria-pressed={filters.selected.includes(entry._id)} data-excluded={excluded || undefined}
            title={excluded ? `${entry.label} are left out. Click to bring them back.` : `Only ${entry.label} · Alt-click leaves them out`}
            onClick={(event) => (event.altKey || excluded ? filters.exclude(entry._id) : filters.toggle(entry._id))}
          >
            {excluded ? <Minus aria-hidden /> : null}{entry.label}
          </button>
        );
      })}
      {limit !== undefined && items.length > shown.length + (all ? 1 : 0) || all ? (
        <button type="button" className="home-chip" data-kind="more" aria-expanded={all} onClick={() => setAll((on) => !on)}>{all ? "Fewer" : `${items.length - shown.length} more`}</button>
      ) : null}
      {filters.activeCount > 0 ? (
        <button type="button" className="home-chip" data-kind="clear" onClick={filters.clear}><X aria-hidden />Clear</button>
      ) : null}
    </div>
  );
}

export function SortMenu({ model, className }: { model: HomeModel; className?: string }) {
  const { sortOrder, setSortOrder, onRandomizeIntent } = model.filters;
  const current = SORTS.find((entry) => entry.value === sortOrder)!;
  // A search is in order of how well it matches; no other order applies.
  if (model.search.steps.length > 0) return null;
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <button type="button" className={className ?? "home-button"} data-quiet aria-label={`Order: ${current.label}`}><ArrowDownWideNarrow aria-hidden /><span>{current.label}</span></button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="home home-menu" align="end" sideOffset={6} collisionPadding={12}>
          {SORTS.map((entry) => (
            <DropdownMenu.Item
              key={entry.value}
              className="home-menu-item"
              onPointerEnter={entry.value === "shuffle" ? onRandomizeIntent : undefined}
              onFocus={entry.value === "shuffle" ? onRandomizeIntent : undefined}
              onSelect={() => setSortOrder(entry.value)}
            >
              <span className="home-menu-text">{entry.label}<small>{entry.hint}</small></span>
              {entry.value === sortOrder ? <Check className="home-menu-tick" aria-hidden /> : null}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** One-click masonry randomizer: shuffles at once and preloads the next deal on hover. */
export function RandomizeButton({ model, className }: { model: HomeModel; className?: string }) {
  const { sortOrder, randomize, onRandomizeIntent } = model.filters;
  if (model.search.steps.length > 0) return null;
  const active = sortOrder === "shuffle";
  return (
    <button
      type="button"
      className={className ?? "home-button"}
      data-quiet={!active || undefined}
      data-on={active || undefined}
      aria-pressed={active}
      title={active ? "Reshuffle the masonry grid" : "Randomize the masonry grid"}
      onPointerEnter={onRandomizeIntent}
      onFocus={onRandomizeIntent}
      onClick={randomize}
    >
      <Shuffle aria-hidden />
      <span>{active ? "Reshuffle" : "Randomize"}</span>
    </button>
  );
}

/** Size of the pictures: left is more of them, right is bigger. */
export function SizeSlider({ model }: { model: HomeModel }) {
  const { zoom, setZoom } = model.filters;
  return (
    <label className="home-size" title="Picture size">
      <span className="sr-only">Picture size</span>
      <span aria-hidden data-small />
      <input type="range" min={0.4} max={1} step={0.05} value={zoom} onChange={(event) => setZoom(Number(event.target.value))} />
      <span aria-hidden data-large />
    </label>
  );
}

/** The rest of the view's settings: saved views, leave-out, similar, chips, publishing. */
export function MoreFilters({ model, children }: { model: HomeModel; children?: ReactNode }) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button type="button" className="home-icon-button" aria-label="View options" title="View options">{children ?? <SlidersHorizontal aria-hidden />}</button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="home home-menu home-more" align="end" sideOffset={6} collisionPadding={12}>{model.filters.more}</Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** Chips on the left, order, size and options on the right. */
export function FilterBar({ model, limit = 7, className }: { model: HomeModel; limit?: number; className?: string }) {
  return (
    <div className={`home-filterbar ${className ?? ""}`}>
      <FilterChips model={model} limit={limit} />
      <div className="home-filterbar-side">
        <RandomizeButton model={model} />
        <SortMenu model={model} />
        <SizeSlider model={model} />
        <MoreFilters model={model} />
      </div>
    </div>
  );
}

/**
 * The calm filter row: one Filter control holds every kind of piece, and only
 * what is on stands in view, each removable. Order, size and options sit on
 * the right; with only a handful of pieces they step aside.
 */
export function FilterRow({ model, className, children, few = false }: {
  model: HomeModel;
  className?: string;
  /** Extra controls after the filter, such as a style picker. */
  children?: ReactNode;
  /** Only a few pieces: keep just the filter and the options. */
  few?: boolean;
}) {
  const { filters } = model;
  const label = (id: string) => filters.items.find((entry) => entry._id === id)?.label ?? "Tag";
  const on: Array<{ key: string; text: string; out?: boolean; remove: () => void }> = [
    ...(filters.mediaKind ? [{ key: "kind", text: filters.mediaKind === "image" ? "Images" : "Videos", remove: () => filters.setMediaKind(null) }] : []),
    ...(filters.likedOnly ? [{ key: "liked", text: "Liked", remove: () => filters.setLikedOnly(false) }] : []),
    ...filters.selected.map((id) => ({ key: `s-${id}`, text: label(id), remove: () => filters.toggle(id) })),
    ...filters.excluded.map((id) => ({ key: `x-${id}`, text: `No ${label(id).toLowerCase()}`, out: true, remove: () => filters.exclude(id) })),
  ];
  return (
    <div className={`home-filterrow ${className ?? ""}`} data-few={few || undefined}>
      <div className="home-filterrow-main">
        <FilterMenu model={model} />
        {children}
        {on.map((entry) => (
          <button key={entry.key} type="button" className="home-chip" data-on data-excluded={entry.out || undefined} onClick={entry.remove} aria-label={`Remove ${entry.text}`}>
            {entry.text}<X aria-hidden />
          </button>
        ))}
        {on.length > 1 ? <button type="button" className="home-button" data-quiet onClick={filters.clear}>Clear</button> : null}
      </div>
      <div className="home-filterbar-side">
        {few ? null : <RandomizeButton model={model} />}
        {few ? null : <SortMenu model={model} />}
        {few ? null : <SizeSlider model={model} />}
        <MoreFilters model={model} />
      </div>
    </div>
  );
}

/** Every kind of piece in one menu. Click shows only that kind; the minus, or Alt-click, leaves it out. */
export function FilterMenu({ model }: { model: HomeModel }) {
  const { filters } = model;
  const [query, setQuery] = useState("");
  const items = filters.items.filter((entry) => !entry.missingFolder && entry.kind === "tag");
  const q = query.trim().toLowerCase();
  const shown = q ? items.filter((entry) => entry.label.toLowerCase().includes(q)) : items;
  const count = filters.activeCount;
  return (
    <Popover.Root onOpenChange={(open) => { if (!open) setQuery(""); }}>
      <Popover.Trigger asChild>
        <button type="button" className="home-filter-trigger" data-on={count > 0 || undefined} aria-label={count > 0 ? `Filter, ${count} on` : "Filter"}>
          <ListFilter aria-hidden />Filter{count > 0 ? <span className="home-filter-count">{count}</span> : null}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="home home-menu home-filter-menu" align="start" sideOffset={6} collisionPadding={12}>
          <div className="home-filter-kinds" role="group" aria-label="Show only">
            <button type="button" className="home-chip" aria-pressed={filters.mediaKind === "image"} onClick={() => filters.setMediaKind(filters.mediaKind === "image" ? null : "image")}>Images</button>
            <button type="button" className="home-chip" aria-pressed={filters.mediaKind === "video"} onClick={() => filters.setMediaKind(filters.mediaKind === "video" ? null : "video")}>Videos</button>
            <button type="button" className="home-chip" aria-pressed={filters.likedOnly} onClick={() => filters.setLikedOnly(!filters.likedOnly)}>Liked</button>
          </div>
          {items.length > 8 ? (
            <input className="home-input home-filter-find" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a kind" aria-label="Find a kind" />
          ) : null}
          <div className="home-filter-list" role="group" aria-label="Kinds of piece">
            {shown.map((entry) => {
              const selected = filters.selected.includes(entry._id);
              const excluded = filters.excluded.includes(entry._id);
              return (
                <div key={entry._id} className="home-filter-item" data-on={selected || undefined} data-excluded={excluded || undefined}>
                  <button
                    type="button" aria-pressed={selected}
                    title={`Only ${entry.label} · Alt-click leaves them out`}
                    onClick={(event) => (event.altKey || excluded ? filters.exclude(entry._id) : filters.toggle(entry._id))}
                  >
                    <span className="home-filter-box" aria-hidden>{selected ? <Check /> : excluded ? <Minus /> : null}</span>
                    <span>{excluded ? `No ${entry.label.toLowerCase()}` : entry.label}</span>
                  </button>
                  <button type="button" className="home-filter-out" aria-pressed={excluded} aria-label={excluded ? `Bring back ${entry.label}` : `Leave out ${entry.label}`} title={excluded ? "Bring back" : "Leave out"} onClick={() => filters.exclude(entry._id)}>
                    <Minus aria-hidden />
                  </button>
                </div>
              );
            })}
            {shown.length === 0 ? <p className="home-filter-none">No kind named “{query.trim()}”</p> : null}
          </div>
          {count > 0 ? (
            <div className="home-filter-foot"><button type="button" className="home-button" data-quiet onClick={filters.clear}>Clear all</button></div>
          ) : null}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
