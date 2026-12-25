"use client";

import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { DropdownMenu } from "radix-ui";
import { Check, ChevronDown, ChevronLeft, ChevronRight, FolderClosed, Palette, Search, X } from "lucide-react";
import { useContentWidth } from "@/components/masonry-grid";
import { Cover, CoverTile, CoverWall, openProps, sizeLabel } from "./cover-wall";
import { BesideContext, HomeContext } from "./home-context";
import type { HomeCollection, HomeGroup, HomeModel } from "./types";

const TAIL = /^(archive|archived|merged|empty|old looks|trash)$/i;
const STYLES = /^styles?$/i;
const isEmpty = (item: HomeCollection) => item.count === 0 && item.childCount === 0;

/** Row height by how many folders and how wide: few folders get big pictures. */
export function folderRowHeight(count: number) {
  return (width: number) => {
    if (width < 600) return count <= 2 ? width * 0.6 : Math.max(110, width * 0.3);
    if (count <= 2) return Math.min(480, width * 0.3);
    if (count <= 6) return Math.min(380, width * 0.16);
    return Math.min(320, Math.max(190, width * 0.125));
  };
}

type Shelf = { key: string; label: string; items: HomeCollection[]; tail: boolean };

/**
 * A world's folders as one wall. A one-line row of group names narrows the
 * wall in place; small groups flow together under All, the big style shelf
 * after them, and archive-like and empty groups wait under More.
 */
export function WorldWall({ model, groups, phone = false }: { model: HomeModel; groups: HomeGroup[]; phone?: boolean }) {
  const [pick, setPick] = useState<string>("all");
  const [attach, width] = useContentWidth();

  const { shelves, all, empties } = useMemo(() => {
    const empties = groups.flatMap((group) => group.items.filter(isEmpty));
    const shelves: Shelf[] = groups
      .map((group) => ({ key: group.key, label: group.label || "Folders", items: group.items.filter((item) => !isEmpty(item)), tail: TAIL.test(group.label.trim()) }))
      .filter((shelf) => shelf.items.length > 0);
    const front = shelves.filter((shelf) => !shelf.tail && !STYLES.test(shelf.label));
    const styles = shelves.filter((shelf) => !shelf.tail && STYLES.test(shelf.label));
    const all = [...front, ...styles].flatMap((shelf) => shelf.items.map((item) => ({ item, group: shelf.label })));
    return { shelves: [...front, ...styles, ...shelves.filter((shelf) => shelf.tail)], all, empties };
  }, [groups]);

  const named = shelves.length > 1;
  const current = pick === "empty" ? null : shelves.find((shelf) => shelf.key === pick);
  const showing = pick === "all" || (!current && pick !== "empty") ? "all" : pick;
  const groupOf = useMemo(() => new Map(all.map(({ item, group }) => [item.id, group])), [all]);

  // One line of names: as many as fit, the rest and the rare ones under More.
  // In a world with many groups the ones with a single folder wait there too.
  const room = phone ? Infinity : Math.max(0, (width ?? 0) - 150);
  const candidates = shelves.filter((shelf) => !shelf.tail);
  const lined = candidates.length > 7 ? candidates.filter((shelf) => shelf.items.length > 1) : candidates;
  const inLine: Shelf[] = [];
  let used = pillWidth("All", all.length);
  for (const shelf of lined) {
    const next = used + pillWidth(shelf.label, shelf.items.length);
    if (next > room && inLine.length > 0) break;
    inLine.push(shelf);
    used = next;
  }
  const more = shelves.filter((shelf) => !inLine.includes(shelf));
  const moreActive = more.find((shelf) => shelf.key === showing) ?? (showing === "empty" ? { label: "Empty" } : null);

  const items = useMemo(
    () => (showing === "all" ? all.map(({ item }) => item) : showing === "empty" ? empties : current?.items ?? []),
    [all, current, empties, showing],
  );
  // A few folders stand in one row edge to edge when that keeps them a good size.
  const tall = useMemo(() => {
    const base = folderRowHeight(items.length);
    const aspects = items.map(({ covers }) => Math.min(2.6, Math.max(0.5, (covers[0]?.width ?? 16) / (covers[0]?.height ?? 9))));
    const sum = aspects.reduce((total, aspect) => total + aspect, 0);
    return (wide: number) => {
      const oneRow = (wide - (phone ? 8 : 10) * (items.length - 1)) / sum;
      const fits = items.length <= (wide < 600 ? 2 : 6) && oneRow >= Math.min(260, wide * 0.18);
      return fits ? Math.min(oneRow, wide < 600 ? wide : 500) : base(wide);
    };
  }, [items, phone]);

  return (
    <section className="home-ww" data-phone={phone || undefined} aria-label="Folders">
      {named || empties.length > 0 ? (
        <div className="home-ww-groups" ref={attach} role="toolbar" aria-label="Folder groups">
          <GroupPill label="All" count={all.length} on={showing === "all"} onClick={() => setPick("all")} />
          {inLine.map((shelf) => (
            <GroupPill key={shelf.key} label={shelf.label} count={shelf.items.length} on={showing === shelf.key} onClick={() => setPick(shelf.key)} />
          ))}
          {more.length > 0 || empties.length > 0 ? (
            <DropdownMenu.Root modal={false}>
              <DropdownMenu.Trigger asChild>
                <button type="button" className="home-ww-pill" data-on={moreActive ? true : undefined}>
                  {moreActive ? moreActive.label : "More"}<ChevronDown aria-hidden />
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content className="home home-menu" align="start" sideOffset={6} collisionPadding={12}>
                  {more.map((shelf) => (
                    <DropdownMenu.Item key={shelf.key} className="home-menu-item" onSelect={() => setPick(shelf.key)}>
                      <span className="home-menu-text">{shelf.label}</span><span className="home-menu-count">{shelf.items.length}</span>
                      {showing === shelf.key ? <Check className="home-menu-tick" aria-hidden /> : null}
                    </DropdownMenu.Item>
                  ))}
                  {empties.length > 0 ? (
                    <>
                      {more.length > 0 ? <DropdownMenu.Separator className="home-menu-line" /> : null}
                      <DropdownMenu.Item className="home-menu-item" onSelect={() => setPick("empty")}>
                        <FolderClosed aria-hidden /><span className="home-menu-text">Empty folders</span><span className="home-menu-count">{empties.length}</span>
                      </DropdownMenu.Item>
                    </>
                  ) : null}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          ) : null}
        </div>
      ) : <div ref={attach} />}
      {items.length > 0 ? (
        <CoverWall
          key={showing}
          model={model}
          items={items}
          label={showing === "all" ? "Folders" : showing === "empty" ? "Empty folders" : current?.label ?? "Folders"}
          rowHeight={tall}
          gap={phone ? 8 : 10}
          caption="under"
          captionHeight={34}
          closeRows
          maxRows={showing === "all" && !phone ? 4 : showing === "all" ? 6 : undefined}
          eagerCount={12}
          renderCaption={showing === "all" && named ? (item) => {
            const group = groupOf.get(item.id);
            return (
              <>
                <span className="home-tile-name">{item.name}</span>
                <span className="home-tile-size">{group && group !== "Folders" ? group : sizeLabel(item)}</span>
              </>
            );
          } : undefined}
        />
      ) : null}
      {showing === "all" && empties.length > 0 ? (
        <button type="button" className="home-ww-empties" onClick={() => setPick("empty")}>
          <FolderClosed aria-hidden />{empties.length} empty {empties.length === 1 ? "folder" : "folders"}
        </button>
      ) : null}
    </section>
  );
}

const pillWidth = (label: string, count: number) => label.length * 7.3 + String(count).length * 7 + 36;

function GroupPill({ label, count, on, onClick }: { label: string; count: number; on: boolean; onClick: () => void }) {
  return (
    <button type="button" className="home-ww-pill" aria-pressed={on} onClick={onClick}>
      {label}<small>{count}</small>
    </button>
  );
}

/* A sheet of small covers to pick from, under the top bar */

export type SheetSection = { name: string; items: Array<{ item: HomeCollection; sub?: string }> };
const norm = (text: string) => text.toLocaleLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "");

export function CoverSheet({ label, placeholder, sections: given, currentId, onChoose, onClose, actions, loading = false }: {
  label: string;
  placeholder: string;
  sections: SheetSection[];
  currentId?: string | null;
  onChoose: (item: HomeCollection) => void;
  onClose: (focusBack?: boolean) => void;
  actions?: ReactNode;
  loading?: boolean;
}) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const sections = useMemo(() => {
    const q = norm(query.trim());
    return given
      .map((section) => ({ name: section.name, items: section.items.filter(({ item }) => !q || norm(item.name).includes(q)) }))
      .filter((section) => section.items.length > 0)
      .reduce<Array<{ name: string; items: Array<{ item: HomeCollection; sub?: string; index: number }> }>>((out, section) => {
        const start = out.reduce((total, entry) => total + entry.items.length, 0);
        out.push({ name: section.name, items: section.items.map((entry, offset) => ({ ...entry, index: start + offset })) });
        return out;
      }, []);
  }, [given, query]);
  const flat = sections.flatMap((section) => section.items);
  const [active, setActive] = useState(() => Math.max(0, given.flatMap((section) => section.items).findIndex(({ item }) => item.id === currentId)));
  const current = Math.min(active, Math.max(0, flat.length - 1));

  useLayoutEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${current}"]`)?.scrollIntoView({ block: "nearest" });
  }, [current]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); onClose(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const move = (key: string) => {
    if (flat.length === 0) return;
    if (key === "ArrowLeft") return setActive(Math.max(0, current - 1));
    if (key === "ArrowRight") return setActive(Math.min(flat.length - 1, current + 1));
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
      const entry = flat[current];
      if (entry) onChoose(entry.item);
    }
  };

  // On the page root, so no strip it is opened from can clip it.
  return createPortal(
    <div className="home">
      <div className="home-sheet-scrim" onMouseDown={() => onClose()} aria-hidden />
      <div className="home-sheet" role="dialog" aria-label={label}>
        <div className="home-sheet-inner">
          <div className="home-sheet-head">
            <label className="home-sheet-field">
              <Search aria-hidden />
              <input
                ref={input}
                value={query}
                onChange={(event) => { setQuery(event.target.value); setActive(0); }}
                onKeyDown={onKeyDown}
                placeholder={placeholder}
                aria-label={placeholder}
                role="combobox"
                aria-expanded="true"
                aria-controls="home-sheet-list"
                aria-activedescendant={flat[current] ? `home-opt-${flat[current]!.item.id}` : undefined}
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <div className="home-sheet-actions">
              {actions}
              <button type="button" className="home-icon-button home-sheet-close" aria-label="Close" onClick={() => onClose()}><X aria-hidden /></button>
            </div>
          </div>
          <div className="home-sheet-list" id="home-sheet-list" role="listbox" aria-label={label} ref={list}>
            {flat.length === 0 ? (
              loading
                ? <div className="home-sheet-grid" aria-busy="true">{Array.from({ length: 8 }, (_, key) => <span key={key} className="home-sheet-ghost" />)}</div>
                : <p className="home-sheet-empty">Nothing named “{query.trim()}”</p>
            ) : null}
            {sections.map((section) => (
              <section key={section.name} role="group" aria-label={section.name}>
                {sections.length > 1 || section.name ? <h3>{section.name}</h3> : null}
                <div className="home-sheet-grid">
                  {section.items.map(({ item, sub, index: mine }) => {
                    return (
                      <a
                        key={item.id}
                        id={`home-opt-${item.id}`}
                        role="option"
                        aria-selected={mine === current}
                        data-index={mine}
                        data-here={item.id === currentId || undefined}
                        className="home-sheet-item"
                        tabIndex={-1}
                        href={item.href}
                        onClick={(event) => {
                          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                          event.preventDefault();
                          onChoose(item);
                        }}
                        onMouseMove={() => { if (mine !== current) setActive(mine); }}
                      >
                        <span className="home-sheet-cover"><Cover covers={item.covers} eager={mine < 24} /></span>
                        <span className="home-sheet-name">{item.name}</span>
                        <span className="home-sheet-sub">{sub ?? sizeLabel(item)}</span>
                      </a>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * The world's styles in one quiet control. On a style's page a pick opens that
 * style; in any other folder it narrows the folder, shown on the control and
 * undone with its cross.
 */
export function StylePicker({ model }: { model: HomeModel }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  useEffect(() => {
    if (open || !refocus.current) return;
    refocus.current = false;
    button.current?.focus();
  }, [open]);
  const close = (focusBack = true) => { refocus.current = focusBack; setOpen(false); };
  const styles = model.styles;
  if (!styles || styles.items.length === 0) return null;
  const activeStyle = styles.activeId ? styles.items.find((item) => item.id === styles.activeId) ?? null : null;
  const narrowed = !styles.opens && activeStyle;
  return (
    <>
      <span className="home-style" data-on={narrowed ? true : undefined}>
        <button
          ref={button}
          type="button"
          className="home-style-button"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={styles.opens ? "Other styles" : activeStyle ? `Style: ${activeStyle.name}. Choose another` : "Choose a style"}
          onClick={() => setOpen((on) => !on)}
        >
          {/* On a style's own page the heading already names it. */}
          {narrowed ? <span className="home-style-thumb"><Cover key={activeStyle.id} covers={activeStyle.covers} eager /></span> : <Palette aria-hidden />}
          <span className="home-style-name">{narrowed ? activeStyle.name : styles.opens ? "Other styles" : "Style"}</span>
          <ChevronDown aria-hidden />
        </button>
        {narrowed ? (
          <button type="button" className="home-style-clear" aria-label={`Show every style, not only ${activeStyle.name}`} onClick={() => styles.select(null)}><X aria-hidden /></button>
        ) : null}
      </span>
      {open ? (
        <CoverSheet
          label={styles.opens ? "Open a style" : "Show one style"}
          placeholder={`Find one of ${styles.items.length} styles`}
          sections={[{ name: "", items: styles.items.map((item) => ({ item })) }]}
          currentId={styles.activeId}
          onClose={close}
          onChoose={(item) => { styles.select(item.id); close(false); }}
          actions={!styles.opens && styles.activeId ? (
            <button type="button" className="home-button" data-quiet onClick={() => { styles.select(null); close(); }}>Every style</button>
          ) : null}
        />
      ) : null}
    </>
  );
}

/** Up to this many pieces a folder is a glance: its pieces show at once and its neighbours follow them. */
export const FEW_PIECES = 24;

/** The folders that follow the open one in its group, while it is small and not narrowed down. */
function useNeighbours(model: HomeModel) {
  const { folder, rootGroups } = model;
  const group = folder ? rootGroups.find((entry) => entry.items.some((item) => item.id === folder.id)) : undefined;
  const items = useMemo(() => {
    if (!group || !folder) return [];
    const at = group.items.findIndex((item) => item.id === folder.id);
    return [...group.items.slice(at + 1), ...group.items.slice(0, at)].filter((item) => !isEmpty(item));
  }, [folder, group]);
  if (!folder || !group || items.length === 0 || !model.showFilters || folder.count > FEW_PIECES) return null;
  if (model.search.steps.length > 0 || model.filters.activeCount > 0) return null;
  return { id: folder.id, items, label: group.label && group.label !== "Folders" ? `More ${group.label.toLocaleLowerCase()}` : "More folders" };
}

/** Under a small folder's pieces: the folders next to it, so the page does not end in empty space. */
export function MoreFolders({ model, phone = false }: { model: HomeModel; phone?: boolean }) {
  const next = useNeighbours(model);
  const { count } = useContext(BesideContext);
  const items = useMemo(() => next?.items.slice(count) ?? [], [count, next?.items]);
  // One to three left over would stand in a half-empty row; the style picker and the arrows still reach them.
  if (!next || items.length === 0 || (count > 0 && items.length < 4)) return null;
  return (
    <section className="home-ww-next">
      {count > 0 ? null : <h2 className="home-loose">{next.label}</h2>}
      <CoverWall key={next.id} model={model} items={items} label={next.label} rowHeight={folderRowHeight(12)} gap={phone ? 8 : 10} caption="under" captionHeight={34} closeRows maxRows={phone ? 3 : 2} />
    </section>
  );
}

const BESIDE = { head: 34, caption: 32, gap: 10 };

/** The same neighbours as an even block that fills the space beside a short row of pieces. */
export function FoldersBeside({ width, height }: { width: number; height: number }) {
  const model = useContext(HomeContext);
  return model ? <BesideBlock model={model} width={width} height={height} /> : null;
}

function BesideBlock({ model, width, height }: { model: HomeModel; width: number; height: number }) {
  const next = useNeighbours(model);
  const { set } = useContext(BesideContext);
  const { head, caption, gap } = BESIDE;
  const available = next?.items.length ?? 0;
  // The rows and columns whose pictures come nearest a comfortable wide tile.
  let best = { rows: 1, columns: 1, score: Infinity };
  for (let rows = 1; rows <= 5; rows += 1) {
    for (let columns = 1; columns <= 8 && rows * columns <= available; columns += 1) {
      const tileWidth = (width - gap * (columns - 1)) / columns;
      const tileHeight = (height - head - gap * (rows - 1)) / rows - caption;
      if (tileHeight < 60) continue;
      const score = Math.abs(Math.log(tileWidth / tileHeight / 1.5)) + 0.5 * Math.abs(Math.log(tileWidth / 250));
      if (score < best.score) best = { rows, columns, score };
    }
  }
  const shown = available > 0 ? best.rows * best.columns : 0;
  useLayoutEffect(() => { set(shown); return () => set(0); }, [set, shown]);
  if (!next) return null;
  const tileWidth = Math.floor((width - gap * (best.columns - 1)) / best.columns);
  return (
    <section className="home-beside" style={{ gridTemplateRows: `${head}px minmax(0, 1fr)` }}>
      <h2>{next.label}</h2>
      <div role="list" aria-label={next.label} style={{ gap, gridTemplateColumns: `repeat(${best.columns}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${best.rows}, minmax(0, 1fr))` }}>
        {next.items.slice(0, shown).map((item) => (
          <CoverTile key={item.id} model={model} collection={item} caption="under" eager={false} style={{ "--tile-w": `${tileWidth}px`, "--caption-h": `${caption}px` } as CSSProperties} />
        ))}
      </div>
    </section>
  );
}

/** The open folder's neighbours in its group, to walk through them without going back. */
export function FolderSteps({ model, className }: { model: HomeModel; className?: string }) {
  const { folder } = model;
  if (!folder) return null;
  const group = model.rootGroups.find((entry) => entry.items.some((item) => item.id === folder.id));
  if (!group || group.items.length < 2) return null;
  const at = group.items.findIndex((item) => item.id === folder.id);
  const previous = group.items[at - 1];
  const next = group.items[at + 1];
  return (
    <span className={`home-steps ${className ?? ""}`} role="group" aria-label={`${group.label || "Folders"}: ${at + 1} of ${group.items.length}`}>
      {previous
        ? <a className="home-icon-button" {...openProps(model, previous)} aria-label={`Previous: ${previous.name}`} title={previous.name}><ChevronLeft aria-hidden /></a>
        : <span className="home-icon-button" aria-hidden data-off><ChevronLeft /></span>}
      <small>{at + 1} / {group.items.length}</small>
      {next
        ? <a className="home-icon-button" {...openProps(model, next)} aria-label={`Next: ${next.name}`} title={next.name}><ChevronRight aria-hidden /></a>
        : <span className="home-icon-button" aria-hidden data-off><ChevronRight /></span>}
    </span>
  );
}
