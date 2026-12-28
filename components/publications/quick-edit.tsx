"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";
import { SOCIAL_LIMITS } from "@/lib/social-publications";
import { TEXT_LIMIT, parseHashtags, postedText } from "@/lib/social-preview";
import { errorText, number, type Item } from "./shared";

// The words of a post, edited right on its card. Everything else about a post
// is edited in the open view (post-editor.tsx).

type Words = { title: string; caption: string; hashtags: string; parts: string[] };
type Draft = { base: Words; words: Words };
/** Unsaved words outlive their card, which leaves the page when he changes tab or searches. */
const drafts = new Map<string, Draft>();
export const hasDraft = (id: string) => drafts.has(id);
export const anyDraft = () => drafts.size > 0;

const wordsOf = (item: Item): Words => ({
  title: item.title,
  caption: item.caption ?? "",
  hashtags: (item.hashtags ?? []).map((tag) => `#${tag}`).join(" "),
  parts: (item.threadItems ?? []).filter((part) => part.trim()),
});
const KEYS = ["title", "caption", "hashtags", "parts"] as const;
const text = (words: Words, key: (typeof KEYS)[number]) => (key === "parts" ? words.parts.join("\u0000") : words[key]);

/** `top` lines the box up with the text it replaces; without it the box sits at the bottom. */
export function QuickEdit({ ownerUserId, item, top, onDone }: {
  ownerUserId: string; item: Item; top?: number; onDone: (saved?: { warnings: string[] }) => void;
}) {
  const update = useMutation(api.socialPublications.update);
  const [draft, setDraft] = useState<Draft>(() => {
    const words = wordsOf(item);
    return drafts.get(item._id) ?? { base: words, words };
  });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const box = useRef<HTMLFormElement>(null);
  const { base, words } = draft;
  const changed = KEYS.filter((key) => text(words, key) !== text(base, key));
  const dirty = changed.length > 0;

  useEffect(() => { if (dirty) drafts.set(item._id, draft); else drafts.delete(item._id); }, [dirty, draft, item._id]);
  useEffect(() => {
    const main = box.current?.querySelector<HTMLTextAreaElement>("[data-main]");
    main?.focus({ preventScroll: true });
    main?.setSelectionRange(main.value.length, main.value.length);
  }, []);

  const set = (next: Partial<Words>) => { setDraft((old) => ({ ...old, words: { ...old.words, ...next } })); setNote(null); };
  const leave = (saved?: { warnings: string[] }) => { drafts.delete(item._id); onDone(saved); };

  const save = async () => {
    if (busy) return;
    if (!dirty) { leave(); return; }
    if (!words.title.trim()) { setNote({ text: "A post needs a title.", bad: true }); return; }
    // An agent may have rewritten the same words meanwhile: say so once, then his win.
    const now = wordsOf(item);
    if (changed.some((key) => text(now, key) !== text(base, key))) {
      setDraft({ base: now, words });
      setNote({ text: "An agent changed this text while you were writing. Save again to keep yours.", bad: true });
      return;
    }
    setBusy(true); setNote(null);
    try {
      const { warnings } = await update({
        ownerUserId,
        id: item._id,
        expectedRevision: item.revision,
        ...(changed.includes("title") ? { title: words.title } : {}),
        ...(changed.includes("caption") ? { caption: words.caption.trim() ? words.caption : null } : {}),
        ...(changed.includes("hashtags") ? { hashtags: parseHashtags(words.hashtags) } : {}),
        ...(changed.includes("parts") ? { threadItems: words.parts } : {}),
      });
      leave({ warnings });
    } catch (error) {
      setNote({ text: errorText(error), bad: true });
      setBusy(false);
    }
  };

  const youtube = item.platform === "youtube_shorts";
  const limit = TEXT_LIMIT[item.platform].max;
  const lengths = words.parts.length ? words.parts.map((part) => part.trim().length) : [postedText(item.platform, words.caption, parseHashtags(words.hashtags)).length];
  const longest = Math.max(...lengths);

  return (
    <form ref={box} className="pr-quick" style={top === undefined ? undefined : { top }} data-at={top === undefined ? "bottom" : "top"}
      onSubmit={(event) => { event.preventDefault(); void save(); }}
      onKeyDown={(event) => {
        if ((event.key === "s" || event.key === "Enter") && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void save(); }
        // Escape never throws words away.
        if (event.key === "Escape") { event.preventDefault(); if (dirty) setNote({ text: "Save or cancel your text first" }); else leave(); }
      }}>
      <div className="pr-quick-words">
        {youtube ? <textarea className="pr-quick-title" rows={1} aria-label="Title" value={words.title} maxLength={SOCIAL_LIMITS.title} onChange={(event) => set({ title: event.target.value.replace(/\n/g, " ") })} /> : null}
        {words.parts.length || base.parts.length
          ? words.parts.map((part, index) => (
            <textarea key={index} data-main={index === 0 || undefined} rows={2} aria-label={`Thread part ${index + 1}`} value={part} maxLength={SOCIAL_LIMITS.threadItemText}
              onChange={(event) => set({ parts: words.parts.map((old, at) => (at === index ? event.target.value : old)) })} />
          ))
          : <textarea data-main rows={6} aria-label={youtube ? "Description" : "Caption"} value={words.caption} maxLength={SOCIAL_LIMITS.caption} placeholder={youtube ? "Write the description" : "Write the caption"}
            onChange={(event) => set({ caption: event.target.value })} />}
        {item.platform === "instagram" ? <textarea className="pr-tags" rows={1} aria-label="Hashtags" value={words.hashtags} placeholder="Add hashtags" onChange={(event) => set({ hashtags: event.target.value })} /> : null}
      </div>
      <div className="pr-quick-foot">
        <span data-bad={note?.bad || longest > limit || undefined}>{note?.text ?? `${number(longest)} of ${number(limit)}`}</span>
        <button type="button" className="lpb-btn lpb-btn-ghost" onClick={() => leave()}>Cancel</button>
        <button type="submit" className="lpb-btn pr-accent" disabled={busy}>{busy ? "Saving" : "Save"}</button>
      </div>
    </form>
  );
}
