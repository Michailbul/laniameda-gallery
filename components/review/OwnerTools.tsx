"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import {
  KIND_LABEL, LIST_COLORS, LIST_KEYS, SECTION_LABEL, ago, copyText, plural, reviewBase, shortDate,
  type ListKey, type Lists, type ReviewFeedback, type ReviewFolder, type ReviewStyle, type ReviewVersion,
} from "@/lib/review-client";
import { Floating, usePopover } from "./Floating";
import { Avatar, type Person } from "./people";

// Michael's tools, loaded only for the owner and never in "view as
// director": what the shown round is and what can be done with it, the
// director's feedback in plain words, the people who can open the review,
// moving and removing selected frames, and his lists (keys 3–9).

const message = (error: unknown) =>
  error instanceof Error ? error.message.replace(/^[\s\S]*ConvexError: /, "").replace(/\s+at [\s\S]*$/, "") : "That did not work.";

export type Audience = { name: string; plural: boolean };
const sees = (audience: Audience) => `${audience.name} ${audience.plural ? "see" : "sees"}`;

// ------------------------------------------------------------ round strip

type StripProps = {
  slug: string;
  shown?: ReviewVersion;
  current?: ReviewVersion;
  audience: Audience;
  itemCount: number;
  onShowRound: (version: ReviewVersion | null) => void;
  onToast: (text: string, error?: boolean) => void;
  /** Hidden styles that hold frames of this round, by label (all of them, and those with approved frames). */
  hiddenStyles?: { all: string[]; approved: string[] };
  /** Who gets the round email, by first name. */
  recipients?: string[];
};

const names = (list: string[]) =>
  list.length <= 1 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;

export function OwnerStrip({ slug, shown, current, audience, itemCount, onShowRound, onToast, hiddenStyles, recipients = [] }: StripProps) {
  const publish = useMutation(api.review.publishDraft);
  const discard = useMutation(api.review.discardDraft);
  const makeCurrent = useMutation(api.review.setCurrentVersion);
  const [dialog, setDialog] = useState<"send" | "discard" | null>(null);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  // Send options (Michael, 17 Nov 2026): send everything he did not discard,
  // make its styles visible, and email the producers.
  const [withWaiting, setWithWaiting] = useState(true);
  const [showStyles, setShowStyles] = useState(true);
  const [notify, setNotify] = useState(true);
  // Update the round they see now, or send the draft as a new round.
  const [target, setTarget] = useState<"current" | "new">("current");

  if (!shown || (shown.isCurrent && !shown.isDraft)) return null;

  const run = async (work: () => Promise<unknown>, done: () => void) => {
    setBusy(true);
    try {
      await work();
      done();
    } catch (error) {
      onToast(message(error), true);
    } finally {
      setBusy(false);
    }
  };

  // Michael's next step, in numbers: approved frames not sent yet (new
  // against the current round), what still waits for him, what he discarded.
  const approvedNew = shown.added ?? 0;
  const waiting = shown.held ?? 0;
  const discarded = shown.discarded ?? 0;
  const sending = shown.sending ?? Math.max(itemCount - waiting - discarded, 0);
  const changes = shown.isDraft
    ? [
        approvedNew ? plural(approvedNew, "new approved frame") : "",
        shown.removed ? `${shown.removed} taken out` : "",
      ].filter(Boolean).join(", ") || "No new frames"
    : "";
  const later = [waiting ? `${plural(waiting, "frame")} waiting for you` : "", discarded ? `${discarded} discarded` : ""].filter(Boolean).join(" and ");

  return (
    <>
      {shown.isDraft ? (
        <div className="rv-strip">
          <span className="k">Next round · {shown.label}</span>
          <span className="rv-strip-sum">
            <b>{approvedNew ? `${approvedNew} approved` : "Nothing new approved"}</b>
            <span>{approvedNew ? "not sent yet" : "yet"}</span>
            {waiting ? <span className="q">{waiting} waiting for you</span> : null}
            {discarded ? <span className="q">{discarded} discarded</span> : null}
            {shown.removed ? <span className="q">{shown.removed} taken out</span> : null}
            <span className="q">{sees(audience)} {current ? current.label : "nothing yet"} until you send it</span>
          </span>
          <span className="acts">
            <button type="button" className="rv-btn ghost" disabled={busy} onClick={() => setDialog("discard")}>Throw away</button>
            <button
              type="button"
              className="rv-btn accent"
              disabled={busy || sending + waiting === 0}
              title={sending + waiting === 0 ? "Nothing to send yet" : undefined}
              onClick={() => {
                setTitle(shown.title ?? "");
                setNote(shown.note ?? "");
                setDialog("send");
              }}
            >
              Send round to producers
            </button>
          </span>
        </div>
      ) : (
        <div className="rv-strip">
          <span className="k">Earlier round · {shown.label}</span>
          <span>
            From {shown.publishedAt ? shortDate(shown.publishedAt) : "before"}. {sees(audience)} {current?.label ?? "another round"} now.
          </span>
          <span className="acts">
            <button
              type="button"
              className="rv-btn"
              disabled={busy}
              onClick={() => void run(() => makeCurrent({ slug, version: shown.id }), () => onToast(`${sees(audience)} ${shown.label} again.`))}
            >
              Show this round to {audience.plural ? "them" : "the director"} again
            </button>
          </span>
        </div>
      )}

      {dialog ? (
        <div className="rv-dialog-back" onPointerDown={(event) => { if (event.target === event.currentTarget) setDialog(null); }}>
          <div className="rv-pop rv-dialog" role="dialog" aria-modal="true" style={{ position: "static" }}>
            {dialog === "send" ? (
              <>
                <h4>{current && target === "current" ? `Update ${current.label} for producers` : `Send ${shown.label} to producers`}</h4>
                {current ? (
                  <div className="rv-size rv-send-target" role="group" aria-label="Which round">
                    <button type="button" aria-pressed={target === "current"} onClick={() => setTarget("current")}>
                      Update {current.label}
                    </button>
                    <button type="button" aria-pressed={target === "new"} onClick={() => setTarget("new")}>
                      New round {shown.label}
                    </button>
                  </div>
                ) : null}
                <p>
                  {withWaiting && waiting
                    ? `${plural(sending + waiting, "frame")} go out: every frame you didn't discard.`
                    : `${changes}. ${plural(sending, "approved frame")} in all.`}
                  {" "}{current && target === "current"
                    ? `${current.label} keeps its name, comments and likes, and shows these frames from now on.`
                    : `${audience.name} and the producers see it as soon as you send it.`}
                  {withWaiting
                    ? discarded ? ` The ${discarded} discarded stay with you.` : ""
                    : later ? ` ${later[0]!.toUpperCase()}${later.slice(1)} stay with you in the next round.` : ""}
                </p>
                <div className="rv-sendopts">
                  {waiting ? (
                    <label className="rv-check">
                      <input type="checkbox" checked={withWaiting} onChange={(event) => setWithWaiting(event.target.checked)} />
                      <span>
                        <b>Send the {plural(waiting, "waiting frame")} too</b>
                        <i>Approves them all as they go out. Discarded frames never go.</i>
                      </span>
                    </label>
                  ) : null}
                  {(() => {
                    const toShow = (withWaiting ? hiddenStyles?.all : hiddenStyles?.approved) ?? [];
                    return toShow.length ? (
                      <label className="rv-check">
                        <input type="checkbox" checked={showStyles} onChange={(event) => setShowStyles(event.target.checked)} />
                        <span>
                          <b>Show {plural(toShow.length, "hidden style")} to them</b>
                          <i>{toShow.slice(0, 8).join(", ")}{toShow.length > 8 ? ` and ${toShow.length - 8} more` : ""}. Unticked, those frames go out but stay out of sight.</i>
                        </span>
                      </label>
                    ) : null;
                  })()}
                  {recipients.length ? (
                    <label className="rv-check">
                      <input type="checkbox" checked={notify} onChange={(event) => setNotify(event.target.checked)} />
                      <span>
                        <b>Email {names(recipients)}</b>
                        <i>A short note from your Gmail with a link to the review.</i>
                      </span>
                    </label>
                  ) : null}
                </div>
                <label>
                  Title, optional
                  <input className="rv-input" value={title} placeholder={`Round ${shown.number}`} onChange={(event) => setTitle(event.target.value)} autoFocus />
                </label>
                <label>
                  A note for {audience.name}, optional
                  <textarea className="rv-textarea" value={note} placeholder="What changed, what to look at" onChange={(event) => setNote(event.target.value)} />
                </label>
                <div className="row">
                  <button type="button" className="rv-btn ghost" onClick={() => setDialog(null)}>Cancel</button>
                  <button
                    type="button"
                    className="rv-btn accent"
                    disabled={busy}
                    onClick={() => void run(async () => {
                      const result = await publish({
                        slug, title, note,
                        label: current && target === "current" ? undefined : shown.label,
                        includeWaiting: withWaiting && waiting > 0,
                        showStyles,
                        notify: notify && recipients.length > 0,
                        intoCurrent: Boolean(current) && target === "current",
                      });
                      onToast(`Sent ${plural(result.items, "frame")}. ${sees(audience)} ${result.label} now.${result.emailed ? ` Email on its way to ${names(recipients)}.` : ""}`);
                    }, () => {
                      setDialog(null);
                      onShowRound(null);
                    })}
                  >
                    {busy ? "Sending…" : current && target === "current" ? `Update ${current.label}` : `Send ${shown.label}`}
                  </button>
                </div>
              </>
            ) : (
              <>
                <h4>Throw away the next round?</h4>
                <p>{plural(itemCount, "frame")} leave the round; they stay in the gallery. {sees(audience)} {current?.label ?? "nothing"} as before.</p>
                <div className="row">
                  <button type="button" className="rv-btn ghost" onClick={() => setDialog(null)}>Keep it</button>
                  <button
                    type="button"
                    className="rv-btn accent"
                    disabled={busy}
                    onClick={() => void run(() => discard({ slug }), () => {
                      setDialog(null);
                      onToast("The next round is thrown away.");
                      onShowRound(null);
                    })}
                  >
                    Throw away
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}

// ------------------------------------------------------------ feedback panel

type PanelProps = {
  slug: string;
  people: Person[];
  reviewers: ReviewFeedback["reviewers"];
  audience: Audience;
  stats: { likes: number; dislikes: number; commented: number; fresh: number; styleLikes: number; styleDislikes: number };
  onlyTheirs: boolean;
  onOnlyTheirs: () => void;
  onMarkRead: () => void;
  onToast: (text: string, error?: boolean) => void;
  /** Anyone with the link may sign in with Google (owner setting). */
  openSignIn: boolean;
};

export function FeedbackPanel({ slug, people, reviewers, audience, stats, onlyTheirs, onOnlyTheirs, onMarkRead, onToast, openSignIn }: PanelProps) {
  const setOpenSignIn = useMutation(api.review.setOpenSignIn);
  const unlinkAlias = useMutation(api.review.unlinkAlias);
  const resetSignIn = useMutation(api.review.resetSignIn);
  const others = people.filter((row) => row.role !== "owner" && row.role !== "agent");
  const lead = others.find((row) => row.role === "director") ?? others[0];
  // feedback.people lists the owner first, then the reviewers in the same order as feedback.reviewers.
  const reviewerOf = (person: Person) => reviewers[people.filter((row) => row.who !== "owner").indexOf(person)];
  const seenOf = (person: Person) => reviewerOf(person)?.lastSeenAt;

  const toggleOpen = async () => {
    try {
      await setOpenSignIn({ slug, open: !openSignIn });
      onToast(openSignIn ? "Guests can no longer look." : "Anyone with the link can look as a guest now.");
    } catch (error) {
      onToast(message(error), true);
    }
  };

  const reset = async (person: Person) => {
    const email = reviewerOf(person)?.email;
    if (!email) return;
    if (!window.confirm(`Reset ${person.name}'s sign-in? The Google accounts linked to them stop working, and the next Google account through their door or personal link becomes theirs.`)) return;
    try {
      await resetSignIn({ slug, email });
      onToast(`${person.name}'s sign-in is reset. Send them their link again.`);
    } catch (error) {
      onToast(message(error), true);
    }
  };

  const unlink = async (person: Person, alias: string) => {
    const email = reviewerOf(person)?.email;
    if (!email) return;
    if (!window.confirm(`${alias} will no longer sign in as ${person.name}.`)) return;
    try {
      await unlinkAlias({ slug, email, alias });
      onToast(`${alias} no longer signs in as ${person.name}.`);
    } catch (error) {
      onToast(message(error), true);
    }
  };

  const lastSeen = others.map(seenOf).filter((at): at is number => typeof at === "number").sort((a, b) => b - a)[0];
  const [open, setOpen, anchorRef, popRef] = usePopover();
  const [copying, setCopying] = useState<string | null>(null);

  const copyInvite = async (person: Person) => {
    const email = reviewers[people.filter((row) => row.who !== "owner").indexOf(person)]?.email;
    if (!email) return;
    setCopying(person.who);
    try {
      const base = reviewBase();
      const response = await fetch(`${base}/api/auth/invite`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ email, name: person.name, base: `${window.location.origin}${base}` }),
      });
      const data = (await response.json().catch(() => null)) as { url?: string; error?: string } | null;
      if (!response.ok || !data?.url) throw new Error(data?.error ?? "Could not make the link.");
      if (await copyText(data.url)) onToast(`Invite link for ${person.name} copied. It works for 30 days.`);
      else onToast(data.url);
    } catch (error) {
      onToast(message(error), true);
    } finally {
      setCopying(null);
    }
  };

  const viewAsDirector = () => {
    const url = new URL(window.location.href);
    url.searchParams.set("view", "director");
    url.searchParams.delete("r");
    window.location.assign(url.toString());
  };

  const nothing = stats.likes + stats.dislikes + stats.commented + stats.styleLikes + stats.styleDislikes === 0;
  const styleVotes = stats.styleLikes + stats.styleDislikes > 0;

  return (
    <div className="rv-fbk">
      {lead ? (
        <div className="who">
          <Avatar person={lead} large />
          <span className="tx">
            <b>{audience.name}</b>
            <span>{lastSeen ? `Looked ${ago(lastSeen)}` : `${audience.plural ? "Haven't" : "Hasn't"} opened it yet`}</span>
          </span>
        </div>
      ) : (
        <div className="nums">Nobody can open this review yet.</div>
      )}
      {lead ? (
        <div className="nums">
          {nothing ? (
            "No likes or comments yet."
          ) : (
            <>
              <b>{stats.likes}</b> {stats.likes === 1 ? "like" : "likes"} · <b>{stats.dislikes}</b> {stats.dislikes === 1 ? "dislike" : "dislikes"} · comments on <b>{stats.commented}</b> {stats.commented === 1 ? "frame" : "frames"}
              {styleVotes ? (
                <span className="sty">
                  Styles: <b>{stats.styleLikes}</b> liked · <b>{stats.styleDislikes}</b> disliked
                </span>
              ) : null}
            </>
          )}
        </div>
      ) : null}
      <div className="acts">
        {stats.fresh > 0 ? <span className="new">{stats.fresh} new</span> : null}
        {!nothing ? (
          <button type="button" className="rv-link" aria-pressed={onlyTheirs} onClick={onOnlyTheirs}>
            Only {audience.plural ? "their" : `${audience.name}'s`} feedback
          </button>
        ) : null}
        {stats.fresh > 0 ? <button type="button" className="rv-link" onClick={onMarkRead}>Mark as read</button> : null}
      </div>
      <div className="acts">
        <button type="button" ref={anchorRef} className="rv-link" onClick={() => setOpen(!open)} aria-expanded={open}>
          Who can open it · {others.length}
        </button>
        <button type="button" className="rv-link" onClick={viewAsDirector}>View as {audience.plural ? "reviewer" : "director"}</button>
      </div>
      {open ? (
        <Floating anchorRef={anchorRef} popRef={popRef} placement="right-end" label="Who can open this review">
          <div style={{ width: 360 }}>
            <div className="rv-pop-h">Who can open this review</div>
            <button type="button" className="rv-open-signin" aria-pressed={openSignIn} onClick={() => void toggleOpen()}>
              <span className="sw" aria-hidden="true" />
              <span className="tx">
                <b>{openSignIn ? "Guests can look" : "Invited people only"}</b>
                <span>{openSignIn ? "Anyone with the link can open it as a guest, without signing in, and look only." : "Only the people below can open it. Invite links still work."}</span>
              </span>
            </button>
            {others.length === 0 ? <div className="rv-person"><span className="rv-cm-empty">Nobody yet.</span></div> : null}
            {others.map((person) => {
              const seen = seenOf(person);
              return (
                <div key={person.who} className="rv-person">
                  <Avatar person={person} large />
                  <div className="who">
                    <b>{person.name}</b>
                    <span>{person.title ?? (person.role === "viewer" ? "Looks only" : "Director")}</span>
                    {(reviewerOf(person)?.aliases ?? []).map((alias) => (
                      <span key={alias} className="rv-alias">
                        Also signs in with {alias}{" "}
                        <button type="button" className="rv-link" onClick={() => void unlink(person, alias)}>Unlink</button>
                      </span>
                    ))}
                    <span>{seen ? `Looked ${ago(seen)}` : "Hasn't opened it yet"}</span>
                    <span className="rv-lock">
                      {reviewerOf(person)?.locked
                        ? "Signed in · only their own account can open it"
                        : "Not signed in yet · the first Google account through their link becomes theirs"}
                      {reviewerOf(person)?.locked ? (
                        <>
                          {" "}
                          <button type="button" className="rv-link" onClick={() => void reset(person)}>Reset sign-in</button>
                        </>
                      ) : null}
                    </span>
                  </div>
                  <button type="button" className="rv-btn" disabled={copying === person.who} onClick={() => void copyInvite(person)}>
                    {copying === person.who ? "…" : "Copy invite link"}
                  </button>
                </div>
              );
            })}
          </div>
        </Floating>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------ selection tools

type BulkProps = {
  slug: string;
  itemIds: Id<"reviewItems">[];
  codes: string[];
  folders: ReviewFolder[];
  styles: ReviewStyle[];
  shown?: ReviewVersion;
  current?: ReviewVersion;
  audience: Audience;
  onDone: () => void;
  onToast: (text: string, error?: boolean) => void;
};

export function BulkOwnerTools({ slug, itemIds, codes, folders, styles, shown, current, audience, onDone, onToast }: BulkProps) {
  const update = useMutation(api.review.updateItems);
  const remove = useMutation(api.review.removeItems);
  const [folderOpen, setFolderOpen, folderRef, folderPop] = usePopover();
  const [styleOpen, setStyleOpen, styleRef, stylePop] = usePopover();
  const [kindOpen, setKindOpen, kindRef, kindPop] = usePopover();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const inDraft = Boolean(shown?.isDraft);
  const later = inDraft ? "" : ` ${sees(audience)} ${current?.label ?? "the current round"} unchanged until you send the next round.`;

  const apply = async (patch: { folderId?: Id<"reviewFolders">; styleId?: Id<"worldStyles"> | null; stage?: "concept" | "final" | null }, label: string) => {
    setBusy(true);
    try {
      const result = await update({ slug, itemIds, ...patch });
      onToast(`${plural(result.changed, "frame")} ${label} in the next round (${result.draftLabel}).${later}`);
      setFolderOpen(false);
      setStyleOpen(false);
      setKindOpen(false);
      onDone();
    } catch (error) {
      onToast(message(error), true);
    } finally {
      setBusy(false);
    }
  };

  const drop = async () => {
    setBusy(true);
    try {
      const result = await remove({ slug, itemIds });
      onToast(`Took ${plural(result.removed, "frame")} out of the next round (${result.draftLabel}).${later}`);
      setConfirm(false);
      onDone();
    } catch (error) {
      onToast(message(error), true);
    } finally {
      setBusy(false);
    }
  };

  const sections = [...new Set(folders.map((row) => row.section))];

  return (
    <>
      <button type="button" ref={folderRef} className="rv-btn" onClick={() => setFolderOpen(!folderOpen)} aria-expanded={folderOpen}>
        Move to folder
      </button>
      {folderOpen ? (
        <Floating anchorRef={folderRef} popRef={folderPop} placement="top-center">
          <div style={{ width: 300, maxHeight: 420, overflowY: "auto" }}>
            {sections.map((section) => (
              <div key={section}>
                <div className="rv-pop-h">{SECTION_LABEL[section]}</div>
                {folders.filter((row) => row.section === section).map((row) => (
                  <button key={row.id} type="button" className="rv-opt" disabled={busy} onClick={() => void apply({ folderId: row.id }, `moved to ${row.name}`)}>
                    {row.name}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </Floating>
      ) : null}
      <button type="button" ref={styleRef} className="rv-btn" onClick={() => setStyleOpen(!styleOpen)} aria-expanded={styleOpen}>
        Change style
      </button>
      {styleOpen ? (
        <Floating anchorRef={styleRef} popRef={stylePop} placement="top-center">
          <div style={{ width: 260 }}>
            <div className="rv-pop-h">Style</div>
            {styles.map((row) => (
              <button key={row.id} type="button" className="rv-opt" disabled={busy} onClick={() => void apply({ styleId: row.id }, `set to ${row.label}`)}>
                {row.label}
              </button>
            ))}
          </div>
        </Floating>
      ) : null}
      <button type="button" ref={kindRef} className="rv-btn" onClick={() => setKindOpen(!kindOpen)} aria-expanded={kindOpen}>
        Stylistic or reference
      </button>
      {kindOpen ? (
        <Floating anchorRef={kindRef} popRef={kindPop} placement="top-center">
          <div style={{ width: 280 }}>
            <div className="rv-pop-h">These frames are</div>
            <button type="button" className="rv-opt" disabled={busy} onClick={() => void apply({ stage: "final" }, `marked ${KIND_LABEL.final.toLowerCase()}`)}>
              {KIND_LABEL.final}<span className="r">the look</span>
            </button>
            <button type="button" className="rv-opt" disabled={busy} onClick={() => void apply({ stage: "concept" }, `marked as ${KIND_LABEL.concept.toLowerCase()}`)}>
              {KIND_LABEL.concept}<span className="r">compositions, details</span>
            </button>
            <button type="button" className="rv-opt" disabled={busy} onClick={() => void apply({ stage: null }, "set by their model")}>
              By their model<span className="r">Seedream · Midjourney</span>
            </button>
          </div>
        </Floating>
      ) : null}
      {confirm ? (
        <button type="button" className="rv-btn accent" disabled={busy} onClick={() => void drop()} onBlur={() => setConfirm(false)}>
          Take {itemIds.length} out?
        </button>
      ) : (
        <button type="button" className="rv-btn" onClick={() => setConfirm(true)}>
          Remove from round
        </button>
      )}
      <button
        type="button"
        className="rv-btn"
        onClick={() => void copyText(codes.join("\n")).then((ok) => onToast(ok ? `Copied ${plural(codes.length, "code")}.` : "Could not copy.", !ok))}
      >
        Copy IDs
      </button>
    </>
  );
}

// ------------------------------------------------------------ remove a style

type RemoveStyleProps = {
  slug: string;
  style: { id: Id<"worldStyles">; label: string; roundCount: number };
  shown?: ReviewVersion;
  current?: ReviewVersion;
  audience: Audience;
  onClose: () => void;
  onToast: (text: string, error?: boolean) => void;
};

/** Takes every frame of a style out of the next round and drops the style from the carousel. */
export function RemoveStyleDialog({ slug, style, shown, current, audience, onClose, onToast }: RemoveStyleProps) {
  const removeStyle = useMutation(api.review.removeStyle);
  const [busy, setBusy] = useState(false);
  const inDraft = Boolean(shown?.isDraft);
  const run = async () => {
    setBusy(true);
    try {
      const result = await removeStyle({ slug, styleId: style.id, dropFromCarousel: true });
      onToast(
        `Removed ${style.label}: ${plural(result.removed, "frame")} out of the next round (${result.round}).` +
          (inDraft ? "" : ` ${sees(audience)} ${current?.label ?? "the current round"} unchanged until you send it.`),
      );
      onClose();
    } catch (error) {
      onToast(message(error), true);
      setBusy(false);
    }
  };
  return (
    <div className="rv-dialog-back" onPointerDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <div
        className="rv-pop rv-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-label={`Remove ${style.label}`}
        style={{ position: "static" }}
        onKeyDown={(event) => { if (event.key === "Escape" && !busy) onClose(); }}
      >
        <h4>Remove {style.label}?</h4>
        <p>
          Takes {plural(style.roundCount, "frame")} in {style.label} out of the next round
          {inDraft ? ` (${shown?.label})` : ""} and drops the style from the carousel. The frames stay in the gallery.
          {inDraft ? "" : ` ${sees(audience)} ${current?.label ?? "the current round"} until you send the next one.`}
        </p>
        <div className="row">
          <button type="button" className="rv-btn ghost" disabled={busy} onClick={onClose} autoFocus>Cancel</button>
          <button type="button" className="rv-btn accent" disabled={busy} onClick={() => void run()}>
            {busy ? "Removing…" : `Remove ${style.label}`}
          </button>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------ lists dock

type DockProps = {
  lists: Lists;
  viewing: ListKey | null;
  codeOf: (assetId: string) => string;
  onRename: (key: ListKey, name: string) => void;
  onView: (key: ListKey | null) => void;
  onToast: (text: string, error?: boolean) => void;
};

export function ListsDock({ lists, viewing, codeOf, onRename, onView, onToast }: DockProps) {
  const [open, setOpen] = useState(false);
  const total = LIST_KEYS.reduce((sum, key) => sum + lists.items[key].length, 0);

  const copy = async (key: ListKey) => {
    const ids = lists.items[key];
    const text = `${lists.names[key]} (${ids.length}):\n${ids.map(codeOf).join("\n")}`;
    onToast((await copyText(text)) ? `Copied ${lists.names[key]}: ${plural(ids.length, "code")}.` : "Could not copy.");
  };

  return (
    <div className="rv-dock">
      {open ? (
        <div className="rv-dock-panel" role="dialog" aria-label="Lists">
          <div className="rv-pop-h">Your lists · keys 3–9 on a frame</div>
          {LIST_KEYS.map((key, index) => (
            <div key={key} className="rv-list" data-on={viewing === key ? "" : undefined} style={{ "--c": LIST_COLORS[key] } as React.CSSProperties}>
              <kbd>{index + 3}</kbd>
              <input value={lists.names[key]} aria-label={`Name of list ${key}`} onChange={(event) => onRename(key, event.target.value)} />
              <span className="n">{lists.items[key].length}</span>
              <button type="button" disabled={!lists.items[key].length} onClick={() => onView(viewing === key ? null : key)}>
                {viewing === key ? "All" : "View"}
              </button>
              <button type="button" disabled={!lists.items[key].length} onClick={() => void copy(key)}>Copy</button>
            </div>
          ))}
        </div>
      ) : null}
      <button type="button" className="rv-btn" data-on={open || viewing ? "" : undefined} onClick={() => setOpen(!open)} aria-expanded={open}>
        Lists{total ? <span className="sub">{total}</span> : null}
      </button>
    </div>
  );
}
