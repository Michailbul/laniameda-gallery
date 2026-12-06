"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConvexAuth, useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import type { SwipeVerb } from "@/lib/swipe";

// Swipes and battles are made on the metro: every one goes into a queue kept
// in the phone's storage first and is sent when there is signal. Each carries
// its own id, so a resend after a tunnel or a reload is applied once. Undo of
// one that has not left the phone just takes it out of the queue.

export type DecideOp = {
  kind: "decide"; clientId: string; assetId?: Id<"assets">; verb: SwipeVerb;
  target?: string; targetName?: string; at: number;
};
export type BattleOp = { kind: "battle"; clientId: string; winnerId: Id<"assets">; loserId: Id<"assets">; scope: string; at: number };
type UndoOp = { kind: "undo" | "unbattle"; clientId: string; at: number };
type Op = DecideOp | BattleOp | UndoOp;

const OPS_KEY = "lm-swipe-ops-v1";
const BATCH = 24;
const RETRY_MS = 15_000;

const load = (): Op[] => {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(OPS_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed as Op[] : [];
  } catch {
    return [];
  }
};

const store = (ops: Op[]) => {
  try {
    localStorage.setItem(OPS_KEY, JSON.stringify(ops));
  } catch { /* storage full or blocked: the queue lives in memory */ }
};

export const newClientId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const messageOf = (error: unknown) => {
  if (error instanceof ConvexError) return typeof error.data === "string" ? error.data : "Refused.";
  return error instanceof Error ? error.message.split("\n")[0] : "Refused.";
};

export function useSwipeQueue(ownerUserId: string, onRefused: (clientId: string, message: string) => void) {
  const { isAuthenticated } = useConvexAuth();
  const decide = useMutation(api.swipe.decide);
  const undo = useMutation(api.swipe.undo);
  const battle = useMutation(api.swipe.battle);
  const undoBattles = useMutation(api.swipe.undoBattles);
  const ops = useRef<Op[]>([]);
  const inflight = useRef(new Set<Op>());
  const busy = useRef(false);
  const failures = useRef(0);
  const refused = useRef(onRefused);
  const [pending, setPending] = useState(0);
  const [online, setOnline] = useState(true);
  const session = useMemo(() => `swipe ${new Date().toISOString().slice(0, 10)}`, []);

  useEffect(() => { refused.current = onRefused; }, [onRefused]);

  const commit = useCallback((next: Op[]) => {
    ops.current = next;
    store(next);
    setPending(next.length);
  }, []);

  const flush = useCallback(async () => {
    if (busy.current || !isAuthenticated) return;
    busy.current = true;
    try {
      while (ops.current.length > 0) {
        const head = ops.current[0];
        const run: Op[] = [];
        for (const op of ops.current) {
          if (op.kind !== head.kind || run.length >= BATCH) break;
          run.push(op);
        }
        run.forEach((op) => inflight.current.add(op));
        try {
          if (head.kind === "decide") {
            const decisions = (run as DecideOp[]).map(({ clientId, assetId, verb, target, targetName, at }) => ({ clientId, assetId, verb, target, targetName, at }));
            const results = await decide({ ownerUserId, session, decisions });
            for (const result of results) if (!result.ok) refused.current(result.clientId, result.error ?? "Refused.");
          } else if (head.kind === "battle") {
            const results = await battle({ ownerUserId, session, results: (run as BattleOp[]).map(({ clientId, winnerId, loserId, scope, at }) => ({ clientId, winnerId, loserId, scope, at })) });
            for (const result of results) if (!result.ok) refused.current(result.clientId, result.error ?? "Refused.");
          } else if (head.kind === "unbattle") {
            await undoBattles({ ownerUserId, clientIds: run.map((op) => op.clientId) });
          } else {
            await undo({ ownerUserId, clientIds: run.map((op) => op.clientId) });
          }
          failures.current = 0;
          commit(ops.current.filter((op) => !run.includes(op)));
        } catch (error) {
          failures.current += 1;
          // A refusal is final; anything else (no signal, a server hiccup) is
          // tried again, and dropped only after it failed several times online.
          const final = error instanceof ConvexError || (failures.current >= 4 && navigator.onLine);
          if (!final) break;
          for (const op of run) refused.current(op.clientId, messageOf(error));
          failures.current = 0;
          commit(ops.current.filter((op) => !run.includes(op)));
        } finally {
          run.forEach((op) => inflight.current.delete(op));
        }
      }
    } finally {
      busy.current = false;
    }
  }, [battle, commit, decide, isAuthenticated, ownerUserId, session, undo, undoBattles]);

  useEffect(() => {
    ops.current = load();
    setPending(ops.current.length);
    setOnline(navigator.onLine);
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);

  useEffect(() => {
    void flush();
    const timer = setInterval(() => { void flush(); }, RETRY_MS);
    return () => clearInterval(timer);
  }, [flush, online]);

  const enqueue = useCallback((next: (DecideOp | BattleOp)[]) => {
    commit([...ops.current, ...next]);
    void flush();
  }, [commit, flush]);

  /** Takes swipes or battles back: still on the phone, they just leave the queue. */
  const takeBack = useCallback((clientIds: string[], kind: "decide" | "battle" = "decide") => {
    const ids = new Set(clientIds);
    const waiting = ops.current.filter((op) => op.kind === kind && ids.has(op.clientId) && !inflight.current.has(op));
    const local = new Set(waiting.map((op) => op.clientId));
    const undos: UndoOp[] = clientIds.filter((id) => !local.has(id))
      .map((clientId) => ({ kind: kind === "battle" ? "unbattle" : "undo", clientId, at: Date.now() }));
    commit([...ops.current.filter((op) => !waiting.includes(op)), ...undos]);
    void flush();
  }, [commit, flush]);

  return { enqueue, takeBack, pending, online };
}

export type SwipeQueue = ReturnType<typeof useSwipeQueue>;
