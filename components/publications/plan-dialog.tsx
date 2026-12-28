"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { X } from "lucide-react";
import { api } from "@/convex/_generated/api";
import {
  SOCIAL_LIMITS, defaultHandoffTargetFor, lintSocialCopy,
  type SocialFormat, type SocialHandoffTarget, type SocialPlatform,
} from "@/lib/social-publications";
import { DEFAULT_ACCOUNT, Field, FORMAT_LABEL, HANDOFF_LABEL, PLATFORM_LABEL, STATUS_LABEL, errorText, fromLocalInput } from "./shared";

const FORMATS_BY_PLATFORM: Record<SocialPlatform, SocialFormat[]> = {
  instagram: ["carousel", "single_image", "reel", "trial_reel"],
  x: ["post", "thread", "single_image", "video"],
  linkedin: ["post", "carousel", "single_image", "video"],
  youtube_shorts: ["short", "video"],
  threads: ["post", "thread", "single_image", "video"],
  bluesky: ["post", "thread", "single_image"],
  mastodon: ["post", "thread", "single_image"],
};
const PLAN_PLATFORMS: SocialPlatform[] = ["instagram", "x", "linkedin", "youtube_shorts", "threads"];
const HANDOFFS: SocialHandoffTarget[] = ["muse", "typefully", "youtube", "manual"];

export function PlanDialog({ ownerUserId, onClose, onCreated }: {
  ownerUserId: string; onClose: () => void; onCreated: (id: string, warnings: string[]) => void;
}) {
  const { isAuthenticated } = useConvexAuth();
  const worlds = useQuery(api.worlds.listWorlds, isAuthenticated ? { ownerUserId } : "skip");
  const plan = useMutation(api.socialPublications.plan);
  const [title, setTitle] = useState("");
  const [platform, setPlatform] = useState<SocialPlatform>("instagram");
  const [format, setFormat] = useState<SocialFormat>("carousel");
  const [handoff, setHandoff] = useState<SocialHandoffTarget | null>(null);
  const [world, setWorld] = useState("");
  const [accountHandle, setAccountHandle] = useState<string | null>(null);
  const [hook, setHook] = useState("");
  const [caption, setCaption] = useState("");
  const [scheduled, setScheduled] = useState("");
  const [status, setStatus] = useState<"draft" | "review">("draft");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    titleRef.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const account = accountHandle ?? (platform === "instagram" || platform === "threads" ? DEFAULT_ACCOUNT[platform] : "");
  const target = handoff ?? defaultHandoffTargetFor(platform);
  const pickPlatform = (next: SocialPlatform) => {
    setPlatform(next);
    if (!FORMATS_BY_PLATFORM[next].includes(format)) setFormat(FORMATS_BY_PLATFORM[next][0]);
  };
  const copyLint = useMemo(() => [...lintSocialCopy(hook), ...lintSocialCopy(caption)], [hook, caption]);
  const sortedWorlds = useMemo(() => [...(worlds ?? [])].sort((a, b) => a.name.localeCompare(b.name)), [worlds]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true); setError(null);
    const scheduledFor = fromLocalInput(scheduled);
    try {
      const result = await plan({
        ownerUserId,
        title: title.trim(),
        platform,
        format,
        status,
        handoffTarget: target,
        ...(world ? { world } : {}),
        ...(account.trim() ? { accountHandle: account.trim() } : {}),
        ...(hook.trim() ? { hook } : {}),
        ...(caption.trim() ? { caption } : {}),
        ...(scheduledFor ? { scheduledFor } : {}),
        ...(notes.trim() ? { notes } : {}),
      });
      onCreated(result.publication._id, result.warnings);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <div className="lpb-modal-wrap" role="presentation">
      <button type="button" className="lpb-scrim lpb-scrim-modal" aria-label="Close" onClick={onClose} />
      <form className="lpb-modal" role="dialog" aria-modal="true" aria-label="Plan post" onSubmit={submit}>
        <div className="lpb-pane-head">
          <span className="lpb-modal-title">Plan post</span>
          <button type="button" className="lpb-icon" aria-label="Close" onClick={onClose}><X size={15} /></button>
        </div>
        <div className="lpb-modal-body lpb-form">
          <Field label="Title" count={[title.length, SOCIAL_LIMITS.title]}>
            <input ref={titleRef} value={title} maxLength={SOCIAL_LIMITS.title} onChange={(event) => setTitle(event.target.value)} placeholder="What the post is, in a few words" />
          </Field>
          <div className="lpb-field">
            <span className="lpb-label">Platform</span>
            <span className="lpb-choices">
              {PLAN_PLATFORMS.map((id) => (
                <button key={id} type="button" className="lpb-pill" data-on={platform === id || undefined} aria-pressed={platform === id} onClick={() => pickPlatform(id)}>{PLATFORM_LABEL[id]}</button>
              ))}
            </span>
          </div>
          <div className="lpb-field">
            <span className="lpb-label">Format</span>
            <span className="lpb-choices">
              {FORMATS_BY_PLATFORM[platform].map((id) => (
                <button key={id} type="button" className="lpb-pill" data-on={format === id || undefined} aria-pressed={format === id} onClick={() => setFormat(id)}>{FORMAT_LABEL[id]}</button>
              ))}
            </span>
          </div>
          <div className="lpb-field">
            <span className="lpb-label">Hand off to</span>
            <span className="lpb-choices">
              {HANDOFFS.map((id) => (
                <button key={id} type="button" className="lpb-pill" data-on={target === id || undefined} aria-pressed={target === id}
                  onClick={() => setHandoff(id === defaultHandoffTargetFor(platform) ? null : id)}>
                  {HANDOFF_LABEL[id]}{id === defaultHandoffTargetFor(platform) ? <span className="lpb-n">default</span> : null}
                </button>
              ))}
            </span>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="World">
              <select value={world} onChange={(event) => setWorld(event.target.value)} disabled={worlds === undefined}>
                <option value="">{worlds === undefined ? "Loading worlds" : "No world"}</option>
                {sortedWorlds.map((row) => <option key={row.worldId} value={row.key}>{row.name}</option>)}
              </select>
            </Field>
            <Field label="Account">
              <input value={account} maxLength={SOCIAL_LIMITS.accountHandle} onChange={(event) => setAccountHandle(event.target.value)} placeholder="Account name" />
            </Field>
          </div>
          <Field label="Hook" count={[hook.length, SOCIAL_LIMITS.hook]} hint="Optional">
            <textarea rows={2} value={hook} maxLength={SOCIAL_LIMITS.hook} onChange={(event) => setHook(event.target.value)} />
          </Field>
          <Field label="Caption" count={[caption.length, SOCIAL_LIMITS.caption]} hint="Optional" lint={copyLint}>
            <textarea rows={4} value={caption} maxLength={SOCIAL_LIMITS.caption} onChange={(event) => setCaption(event.target.value)} />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Scheduled for" hint="Optional">
              <input type="datetime-local" value={scheduled} onChange={(event) => setScheduled(event.target.value)} />
            </Field>
            <div className="lpb-field">
              <span className="lpb-label">Starts as</span>
              <span className="lpb-seg self-start">
                {(["draft", "review"] as const).map((id) => (
                  <button key={id} type="button" data-on={status === id || undefined} aria-pressed={status === id} onClick={() => setStatus(id)}>
                    <span className="lpb-state" data-s={id} aria-hidden />{STATUS_LABEL[id]}
                  </button>
                ))}
              </span>
            </div>
          </div>
          <Field label="Notes" hint="Optional">
            <textarea rows={2} value={notes} maxLength={SOCIAL_LIMITS.notes} onChange={(event) => setNotes(event.target.value)} placeholder="Which frames, which world, what to avoid" />
          </Field>
          {error ? <p className="lpb-error">{error}</p> : null}
        </div>
        <div className="lpb-modal-foot">
          <span className="lpb-kicker">{PLATFORM_LABEL[platform]} · {FORMAT_LABEL[format]} → {HANDOFF_LABEL[target]}</span>
          <span className="flex items-center gap-2">
            <button type="button" className="lpb-btn lpb-btn-ghost" onClick={onClose}>Cancel</button>
            <button type="submit" className="lpb-btn lpb-btn-coral" disabled={!title.trim() || busy}>{busy ? "Planning" : "Plan post"}</button>
          </span>
        </div>
      </form>
    </div>
  );
}
