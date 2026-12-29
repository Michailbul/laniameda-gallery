"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";
import type { FunctionReturnType } from "convex/server";
import type { api } from "@/convex/_generated/api";
import { findPassage } from "@/lib/spark-cards";
import { Words, classes, type SparkCard } from "./words";

export type SourceNote = NonNullable<FunctionReturnType<typeof api.sparkCards.getSourceNote>>;
/** undefined while it loads, null when the note is not in the vault, "failed" when the read did not get through. */
export type NoteState = SourceNote | null | "failed" | undefined;

const SAVE_AFTER_MS = 450;

function NoteText({ note, words }: { note: NoteState; words: string }) {
  const parts = useMemo(() => {
    if (!note || note === "failed") return [];
    const out: { text: string; mark: boolean }[] = [];
    let at = 0;
    for (const [start, end] of findPassage(note.text, words)) {
      out.push({ text: note.text.slice(at, start), mark: false }, { text: note.text.slice(start, end), mark: true });
      at = end;
    }
    out.push({ text: note.text.slice(at), mark: false });
    return out;
  }, [note, words]);
  if (note === undefined) return <>Opening the note…</>;
  if (note === "failed") return <>The note did not load. Close it and open it again.</>;
  if (note === null) return <>The original note is not in the gallery.</>;
  return <>{parts.map((part, index) => (part.mark ? <mark key={index}>{part.text}</mark> : part.text))}</>;
}

/** The comment saves itself: shortly after the last key, and at once when the sheet moves on or the page is left. */
function CommentBox({ ref, saved, onSave }: { ref: Ref<HTMLTextAreaElement>; saved: string; onSave: (comment: string) => Promise<boolean> }) {
  // null means no unsaved local edit — live `saved` from Convex flows straight through.
  const [draft, setDraft] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "saved" | "failed">("idle");
  const pending = useRef<{ text: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const save = useRef(onSave);
  useEffect(() => { save.current = onSave; }, [onSave]);

  const flush = useRef(() => {
    if (!pending.current) return null;
    const { text, timer } = pending.current;
    clearTimeout(timer);
    pending.current = null;
    return save.current(text);
  });
  useEffect(() => {
    const flushNow = flush.current;
    const leave = () => { void flushNow(); };
    window.addEventListener("pagehide", leave);
    return () => { window.removeEventListener("pagehide", leave); leave(); };
  }, []);
  useEffect(() => {
    if (state !== "saved") return;
    const timer = setTimeout(() => setState("idle"), 1200);
    return () => clearTimeout(timer);
  }, [state]);

  const change = (text: string) => {
    setDraft(text);
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = {
      text,
      timer: setTimeout(() => {
        void flush.current()?.then((ok) => {
          setState(ok ? "saved" : "failed");
          if (ok && !pending.current) setDraft(null);
        });
      }, SAVE_AFTER_MS),
    };
  };

  return <>
    <textarea ref={ref} className="sc-m-field" value={draft ?? saved} maxLength={4000} placeholder="Your comment on this card" aria-label="Your comment on this card"
      onChange={(event) => change(event.target.value)} />
    <span className={classes("sc-m-saved", state !== "idle" && "sc-on", state === "failed" && "sc-bad")} role="status">{state === "failed" ? "not saved" : "saved"}</span>
  </>;
}

/** The whole note a card came from: the card pinned on top, its passage lit in the text, the comment below. Mounted anew for every card. */
export function NoteSheet({ card, note, total, position, kept, hidden, comment, focusComment, onComment, actions }: {
  card: SparkCard; note: NoteState; total: number; position: string; kept: boolean; hidden: boolean; comment: string; focusComment: boolean;
  onComment: (comment: string) => Promise<boolean>;
  actions: { step: (by: 1 | -1) => void; keep: () => void; hide: () => void; copy: () => void; all: () => void; close: () => void };
}) {
  const sheet = useRef<HTMLDivElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { (focusComment ? field.current : sheet.current)?.focus({ preventScroll: true }); }, [focusComment]);

  // Bring the passage into view once the note is in.
  useLayoutEffect(() => {
    const box = pane.current, mark = box?.querySelector("mark");
    if (!box) return;
    box.scrollTop = 0;
    if (!mark) return;
    const top = mark.getBoundingClientRect().top - box.getBoundingClientRect().top;
    if (top > box.clientHeight * 0.4) box.scrollTop = top - box.clientHeight * 0.22;
  }, [note]);

  const cards = `${total} card${total === 1 ? "" : "s"}`;
  return <div className="sc-modal" onMouseDown={(event) => { if (event.target === event.currentTarget) actions.close(); }}>
    <div ref={sheet} className="sc-sheet" role="dialog" aria-modal="true" aria-label="Full note" tabIndex={-1}>
      <div className="sc-m-head">
        <span className="sc-m-label" title={card.sourceLabel}>{card.sourceLabel}</span>
        <span>{card.date}</span>
        <span className="sc-sp" />
        <button type="button" className="sc-act" title={`${cards} from this note`} onClick={actions.all}>ALL FROM THIS NOTE</button>
        <button type="button" className="sc-act" onClick={actions.copy}>COPY CARD</button>
        <button type="button" className={classes("sc-keep", kept && "sc-on")} aria-pressed={kept} onClick={actions.keep}>{kept ? "KEPT" : "KEEP"}</button>
        <button type="button" className="sc-m-x" title={hidden ? "Bring back (2)" : "Hide (2)"} aria-label={hidden ? "Bring back" : "Hide"} onClick={actions.hide}>{hidden ? "↺" : "✕"}</button>
      </div>
      <div className={`sc-m-card sc-${card.kind}`}><Words card={card} /></div>
      <div ref={pane} className="sc-m-note">
        <h2>{card.sourceLabel}<span>{note && note !== "failed" ? `${note.text.length.toLocaleString("en-US")} characters · ` : ""}{cards}</span></h2>
        <div className="sc-m-text"><NoteText note={note} words={card.text} /></div>
      </div>
      <div className="sc-m-foot">
        <CommentBox ref={field} saved={comment} onSave={onComment} />
        <div className="sc-m-nav">
          <span>{position}</span><span className="sc-sp" />
          <button type="button" className="sc-act" onClick={() => actions.step(-1)}>← PREV</button>
          <button type="button" className="sc-act" onClick={() => actions.step(1)}>NEXT →</button>
          <button type="button" className="sc-act" onClick={actions.close}>CLOSE<i>ESC</i></button>
        </div>
      </div>
    </div>
  </div>;
}
