"use client";

import Link from "next/link";
import { DropdownMenu } from "radix-ui";
import { Check, ChevronDown, ChevronRight, Search, X } from "lucide-react";
import { CollectionMenu } from "./collection-menu";
import { openProps } from "./cover-wall";
import type { HomeModel, HomeTab } from "./types";

/** Opens the palette from anywhere: a version draws its own search field and calls this. */
const OPEN_SEARCH = "lm-open-search";
export const openSearch = () => window.dispatchEvent(new Event(OPEN_SEARCH));
export { OPEN_SEARCH };

const isMac = () => typeof navigator === "undefined" || /Mac|iPhone|iPad/.test(navigator.platform);

/** The search field as it stands in a page: a button that opens the palette. */
export function SearchField({ model, className, placeholder }: { model: HomeModel; className?: string; placeholder?: string }) {
  const { steps, scope } = model.search;
  return (
    <button type="button" className={`home-search ${className ?? ""}`} onClick={openSearch} aria-keyshortcuts="Meta+F Control+F" aria-label={steps.length > 0 ? `Search: ${steps.join(", ")}` : "Search"}>
      <Search aria-hidden />
      <span data-value={steps.length > 0 || undefined}>{steps.length > 0 ? steps.join(", ") : (placeholder ?? (scope ? `Search ${scope.name}` : "Search everything"))}</span>
      <kbd className="home-kbd" suppressHydrationWarning>{isMac() ? "⌘ F" : "Ctrl F"}</kbd>
    </button>
  );
}

/** What the grid is showing after a search, and the ways to change it. */
export function SearchSummary({ model }: { model: HomeModel }) {
  const { search } = model;
  if (search.steps.length === 0) return null;
  return (
    <div className="home-summary" role="status">
      <span className="home-summary-lead">{search.loading ? "Searching for" : "Pieces for"}</span>
      {search.steps.map((step, index) => (
        <button key={`${index}-${step}`} type="button" className="home-chip" data-kind={search.readings[index]?.kind} onClick={() => search.removeStep(index)} aria-label={`Remove ${search.readings[index]?.label ?? step}`}>
          {search.readings[index]?.label ?? step}<X aria-hidden />
        </button>
      ))}
      {search.scope ? (
        <button type="button" className="home-chip" data-kind="place" onClick={() => search.run(search.steps, { everywhere: true })} aria-label={`Leave ${search.scope.name} and search every world`}>
          in {search.scope.name}<X aria-hidden />
        </button>
      ) : null}
      <button type="button" className="home-button" data-quiet onClick={openSearch}>Narrow down</button>
      <button type="button" className="home-button" data-quiet onClick={search.clear}>Clear</button>
      {search.error ? <span className="home-summary-note" role="alert">{search.error}</span> : search.note ? <span className="home-summary-note" title={search.note}>Matching words and tags only</span> : null}
    </div>
  );
}

function Tab({ tab }: { tab: HomeTab }) {
  const inside = <>{tab.label}{tab.count ? <small>{tab.count.toLocaleString("en-US")}</small> : null}</>;
  return tab.href
    ? <Link href={tab.href} className="home-tab" data-active={tab.active || undefined}>{inside}</Link>
    : <button type="button" className="home-tab" aria-current={tab.active ? "page" : undefined} data-active={tab.active || undefined} onClick={tab.onOpen}>{inside}</button>;
}

/** The open world's views. The rarely used ones wait under More. */
export function WorldTabs({ model, className }: { model: HomeModel; className?: string }) {
  const activeMore = model.moreTabs.find((tab) => tab.active);
  if (model.tabs.length < 2 && model.moreTabs.length === 0) return null;
  return (
    <nav className={`home-tabs ${className ?? ""}`} aria-label={`${model.root?.name ?? "World"} views`}>
      {model.tabs.map((tab) => <Tab key={tab.key} tab={tab} />)}
      {model.moreTabs.length > 0 ? (
        <DropdownMenu.Root modal={false}>
          <DropdownMenu.Trigger asChild>
            <button type="button" className="home-tab" data-active={activeMore ? true : undefined}>{activeMore?.label ?? "More"}<ChevronDown aria-hidden /></button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content className="home home-menu" align="start" sideOffset={6} collisionPadding={12}>
              {model.moreTabs.map((tab) =>
                tab.href ? (
                  <DropdownMenu.Item key={tab.key} asChild className="home-menu-item"><Link href={tab.href}>{tab.label}</Link></DropdownMenu.Item>
                ) : (
                  <DropdownMenu.Item key={tab.key} className="home-menu-item" onSelect={() => tab.onOpen?.()}>
                    <span className="home-menu-text">{tab.label}</span>{tab.active ? <Check className="home-menu-tick" aria-hidden /> : null}
                  </DropdownMenu.Item>
                ),
              )}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      ) : null}
    </nav>
  );
}

/** The way back up: Worlds, then the world when a folder is open. The page's heading names what is open. */
export function Crumbs({ model, className }: { model: HomeModel; className?: string }) {
  const { root, folder } = model;
  if (!root) return null;
  return (
    <nav className={`home-crumbs ${className ?? ""}`} aria-label="Back to">
      <Link href="/" prefetch={false} onClick={(event) => { if (event.metaKey || event.ctrlKey) return; event.preventDefault(); model.goHome(); }}>Worlds</Link>
      {folder ? <><ChevronRight aria-hidden /><a {...openProps(model, root)}>{root.name}</a></> : null}
    </nav>
  );
}

/** The menu of whatever is open, for a page header. */
export function OpenCollectionMenu({ model, className }: { model: HomeModel; className?: string }) {
  const open = model.folder ?? model.root;
  return open ? <CollectionMenu model={model} collection={open} className={className} /> : null;
}
