"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useMutation } from "convex/react";
import { ArrowUpRight, Check, Copy, Plus, X } from "lucide-react";
import { api } from "@/convex/_generated/api";
import { SOCIAL_LIMITS, lintSocialCopy, type SocialPlatform } from "@/lib/social-publications";
import { TEXT_LIMIT, parseHashtags, postedText } from "@/lib/social-preview";
import { CopyButton, Field, HANDOFF_LABEL, PLATFORM_LABEL, day, errorText, fromLocalInput, number, toLocalInput, useCopy, when, type Detail } from "./shared";
import type { LiveText } from "./post-preview";

// The words and decisions of one open post: every text field, the release,
// the handoff, recording the live link and archiving.

type PostForm = {
  title: string; hook: string; caption: string; firstComment: string; ctaKeyword: string; hashtags: string;
  threadItems: string[]; accountHandle: string; scheduled: string; notes: string;
};
const FORM_KEYS: (keyof PostForm)[] = ["title", "hook", "caption", "firstComment", "ctaKeyword", "hashtags", "threadItems", "accountHandle", "scheduled", "notes"];
const formFrom = (pub: Detail): PostForm => ({
  title: pub.title ?? "",
  hook: pub.hook ?? "",
  caption: pub.caption ?? "",
  firstComment: pub.firstComment ?? "",
  ctaKeyword: pub.ctaKeyword ?? "",
  hashtags: (pub.hashtags ?? []).map((tag) => `#${tag}`).join(" "),
  threadItems: pub.threadItems ?? [],
  accountHandle: pub.accountHandle ?? "",
  scheduled: toLocalInput(pub.scheduledFor),
  notes: pub.notes ?? "",
});
const same = (a: PostForm, b: PostForm, key: keyof PostForm) =>
  key === "threadItems" ? a.threadItems.join("\u0000") === b.threadItems.join("\u0000") : a[key] === b[key];

const HASHTAG_HINT: Partial<Record<SocialPlatform, string>> = { instagram: "Go under the caption", youtube_shorts: "Hidden tags" };
const THREADED: SocialPlatform[] = ["x", "threads", "bluesky", "mastodon"];

export function PostEditor({ ownerUserId, pub, nudge, focusText, onLive, onDirty }: {
  ownerUserId: string; pub: Detail; nudge: number; focusText: boolean;
  onLive: (text: LiveText | null) => void; onDirty: (dirty: boolean) => void;
}) {
  const update = useMutation(api.socialPublications.update);
  const [base, setBase] = useState(() => ({ revision: pub.revision, form: formFrom(pub) }));
  const [form, setForm] = useState<PostForm>(base.form);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ warnings: string[] } | null>(null);
  const caption = useRef<HTMLTextAreaElement>(null);

  // An agent (or another tab) changed the post: take its values for every
  // field left untouched here, keep what is being typed.
  if (pub.revision !== base.revision) {
    const next = formFrom(pub);
    const merged: PostForm = { ...next };
    for (const key of FORM_KEYS) if (!same(form, base.form, key)) Object.assign(merged, { [key]: form[key] });
    setBase({ revision: pub.revision, form: next });
    setForm(merged);
  }

  const dirty = FORM_KEYS.some((key) => !same(form, base.form, key));
  const set = <K extends keyof PostForm>(key: K) => (value: PostForm[K]) => { setForm((current) => ({ ...current, [key]: value })); setSaved(null); };

  useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty, onDirty]);
  useEffect(() => {
    onLive(dirty ? {
      title: form.title, caption: form.caption, accountHandle: form.accountHandle, firstComment: form.firstComment,
      hashtags: parseHashtags(form.hashtags), threadItems: form.threadItems.filter((part) => part.trim()),
    } : null);
  }, [dirty, form, onLive]);
  useEffect(() => {
    if (!focusText) return;
    const el = caption.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }, [focusText]);

  const tags = useMemo(() => parseHashtags(form.hashtags), [form.hashtags]);
  const posted = postedText(pub.platform, form.caption, tags);
  const limit = TEXT_LIMIT[pub.platform];
  const captionNotes = useMemo(() => lintSocialCopy(form.caption), [form.caption]);
  const over = posted.length > limit.max ? [`${limit.over}: ${number(posted.length)} of ${number(limit.max)} characters.`] : [];
  // The posting tool sends a thread's parts and leaves the caption out.
  const lostCaption = Boolean(form.threadItems.some((part) => part.trim()) && form.caption.trim() && form.threadItems[0]?.trim() !== form.caption.trim());

  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!dirty || busy) return;
    if (!form.title.trim()) { setError("A post needs a title."); return; }
    const changed = (key: keyof PostForm) => !same(form, base.form, key);
    const text = (key: "hook" | "caption" | "firstComment" | "ctaKeyword" | "accountHandle" | "notes") => (changed(key) ? { [key]: form[key].trim() ? form[key] : null } : {});
    setBusy(true); setError(null);
    try {
      const result = await update({
        ownerUserId,
        id: pub._id,
        expectedRevision: pub.revision,
        ...(changed("title") ? { title: form.title } : {}),
        ...text("hook"), ...text("caption"), ...text("firstComment"), ...text("ctaKeyword"), ...text("accountHandle"), ...text("notes"),
        ...(changed("hashtags") ? { hashtags: tags } : {}),
        ...(changed("threadItems") ? { threadItems: form.threadItems } : {}),
        ...(changed("scheduled") ? { scheduledFor: fromLocalInput(form.scheduled) } : {}),
      });
      const next = formFrom(result.publication);
      setBase({ revision: result.publication.revision, form: next });
      setForm(next);
      setSaved({ warnings: result.warnings });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const youtube = pub.platform === "youtube_shorts";
  const title = (
    <Field label={youtube ? "Title" : "Name in this list"} hint={youtube ? "Shown on YouTube" : "Never posted"} count={[form.title.length, youtube ? 100 : SOCIAL_LIMITS.title]}
      lint={youtube && form.title.length > 100 ? ["Too long for YouTube: 100 characters at most."] : undefined}>
      <textarea className="pr-grow" rows={1} value={form.title} maxLength={SOCIAL_LIMITS.title} onChange={(event) => set("title")(event.target.value.replace(/\n/g, " "))} />
    </Field>
  );

  return (
    <>
      <form className="lpb-form pr-form" onSubmit={save}
        onKeyDown={(event) => { if ((event.key === "s" || event.key === "Enter") && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void save(); } }}>
        {youtube ? title : null}
        <div className="pr-caption">
          <Field label={youtube ? "Description" : "Caption"} count={[posted.length, limit.max]} lint={[...over, ...captionNotes]}>
            <textarea ref={caption} className="pr-grow pr-main" rows={5} value={form.caption} maxLength={SOCIAL_LIMITS.caption} onChange={(event) => set("caption")(event.target.value)} />
          </Field>
          <CopyButton text={posted} label="Copy text" title="Copy the text as it is posted" className="pr-copy pr-copy-in" />
        </div>
        <Field label="Hashtags" hint={HASHTAG_HINT[pub.platform] ?? `Not posted on ${PLATFORM_LABEL[pub.platform]}`} lint={tags.length > SOCIAL_LIMITS.hashtags ? [`Only the first ${SOCIAL_LIMITS.hashtags} are kept.`] : undefined}>
          <textarea className="pr-grow" rows={1} value={form.hashtags} placeholder="#blender3d #cgi" onChange={(event) => set("hashtags")(event.target.value)} />
        </Field>
        <Field label="First comment" hint={pub.platform === "instagram" ? undefined : "Add it by hand: the posting tool leaves it out"} count={[form.firstComment.length, SOCIAL_LIMITS.firstComment]}>
          <textarea className="pr-grow" rows={2} value={form.firstComment} maxLength={SOCIAL_LIMITS.firstComment} onChange={(event) => set("firstComment")(event.target.value)} />
        </Field>
        {THREADED.includes(pub.platform) || form.threadItems.length ? (
          <div className="pr-thread">
            <span className="lpb-label">Thread{form.threadItems.length ? ` · ${form.threadItems.length} ${form.threadItems.length === 1 ? "part" : "parts"}` : ""}</span>
            {form.threadItems.map((part, index) => (
              <span key={index} className="pr-thread-part lpb-field">
                <textarea className="pr-grow" rows={2} aria-label={`Thread part ${index + 1}`} value={part} maxLength={SOCIAL_LIMITS.threadItemText}
                  onChange={(event) => set("threadItems")(form.threadItems.map((old, at) => (at === index ? event.target.value : old)))} />
                <button type="button" className="lpb-icon" aria-label={`Remove part ${index + 1}`} onClick={() => set("threadItems")(form.threadItems.filter((_, at) => at !== index))}><X size={14} /></button>
              </span>
            ))}
            {lostCaption ? <span className="lpb-lint-inline">The posting tool sends only these parts, not the caption above. Put the caption in as part 1.</span> : null}
            {form.threadItems.length < SOCIAL_LIMITS.threadItems ? (
              <button type="button" className="lpb-btn lpb-btn-ghost pr-start" onClick={() => set("threadItems")(form.threadItems.length ? [...form.threadItems, ""] : [form.caption, ""])}><Plus size={13} aria-hidden />{form.threadItems.length ? "Add a part" : "Make it a thread"}</button>
            ) : null}
          </div>
        ) : null}
        <Field label="Hook" hint="The first line, kept as a note" count={[form.hook.length, SOCIAL_LIMITS.hook]}>
          <textarea className="pr-grow" rows={1} value={form.hook} maxLength={SOCIAL_LIMITS.hook} onChange={(event) => set("hook")(event.target.value)} />
        </Field>
        {youtube ? null : title}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Account">
            <input value={form.accountHandle} maxLength={SOCIAL_LIMITS.accountHandle} placeholder="Not set" onChange={(event) => set("accountHandle")(event.target.value)} />
          </Field>
          <Field label="Comment word" hint="People type it to get a reply">
            <input value={form.ctaKeyword} maxLength={SOCIAL_LIMITS.ctaKeyword} placeholder="WORLD" onChange={(event) => set("ctaKeyword")(event.target.value)} />
          </Field>
        </div>
        <Field label="Planned for">
          <span className="flex items-center gap-2">
            <input type="datetime-local" value={form.scheduled} onChange={(event) => set("scheduled")(event.target.value)} className="flex-1" />
            {form.scheduled ? <button type="button" className="lpb-btn lpb-btn-ghost" onClick={() => set("scheduled")("")}>Clear</button> : null}
          </span>
        </Field>
        <Field label="Notes" hint="For you and the agents" count={[form.notes.length, SOCIAL_LIMITS.notes]}>
          <textarea className="pr-grow" rows={2} value={form.notes} maxLength={SOCIAL_LIMITS.notes} onChange={(event) => set("notes")(event.target.value)} />
        </Field>
        {saved?.warnings.length && !dirty ? <ul className="lpb-lint">{saved.warnings.map((line) => <li key={line}>{line}</li>)}</ul> : null}
      </form>

      <Handoff pub={pub} />
      {pub.status !== "published" ? <PublishForm key={`publish-${pub._id}`} ownerUserId={ownerUserId} pub={pub} /> : null}
      {pub.status !== "archived" ? <ArchiveAction ownerUserId={ownerUserId} pub={pub} /> : null}
      <p className="pr-trail">Planned by {pub.createdBy ?? "unknown"}, {day(pub.createdAt)}. Last change by {pub.updatedBy ?? "unknown"}, {when(pub.updatedAt)}.</p>

      {/* Always in reach: saving while there is something to save, else the release. */}
      <div className="pr-foot" data-dirty={dirty || undefined} data-nudge={nudge % 2 ? "a" : nudge ? "b" : undefined}>
        {dirty ? (
          <div className="pr-foot-row">
            <span>{error ? <span className="lpb-error">{error}</span> : nudge ? "Save or discard your changes first" : "Not saved yet"}</span>
            <button type="button" className="lpb-btn lpb-btn-ghost" onClick={() => { setForm(base.form); setError(null); }}>Discard</button>
            <button type="button" className="lpb-btn pr-accent" disabled={busy} onClick={() => void save()}>{busy ? "Saving" : "Save"}</button>
          </div>
        ) : <ReleaseBar key={pub._id} ownerUserId={ownerUserId} pub={pub} saved={Boolean(saved)} />}
      </div>
    </>
  );
}

function Section({ kicker, children }: { kicker: string; children: ReactNode }) {
  return (
    <section className="lpb-section">
      <h3 className="lpb-kicker mb-3">{kicker}</h3>
      {children}
    </section>
  );
}

/* Release approval: the one owner decision agents wait on. */
function ReleaseBar({ ownerUserId, pub, saved }: { ownerUserId: string; pub: Detail; saved: boolean }) {
  const approve = useMutation(api.socialPublications.approve);
  const [clearPrivate, setClearPrivate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needsClearance = Boolean(pub.privateWorldBlocked && !pub.privacyOverride);
  const savedMark = saved ? <span className="lpb-saved"><Check size={12} aria-hidden />Saved</span> : null;

  if (pub.releaseApprovedAt) {
    return (
      <div className="pr-foot-row">
        <span><b>Approved for release</b><span className="lpb-sub">{when(pub.releaseApprovedAt)}{pub.releaseApprovedBy ? ` · ${pub.releaseApprovedBy}` : ""}{pub.privacyOverride ? " · private world cleared" : ""}</span></span>
        {savedMark}
      </div>
    );
  }
  if (pub.status === "published" || pub.status === "archived") {
    return <div className="pr-foot-row"><span>{pub.status === "published" ? "This post is live." : "This post is archived."}</span>{savedMark}</div>;
  }

  const run = async () => {
    setBusy(true); setError(null);
    try {
      await approve({ ownerUserId, id: pub._id, ...(needsClearance ? { privacyOverride: true } : {}) });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {needsClearance ? (
        <label className="lpb-check">
          <input type="checkbox" checked={clearPrivate} onChange={(event) => setClearPrivate(event.target.checked)} />
          <span className="lpb-box" aria-hidden>{clearPrivate ? <Check size={11} /> : null}</span>
          <span>
            Clear private world for public release
            <span className="lpb-sub">{pub.worldName ?? "This world"} is private. Ticking this lets its frames go public on {PLATFORM_LABEL[pub.platform]}.</span>
          </span>
        </label>
      ) : null}
      <div className="pr-foot-row">
        <span>{error ? <span className="lpb-error">{error}</span> : "Agents hold this post until you release it."}</span>
        {savedMark}
        <button type="button" className="lpb-btn lpb-btn-ink" disabled={busy || (needsClearance && !clearPrivate)} onClick={run}>
          {busy ? "Approving" : "Approve for release"}
        </button>
      </div>
    </>
  );
}

function Handoff({ pub }: { pub: Detail }) {
  const { copied, copy } = useCopy();
  const rows: { label: string; value: ReactNode }[] = [];
  rows.push({ label: "Goes to", value: <span>{HANDOFF_LABEL[pub.handoffTarget]}{pub.accountHandle ? <span className="lpb-ghost"> · {pub.accountHandle}</span> : null}</span> });
  if (pub.externalDraftUrl) {
    rows.push({ label: "Typefully", value: <a className="lpb-link" href={pub.externalDraftUrl} target="_blank" rel="noreferrer">Open draft<ArrowUpRight size={12} aria-hidden /></a> });
  }
  if (pub.localHandoffPath) {
    rows.push({ label: "Muse folder", value: (
      <button type="button" className="lpb-path" onClick={() => copy("path", pub.localHandoffPath!)} title="Copy the folder path">
        <span className="lpb-path-text">{pub.localHandoffPath}</span>
        {copied === "path" ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}
      </button>
    ) });
  }
  if (pub.publishedUrl) {
    rows.push({ label: "Live", value: <a className="lpb-link lpb-live" href={pub.publishedUrl} target="_blank" rel="noreferrer">{pub.publishedUrl.replace(/^https?:\/\/(www\.)?/, "")}<ArrowUpRight size={12} aria-hidden /></a> });
  }
  if (pub.externalPostId) rows.push({ label: "Post id", value: <span className="pr-mono">{pub.externalPostId}</span> });
  if (pub.publishedAt) rows.push({ label: "Went live", value: <span>{when(pub.publishedAt)}</span> });

  return (
    <Section kicker="Handoff">
      <dl className="lpb-rows">
        {rows.map((row) => (
          <div key={row.label} className="lpb-row">
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

/* ── Publish + archive ────────────────────────────────────────────────────── */

function PublishForm({ ownerUserId, pub }: { ownerUserId: string; pub: Detail }) {
  const recordPublish = useMutation(api.socialPublications.recordPublish);
  const [url, setUrl] = useState("");
  const [externalId, setExternalId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const validUrl = (() => {
    try { const parsed = new URL(url.trim()); return parsed.protocol === "https:" || parsed.protocol === "http:"; } catch { return false; }
  })();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!validUrl || busy) return;
    setBusy(true); setError(null);
    try {
      await recordPublish({ ownerUserId, id: pub._id, publishedUrl: url.trim(), ...(externalId.trim() ? { externalPostId: externalId.trim() } : {}) });
      setUrl(""); setExternalId("");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section kicker="Mark published">
      <form className="lpb-form" onSubmit={submit}>
        <Field label="Live post URL">
          <input type="url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder={`https://… the post on ${PLATFORM_LABEL[pub.platform]}`} />
        </Field>
        <Field label="External post id" hint="Optional">
          <input value={externalId} maxLength={SOCIAL_LIMITS.externalId} onChange={(event) => setExternalId(event.target.value)} />
        </Field>
        {!pub.releaseApprovedAt ? <p className="lpb-sub !mt-0">This post was never approved. Recording it marks it live anyway.</p> : null}
        {error ? <p className="lpb-error">{error}</p> : null}
        <button type="submit" className="lpb-btn lpb-btn-teal self-start" disabled={!validUrl || busy}>{busy ? "Recording" : "Mark published"}</button>
      </form>
    </Section>
  );
}

function ArchiveAction({ ownerUserId, pub }: { ownerUserId: string; pub: Detail }) {
  const remove = useMutation(api.socialPublications.remove);
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    if (!armed) { setArmed(true); return; }
    setBusy(true); setError(null);
    try { await remove({ ownerUserId, id: pub._id }); setArmed(false); } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  };
  return (
    <Section kicker="Archive">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="lpb-btn lpb-btn-line" data-armed={armed || undefined} disabled={busy} onClick={run}>
          {busy ? "Archiving" : armed ? "Confirm archive" : "Archive post"}
        </button>
        {armed && !busy ? <button type="button" className="lpb-btn lpb-btn-ghost" onClick={() => setArmed(false)}>Keep it</button> : null}
        <span className="lpb-sub !mt-0">Hidden from active lists. Agents stop working on it.</span>
      </div>
      {error ? <p className="lpb-error mt-2">{error}</p> : null}
    </Section>
  );
}
