"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useConvexAuth, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ArrowLeft, Search, X } from "lucide-react";
import { api } from "@/convex/_generated/api";
import { InboxGate } from "@/components/inbox/inbox-ui";
import { worldStylesPath } from "@/lib/gallery-routes";
import { MOSAIC_COVERS, MOSAIC_CSS, StyleCaption, StyleMosaic, orderMedia } from "./style-mosaic";

// /styles: every named style of every world in one directory. A search over
// name, look line, recipe, medium and world; status, world and medium pills
// (each count already narrowed by the other filters); then the styles as bare
// mosaic cards, each opening its own /w/<world>/styles/<style> page.

type Directory = FunctionReturnType<typeof api.worldStyles.listAllStyles>;
type Card = Directory["styles"][number];
type Status = "all" | "ready" | "draft";
type Facet = "status" | "world" | "family" | null;
type Row = { style: Card; hay: string };

const TEAL = "#79B791";
const STATUSES: { id: Status; label: string }[] = [
  { id: "all", label: "All" },
  { id: "ready", label: "Ready" },
  { id: "draft", label: "Draft" },
];
const STATUS_LABEL: Record<Card["status"], string> = { ready: "Ready", draft: "Draft", archived: "Archived", merged: "Merged" };

const number = (value: number) => value.toLocaleString("en-US");
const plural = (count: number, noun: string) => `${noun}${count === 1 ? "" : "s"}`;
const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

export function AllStylesPage() {
  return (
    <InboxGate title="All Styles" prompt="Sign in to see all styles">
      {(ownerUserId) => <StylesDirectory ownerUserId={ownerUserId} />}
    </InboxGate>
  );
}

function StylesDirectory({ ownerUserId }: { ownerUserId: string }) {
  const { isAuthenticated } = useConvexAuth();
  const directory = useQuery(api.worldStyles.listAllStyles, isAuthenticated ? { ownerUserId, coverLimit: MOSAIC_COVERS } : "skip");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<Status>("all");
  const [worldId, setWorldId] = useState<string | null>(null);
  const [family, setFamily] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);

  // "/" finds, as on every list page.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return;
      event.preventDefault();
      search.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const rows: Row[] = useMemo(() => (directory?.styles ?? []).map((style) => ({
    style,
    hay: [style.name, style.slug, style.line, style.recipe, style.family, style.world.name, style.world.short, style.world.key]
      .filter(Boolean).join(" ").toLowerCase(),
  })), [directory]);
  const families = useMemo(() => orderMedia([...new Set(rows.map((row) => row.style.family))]), [rows]);

  // One test for every filter; `skip` leaves one facet out so its own pills
  // count what choosing them would show.
  const terms = useMemo(() => query.trim().toLowerCase().split(/\s+/).filter(Boolean), [query]);
  const passes = useMemo(() => (row: Row, skip: Facet) =>
    (skip === "status" || status === "all" || row.style.status === status)
    && (skip === "world" || !worldId || row.style.world.id === worldId)
    && (skip === "family" || !family || row.style.family === family)
    && terms.every((term) => row.hay.includes(term)), [status, worldId, family, terms]);

  const shown = useMemo(() => rows.filter((row) => passes(row, null)).map((row) => row.style), [rows, passes]);
  const counts = useMemo(() => {
    const byStatus = new Map<string, number>();
    const byWorld = new Map<string, number>();
    const byMedium = new Map<string, number>();
    const bump = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);
    for (const row of rows) {
      if (passes(row, "status")) { bump(byStatus, "all"); bump(byStatus, row.style.status); }
      if (passes(row, "world")) { bump(byWorld, "all"); bump(byWorld, row.style.world.id); }
      if (passes(row, "family")) { bump(byMedium, "all"); bump(byMedium, row.style.family); }
    }
    return { status: byStatus, world: byWorld, medium: byMedium };
  }, [rows, passes]);

  const filtered = Boolean(terms.length) || status !== "all" || Boolean(worldId) || Boolean(family);
  const reset = () => { setQuery(""); setStatus("all"); setWorldId(null); setFamily(null); };
  const summary = useMemo(() => ({
    styles: shown.length,
    worlds: new Set(shown.map((style) => style.world.id)).size,
    frames: shown.reduce((sum, style) => sum + style.frameCount, 0),
  }), [shown]);

  return (
    <main className="lsa min-h-dvh pb-24" style={{ background: "var(--lm-paper)", color: "var(--lm-text-primary)" }}>
      <style>{MOSAIC_CSS + PAGE_CSS}</style>
      <header className="lsa-bar sticky top-0 z-30">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5 px-3 py-2.5 md:px-6">
          <Link href="/" className="lsa-mono inline-flex items-center gap-2 text-[10px] uppercase tracking-[0.14em] hover:opacity-80" style={{ color: "var(--lm-text-secondary)" }}>
            <ArrowLeft size={13} aria-hidden />Gallery
          </Link>
          <h1 className="lsa-title">All styles</h1>
          <p className="lsa-readout" aria-live="polite">
            {directory === undefined ? <span>Loading</span> : (
              <>
                <span><b>{number(summary.styles)}</b>{filtered && summary.styles !== rows.length ? <> / {number(rows.length)}</> : null} {plural(summary.styles, "style")}</span>
                <span className="lsa-dot" aria-hidden>·</span>
                <span><b>{number(summary.worlds)}</b> {plural(summary.worlds, "world")}</span>
                <span className="lsa-dot" aria-hidden>·</span>
                <span><b>{number(summary.frames)}</b> {plural(summary.frames, "frame")}</span>
              </>
            )}
          </p>
          <label className="lsa-search order-last w-full md:order-none md:ml-auto md:w-[340px]">
            <Search size={14} aria-hidden style={{ color: "var(--lm-text-tertiary)", flexShrink: 0 }} />
            <input ref={search} value={query} onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Escape") { if (query) setQuery(""); else event.currentTarget.blur(); } }}
              placeholder="Search styles, looks, recipes, worlds" aria-label="Search styles" spellCheck={false} autoComplete="off" />
            {query ? (
              <button type="button" aria-label="Clear search" className="lsa-clear" onClick={() => { setQuery(""); search.current?.focus(); }}><X size={12} /></button>
            ) : <kbd className="lsa-kbd hidden md:inline-grid" aria-hidden>/</kbd>}
          </label>
        </div>
      </header>

      {directory === undefined ? <Skeleton /> : (
        <>
          {rows.length ? (
            <div className="lsa-strip px-3 pt-4 md:px-6">
              <div className="flex flex-col gap-2.5 md:flex-row md:items-center md:gap-4">
                <nav aria-label="Status" className="lsa-seg shrink-0 self-start md:self-auto">
                  {STATUSES.map((entry) => (
                    <button key={entry.id} type="button" data-on={status === entry.id || undefined} data-status={entry.id}
                      aria-pressed={status === entry.id} onClick={() => setStatus(entry.id)}>
                      {entry.id !== "all" ? <span className="lsa-state" aria-hidden /> : null}
                      {entry.label}<span className="lsa-n">{counts.status.get(entry.id) ?? 0}</span>
                    </button>
                  ))}
                </nav>
                <span className="lsa-rule hidden md:block" aria-hidden />
                <nav aria-label="Worlds" className="lsa-scroll min-w-0 flex-1">
                  <button type="button" className="lsa-pill" data-on={!worldId || undefined} aria-pressed={!worldId} onClick={() => setWorldId(null)}>
                    All worlds<span className="lsa-n">{counts.world.get("all") ?? 0}</span>
                  </button>
                  {directory.worlds.map((world) => {
                    const count = counts.world.get(world.id) ?? 0;
                    return (
                      <button key={world.id} type="button" className="lsa-pill" data-on={worldId === world.id || undefined} data-zero={!count || undefined}
                        aria-pressed={worldId === world.id} onClick={() => setWorldId(worldId === world.id ? null : world.id)} title={world.name}>
                        {world.short}<span className="lsa-n">{count}</span>
                      </button>
                    );
                  })}
                </nav>
              </div>
              {families.length > 1 ? (
                <nav aria-label="Medium" className="lsa-scroll mt-2.5">
                  <span className="lsa-kicker mr-1 shrink-0">Medium</span>
                  <button type="button" className="lsa-pill" data-on={!family || undefined} aria-pressed={!family} onClick={() => setFamily(null)}>
                    Any<span className="lsa-n">{counts.medium.get("all") ?? 0}</span>
                  </button>
                  {families.map((name) => {
                    const count = counts.medium.get(name) ?? 0;
                    return (
                      <button key={name} type="button" className="lsa-pill" data-on={family === name || undefined} data-zero={!count || undefined}
                        aria-pressed={family === name} onClick={() => setFamily(family === name ? null : name)}>
                        {name}<span className="lsa-n">{count}</span>
                      </button>
                    );
                  })}
                </nav>
              ) : null}
            </div>
          ) : null}

          <section className="px-3 pt-6 md:px-6">
            {rows.length === 0 ? (
              <Empty kicker="Directory" title="No styles yet" line="No world has a named style yet. Styles appear here once an agent saves one." />
            ) : shown.length === 0 ? (
              <Empty kicker="No match" title={terms.length ? `Nothing for “${query.trim()}”` : "No styles match"}
                line={[
                  status !== "all" ? STATUS_LABEL[status] : null,
                  worldId ? directory.worlds.find((world) => world.id === worldId)?.name : null,
                  family,
                ].filter(Boolean).join(" · ") || "Try a shorter search."}
                action={<button type="button" className="lsa-reset" onClick={reset}>Reset filters</button>} />
            ) : (
              <Grid styles={shown} showWorld={!worldId} showMedium={families.length > 1} />
            )}
          </section>
        </>
      )}
    </main>
  );
}

/* ── Grid ─────────────────────────────────────────────────────────────────── */

// The columns follow the measured width so every mosaic is drawn (and its
// srcset picked) at the exact size it shows.
function Grid({ styles, showWorld, showMedium }: { styles: Card[]; showWorld: boolean; showMedium: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return;
    const measure = () => setWidth(node.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const full = width || 1200;
  const narrow = full < 560;
  const gap = narrow ? 12 : 20;
  const min = narrow ? 150 : 244;
  const columns = Math.max(1, Math.floor((full + gap) / (min + gap)));
  const cardWidth = Math.max(1, Math.floor((full - gap * (columns - 1)) / columns));
  const rowHeight = Math.round(cardWidth * 0.34);

  return (
    <div ref={box} className="lsa-grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, columnGap: gap, rowGap: narrow ? 22 : 30 }}>
      {styles.map((style, index) => (
        <Link key={style.id} href={worldStylesPath(style.world.key, style.slug)} prefetch={false} className="lsa-card" title={style.line ?? style.name}>
          <StyleMosaic style={style} width={cardWidth} rowHeight={rowHeight} eager={index < columns * 2}>
            {showWorld ? <span className="lsa-chip lsa-chip-world">{style.world.short}</span> : null}
            <span className="lsa-chip lsa-chip-status" data-status={style.status}>{STATUS_LABEL[style.status]}</span>
          </StyleMosaic>
          <StyleCaption style={style} showMedium={showMedium} />
          {style.line ? <span className="lsa-line">{style.line}</span> : null}
          <span className="lsa-recipe">
            <span className="lsa-recipe-k">Recipe</span>
            {style.recipe ? (
              <>
                <span className="lsa-recipe-v">{style.recipe}</span>
                {style.recipeCount > 1 ? <span className="lsa-recipe-more">+{style.recipeCount - 1}</span> : null}
              </>
            ) : <span className="lsa-recipe-none">none yet</span>}
          </span>
        </Link>
      ))}
    </div>
  );
}

function Empty({ kicker, title, line, action }: { kicker: string; title: string; line: string; action?: ReactNode }) {
  return (
    <div className="lsa-empty">
      <span className="lsa-kicker">{kicker}</span>
      <h2>{title}</h2>
      <p>{line}</p>
      {action}
    </div>
  );
}

function Skeleton() {
  return (
    <section className="px-3 pt-6 md:px-6" aria-label="Loading styles">
      <div className="lsa-strip mb-6 flex gap-2">{Array.from({ length: 6 }, (_, index) => <span key={index} className="lsa-skel" style={{ width: 64 + (index % 3) * 22, height: 26, borderRadius: 999 }} />)}</div>
      <div className="grid gap-x-5 gap-y-8" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(244px, 44vw), 1fr))" }}>
        {Array.from({ length: 12 }, (_, index) => (
          <div key={index}>
            <span className="lsa-skel block" style={{ aspectRatio: "1.45" }} />
            <span className="lsa-skel mt-2.5 block" style={{ height: 11, width: "62%" }} />
            <span className="lsa-skel mt-2 block" style={{ height: 9, width: "38%" }} />
          </div>
        ))}
      </div>
    </section>
  );
}

const PAGE_CSS = `
.lsa{font-family:var(--font-geist-sans),system-ui,sans-serif;--lm-font:var(--font-geist-mono),ui-monospace,monospace;--lm-font-display:var(--font-geist-sans),system-ui,sans-serif}
.lsa-mono,.lsa-kicker,.lsa-pill,.lsa-seg button,.lsa-chip,.lsa-recipe,.lsa-readout,.lsa-reset,.lsa-kbd{font-family:var(--font-geist-mono),ui-monospace,monospace}
.lsa-bar{background:color-mix(in srgb,var(--lm-paper) 88%,transparent);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border-bottom:1px solid var(--lm-border-subtle)}
.lsa-title{font-size:20px;font-weight:900;text-transform:uppercase;letter-spacing:-.02em;line-height:1;margin:0}
.lsa-readout{display:inline-flex;flex-wrap:wrap;align-items:baseline;gap:0 8px;margin:0;font-size:10.5px;letter-spacing:.12em;text-transform:uppercase;color:var(--lm-text-tertiary);font-variant-numeric:tabular-nums}
.lsa-readout b{color:var(--lm-text-primary);font-weight:700;letter-spacing:.04em}
.lsa-dot{color:var(--lm-text-ghost)}
.lsa-search{display:flex;align-items:center;gap:8px;height:34px;padding:0 6px 0 12px;border-radius:999px;border:1px solid var(--lm-border);background:var(--lm-surface-1);transition:border-color .12s,background-color .12s;cursor:text}
.lsa-search:hover{border-color:var(--lm-border-strong)}
.lsa-search:focus-within{border-color:var(--lm-coral);background:var(--lm-surface-2)}
.lsa-search input{flex:1;min-width:0;height:100%;background:transparent;border:0;outline:none;color:var(--lm-text-primary);font-size:13px}
.lsa-search input::placeholder{color:var(--lm-text-tertiary)}
.lsa-clear{display:grid;place-items:center;width:22px;height:22px;border-radius:999px;color:var(--lm-text-secondary);background:var(--lm-surface-3)}
.lsa-clear:hover{color:var(--lm-text-primary)}
.lsa-kbd{place-items:center;min-width:22px;height:22px;padding:0 6px;border-radius:999px;border:1px solid var(--lm-border);font-size:10px;font-weight:700;color:var(--lm-text-tertiary)}
.lsa-kicker{font-size:10px;font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:var(--lm-text-tertiary)}
.lsa-n{font-weight:500;opacity:.6;letter-spacing:.04em;font-variant-numeric:tabular-nums}
.lsa-seg{display:inline-flex;align-items:center;gap:2px;padding:2px;border-radius:999px;border:1px solid var(--lm-border)}
.lsa-seg button{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 11px;border-radius:999px;font-size:10px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:var(--lm-text-secondary);transition:background-color .12s,color .12s}
.lsa-seg button:hover{color:var(--lm-text-primary);background:var(--lm-surface-2)}
.lsa-seg button[data-on]{background:var(--lm-ink);color:var(--lm-paper)}
.lsa-state{width:6px;height:6px;border-radius:999px;flex-shrink:0}
.lsa-seg [data-status=ready] .lsa-state{background:${TEAL}}
.lsa-seg [data-status=draft] .lsa-state{border:1px solid currentColor;opacity:.75}
.lsa-rule{width:1px;height:22px;background:var(--lm-border);flex-shrink:0}
.lsa-scroll{display:flex;align-items:center;gap:4px;overflow-x:auto;scrollbar-width:none;padding-right:28px;-webkit-mask-image:linear-gradient(to right,#000 calc(100% - 32px),transparent);mask-image:linear-gradient(to right,#000 calc(100% - 32px),transparent)}
.lsa-scroll::-webkit-scrollbar{display:none}
.lsa-pill{flex-shrink:0;font-size:10px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;padding:6px 10px;border-radius:999px;border:1px solid var(--lm-border);color:var(--lm-text-secondary);background:transparent;display:inline-flex;gap:6px;align-items:center;white-space:nowrap;transition:background-color .12s,color .12s,opacity .12s}
.lsa-pill:hover{color:var(--lm-text-primary);background:var(--lm-surface-2)}
.lsa-pill[data-on]{background:var(--lm-ink);color:var(--lm-paper);border-color:var(--lm-ink)}
.lsa-pill[data-zero]:not([data-on]){opacity:.38}
.lsa-grid{display:grid;align-items:start}
.lsa-card{display:block;min-width:0;outline:none;color:var(--lm-text-primary)}
.lsa-card .lm-mosaic{max-width:100%}
.lsa-card:focus-visible .lm-mosaic{outline-color:var(--lm-coral)}
.lsa-card .lm-mosaic + span{font-family:var(--font-geist-sans),system-ui,sans-serif}
.lsa-chip{position:absolute;top:6px;font-size:9.5px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;padding:4px 7px;border-radius:var(--lm-radius);background:color-mix(in srgb,#0A0805 70%,transparent);border:1px solid rgba(255,244,234,.16);color:rgba(255,244,234,.82);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);line-height:1;white-space:nowrap;pointer-events:none}
.lsa-chip-world{left:6px;max-width:calc(100% - 78px);overflow:hidden;text-overflow:ellipsis}
.lsa-chip-status{right:6px}
.lsa-chip-status[data-status=ready]{color:${TEAL};border-color:color-mix(in srgb,${TEAL} 55%,transparent)}
.lsa-chip-status[data-status=draft]{color:rgba(255,244,234,.58)}
.lsa-line{display:block;margin-top:6px;font-size:12.5px;line-height:1.35;color:var(--lm-text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:color .12s}
.lsa-card:hover .lsa-line{color:var(--lm-text-primary)}
.lsa-recipe{display:flex;align-items:baseline;gap:7px;margin-top:5px;min-width:0;font-size:10px;letter-spacing:.04em;color:var(--lm-text-secondary)}
.lsa-recipe-k{flex-shrink:0;font-size:9px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:var(--lm-text-tertiary)}
.lsa-recipe-v{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lsa-recipe-more{flex-shrink:0;color:var(--lm-text-tertiary)}
.lsa-recipe-none{color:var(--lm-text-ghost);text-transform:uppercase;letter-spacing:.1em;font-size:9px}
.lsa-empty{max-width:440px;margin:56px auto 0;text-align:center;display:flex;flex-direction:column;align-items:center;gap:10px}
.lsa-empty h2{margin:0;font-size:26px;font-weight:900;text-transform:uppercase;letter-spacing:-.02em;line-height:1}
.lsa-empty p{margin:0;font-size:13.5px;color:var(--lm-text-secondary)}
.lsa-reset{margin-top:8px;display:inline-flex;align-items:center;height:34px;padding:0 16px;border-radius:999px;border:1px solid var(--lm-coral);color:var(--lm-coral);font-size:10.5px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;transition:background-color .12s,color .12s}
.lsa-reset:hover{background:var(--lm-coral);color:#191919}
.lsa-skel{border-radius:var(--lm-radius);background:var(--lm-surface-1);animation:lsa-pulse 1.4s ease-in-out infinite}
@keyframes lsa-pulse{50%{opacity:.5}}
@media (prefers-reduced-motion:reduce){.lsa-skel{animation:none}}
`;
