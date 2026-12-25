"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import Link from "next/link";
import { ChevronDown, Plus, Search, Wrench } from "lucide-react";
import { AskDialog } from "./ask-dialog";
import { Cover, CoverWall, CoverWallSkeleton, openProps } from "./cover-wall";
import { FilterRow } from "./filter-controls";
import { FolderSteps, MoreFolders, StylePicker, WorldWall } from "./world-wall";
import { useHomeLeft, type HomePageProps } from "./home-shell";
import { Crumbs, OpenCollectionMenu, SearchField, SearchSummary, WorldTabs } from "./page-parts";
import { PlacesMenu, ProfileMenu } from "./profile-menu";
import type { HomeCollection, HomeModel } from "./types";
import "./home-page.css";

/** Big rows for the worlds: about three across on a laptop, four on a wide screen. */
const worldRow = (width: number) => (width < 900 ? width * 0.36 : Math.min(460, Math.max(250, width * 0.245)));
const collectionRow = (width: number) => (width < 900 ? 150 : Math.min(210, Math.max(160, width * 0.11)));

/**
 * The main page. No side panel: one quiet bar on top, the pictures take the rest
 * of the screen. Any world is a click away through the covers under the bar's
 * world switcher.
 */
export function HomePage({ model, children }: HomePageProps) {
  useHomeLeft("0px");
  const [creating, setCreating] = useState(false);
  const { view } = model;
  return (
    <div className="v2">
      <Bar model={model} onCreate={model.createCollection ? () => setCreating(true) : undefined} />
      <div className="v2-page" data-home-scroll data-view={view}>
        {model.picking}
        {view === "home" ? <HomeTop model={model} onCreate={model.createCollection ? () => setCreating(true) : undefined} /> : null}
        {view === "pieces" ? (
          <header className="v2-head">
            <h1>{model.title}</h1>
          </header>
        ) : null}
        {view === "collection" ? <Band model={model} /> : null}
        {view === "place" ? null : model.notices}
        {model.showFilters ? (
          <div className="v2-filters">
            <SearchSummary model={model} />
            <FilterRow model={model} few={view === "collection" && Boolean(model.folder) && (model.folder?.count ?? 0) <= 12 && model.filters.activeCount === 0}>
              <StylePicker model={model} />
            </FilterRow>
          </div>
        ) : null}
        {view === "collection" && model.showGroups && model.groups.length > 0 ? (
          <div className="v2-folders"><WorldWall key={model.folder?.id ?? model.root?.id ?? "none"} model={model} groups={model.groups} /></div>
        ) : null}
        {children}
        {view === "collection" ? <div className="v2-folders"><MoreFolders model={model} /></div> : null}
      </div>
      {creating && model.createCollection ? (
        <AskDialog
          title="New collection"
          field="Name"
          confirm="Create"
          onClose={() => setCreating(false)}
          onConfirm={async (name) => {
            const id = await model.createCollection?.(name);
            if (!id) throw new Error("The collection could not be created.");
            model.open(id);
          }}
        />
      ) : null}
    </div>
  );
}

/* The bar */

function Bar({ model, onCreate }: { model: HomeModel; onCreate?: () => void }) {
  const [switching, setSwitching] = useState(false);
  const pieces = model.main.find((place) => place.key === "pieces");
  const inspiration = model.main.find((place) => place.key === "inspiration");
  const libraryActive = model.view === "place" && model.library.some((place) => place.active);
  return (
    <header className="v2-bar">
      <div className="v2-bar-start">
        <Link
          className="v2-brand"
          href="/"
          prefetch={false}
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey) return;
            event.preventDefault();
            model.goHome();
          }}
        >
          Laniameda
        </Link>
        <nav className="v2-nav" aria-label="Main">
          <WorldSwitcher model={model} open={switching} onOpenChange={setSwitching} onCreate={onCreate} />
          {pieces ? (
            <button type="button" className="v2-tab" aria-current={pieces.active ? "page" : undefined} onClick={pieces.onOpen}>
              {pieces.label}
            </button>
          ) : null}
          {inspiration ? (
            <button type="button" className="v2-tab" aria-current={inspiration.active ? "page" : undefined} onClick={inspiration.onOpen}>
              {inspiration.label}
            </button>
          ) : null}
          <PlacesMenu label="Library" places={model.library} className="v2-tab" align="start">
            <span data-active={libraryActive || undefined}>Library</span>
            <ChevronDown aria-hidden />
          </PlacesMenu>
        </nav>
      </div>
      <SearchField model={model} className="v2-search" />
      <div className="v2-bar-end">
        <PlacesMenu label="Tools" places={model.tools} className="v2-tab v2-tools" align="end">
          <Wrench aria-hidden />
          <span>Tools</span>
        </PlacesMenu>
        <button type="button" className="home-button v2-add" onClick={model.addPieces} aria-label="Add pieces">
          <Plus aria-hidden />
          <span>Add</span>
        </button>
        <ProfileMenu model={model} />
      </div>
    </header>
  );
}

/* The world switcher: a sheet of covers under the bar */

type Entry = { item: HomeCollection; section: string; parent?: string };

function WorldSwitcher({ model, open, onOpenChange, onCreate }: {
  model: HomeModel; open: boolean; onOpenChange: (open: boolean) => void; onCreate?: () => void;
}) {
  const { root, view } = model;
  const button = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const close = (focusBack = true) => {
    refocus.current = focusBack;
    onOpenChange(false);
  };
  // Back to the button once the sheet has gone, so Escape leaves the keyboard where it was.
  useEffect(() => {
    if (open || !refocus.current) return;
    refocus.current = false;
    button.current?.focus();
  }, [open]);
  return (
    <>
      <button
        ref={button}
        type="button"
        className="v2-tab v2-switch"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-current={view === "home" ? "page" : undefined}
        data-world={root ? true : undefined}
        aria-label={root ? `${root.name}, switch world` : "Worlds, switch world"}
        onClick={() => onOpenChange(!open)}
      >
        {root ? (
          <>
            <span className="v2-switch-thumb"><Cover key={root.id} covers={root.covers} eager /></span>
            <span className="v2-switch-name">{root.name}</span>
          </>
        ) : (
          <span>Worlds</span>
        )}
        <ChevronDown aria-hidden data-turn={open || undefined} />
      </button>
      {open ? <SwitchSheet model={model} onClose={close} onCreate={onCreate} /> : null}
    </>
  );
}

const norm = (text: string) => text.toLocaleLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "");

function SwitchSheet({ model, onClose, onCreate }: { model: HomeModel; onClose: (focusBack?: boolean) => void; onCreate?: () => void }) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const byId = useMemo(() => new Map(model.all.map((entry) => [entry.id, entry])), [model.all]);

  const entries = useMemo<Entry[]>(() => {
    const q = norm(query.trim());
    const hit = (entry: HomeCollection) => !q || norm(entry.name).includes(q);
    const out: Entry[] = [
      ...model.worlds.filter(hit).map((item) => ({ item, section: "Worlds" })),
      ...model.collections.filter(hit).map((item) => ({ item, section: "Collections" })),
    ];
    if (q) {
      out.push(...model.rest.filter(hit).map((item) => ({ item, section: "Collections" })));
      out.push(
        ...model.all
          .filter((entry) => entry.parentId && hit(entry))
          .slice(0, 30)
          .map((item) => ({ item, section: "Folders", parent: byId.get(item.parentId!)?.name })),
      );
    }
    return out;
  }, [byId, model.all, model.collections, model.rest, model.worlds, query]);

  const openIndex = entries.findIndex(({ item }) => item.id === (model.folder?.id ?? model.root?.id));
  const [active, setActive] = useState(Math.max(0, openIndex));
  const current = Math.min(active, Math.max(0, entries.length - 1));

  useLayoutEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${current}"]`)?.scrollIntoView({ block: "nearest" });
  }, [current]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); onClose(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const choose = (entry: Entry | undefined) => {
    if (!entry) return;
    model.open(entry.item.id);
    onClose(false);
  };

  /** Arrow keys move by what the eye sees: the nearest cover in the row above or below. */
  const move = (key: string) => {
    if (entries.length === 0) return;
    if (key === "ArrowLeft") return setActive(Math.max(0, current - 1));
    if (key === "ArrowRight") return setActive(Math.min(entries.length - 1, current + 1));
    const nodes = [...(list.current?.querySelectorAll<HTMLElement>("[data-index]") ?? [])];
    const from = nodes[current]?.getBoundingClientRect();
    if (!from) return;
    const down = key === "ArrowDown";
    let best = -1;
    let bestScore = Infinity;
    nodes.forEach((node, index) => {
      const rect = node.getBoundingClientRect();
      const dy = rect.top - from.top;
      if (down ? dy <= 4 : dy >= -4) return;
      const score = Math.abs(dy) * 10 + Math.abs(rect.left + rect.width / 2 - (from.left + from.width / 2));
      if (score < bestScore) { bestScore = score; best = index; }
    });
    if (best >= 0) setActive(best);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key.startsWith("Arrow")) {
      if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && query && event.currentTarget.selectionStart !== query.length) return;
      event.preventDefault();
      move(event.key);
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(entries[current]);
    }
  };

  const sections = ["Worlds", "Collections", "Folders"].map((name) => ({
    name,
    items: entries.map((entry, index) => ({ entry, index })).filter(({ entry }) => entry.section === name),
  })).filter((section) => section.items.length > 0);

  return (
    <>
      <div className="v2-scrim" onMouseDown={() => onClose()} aria-hidden />
      <div className="v2-sheet" role="dialog" aria-label="Switch world">
        <div className="v2-sheet-inner">
          <div className="v2-sheet-head">
            <label className="v2-sheet-field">
              <Search aria-hidden />
              <input
                ref={input}
                value={query}
                onChange={(event) => { setQuery(event.target.value); setActive(0); }}
                onKeyDown={onKeyDown}
                placeholder="Go to a world or collection"
                aria-label="Go to a world or collection"
                role="combobox"
                aria-expanded="true"
                aria-controls="v2-sheet-list"
                aria-activedescendant={entries[current] ? `v2-opt-${entries[current]!.item.id}` : undefined}
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <div className="v2-sheet-actions">
              {onCreate ? (
                <button type="button" className="home-button" data-quiet onClick={() => { onClose(false); onCreate(); }}>
                  <Plus aria-hidden />New collection
                </button>
              ) : null}
              <button type="button" className="home-button" data-quiet onClick={() => { onClose(false); model.goHome(); }}>All worlds</button>
              <kbd className="home-kbd">Esc</kbd>
            </div>
          </div>
          <div className="v2-sheet-list" id="v2-sheet-list" role="listbox" aria-label="Worlds and collections" ref={list}>
            {sections.length === 0 && !model.ready ? (
              <div className="v2-sheet-grid" aria-busy="true" aria-label="Loading worlds">
                {Array.from({ length: 8 }, (_, index) => <span key={index} className="v2-sheet-ghost" />)}
              </div>
            ) : sections.length === 0 ? <p className="v2-sheet-empty">Nothing named “{query.trim()}”</p> : null}
            {sections.map((section) => (
              <section key={section.name} role="group" aria-label={section.name} data-section={section.name}>
                <h3>{section.name}</h3>
                <div className="v2-sheet-grid">
                  {section.items.map(({ entry, index }) => {
                    const { item } = entry;
                    const here = item.id === (model.folder?.id ?? model.root?.id);
                    return (
                      <a
                        key={item.id}
                        id={`v2-opt-${item.id}`}
                        role="option"
                        aria-selected={index === current}
                        data-index={index}
                        data-here={here || undefined}
                        className="v2-sheet-item"
                        tabIndex={-1}
                        {...openProps(model, item, () => onClose(false))}
                        onMouseMove={() => { if (index !== current) setActive(index); }}
                      >
                        <span className="v2-sheet-cover"><Cover covers={item.covers} eager={index < 24} /></span>
                        <span className="v2-sheet-name">{item.name}</span>
                        {entry.parent ? <span className="v2-sheet-parent">{entry.parent}</span> : null}
                      </a>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

/* Home */

function HomeTop({ model, onCreate }: { model: HomeModel; onCreate?: () => void }) {
  return (
    <>
      <h1 className="sr-only">Worlds</h1>
      <div className="v2-wall v2-wall-worlds">
        {model.ready
          ? <CoverWall model={model} items={model.worlds} label="Worlds" rowHeight={worldRow} gap={10} eagerCount={8} />
          : <CoverWallSkeleton rows={2} perRow={3} />}
      </div>
      {model.collections.length > 0 || !model.ready ? (
        <section className="v2-section">
          <header className="v2-section-head">
            <h2>Collections</h2>
            {onCreate ? <button type="button" className="home-button" data-quiet onClick={onCreate}><Plus aria-hidden />New collection</button> : null}
          </header>
          <div className="v2-wall">
            {model.ready
              ? <CoverWall model={model} items={model.collections} label="Collections" rowHeight={collectionRow} caption="under" captionHeight={34} maxRows={2} />
              : <CoverWallSkeleton rows={1} perRow={6} />}
          </div>
        </section>
      ) : null}
      <header className="v2-section-head v2-latest">
        <h2>Latest pieces</h2>
      </header>
    </>
  );
}

/* An open world */

function Band({ model }: { model: HomeModel }) {
  const { root, folder } = model;
  const open = folder ?? root;
  const description = open?.description?.trim();
  const own = folder?.covers.length ? folder.covers : root?.covers ?? [];
  // The band is very wide: a wide picture fits it. A tall one would show a
  // strip of someone's shirt, so it gives its colours instead.
  const wide = folder ? own.find((cover) => (cover.width ?? 16) / (cover.height ?? 9) >= 1.3) : own[0];
  const covers = wide ? [wide, ...own.filter((cover) => cover !== wide)] : own;
  if (!root) {
    return <div className="v2-band" data-loading aria-busy="true"><span className="v2-band-shade" /></div>;
  }
  return (
    <header className="v2-band" data-folder={folder ? true : undefined} data-bare={covers.length === 0 || undefined} data-soft={(folder && !wide) || undefined}>
      <span className="v2-band-media"><Cover key={open?.id} covers={covers} eager /></span>
      <span className="v2-band-shade" aria-hidden />
      <div className="v2-band-tools">
        {model.extras}
        <FolderSteps model={model} className="v2-band-steps" />
        <OpenCollectionMenu model={model} className="v2-band-menu" />
      </div>
      <div className="v2-band-body">
        <Crumbs model={model} className="v2-crumbs" />
        <h1>{model.title}</h1>
        {description ? <Description key={open?.id} text={description} /> : null}
        <WorldTabs model={model} className="v2-band-tabs" />
      </div>
    </header>
  );
}

function Description({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [long, setLong] = useState(false);
  const [expanded, setExpanded] = useState(false);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || expanded) return;
    const check = () => setLong(node.scrollHeight > node.clientHeight + 1);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(node);
    return () => observer.disconnect();
  }, [expanded, text]);
  return (
    <div className="v2-band-text">
      <p ref={ref} data-expanded={expanded || undefined}>{text}</p>
      {long || expanded ? (
        <button type="button" className="v2-band-more" aria-expanded={expanded} onClick={() => setExpanded((on) => !on)}>
          {expanded ? "Less" : "More"}
        </button>
      ) : null}
    </div>
  );
}
