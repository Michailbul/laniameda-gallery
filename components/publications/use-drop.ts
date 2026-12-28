"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { SocialStatus } from "@/lib/social-publications";
import { errorText, type Item } from "./shared";

// Dropping a post archives it. It stays on the wall, greyed, until the page is
// left, and every drop can be taken back to the status the post had before.

type Entry = { item: Item; from: SocialStatus; dropped: boolean; busy: boolean };
export type DropToast = { key: number; text: string; note?: string; undo: boolean; bad?: boolean };

/** Where a post from the archive returns to: live stays live, approved stays approved. */
const statusBefore = (item: Item): SocialStatus => (item.publishedAt ? "published" : item.releaseApprovedAt ? "approved" : "review");
const short = (title: string) => (title.length > 48 ? `${title.slice(0, 46).trimEnd()}…` : title);

export function useDrop(ownerUserId: string, active: Item[] | undefined) {
  const remove = useMutation(api.socialPublications.remove);
  const update = useMutation(api.socialPublications.update);
  const [entries, setEntries] = useState<ReadonlyMap<string, Entry>>(() => new Map());
  const [toast, setToast] = useState<DropToast | null>(null);
  const latest = useRef(entries);
  const busy = useRef(new Set<string>());
  const steps = useRef<{ item: Item; dropped: boolean }[]>([]);
  useEffect(() => { latest.current = entries; }, [entries]);

  const say = useCallback((text: string, more: Partial<DropToast> = {}) => setToast((old) => ({ key: (old?.key ?? 0) + 1, text, undo: false, ...more })), []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(timer);
  }, [toast]);

  const change = useCallback(async (item: Item, drop: boolean, undoing = false) => {
    const id = item._id;
    if (busy.current.has(id)) return;
    busy.current.add(id);
    const known = latest.current.get(id);
    const from = drop ? item.status === "archived" ? statusBefore(item) : item.status : known?.from ?? statusBefore(item);
    const put = (entry: Entry | undefined) => setEntries((old) => {
      const next = new Map(old);
      if (entry) next.set(id, entry); else next.delete(id);
      return next;
    });
    const kept = { ...item, status: from };
    put({ item: kept, from, dropped: drop, busy: true });
    if (!undoing) steps.current.push({ item: kept, dropped: drop });
    say(`${drop ? "Dropped" : "Brought back"}: ${short(item.title)}`, {
      undo: !undoing,
      note: drop && from === "scheduled" ? "It was already scheduled. Cancel it in the posting tool too." : undefined,
    });
    try {
      if (drop) {
        await remove({ ownerUserId, id });
        put({ item: kept, from, dropped: true, busy: false });
      } else {
        // A live post of a private world is public already, so its status may say so again.
        const live = from === "published" && item.privateWorldBlocked && !item.privacyOverride;
        await update({ ownerUserId, id, status: from, ...(live ? { privacyOverride: true } : {}) });
        put(undefined);
      }
    } catch (error) {
      put(known);
      steps.current = steps.current.filter((step) => step.item._id !== id);
      say(errorText(error), { bad: true });
    } finally {
      busy.current.delete(id);
    }
  }, [ownerUserId, remove, say, update]);

  const undo = useCallback(() => {
    const step = steps.current.pop();
    if (step) void change(step.item, !step.dropped, true);
    else say("Nothing to undo");
  }, [change, say]);

  const activeIds = useMemo(() => new Set(active?.map((item) => item._id)), [active]);
  const dropped = useMemo(() => {
    const ids = new Set<string>();
    // Someone else may have brought it back meanwhile: then the list is right.
    for (const [id, entry] of entries) if (entry.dropped && (entry.busy || !activeIds.has(id as Item["_id"]))) ids.add(id);
    return ids;
  }, [activeIds, entries]);
  /** The live posts plus the ones dropped on this visit. */
  const items = useMemo(() => {
    if (!active) return undefined;
    const gone = [...entries.values()].filter((entry) => !activeIds.has(entry.item._id)).map((entry) => entry.item);
    return gone.length ? [...active, ...gone] : active;
  }, [active, activeIds, entries]);

  return { items, dropped, change, undo, say, toast };
}
