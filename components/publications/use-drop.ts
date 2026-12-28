"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { SocialStatus } from "@/lib/social-publications";
import { errorText, type Item } from "./shared";

// Dropping a post archives it; approving marks it ready for release. On the
// review wall both keep their place until the page is left, and every drop or
// approval can be taken back to the status the post had before.

type Entry = { item: Item; from: SocialStatus; dropped: boolean; busy: boolean };
type ApprovedEntry = { item: Item; from: SocialStatus; approved: boolean; busy: boolean };
type Step =
  | { kind: "drop"; item: Item; dropped: boolean }
  | { kind: "approve"; item: Item; approved: boolean; from: SocialStatus };
export type DropToast = { key: number; text: string; note?: string; undo: boolean; bad?: boolean };

/** Where a post from the archive returns to: live stays live, approved stays approved. */
const statusBefore = (item: Item): SocialStatus => (item.publishedAt ? "published" : item.releaseApprovedAt ? "approved" : "review");
const isReleased = (status: SocialStatus) => status === "approved" || status === "handoff_muse" || status === "scheduled" || status === "published";
const short = (title: string) => (title.length > 48 ? `${title.slice(0, 46).trimEnd()}…` : title);

export function useDrop(ownerUserId: string, active: Item[] | undefined) {
  const remove = useMutation(api.socialPublications.remove);
  const approveMutation = useMutation(api.socialPublications.approve);
  const update = useMutation(api.socialPublications.update);
  const [entries, setEntries] = useState<ReadonlyMap<string, Entry>>(() => new Map());
  const [approvedEntries, setApprovedEntries] = useState<ReadonlyMap<string, ApprovedEntry>>(() => new Map());
  const [toast, setToast] = useState<DropToast | null>(null);
  const latest = useRef(entries);
  const latestApproved = useRef(approvedEntries);
  const busy = useRef(new Set<string>());
  const steps = useRef<Step[]>([]);
  useEffect(() => { latest.current = entries; }, [entries]);
  useEffect(() => { latestApproved.current = approvedEntries; }, [approvedEntries]);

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
    if (!undoing) steps.current.push({ kind: "drop", item: kept, dropped: drop });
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

  const setApproved = useCallback(async (item: Item, approve: boolean, undoing = false, backTo?: SocialStatus): Promise<boolean> => {
    const id = item._id;
    if (busy.current.has(id)) return false;
    if (approve) {
      if (item.status === "published") { say("Already live"); return false; }
      if (item.privateWorldBlocked && !item.privacyOverride) {
        say("Private world: open the post to confirm release", { bad: true });
        return false;
      }
      if (isReleased(item.status) && !latestApproved.current.get(id)?.approved) {
        say("Already approved");
        return false;
      }
    }
    busy.current.add(id);
    const known = latestApproved.current.get(id);
    const knownDrop = latest.current.get(id);
    const from: SocialStatus = approve
      ? (knownDrop?.dropped ? knownDrop.from : item.status === "archived" ? "archived" : item.status)
      : (backTo ?? known?.from ?? "review");
    const put = (entry: ApprovedEntry | undefined) => setApprovedEntries((old) => {
      const next = new Map(old);
      if (entry) next.set(id, entry); else next.delete(id);
      return next;
    });
    const clearDrop = () => setEntries((old) => {
      if (!old.has(id)) return old;
      const next = new Map(old);
      next.delete(id);
      return next;
    });
    const kept = { ...item, status: approve ? "approved" as SocialStatus : from };
    put({ item: kept, from, approved: approve, busy: true });
    if (approve && knownDrop) clearDrop();
    if (!undoing) steps.current.push({ kind: "approve", item: kept, approved: approve, from });
    say(`${approve ? "Approved" : "Back to review"}: ${short(item.title)}`, { undo: !undoing });
    try {
      if (approve) {
        await approveMutation({ ownerUserId, id });
        put({ item: kept, from, approved: true, busy: false });
      } else {
        if (from === "archived") {
          await remove({ ownerUserId, id });
        } else {
          await update({ ownerUserId, id, status: from });
        }
        put(undefined);
      }
      return true;
    } catch (error) {
      put(known);
      steps.current = steps.current.filter((step) => step.item._id !== id);
      say(errorText(error), { bad: true });
      return false;
    } finally {
      busy.current.delete(id);
    }
  }, [approveMutation, ownerUserId, remove, say, update]);

  const undo = useCallback(() => {
    const step = steps.current.pop();
    if (!step) { say("Nothing to undo"); return; }
    if (step.kind === "drop") void change(step.item, !step.dropped, true);
    else void setApproved(step.item, !step.approved, true, step.from);
  }, [change, say, setApproved]);

  const activeById = useMemo(() => new Map(active?.map((item) => [item._id as string, item])), [active]);
  const dropped = useMemo(() => {
    const ids = new Set<string>();
    // Someone else may have brought it back meanwhile: then the list is right.
    for (const [id, entry] of entries) if (entry.dropped && (entry.busy || !activeById.has(id))) ids.add(id);
    return ids;
  }, [activeById, entries]);
  const approved = useMemo(() => {
    const ids = new Set<string>();
    for (const [id, entry] of approvedEntries) {
      const liveItem = activeById.get(id);
      if (entry.approved && (entry.busy || (liveItem && isReleased(liveItem.status)))) ids.add(id);
    }
    return ids;
  }, [activeById, approvedEntries]);
  /** The live posts plus the ones dropped on this visit. */
  const items = useMemo(() => {
    if (!active) return undefined;
    const gone = [...entries.values()].filter((entry) => !activeById.has(entry.item._id)).map((entry) => entry.item);
    return gone.length ? [...active, ...gone] : active;
  }, [active, activeById, entries]);

  return { items, dropped, approved, change, setApproved, undo, say, toast };
}
