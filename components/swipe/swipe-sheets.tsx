"use client";
/* eslint-disable @next/next/no-img-element */

import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { FunctionReturnType } from "convex/server";
import { Check, Copy, ExternalLink, Globe2, MessageSquare, Sparkles, Sprout, Star, UserRound, X } from "lucide-react";
import type { api } from "@/convex/_generated/api";
import { Micro, display, mono } from "@/components/inbox/inbox-ui";
import { SHELF_KEYS } from "@/lib/swipe";
import { SWIPE_COLORS } from "./swipe-card";

export type SwipeDestination = FunctionReturnType<typeof api.swipe.destinations>[number];

/** A sheet from the bottom edge, one thumb's reach. Tapping above it closes it. */
export function Sheet({ title, sub, onClose, children }: { title: string; sub?: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return <div className="fixed inset-0 z-50 flex flex-col justify-end" role="dialog" aria-modal aria-label={title}>
    <button type="button" aria-label="Close" className="absolute inset-0 cursor-default" style={{ background: "rgba(5,5,5,.45)" }} onClick={onClose} />
    <div data-theme="dark" className="relative mx-auto flex max-h-[84dvh] w-full max-w-[560px] flex-col"
      style={{
        background: "linear-gradient(180deg, rgba(48,45,42,.78), rgba(17,17,16,.94))",
        backdropFilter: "blur(26px) saturate(180%)", WebkitBackdropFilter: "blur(26px) saturate(180%)",
        borderTop: "1px solid rgba(255,255,255,.22)", boxShadow: "inset 0 1px 0 rgba(255,255,255,.35)",
        borderRadius: "24px 24px 0 0", paddingBottom: "max(16px, env(safe-area-inset-bottom))", color: "var(--lm-text-primary)",
      }}>
      <div className="mx-auto mb-2 mt-2 h-1 w-9 rounded-sm" style={{ background: "var(--lm-border-strong)" }} />
      <div className="flex items-start gap-3 px-4 pb-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-[17px] font-black uppercase leading-none tracking-[-0.01em]" style={display}>{title}</h2>
          {sub && <p className="mt-1.5 text-[10.5px] leading-snug" style={{ ...mono, color: "var(--lm-text-tertiary)" }}>{sub}</p>}
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center" style={{ color: "var(--lm-text-tertiary)" }}><X size={16} /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-2">{children}</div>
    </div>
  </div>;
}

function DestTile({ dest, proposed, onPick, sub }: { dest: SwipeDestination; proposed?: boolean; onPick: () => void; sub: string }) {
  return <button type="button" onClick={onPick} className="overflow-hidden text-left transition-transform active:scale-[0.97]"
    style={{ borderRadius: 14, background: "rgba(255,255,255,.08)", border: proposed ? `1px dashed ${SWIPE_COLORS.grow}` : "1px solid transparent" }}>
    <div className="w-full" style={{ aspectRatio: "16 / 9", background: "rgba(255,255,255,.06)" }}>
      {dest.cover && <img src={dest.cover} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />}
    </div>
    <div className="px-2 pb-2 pt-1.5">
      <div className="truncate text-[11px] font-extrabold uppercase leading-tight" style={display}>{dest.name}</div>
      <div className="mt-1 truncate text-[8.5px] font-semibold uppercase tracking-[0.12em]" style={{ ...mono, color: proposed ? SWIPE_COLORS.grow : "var(--lm-text-tertiary)" }}>{sub}</div>
    </div>
  </button>;
}

const framesLabel = (count: number) => (count ? `${count.toLocaleString("en")} frame${count === 1 ? "" : "s"}` : "Empty");

/** Every world, nearest first when the frame's codes say so. */
export function WorldSheet({ destinations, current, onPick, onClose }: {
  destinations: SwipeDestination[]; current?: string; onPick: (dest: SwipeDestination) => void; onClose: () => void;
}) {
  const [filter, setFilter] = useState("");
  const worlds = useMemo(() => destinations
    .filter((dest) => dest.kind === "world")
    .filter((dest) => !filter.trim() || dest.name.toLowerCase().includes(filter.trim().toLowerCase())), [destinations, filter]);
  return <Sheet title="Which world?" sub="Tap the world it belongs to. It leaves the world it is in now." onClose={onClose}>
    <input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Find a world" aria-label="Find a world"
      className="mb-3 h-10 w-full px-3 text-[13px] outline-none" style={{ ...mono, borderRadius: 999, background: "rgba(255,255,255,.08)", color: "var(--lm-text-primary)", border: "1px solid var(--lm-border)" }} />
    <div className="grid grid-cols-2 gap-1.5">
      {worlds.map((dest) => <DestTile key={dest.key} dest={dest} onPick={() => onPick(dest)}
        sub={dest.key === current ? "Now" : dest.inGallery ? framesLabel(dest.count) : `${framesLabel(dest.count)} · site only`} />)}
    </div>
    {worlds.length === 0 && <p className="py-6 text-center text-[11px] uppercase tracking-[0.14em]" style={{ ...mono, color: "var(--lm-text-ghost)" }}>No world by that name</p>}
  </Sheet>;
}

/** A world seed: an existing one, a new one he names, or a shared shelf. */
export function GrowSheet({ destinations, proposed, onPick, onNew, onClose }: {
  destinations: SwipeDestination[]; proposed?: string;
  onPick: (dest: SwipeDestination) => void; onNew: (name: string) => void; onClose: () => void;
}) {
  const [name, setName] = useState("");
  const seeds = destinations.filter((dest) => dest.kind === "seed").sort((a, b) => Number(b.key === proposed) - Number(a.key === proposed) || b.count - a.count);
  const shelves = [SHELF_KEYS.cinematic, SHELF_KEYS.locations, SHELF_KEYS.lookStudies]
    .map((key) => destinations.find((dest) => dest.key === key)).filter((dest): dest is SwipeDestination => Boolean(dest));
  const clean = name.trim().replace(/\s+/g, " ");
  return <Sheet title="Grow it" sub="Start a world from it, or add it to a seed that already has frames." onClose={onClose}>
    <div className="grid grid-cols-2 gap-1.5">
      {seeds.map((dest) => <DestTile key={dest.key} dest={dest} proposed={dest.key === proposed} onPick={() => onPick(dest)}
        sub={`${dest.key === proposed ? "Agents' pick · " : ""}${framesLabel(dest.count)}`} />)}
    </div>
    <form className="mt-2 flex h-11 items-center gap-2 px-3" style={{ borderRadius: 999, border: "1px solid rgba(255,255,255,.22)" }}
      onSubmit={(event) => { event.preventDefault(); if (clean.length >= 2) onNew(clean); }}>
      <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Name a new world" aria-label="Name a new world" maxLength={60}
        className="min-w-0 flex-1 bg-transparent text-[13px] outline-none" style={{ ...mono, color: "var(--lm-text-primary)" }} />
      <button type="submit" disabled={clean.length < 2} className="text-[10px] font-black uppercase tracking-[0.14em] disabled:opacity-30" style={{ ...mono, color: SWIPE_COLORS.grow }}>Start</button>
    </form>
    {shelves.length > 0 && <>
      <Micro className="mt-4 block">Or a shelf</Micro>
      <div className="mt-1.5 flex gap-1.5">
        {shelves.map((dest) => <button key={dest.key} type="button" onClick={() => onPick(dest)}
          className="h-10 flex-1 text-[9.5px] font-extrabold uppercase tracking-[0.14em] active:scale-[0.97]"
          style={{ ...mono, borderRadius: 14, background: "rgba(255,255,255,.08)", color: "var(--lm-text-primary)" }}>{dest.name}</button>)}
      </div>
    </>}
  </Sheet>;
}

/** Hold on a frame: the moves that are not a swipe. */
export function HoldSheet({ thumb, isCurator, onWorld, onGrow, onCharacter, onBest, onNote, assetId, onClose }: {
  thumb?: string; isCurator: boolean; assetId: string;
  onWorld: () => void; onGrow: () => void; onCharacter: () => void; onBest: () => void; onNote: () => void; onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const item = (icon: ReactNode, label: string, sub: string, onClick: () => void, color?: string) =>
    <button type="button" onClick={onClick} className="flex h-[72px] flex-col items-start justify-between p-2.5 text-left active:scale-[0.97]"
      style={{ borderRadius: 16, background: "rgba(255,255,255,.08)" }}>
      <span style={{ color: color ?? "var(--lm-text-secondary)" }}>{icon}</span>
      <span>
        <span className="block text-[11px] font-black uppercase leading-none" style={display}>{label}</span>
        <span className="mt-1 block text-[8.5px] font-semibold uppercase tracking-[0.12em]" style={{ ...mono, color: "var(--lm-text-tertiary)" }}>{sub}</span>
      </span>
    </button>;
  return <Sheet title="More" onClose={onClose}>
    {thumb && <img src={thumb} alt="" className="mb-3 max-h-32 w-auto" style={{ borderRadius: 2 }} />}
    <div className="grid grid-cols-2 gap-1.5">
      {item(<Globe2 size={17} />, "Move", "Into another world", onWorld)}
      {item(<Sprout size={17} />, "Grow", "Start a world from it", onGrow, SWIPE_COLORS.grow)}
      {item(<UserRound size={17} />, "Character", "For the Characters tab", onCharacter)}
      {isCurator && item(<Star size={17} />, "Best work", "Public, on the home wall", onBest, SWIPE_COLORS.public)}
      {item(<MessageSquare size={17} />, "Note", "An agent picks it up", onNote)}
      {item(copied ? <Check size={17} /> : <Copy size={17} />, copied ? "Copied" : "Copy ID", "To paste to an agent", async () => {
        try { await navigator.clipboard.writeText(`asset:${assetId}`); setCopied(true); setTimeout(() => setCopied(false), 1200); } catch { /* refused */ }
      })}
      <a href={`/?asset=${assetId}`} target="_blank" rel="noreferrer" className="flex h-[72px] flex-col items-start justify-between p-2.5 active:scale-[0.97]"
        style={{ borderRadius: 16, background: "rgba(255,255,255,.08)", color: "var(--lm-text-secondary)" }}>
        <ExternalLink size={17} />
        <span>
          <span className="block text-[11px] font-black uppercase leading-none" style={{ ...display, color: "var(--lm-text-primary)" }}>Open</span>
          <span className="mt-1 block text-[8.5px] font-semibold uppercase tracking-[0.12em]" style={{ ...mono, color: "var(--lm-text-tertiary)" }}>In the gallery</span>
        </span>
      </a>
    </div>
  </Sheet>;
}

export function NoteSheet({ onSave, onClose }: { onSave: (body: string) => Promise<void>; onClose: () => void }) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return <Sheet title="Note" sub="Say what to do with it. An agent reads it." onClose={onClose}>
    <textarea value={body} onChange={(event) => setBody(event.target.value)} autoFocus rows={4} aria-label="Note"
      className="w-full resize-none p-3 text-[14px] leading-snug outline-none"
      style={{ borderRadius: 14, background: "rgba(255,255,255,.08)", color: "var(--lm-text-primary)", border: "1px solid var(--lm-border)" }} />
    {error && <p className="mt-2 text-[11px]" style={{ ...mono, color: SWIPE_COLORS.drop }}>{error}</p>}
    <button type="button" disabled={!body.trim() || busy}
      onClick={async () => {
        setBusy(true); setError(null);
        try { await onSave(body.trim()); onClose(); } catch { setError("Not saved: no signal. Try again in a moment."); } finally { setBusy(false); }
      }}
      className="mt-2 inline-flex h-11 w-full items-center justify-center gap-2 text-[11px] font-black uppercase tracking-[0.16em] disabled:opacity-40"
      style={{ ...mono, borderRadius: 999, background: "#fff", color: "#0a0908" }}>
      <Sparkles size={14} aria-hidden />{busy ? "Saving" : "Save note"}
    </button>
  </Sheet>;
}
