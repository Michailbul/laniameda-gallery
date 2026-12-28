"use client";

import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useMutation } from "convex/react";
import { ArrowUpRight, Check, Copy, Plus, X } from "lucide-react";
import { api } from "@/convex/_generated/api";
import { SOCIAL_LIMITS, lintSocialCopy, type SocialPlatform } from "@/lib/social-publications";
import { TEXT_LIMIT, parseHashtags, postedText } from "@/lib/social-preview";
import { CopyButton, DEFAULT_ACCOUNT, HANDOFF_LABEL, PLATFORM_LABEL, day, errorText, fromLocalInput, number, toLocalInput, useCopy, when, type Detail } from "./shared";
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

export function PostEditor({ ownerUserId, pub, nudge, onLive, onDirty, dropped, onDrop, onApprove }: {
  ownerUserId: string; pub: Detail; nudge: number;
  onLive: (text: LiveText | null) => void; onDirty: (dirty: boolean) => void; dropped: boolean; onDrop: () => void; onApprove: () => void;
}) {
  const update = useMutation(api.socialPublications.update);
  const [base, setBase] = useState(() => ({ revision: pub.revision, form: formFrom(pub) }));
  const [form, setForm] = useState<PostForm>(base.form);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ warnings: string[] } | null>(null);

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
  const postsTags = HASHTAG_HINT[pub.platform];
  const longTitle = youtube && form.title.length > 100;
  const titleBox = (className: string) => (
    <textarea className={`pr-grow ${className}`} rows={1} aria-label={youtube ? "Title" : "Name in this list"} value={form.title} maxLength={SOCIAL_LIMITS.title} placeholder="Name this post"
      onChange={(event) => set("title")(event.target.value.replace(/\n/g, " "))} />
  );

  return (
    <>
      {/* The words read like the post itself: no boxes, click anywhere and type. */}
      <form className="pr-form" onSubmit={save}
        onKeyDown={(event) => { if ((event.key === "s" || event.key === "Enter") && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void save(); } }}>
        {youtube ? titleBox("pr-headline") : null}
        {longTitle ? <span className="lpb-lint-inline">Too long for YouTube: 100 characters at most.</span> : null}
        <textarea className="pr-grow pr-main" rows={1} aria-label={youtube ? "Description" : "Caption"} value={form.caption} maxLength={SOCIAL_LIMITS.caption}
          placeholder={youtube ? "Write the description" : "Write the caption"} onChange={(event) => set("caption")(event.target.value)} />
        <textarea className="pr-grow pr-tags" rows={1} aria-label="Hashtags" value={form.hashtags} placeholder="Add hashtags" onChange={(event) => set("hashtags")(event.target.value)} />
        <p className="pr-meta">
          <span data-over={posted.length > limit.max || undefined}>{number(posted.length)} of {number(limit.max)}</span>
          {tags.length && !postsTags ? <span>Hashtags are not posted on {PLATFORM_LABEL[pub.platform]}</span> : tags.length && youtube ? <span>Hashtags go in as hidden tags</span> : null}
          <CopyButton text={posted} label="Copy text" title="Copy the text as it is posted" className="pr-quiet" />
        </p>
        {over.length || captionNotes.length || tags.length > SOCIAL_LIMITS.hashtags
          ? <span className="lpb-lint-inline">{[...over, ...captionNotes, ...(tags.length > SOCIAL_LIMITS.hashtags ? [`Only the first ${SOCIAL_LIMITS.hashtags} hashtags are kept.`] : [])].join(" ")}</span> : null}

        {form.threadItems.length ? (
          <div className="pr-block">
            <h3>Thread, {form.threadItems.length} {form.threadItems.length === 1 ? "part" : "parts"}</h3>
            {form.threadItems.map((part, index) => (
              <span key={index} className="pr-thread-part">
                <span className="pr-mono">{index + 1}</span>
                <textarea className="pr-grow" rows={1} aria-label={`Thread part ${index + 1}`} value={part} maxLength={SOCIAL_LIMITS.threadItemText} placeholder="Write this part"
                  onChange={(event) => set("threadItems")(form.threadItems.map((old, at) => (at === index ? event.target.value : old)))} />
                <button type="button" className="lpb-icon" aria-label={`Remove part ${index + 1}`} onClick={() => set("threadItems")(form.threadItems.filter((_, at) => at !== index))}><X size={14} /></button>
              </span>
            ))}
            {lostCaption ? <span className="lpb-lint-inline">The posting tool sends only these parts, not the caption above. Put the caption in as part 1.</span> : null}
          </div>
        ) : null}
        {THREADED.includes(pub.platform) && form.threadItems.length < SOCIAL_LIMITS.threadItems ? (
          <button type="button" className="pr-quiet pr-start" onClick={() => set("threadItems")(form.threadItems.length ? [...form.threadItems, ""] : [form.caption, ""])}><Plus size={13} aria-hidden />{form.threadItems.length ? "Add a part" : "Make it a thread"}</button>
        ) : null}

        <label className="pr-block">
          <h3>First comment{form.firstComment && pub.platform !== "instagram" ? <span>You add it by hand on {PLATFORM_LABEL[pub.platform]}</span> : null}</h3>
          <textarea className="pr-grow" rows={1} value={form.firstComment} maxLength={SOCIAL_LIMITS.firstComment} placeholder="Add a first comment" onChange={(event) => set("firstComment")(event.target.value)} />
        </label>
        <label className="pr-block">
          <h3>Notes for you and the agents</h3>
          <textarea className="pr-grow" rows={1} value={form.notes} maxLength={SOCIAL_LIMITS.notes} placeholder="Add a note" onChange={(event) => set("notes")(event.target.value)} />
        </label>

        <div className="pr-rows">
          {youtube ? null : <Row label="Name in this list">{titleBox("")}</Row>}
          <Row label="Opening line"><textarea className="pr-grow" rows={1} value={form.hook} maxLength={SOCIAL_LIMITS.hook} placeholder="Add" onChange={(event) => set("hook")(event.target.value)} /></Row>
          <Row label="Planned for">
            <span className="pr-when" data-empty={form.scheduled ? undefined : ""}>
              <input type="datetime-local" aria-label="Planned for" value={form.scheduled} onChange={(event) => set("scheduled")(event.target.value)} />
              {form.scheduled ? <button type="button" className="pr-quiet" onClick={() => set("scheduled")("")}>Clear</button> : null}
            </span>
          </Row>
          <Row label="Account"><input value={form.accountHandle} maxLength={SOCIAL_LIMITS.accountHandle} placeholder={pub.platform === "instagram" || pub.platform === "threads" ? DEFAULT_ACCOUNT[pub.platform] : "Add"} onChange={(event) => set("accountHandle")(event.target.value)} /></Row>
          <Row label="Comment word"><input value={form.ctaKeyword} maxLength={SOCIAL_LIMITS.ctaKeyword} placeholder="Add" onChange={(event) => set("ctaKeyword")(event.target.value)} /></Row>
        </div>
        {saved?.warnings.length && !dirty ? <ul className="lpb-lint">{saved.warnings.map((line) => <li key={line}>{line}</li>)}</ul> : null}
      </form>

      <Handoff pub={pub} />
      {pub.status !== "published" ? <PublishForm key={`publish-${pub._id}`} ownerUserId={ownerUserId} pub={pub} /> : null}
      <p className="pr-trail">Planned by {pub.createdBy ?? "unknown"}, {day(pub.createdAt)}. Last change by {pub.updatedBy ?? "unknown"}, {when(pub.updatedAt)}.</p>

      {/* Always in reach: saving while there is something to save, else the decision. */}
      <div className="pr-foot" data-dirty={dirty || undefined} data-nudge={nudge % 2 ? "a" : nudge ? "b" : undefined}>
        {dirty ? (
          <div className="pr-foot-row">
            <span>{error ? <span className="lpb-error">{error}</span> : nudge ? "Save or discard your changes first" : "Not saved yet"}</span>
            <button type="button" className="lpb-btn lpb-btn-ghost" onClick={() => { setForm(base.form); setError(null); }}>Discard</button>
            <button type="button" className="lpb-btn pr-accent" disabled={busy} onClick={() => void save()}>{busy ? "Saving" : "Save"}</button>
          </div>
        ) : <ReleaseBar key={pub._id} ownerUserId={ownerUserId} pub={pub} saved={Boolean(saved)} dropped={dropped} onDrop={onDrop} onApprove={onApprove} />}
      </div>
    </>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return <label className="pr-row"><span>{label}</span>{children}</label>;
}

/* Release approval: the one owner decision agents wait on. */
function ReleaseBar({ ownerUserId, pub, saved, dropped, onDrop, onApprove }: { ownerUserId: string; pub: Detail; saved: boolean; dropped: boolean; onDrop: () => void; onApprove: () => void }) {
  const approve = useMutation(api.socialPublications.approve);
  const [clearPrivate, setClearPrivate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needsClearance = Boolean(pub.privateWorldBlocked && !pub.privacyOverride);
  const isApproved = pub.status === "approved" || pub.status === "handoff_muse" || pub.status === "scheduled";
  const savedMark = saved ? <span className="lpb-saved"><Check size={12} aria-hidden />Saved</span> : null;

  const drop = <button type="button" className="lpb-btn lpb-btn-ghost pr-drop" onClick={onDrop}>{dropped ? "Bring back" : "Drop"}<kbd>2</kbd></button>;

  if (dropped || pub.status === "published") {
    return <div className="pr-foot-row"><span>{dropped ? "Dropped. It is in the archive." : "This post is live."}</span>{savedMark}{drop}</div>;
  }
  if (isApproved) {
    return (
      <div className="pr-foot-row">
        <span><b>Approved for release</b><span className="lpb-sub">{pub.releaseApprovedAt ? when(pub.releaseApprovedAt) : ""}{pub.releaseApprovedBy ? ` · ${pub.releaseApprovedBy}` : ""}{pub.privacyOverride ? " · private world cleared" : ""}</span></span>
        {savedMark}{drop}
      </div>
    );
  }

  const run = async () => {
    if (!needsClearance) { onApprove(); return; }
    setBusy(true); setError(null);
    try {
      await approve({ ownerUserId, id: pub._id, privacyOverride: true });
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
        <span>{error ? <span className="lpb-error">{error}</span> : "Waits for your release"}</span>
        {savedMark}{drop}
        <button type="button" className="lpb-btn lpb-btn-ink pr-drop" disabled={busy || (needsClearance && !clearPrivate)} onClick={run}>
          {busy ? "Approving" : "Approve for release"}{needsClearance ? null : <kbd>1</kbd>}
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
    <div className="pr-rows">
      {rows.map((row) => <div key={row.label} className="pr-row"><span>{row.label}</span><span className="pr-value">{row.value}</span></div>)}
    </div>
  );
}

/* ── Recording a live post ─────────────────────────────────────────────────── */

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
    <form className="pr-rows" onSubmit={submit}>
      <Row label="Already posted?"><input type="url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="Paste its link" /></Row>
      {url.trim() ? (
        <>
          <Row label="Post ID"><input value={externalId} maxLength={SOCIAL_LIMITS.externalId} placeholder="Optional" onChange={(event) => setExternalId(event.target.value)} /></Row>
          {!pub.releaseApprovedAt ? <p className="pr-meta">This post was never approved. Recording it marks it live anyway.</p> : null}
          {error ? <p className="lpb-error">{error}</p> : null}
          <button type="submit" className="lpb-btn lpb-btn-teal self-start" disabled={!validUrl || busy}>{busy ? "Recording" : "Mark published"}</button>
        </>
      ) : null}
    </form>
  );
}
