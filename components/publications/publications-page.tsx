"use client";

import { Component, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import type { FunctionReturnType } from "convex/server";
import { ArrowLeft, ArrowUpRight, Check, Copy, Lock, Plus, Search, X } from "lucide-react";
import { api } from "@/convex/_generated/api";
import { InboxGate } from "@/components/inbox/inbox-ui";
import {
  SOCIAL_LIMITS,
  defaultHandoffTargetFor,
  lintSocialCopy,
  type SocialFormat,
  type SocialHandoffTarget,
  type SocialPlatform,
  type SocialStatus,
} from "@/lib/social-publications";

// /publications[?pub=<id>]: the social publication ledger agents and Michael
// share (convex/socialPublications.ts). Status and platform pills narrow the
// list on the server, "/" searches the copy on the client, a post opens in the
// right-hand panel where its copy is edited, it is approved for release, its
// handoff is read and its live URL is recorded.

type ListResult = FunctionReturnType<typeof api.socialPublications.list>;
type Item = ListResult["items"][number];
type Detail = FunctionReturnType<typeof api.socialPublications.get>;
type Frame = Item["assets"][number];
type StatusFilter = "active" | SocialStatus;
type PlatformFilter = "all" | SocialPlatform;

const TEAL = "#79B791";
const CORAL = "#F26157";
const AMBER = "#E8A838";
const LINEN = "#FFF4EA";
const CARBON = "#191919";

const STATUS_FILTERS: { id: StatusFilter; label: string }[] = [
  { id: "active", label: "All active" },
  { id: "draft", label: "Draft" },
  { id: "review", label: "Review" },
  { id: "approved", label: "Approved" },
  { id: "handoff_muse", label: "Muse queue" },
  { id: "scheduled", label: "Scheduled" },
  { id: "published", label: "Published" },
  { id: "archived", label: "Archived" },
];
const STATUS_LABEL: Record<SocialStatus, string> = {
  draft: "Draft", review: "Review", approved: "Approved", handoff_muse: "Muse queue",
  scheduled: "Scheduled", published: "Published", archived: "Archived",
};
const PLATFORM_FILTERS: { id: PlatformFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "instagram", label: "Instagram" },
  { id: "x", label: "X" },
  { id: "linkedin", label: "LinkedIn" },
  { id: "youtube_shorts", label: "YouTube Shorts" },
  { id: "threads", label: "Threads" },
];
const PLATFORM_LABEL: Record<SocialPlatform, string> = {
  instagram: "Instagram", x: "X", linkedin: "LinkedIn", youtube_shorts: "YouTube Shorts",
  threads: "Threads", bluesky: "Bluesky", mastodon: "Mastodon",
};
const FORMAT_LABEL: Record<SocialFormat, string> = {
  carousel: "Carousel", single_image: "Single image", reel: "Reel", trial_reel: "Trial reel",
  short: "Short", thread: "Thread", post: "Post", video: "Video",
};
const HANDOFF_LABEL: Record<SocialHandoffTarget, string> = {
  muse: "Muse", typefully: "Typefully", youtube: "YouTube", meta_graph: "Meta Graph", manual: "Manual",
};
const FORMATS_BY_PLATFORM: Record<SocialPlatform, SocialFormat[]> = {
  instagram: ["carousel", "single_image", "reel", "trial_reel"],
  x: ["post", "thread", "single_image", "video"],
  linkedin: ["post", "carousel", "single_image", "video"],
  youtube_shorts: ["short"],
  threads: ["post", "thread", "single_image", "video"],
  bluesky: ["post", "thread", "single_image"],
  mastodon: ["post", "thread", "single_image"],
};
const PLAN_PLATFORMS: SocialPlatform[] = ["instagram", "x", "linkedin", "youtube_shorts", "threads"];
const HANDOFFS: SocialHandoffTarget[] = ["muse", "typefully", "youtube", "manual"];

/* ── Helpers ──────────────────────────────────────────────────────────────── */

const number = (value: number) => value.toLocaleString("en-US");
const bareAsset = (id: string) => id.replace(/^asset:/i, "");
const barePub = (id: string) => id.trim().replace(/^pub:/i, "");
const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

const DATE_FMT = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const DAY_FMT = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const when = (ms?: number) => (ms ? DATE_FMT.format(new Date(ms)) : null);
const day = (ms?: number) => (ms ? DAY_FMT.format(new Date(ms)) : null);

const pad = (n: number) => String(n).padStart(2, "0");
const toLocalInput = (ms?: number) => {
  if (!ms) return "";
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fromLocalInput = (value: string): number | null => {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
};

const errorText = (error: unknown) => {
  if (error instanceof ConvexError) return typeof error.data === "string" ? error.data : JSON.stringify(error.data);
  if (error instanceof Error) {
    const line = error.message.split("\n").find((part) => part.includes("ConvexError")) ?? error.message.split("\n")[0];
    return line.replace(/^.*ConvexError:\s*/, "").replace(/^\[CONVEX[^\]]*\]\s*/, "").trim() || "Something went wrong.";
  }
  return "Something went wrong.";
};

const frameAspect = (format: string) =>
  format === "reel" || format === "trial_reel" || format === "short" ? "9 / 16" : format === "carousel" || format === "single_image" ? "4 / 5" : "1 / 1";

function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const copy = useCallback((key: string, text: string) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(key);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(null), 1400);
    });
  }, []);
  return { copied, copy };
}

/* ── Page ─────────────────────────────────────────────────────────────────── */

export function PublicationsPage() {
  return (
    <InboxGate title="Publications" prompt="Sign in to manage publications">
      {(ownerUserId) => <Publications ownerUserId={ownerUserId} />}
    </InboxGate>
  );
}

const readPubParam = () => {
  const raw = new URLSearchParams(window.location.search).get("pub");
  return raw ? barePub(raw) : null;
};

function Publications({ ownerUserId }: { ownerUserId: string }) {
  const { isAuthenticated } = useConvexAuth();
  const [status, setStatus] = useState<StatusFilter>("active");
  const [platform, setPlatform] = useState<PlatformFilter>("all");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(() => (typeof window === "undefined" ? null : readPubParam()));
  const [planning, setPlanning] = useState(false);
  const [notices, setNotices] = useState<{ id: string; lines: string[] } | null>(null);
  const search = useRef<HTMLInputElement>(null);

  const list = useQuery(
    api.socialPublications.list,
    isAuthenticated ? { ownerUserId, status, platform: platform === "all" ? undefined : platform, limit: SOCIAL_LIMITS.listMax } : "skip",
  );

  // "/" finds, as on every list page; the back button walks ?pub.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return;
      event.preventDefault();
      search.current?.focus();
    };
    const onPop = () => setOpenId(readPubParam());
    window.addEventListener("keydown", onKey);
    window.addEventListener("popstate", onPop);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("popstate", onPop); };
  }, []);

  const open = useCallback((id: string | null) => {
    setOpenId(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("pub", id);
    else url.searchParams.delete("pub");
    if (url.toString() !== window.location.href) window.history.pushState(null, "", url.toString());
  }, []);

  const terms = useMemo(() => query.trim().toLowerCase().split(/\s+/).filter(Boolean), [query]);
  const shown = useMemo(() => {
    const items = list?.items ?? [];
    if (!terms.length) return items;
    return items.filter((item) => {
      const hay = [item.title, item.caption, item.hook, item.firstComment, item.ctaKeyword, item.accountHandle, item.notes,
        item.worldName, item.styleName, item.projectSlug, item.pubId, PLATFORM_LABEL[item.platform], FORMAT_LABEL[item.format]]
        .filter(Boolean).join(" ").toLowerCase();
      return terms.every((term) => hay.includes(term));
    });
  }, [list, terms]);

  const counts = list?.countsByStatus ?? {};
  const activeCount = Object.entries(counts).reduce((sum, [key, n]) => (key === "archived" ? sum : sum + n), 0);
  const statusCount = (id: StatusFilter) => (id === "active" ? activeCount : counts[id] ?? 0);
  const platformCounts = list?.countsByPlatform ?? {};
  const platformAll = Object.values(platformCounts).reduce((sum, n) => sum + n, 0);
  const awaiting = (counts.draft ?? 0) + (counts.review ?? 0);

  const filtered = Boolean(terms.length) || status !== "active" || platform !== "all";
  const reset = () => { setQuery(""); setStatus("active"); setPlatform("all"); };

  return (
    <main className="lpb min-h-dvh pb-24" style={{ background: "var(--lm-paper)", color: "var(--lm-text-primary)" }}>
      <style>{PAGE_CSS}</style>
      <header className="lpb-bar sticky top-0 z-30">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5 px-3 py-2.5 md:px-6">
          <Link href="/" className="lpb-mono inline-flex items-center gap-2 text-[10px] uppercase tracking-[0.14em] hover:opacity-80" style={{ color: "var(--lm-text-secondary)" }}>
            <ArrowLeft size={13} aria-hidden />Gallery
          </Link>
          <h1 className="lpb-title">Publications</h1>
          <p className="lpb-readout" aria-live="polite">
            {list === undefined ? <span>Loading</span> : (
              <>
                <span><b>{number(activeCount)}</b> active</span>
                <span className="lpb-dot" aria-hidden>·</span>
                <span><b>{number(awaiting)}</b> awaiting approval</span>
                <span className="lpb-dot" aria-hidden>·</span>
                <span><b>{number(counts.scheduled ?? 0)}</b> scheduled</span>
                <span className="lpb-dot" aria-hidden>·</span>
                <span><b>{number(counts.published ?? 0)}</b> live</span>
              </>
            )}
          </p>
          <div className="order-last flex w-full items-center gap-2 md:order-none md:ml-auto md:w-auto">
            <label className="lpb-search min-w-0 flex-1 md:w-[320px] md:flex-none">
              <Search size={14} aria-hidden style={{ color: "var(--lm-text-tertiary)", flexShrink: 0 }} />
              <input ref={search} value={query} onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Escape") { if (query) setQuery(""); else event.currentTarget.blur(); } }}
                placeholder="Search titles, captions, worlds" aria-label="Search publications" spellCheck={false} autoComplete="off" />
              {query ? (
                <button type="button" aria-label="Clear search" className="lpb-clear" onClick={() => { setQuery(""); search.current?.focus(); }}><X size={12} /></button>
              ) : <kbd className="lpb-kbd hidden md:inline-grid" aria-hidden>/</kbd>}
            </label>
            <button type="button" className="lpb-btn lpb-btn-coral shrink-0" onClick={() => setPlanning(true)}>
              <Plus size={13} aria-hidden />Plan post
            </button>
          </div>
        </div>
      </header>

      <div className="px-3 pt-4 md:px-6">
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:gap-4">
          <nav aria-label="Status" className="lpb-scroll min-w-0">
            <div className="lpb-seg">
              {STATUS_FILTERS.map((entry) => (
                <button key={entry.id} type="button" data-on={status === entry.id || undefined} aria-pressed={status === entry.id}
                  onClick={() => setStatus(entry.id)}>
                  {entry.id !== "active" ? <span className="lpb-state" data-s={entry.id} aria-hidden /> : null}
                  {entry.label}<span className="lpb-n">{list ? statusCount(entry.id) : "–"}</span>
                </button>
              ))}
            </div>
          </nav>
          <span className="lpb-rule hidden lg:block" aria-hidden />
          <nav aria-label="Platform" className="lpb-scroll min-w-0 flex-1">
            {PLATFORM_FILTERS.map((entry) => {
              const count = entry.id === "all" ? platformAll : platformCounts[entry.id] ?? 0;
              return (
                <button key={entry.id} type="button" className="lpb-pill" data-on={platform === entry.id || undefined}
                  data-zero={(list && !count) || undefined} aria-pressed={platform === entry.id}
                  onClick={() => setPlatform(platform === entry.id && entry.id !== "all" ? "all" : entry.id)}>
                  {entry.label}<span className="lpb-n">{list ? count : "–"}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </div>

      <section className="px-3 pt-6 md:px-6">
        {list === undefined ? <Skeleton /> : shown.length === 0 ? (
          filtered ? (
            <Empty kicker="No match" title={terms.length ? `Nothing for “${query.trim()}”` : "No posts here"}
              line={[status !== "active" ? STATUS_LABEL[status] : null, platform !== "all" ? PLATFORM_LABEL[platform] : null].filter(Boolean).join(" · ") || "Try a shorter search."}
              action={<button type="button" className="lpb-btn lpb-btn-line" onClick={reset}>Reset filters</button>} />
          ) : (
            <Empty kicker="Ledger" title="Nothing planned yet"
              line="Agents file posts here with social_plan. Plan one by hand to start the calendar."
              action={<button type="button" className="lpb-btn lpb-btn-coral" onClick={() => setPlanning(true)}><Plus size={13} aria-hidden />Plan post</button>} />
          )
        ) : (
          <>
            {list.total > list.count ? (
              <p className="lpb-kicker mb-4">Showing the {number(list.count)} most recent of {number(list.total)}</p>
            ) : null}
            <div className="lpb-grid">
              {shown.map((item, index) => (
                <PublicationCard key={item._id} item={item} selected={openId === item._id} eager={index < 8} onOpen={() => open(item._id)} />
              ))}
            </div>
          </>
        )}
      </section>

      {openId ? (
        <Drawer onClose={() => open(null)}>
          <DetailBoundary key={openId} onClose={() => open(null)}>
            <PublicationDetail ownerUserId={ownerUserId} id={openId} onClose={() => open(null)}
              notices={notices?.id === openId ? notices.lines : []} onDismissNotices={() => setNotices(null)} />
          </DetailBoundary>
        </Drawer>
      ) : null}

      {planning ? (
        <PlanDialog ownerUserId={ownerUserId} onClose={() => setPlanning(false)}
          onCreated={(id, warnings) => {
            setPlanning(false);
            setNotices(warnings.length ? { id, lines: warnings } : null);
            open(id);
          }} />
      ) : null}
    </main>
  );
}

/* ── List ─────────────────────────────────────────────────────────────────── */

function PublicationCard({ item, selected, eager, onOpen }: { item: Item; selected: boolean; eager: boolean; onOpen: () => void }) {
  const frames = item.assets.slice(0, 4);
  const overflow = item.assetCount - frames.length;
  const place = [item.worldName, item.styleName].filter(Boolean).join(" / ") || item.projectSlug;
  const excerpt = item.hook || item.caption;
  const date = item.status === "published" ? item.publishedAt : item.scheduledFor;

  return (
    <Link href={`/publications?pub=${item._id}`} prefetch={false} scroll={false} className="lpb-card" data-on={selected || undefined}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        onOpen();
      }}>
      <span className="lpb-strip" style={{ ["--lpb-aspect" as string]: frameAspect(item.format) }}>
        {frames.length === 0 ? (
          <span className="lpb-frame lpb-frame-empty">No frames</span>
        ) : frames.map((frame, index) => (
          <FrameTile key={frame.id + index} frame={frame} eager={eager}
            badge={index === frames.length - 1 && overflow > 0 ? `+${overflow}` : undefined} />
        ))}
      </span>
      <span className="lpb-meta">
        <span>{PLATFORM_LABEL[item.platform]}</span>
        <span className="lpb-dot" aria-hidden>·</span>
        <span>{FORMAT_LABEL[item.format]}</span>
        <span className="lpb-arrow" aria-hidden>→</span>
        <span>{HANDOFF_LABEL[item.handoffTarget]}</span>
      </span>
      <span className="lpb-card-title">{item.title}</span>
      {place ? <span className="lpb-place">{place}</span> : null}
      {excerpt ? <span className="lpb-excerpt">{excerpt}</span> : <span className="lpb-excerpt lpb-ghost">No caption yet</span>}
      <span className="lpb-foot">
        <StatusPill status={item.status} />
        {item.privateWorldBlocked ? <PrivacyBadge cleared={Boolean(item.privacyOverride)} /> : null}
        <span className="lpb-date">{date ? when(date) : "Unscheduled"}</span>
      </span>
    </Link>
  );
}

function FrameTile({ frame, eager, badge, href }: { frame: Frame; eager?: boolean; badge?: string; href?: string }) {
  const video = useRef<HTMLVideoElement>(null);
  if (frame.missing) return <span className="lpb-frame lpb-frame-empty">Missing</span>;
  const still = frame.thumbUrl ?? frame.url;
  const media = frame.kind === "video" && frame.url ? (
    <video ref={video} src={frame.url} poster={frame.thumbUrl ?? undefined} muted loop playsInline preload="none"
      onMouseEnter={() => { void video.current?.play().catch(() => undefined); }}
      onMouseLeave={() => { video.current?.pause(); }} />
  ) : still ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={still} alt={frame.caption ?? ""} loading={eager ? "eager" : "lazy"} decoding="async" draggable={false} />
  ) : null;
  const body = (
    <>
      {media}
      {badge ? <span className="lpb-more">{badge}</span> : null}
    </>
  );
  if (href) {
    return <a className="lpb-frame" href={href} target="_blank" rel="noreferrer" title={frame.prompt ?? frame.caption ?? "Open in gallery"}>{body}</a>;
  }
  return <span className="lpb-frame">{body}</span>;
}

function StatusPill({ status }: { status: SocialStatus }) {
  return <span className="lpb-status" data-s={status}><span className="lpb-state" data-s={status} aria-hidden />{STATUS_LABEL[status]}</span>;
}

function PrivacyBadge({ cleared }: { cleared: boolean }) {
  return cleared
    ? <span className="lpb-lock" data-cleared title="Private world, cleared for release"><Lock size={10} aria-hidden />Cleared</span>
    : <span className="lpb-lock" title="Private world: needs your clearance before release"><Lock size={10} aria-hidden />Private</span>;
}

/* ── Drawer ───────────────────────────────────────────────────────────────── */

function Drawer({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || isTyping(event.target)) return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <>
      <button type="button" className="lpb-scrim" aria-label="Close panel" onClick={onClose} />
      <aside className="lpb-drawer" role="dialog" aria-modal="true" aria-label="Publication">{children}</aside>
    </>
  );
}

class DetailBoundary extends Component<{ children: ReactNode; onClose: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="lpb-pane">
        <div className="lpb-pane-head">
          <span className="lpb-kicker">Publication</span>
          <button type="button" className="lpb-icon" aria-label="Close" onClick={this.props.onClose}><X size={15} /></button>
        </div>
        <Empty kicker="Not found" title="This post is gone" line="It was deleted, or the link points at another account." />
      </div>
    );
  }
}

function PublicationDetail({ ownerUserId, id, onClose, notices, onDismissNotices }: {
  ownerUserId: string; id: string; onClose: () => void; notices: string[]; onDismissNotices: () => void;
}) {
  const { isAuthenticated } = useConvexAuth();
  const pub = useQuery(api.socialPublications.get, isAuthenticated ? { ownerUserId, id } : "skip");
  const { copied, copy } = useCopy();

  if (pub === undefined) {
    return (
      <div className="lpb-pane" aria-busy>
        <div className="lpb-pane-head">
          <span className="lpb-skel" style={{ width: 90, height: 20 }} />
          <button type="button" className="lpb-icon" aria-label="Close" onClick={onClose}><X size={15} /></button>
        </div>
        <span className="lpb-skel mx-5 block" style={{ height: 30, width: "70%" }} />
        <div className="flex gap-2 px-5 pt-5">{Array.from({ length: 4 }, (_, i) => <span key={i} className="lpb-skel" style={{ width: 110, height: 138 }} />)}</div>
      </div>
    );
  }

  const place = [pub.worldName, pub.styleName].filter(Boolean).join(" / ");
  return (
    <div className="lpb-pane">
      <div className="lpb-pane-head">
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <StatusPill status={pub.status} />
          {pub.privateWorldBlocked ? <PrivacyBadge cleared={Boolean(pub.privacyOverride)} /> : null}
          <span className="lpb-meta !mt-0">
            <span>{PLATFORM_LABEL[pub.platform]}</span><span className="lpb-dot" aria-hidden>·</span>
            <span>{FORMAT_LABEL[pub.format]}</span><span className="lpb-arrow" aria-hidden>→</span>
            <span>{HANDOFF_LABEL[pub.handoffTarget]}</span>
          </span>
        </span>
        <button type="button" className="lpb-icon" aria-label="Close" onClick={onClose}><X size={15} /></button>
      </div>

      <div className="lpb-pane-body">
        <div className="px-5">
          <h2 className="lpb-detail-title">{pub.title}</h2>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <button type="button" className="lpb-chip" onClick={() => copy("pub", pub.pubId)} title="Copy the publication id">
              {copied === "pub" ? <Check size={11} aria-hidden /> : <Copy size={11} aria-hidden />}{pub.pubId}
            </button>
            {place ? <span className="lpb-place !mt-0">{place}</span> : null}
            {pub.projectSlug ? <span className="lpb-place !mt-0">{pub.projectSlug}</span> : null}
            <span className="lpb-ghost lpb-mono text-[10px] tracking-[0.1em]">REV {pub.revision}</span>
          </div>
        </div>

        {notices.length ? (
          <div className="lpb-notice mx-5 mt-4" role="status">
            <div className="flex items-start justify-between gap-3">
              <span className="lpb-kicker" style={{ color: AMBER }}>Filed with notes</span>
              <button type="button" className="lpb-icon !h-6 !w-6" aria-label="Dismiss" onClick={onDismissNotices}><X size={12} /></button>
            </div>
            <ul>{notices.map((line) => <li key={line}>{line}</li>)}</ul>
          </div>
        ) : null}

        <div className="lpb-frames">
          {pub.assets.length === 0 ? (
            <span className="lpb-frame lpb-frame-empty" style={{ ["--lpb-aspect" as string]: frameAspect(pub.format) }}>No gallery frames attached</span>
          ) : pub.assets.map((frame, index) => (
            <span key={frame.id + index} className="lpb-frame-cell" style={{ ["--lpb-aspect" as string]: frameAspect(pub.format) }}>
              <FrameTile frame={frame} eager href={frame.missing ? undefined : `/?asset=${bareAsset(frame.id)}`} />
              <span className="lpb-ord">{pad(index + 1)}</span>
            </span>
          ))}
        </div>
        {pub.localMediaPaths?.length ? (
          <p className="lpb-kicker mx-5 -mt-1">+ {pub.localMediaPaths.length} local file{pub.localMediaPaths.length === 1 ? "" : "s"} on disk</p>
        ) : null}

        <ReleaseBar ownerUserId={ownerUserId} pub={pub} />
        <Handoff pub={pub} copied={copied} copy={copy} />
        <CopyEditor key={pub._id} ownerUserId={ownerUserId} pub={pub} />
        {pub.status !== "published" ? <PublishForm key={`publish-${pub._id}`} ownerUserId={ownerUserId} pub={pub} /> : null}
        {pub.status !== "archived" ? <ArchiveAction ownerUserId={ownerUserId} pub={pub} /> : null}

        <p className="lpb-trail">
          Planned by {pub.createdBy ?? "unknown"} · {day(pub.createdAt)}
          <span className="lpb-dot" aria-hidden> · </span>
          Last change by {pub.updatedBy ?? "unknown"} · {when(pub.updatedAt)}
        </p>
      </div>
    </div>
  );
}

function Section({ kicker, children, aside }: { kicker: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="lpb-section">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="lpb-kicker">{kicker}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

/* Release approval: the one owner decision agents wait on. */
function ReleaseBar({ ownerUserId, pub }: { ownerUserId: string; pub: Detail }) {
  const approve = useMutation(api.socialPublications.approve);
  const [clearPrivate, setClearPrivate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needsClearance = Boolean(pub.privateWorldBlocked && !pub.privacyOverride);

  if (pub.releaseApprovedAt) {
    return (
      <Section kicker="Release">
        <div className="lpb-approved">
          <span className="lpb-approved-mark"><Check size={13} aria-hidden /></span>
          <span>
            <b>Approved for release</b>
            <span className="lpb-sub">{when(pub.releaseApprovedAt)}{pub.releaseApprovedBy ? ` · ${pub.releaseApprovedBy}` : ""}{pub.privacyOverride ? " · private world cleared" : ""}</span>
          </span>
        </div>
      </Section>
    );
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
    <Section kicker="Release">
      <div className="lpb-release">
        <p className="lpb-release-line">Not approved. Agents hold this post until you release it.</p>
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
        <button type="button" className="lpb-btn lpb-btn-coral self-start" disabled={busy || (needsClearance && !clearPrivate)} onClick={run}>
          {busy ? "Approving" : "Approve for release"}
        </button>
        {error ? <p className="lpb-error">{error}</p> : null}
      </div>
    </Section>
  );
}

function Handoff({ pub, copied, copy }: { pub: Detail; copied: string | null; copy: (key: string, text: string) => void }) {
  const rows: { label: string; value: ReactNode }[] = [];
  rows.push({ label: "Target", value: <span>{HANDOFF_LABEL[pub.handoffTarget]}{pub.accountHandle ? <span className="lpb-ghost"> · {pub.accountHandle}</span> : null}</span> });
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
  if (pub.externalPostId) rows.push({ label: "Post id", value: <span className="lpb-mono text-[11px]">{pub.externalPostId}</span> });
  if (pub.publishedAt) rows.push({ label: "Went live", value: <span>{when(pub.publishedAt)}</span> });
  if (pub.hashtags?.length) rows.push({ label: "Hashtags", value: <span className="lpb-tags">{pub.hashtags.map((tag) => <span key={tag}>#{tag}</span>)}</span> });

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

/* ── Copy editor ──────────────────────────────────────────────────────────── */

type CopyForm = {
  title: string; hook: string; caption: string; firstComment: string; ctaKeyword: string;
  accountHandle: string; scheduled: string; notes: string;
};
const FORM_KEYS: (keyof CopyForm)[] = ["title", "hook", "caption", "firstComment", "ctaKeyword", "accountHandle", "scheduled", "notes"];
const formFrom = (pub: Detail): CopyForm => ({
  title: pub.title ?? "",
  hook: pub.hook ?? "",
  caption: pub.caption ?? "",
  firstComment: pub.firstComment ?? "",
  ctaKeyword: pub.ctaKeyword ?? "",
  accountHandle: pub.accountHandle ?? "",
  scheduled: toLocalInput(pub.scheduledFor),
  notes: pub.notes ?? "",
});
const sameForm = (a: CopyForm, b: CopyForm) => FORM_KEYS.every((key) => a[key] === b[key]);

function CopyEditor({ ownerUserId, pub }: { ownerUserId: string; pub: Detail }) {
  const update = useMutation(api.socialPublications.update);
  const [base, setBase] = useState(() => ({ revision: pub.revision, form: formFrom(pub) }));
  const [form, setForm] = useState<CopyForm>(base.form);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ warnings: string[] } | null>(null);

  // An agent (or another tab) changed the post: take its values for every
  // field left untouched here, keep what is being typed.
  if (pub.revision !== base.revision) {
    const next = formFrom(pub);
    const merged = { ...form };
    for (const key of FORM_KEYS) if (form[key] === base.form[key]) merged[key] = next[key];
    setBase({ revision: pub.revision, form: next });
    setForm(merged);
  }

  const dirty = !sameForm(form, base.form);
  const set = (key: keyof CopyForm) => (value: string) => { setForm((current) => ({ ...current, [key]: value })); setSaved(null); };
  const captionLint = useMemo(() => lintSocialCopy(form.caption), [form.caption]);
  const hookLint = useMemo(() => lintSocialCopy(form.hook), [form.hook]);

  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!dirty || busy) return;
    if (!form.title.trim()) { setError("A post needs a title."); return; }
    const changed = (key: keyof CopyForm) => form[key] !== base.form[key];
    const text = (key: Exclude<keyof CopyForm, "title" | "scheduled">) => (changed(key) ? { [key]: form[key].trim() ? form[key] : null } : {});
    setBusy(true); setError(null);
    try {
      const result = await update({
        ownerUserId,
        id: pub._id,
        expectedRevision: pub.revision,
        ...(changed("title") ? { title: form.title } : {}),
        ...text("hook"), ...text("caption"), ...text("firstComment"), ...text("ctaKeyword"), ...text("accountHandle"), ...text("notes"),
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

  return (
    <Section kicker="Copy" aside={saved && !dirty ? <span className="lpb-saved"><Check size={11} aria-hidden />Saved</span> : null}>
      <form className="lpb-form" onSubmit={save}
        onKeyDown={(event) => { if (event.key === "s" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void save(); } }}>
        <Field label="Title" count={[form.title.length, SOCIAL_LIMITS.title]}>
          <input value={form.title} maxLength={SOCIAL_LIMITS.title} onChange={(event) => set("title")(event.target.value)} />
        </Field>
        <Field label="Hook" count={[form.hook.length, SOCIAL_LIMITS.hook]} lint={hookLint} hint="First line people see">
          <textarea rows={2} value={form.hook} maxLength={SOCIAL_LIMITS.hook} onChange={(event) => set("hook")(event.target.value)} />
        </Field>
        <Field label="Caption" count={[form.caption.length, SOCIAL_LIMITS.caption]} lint={captionLint}>
          <textarea rows={7} value={form.caption} maxLength={SOCIAL_LIMITS.caption} onChange={(event) => set("caption")(event.target.value)} />
        </Field>
        <Field label="First comment" count={[form.firstComment.length, SOCIAL_LIMITS.firstComment]}>
          <textarea rows={2} value={form.firstComment} maxLength={SOCIAL_LIMITS.firstComment} onChange={(event) => set("firstComment")(event.target.value)} />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="CTA keyword">
            <input value={form.ctaKeyword} maxLength={SOCIAL_LIMITS.ctaKeyword} placeholder="WORLD" onChange={(event) => set("ctaKeyword")(event.target.value)} />
          </Field>
          <Field label="Account">
            <input value={form.accountHandle} maxLength={SOCIAL_LIMITS.accountHandle} placeholder="@laniameda" onChange={(event) => set("accountHandle")(event.target.value)} />
          </Field>
        </div>
        <Field label="Scheduled for">
          <span className="flex items-center gap-2">
            <input type="datetime-local" value={form.scheduled} onChange={(event) => set("scheduled")(event.target.value)} className="flex-1" />
            {form.scheduled ? <button type="button" className="lpb-btn lpb-btn-ghost" onClick={() => set("scheduled")("")}>Clear</button> : null}
          </span>
        </Field>
        <Field label="Notes" count={[form.notes.length, SOCIAL_LIMITS.notes]}>
          <textarea rows={3} value={form.notes} maxLength={SOCIAL_LIMITS.notes} onChange={(event) => set("notes")(event.target.value)} />
        </Field>
        {pub.threadItems?.length ? (
          <div className="lpb-thread">
            <span className="lpb-label">Thread · {pub.threadItems.length} parts</span>
            <ol>{pub.threadItems.map((part, index) => <li key={index}><span className="lpb-ord-inline">{pad(index + 1)}</span>{part}</li>)}</ol>
          </div>
        ) : null}
        {saved?.warnings.length && !dirty ? (
          <ul className="lpb-lint">{saved.warnings.map((line) => <li key={line}>{line}</li>)}</ul>
        ) : null}
        {error ? <p className="lpb-error">{error}</p> : null}
        <div className="lpb-savebar" data-dirty={dirty || undefined}>
          <span className="lpb-kicker">{dirty ? "Unsaved changes" : "Up to date"}</span>
          <span className="flex items-center gap-2">
            {dirty ? <button type="button" className="lpb-btn lpb-btn-ghost" onClick={() => { setForm(base.form); setError(null); }}>Discard</button> : null}
            <button type="submit" className="lpb-btn lpb-btn-ink" disabled={!dirty || busy}>{busy ? "Saving" : "Save"}</button>
          </span>
        </div>
      </form>
    </Section>
  );
}

function Field({ label, children, count, lint, hint }: {
  label: string; children: ReactNode; count?: [number, number]; lint?: string[]; hint?: string;
}) {
  const near = count && count[0] > count[1] * 0.9;
  return (
    <label className="lpb-field">
      <span className="lpb-field-head">
        <span className="lpb-label">{label}{hint ? <span className="lpb-hint">{hint}</span> : null}</span>
        {count && count[0] > 0 ? <span className="lpb-count" data-near={near || undefined}>{number(count[0])} / {number(count[1])}</span> : null}
      </span>
      {children}
      {lint?.length ? <span className="lpb-lint-inline">{lint.join(" ")}</span> : null}
    </label>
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

/* ── Plan dialog ──────────────────────────────────────────────────────────── */

function PlanDialog({ ownerUserId, onClose, onCreated }: {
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
  const [accountHandle, setAccountHandle] = useState("");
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
        ...(handoff ? { handoffTarget: handoff } : {}),
        ...(world ? { world } : {}),
        ...(accountHandle.trim() ? { accountHandle: accountHandle.trim() } : {}),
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
              <input value={accountHandle} maxLength={SOCIAL_LIMITS.accountHandle} onChange={(event) => setAccountHandle(event.target.value)} placeholder="@laniameda" />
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

/* ── Empty + skeleton ─────────────────────────────────────────────────────── */

function Empty({ kicker, title, line, action }: { kicker: string; title: string; line: string; action?: ReactNode }) {
  return (
    <div className="lpb-empty">
      <span className="lpb-kicker">{kicker}</span>
      <h2>{title}</h2>
      <p>{line}</p>
      {action}
    </div>
  );
}

function Skeleton() {
  return (
    <div className="lpb-grid" aria-label="Loading publications">
      {Array.from({ length: 8 }, (_, index) => (
        <div key={index}>
          <span className="flex gap-1.5">{Array.from({ length: 4 }, (_, i) => <span key={i} className="lpb-skel block flex-1" style={{ aspectRatio: "4 / 5" }} />)}</span>
          <span className="lpb-skel mt-3 block" style={{ height: 9, width: "44%" }} />
          <span className="lpb-skel mt-2 block" style={{ height: 14, width: "72%" }} />
          <span className="lpb-skel mt-2 block" style={{ height: 10, width: "90%" }} />
        </div>
      ))}
    </div>
  );
}

/* ── Styles ───────────────────────────────────────────────────────────────── */

const PAGE_CSS = `
.lpb{font-family:var(--font-geist-sans),system-ui,sans-serif}
.lpb-mono,.lpb-kicker,.lpb-pill,.lpb-seg button,.lpb-status,.lpb-lock,.lpb-readout,.lpb-btn,.lpb-kbd,.lpb-meta,.lpb-date,.lpb-chip,.lpb-label,.lpb-count,.lpb-place,.lpb-more,.lpb-ord,.lpb-ord-inline,.lpb-trail,.lpb-rows dt,.lpb-path,.lpb-saved,.lpb-frame-empty{font-family:var(--font-geist-mono),ui-monospace,monospace}
.lpb-bar{background:color-mix(in srgb,var(--lm-paper) 88%,transparent);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border-bottom:1px solid var(--lm-border-subtle)}
.lpb-title{font-size:20px;font-weight:900;text-transform:uppercase;letter-spacing:-.02em;line-height:1;margin:0}
.lpb-readout{display:inline-flex;flex-wrap:wrap;align-items:baseline;gap:0 8px;margin:0;font-size:10.5px;letter-spacing:.12em;text-transform:uppercase;color:var(--lm-text-tertiary);font-variant-numeric:tabular-nums}
.lpb-readout b{color:var(--lm-text-primary);font-weight:700;letter-spacing:.04em}
.lpb-dot{color:var(--lm-text-ghost)}
.lpb-ghost{color:var(--lm-text-ghost)}
.lpb-search{display:flex;align-items:center;gap:8px;height:34px;padding:0 6px 0 12px;border-radius:999px;border:1px solid var(--lm-border);background:var(--lm-surface-1);transition:border-color .12s,background-color .12s;cursor:text}
.lpb-search:hover{border-color:var(--lm-border-strong)}
.lpb-search:focus-within{border-color:${CORAL};background:var(--lm-surface-2)}
.lpb-search input{flex:1;min-width:0;height:100%;background:transparent;border:0;outline:none;color:var(--lm-text-primary);font-size:13px}
.lpb-search input::placeholder{color:var(--lm-text-tertiary)}
.lpb-clear{display:grid;place-items:center;width:22px;height:22px;border-radius:999px;color:var(--lm-text-secondary);background:var(--lm-surface-3)}
.lpb-clear:hover{color:var(--lm-text-primary)}
.lpb-kbd{place-items:center;min-width:22px;height:22px;padding:0 6px;border-radius:999px;border:1px solid var(--lm-border);font-size:10px;font-weight:700;color:var(--lm-text-tertiary)}
.lpb-kicker{margin:0;font-size:10px;font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:var(--lm-text-tertiary)}
.lpb-n{font-weight:500;opacity:.6;letter-spacing:.04em;font-variant-numeric:tabular-nums}

.lpb-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:34px;padding:0 15px;border-radius:999px;font-size:10.5px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;white-space:nowrap;border:1px solid transparent;transition:background-color .12s,color .12s,border-color .12s,opacity .12s}
.lpb-btn:disabled{opacity:.38;cursor:not-allowed}
.lpb-btn-coral{background:${CORAL};color:${CARBON};border-color:${CORAL}}
.lpb-btn-coral:not(:disabled):hover{background:transparent;color:${CORAL}}
.lpb-btn-teal{background:${TEAL};color:${CARBON};border-color:${TEAL}}
.lpb-btn-teal:not(:disabled):hover{background:transparent;color:${TEAL}}
.lpb-btn-ink{background:var(--lm-ink);color:var(--lm-paper);border-color:var(--lm-ink)}
.lpb-btn-ink:not(:disabled):hover{background:transparent;color:var(--lm-ink)}
.lpb-btn-line{border-color:var(--lm-border-strong);color:var(--lm-text-secondary)}
.lpb-btn-line:not(:disabled):hover{color:var(--lm-text-primary);border-color:var(--lm-text-tertiary)}
.lpb-btn-line[data-armed]{border-color:${CORAL};color:${CORAL}}
.lpb-btn-ghost{height:30px;padding:0 11px;color:var(--lm-text-tertiary)}
.lpb-btn-ghost:hover{color:var(--lm-text-primary);background:var(--lm-surface-2)}
.lpb-icon{display:grid;place-items:center;width:30px;height:30px;border-radius:999px;color:var(--lm-text-secondary);flex-shrink:0;transition:background-color .12s,color .12s}
.lpb-icon:hover{background:var(--lm-surface-3);color:var(--lm-text-primary)}

.lpb-seg{display:inline-flex;align-items:center;gap:2px;padding:2px;border-radius:999px;border:1px solid var(--lm-border)}
.lpb-seg button{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 11px;border-radius:999px;font-size:10px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:var(--lm-text-secondary);white-space:nowrap;transition:background-color .12s,color .12s}
.lpb-seg button:hover{color:var(--lm-text-primary);background:var(--lm-surface-2)}
.lpb-seg button[data-on]{background:var(--lm-ink);color:var(--lm-paper)}
.lpb-rule{width:1px;height:22px;background:var(--lm-border);flex-shrink:0}
.lpb-scroll{display:flex;align-items:center;gap:4px;overflow-x:auto;scrollbar-width:none}
.lpb-scroll::-webkit-scrollbar{display:none}
.lpb-pill{flex-shrink:0;font-size:10px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;padding:6px 10px;border-radius:999px;border:1px solid var(--lm-border);color:var(--lm-text-secondary);background:transparent;display:inline-flex;gap:6px;align-items:center;white-space:nowrap;transition:background-color .12s,color .12s,opacity .12s}
.lpb-pill:hover{color:var(--lm-text-primary);background:var(--lm-surface-2)}
.lpb-pill[data-on]{background:var(--lm-ink);color:var(--lm-paper);border-color:var(--lm-ink)}
.lpb-pill[data-zero]:not([data-on]){opacity:.38}

/* status dots + pills */
.lpb-state{width:6px;height:6px;border-radius:999px;flex-shrink:0;background:currentColor}
.lpb-state[data-s=draft]{background:transparent;border:1px solid currentColor;opacity:.75}
.lpb-state[data-s=review]{background:${AMBER}}
.lpb-state[data-s=approved]{background:${TEAL}}
.lpb-state[data-s=handoff_muse]{background:${CORAL}}
.lpb-state[data-s=scheduled]{background:${LINEN}}
.lpb-state[data-s=published]{background:${TEAL};box-shadow:0 0 0 2px color-mix(in srgb,${TEAL} 30%,transparent)}
.lpb-state[data-s=archived]{background:var(--lm-text-ghost)}
.lpb-status{display:inline-flex;align-items:center;gap:6px;height:22px;padding:0 8px;border-radius:999px;font-size:9.5px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;white-space:nowrap;border:1px solid var(--lm-border-strong);color:var(--lm-text-secondary)}
.lpb-status[data-s=review]{color:${AMBER};border-color:color-mix(in srgb,${AMBER} 50%,transparent)}
.lpb-status[data-s=approved]{color:${TEAL};border-color:color-mix(in srgb,${TEAL} 55%,transparent)}
.lpb-status[data-s=handoff_muse]{color:${CORAL};border-color:color-mix(in srgb,${CORAL} 55%,transparent)}
.lpb-status[data-s=scheduled]{color:${LINEN};border-color:color-mix(in srgb,${LINEN} 40%,transparent);background:color-mix(in srgb,${LINEN} 8%,transparent)}
.lpb-status[data-s=published]{color:${CARBON};background:${TEAL};border-color:${TEAL}}
.lpb-status[data-s=published] .lpb-state{background:${CARBON};box-shadow:none}
.lpb-status[data-s=archived]{color:var(--lm-text-ghost);border-style:dashed}
.lpb-lock{display:inline-flex;align-items:center;gap:5px;height:22px;padding:0 8px;border-radius:999px;font-size:9.5px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:${AMBER};border:1px solid color-mix(in srgb,${AMBER} 45%,transparent);white-space:nowrap}
.lpb-lock[data-cleared]{color:var(--lm-text-tertiary);border-color:var(--lm-border)}

/* list */
.lpb-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(300px,100%),1fr));column-gap:22px;row-gap:34px;align-items:start}
.lpb-card{display:flex;flex-direction:column;min-width:0;outline:none;color:var(--lm-text-primary)}
.lpb-strip{display:flex;gap:4px;align-items:flex-start}
.lpb-strip .lpb-frame{flex:0 0 calc((100% - 12px) / 4);aspect-ratio:var(--lpb-aspect,4 / 5)}
.lpb-strip .lpb-frame-empty{flex-basis:100%;aspect-ratio:auto;height:96px}
.lpb-frame{position:relative;display:block;overflow:hidden;border-radius:var(--lm-radius);background:var(--lm-surface-1);outline:1px solid transparent;outline-offset:2px;transition:outline-color .12s}
.lpb-frame img,.lpb-frame video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}
.lpb-frame-empty{display:grid;place-items:center;font-size:9.5px;font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:var(--lm-text-ghost);background:repeating-linear-gradient(135deg,transparent 0 7px,var(--lm-surface-1) 7px 8px);border:1px dashed var(--lm-border)}
.lpb-card:hover .lpb-frame,.lpb-card:focus-visible .lpb-frame{outline-color:var(--lm-border-strong)}
.lpb-card[data-on] .lpb-frame{outline-color:${CORAL}}
.lpb-more{position:absolute;inset:0;display:grid;place-items:center;font-size:15px;font-weight:800;letter-spacing:.02em;color:${LINEN};background:color-mix(in srgb,#0A0805 62%,transparent)}
.lpb-meta{display:flex;flex-wrap:wrap;align-items:baseline;gap:0 7px;margin-top:11px;font-size:9.5px;font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:var(--lm-text-tertiary)}
.lpb-arrow{color:var(--lm-text-ghost)}
.lpb-card-title{display:block;margin-top:5px;font-size:15.5px;font-weight:700;line-height:1.25;letter-spacing:-.01em;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.lpb-place{display:inline-block;margin-top:5px;font-size:10px;letter-spacing:.06em;color:var(--lm-text-secondary);max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lpb-excerpt{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;margin-top:6px;font-size:12.5px;line-height:1.45;color:var(--lm-text-secondary);white-space:pre-line;transition:color .12s}
.lpb-card:hover .lpb-excerpt{color:var(--lm-text-primary)}
.lpb-foot{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:11px}
.lpb-date{margin-left:auto;font-size:10px;letter-spacing:.08em;color:var(--lm-text-tertiary);font-variant-numeric:tabular-nums;white-space:nowrap}

/* drawer */
.lpb-scrim{position:fixed;inset:0;z-index:40;background:color-mix(in srgb,#0A0805 55%,transparent);animation:lpb-fade .16s ease-out}
.lpb-drawer{position:fixed;top:0;right:0;bottom:0;z-index:41;width:min(580px,100vw);background:var(--lm-paper-muted);border-left:1px solid var(--lm-border);box-shadow:-24px 0 60px -30px rgba(0,0,0,.7);animation:lpb-slide .2s cubic-bezier(.2,.8,.2,1)}
.lpb-pane{display:flex;flex-direction:column;height:100%;min-height:0}
.lpb-pane-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 14px 12px 20px;border-bottom:1px solid var(--lm-border-subtle)}
.lpb-pane-body{flex:1;min-height:0;overflow-y:auto;padding:18px 0 40px;overscroll-behavior:contain}
.lpb-detail-title{margin:0;font-size:26px;font-weight:900;line-height:1.05;letter-spacing:-.02em;text-transform:uppercase;overflow-wrap:anywhere}
.lpb-chip{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 9px;border-radius:999px;border:1px solid var(--lm-border);font-size:10px;letter-spacing:.06em;color:var(--lm-text-secondary);transition:color .12s,border-color .12s}
.lpb-chip:hover{color:var(--lm-text-primary);border-color:var(--lm-border-strong)}
.lpb-frames{display:flex;gap:6px;overflow-x:auto;padding:18px 20px 16px;scrollbar-width:thin}
.lpb-frames > .lpb-frame-empty{flex:1;height:120px}
.lpb-frame-cell{position:relative;flex:0 0 auto;width:124px}
.lpb-frame-cell .lpb-frame{width:100%;aspect-ratio:var(--lpb-aspect,4 / 5)}
.lpb-frame-cell a.lpb-frame:hover{outline-color:${CORAL}}
.lpb-ord{display:block;margin-top:5px;font-size:9.5px;font-weight:600;letter-spacing:.12em;color:var(--lm-text-tertiary)}
.lpb-section{margin:0 20px;padding:18px 0;border-top:1px solid var(--lm-border-subtle)}
.lpb-sub{display:block;margin-top:3px;font-size:12px;line-height:1.4;color:var(--lm-text-tertiary)}
.lpb-notice{padding:12px 14px;border:1px solid color-mix(in srgb,${AMBER} 40%,transparent);border-radius:var(--lm-radius);background:color-mix(in srgb,${AMBER} 6%,transparent)}
.lpb-notice ul{margin:6px 0 0;padding:0;list-style:none;display:grid;gap:4px;font-size:12.5px;line-height:1.4;color:var(--lm-text-secondary)}

.lpb-release{display:flex;flex-direction:column;gap:12px;padding:14px;border:1px solid var(--lm-border-strong);border-radius:var(--lm-radius);background:var(--lm-surface-1)}
.lpb-release-line{margin:0;font-size:13.5px;color:var(--lm-text-primary)}
.lpb-check{display:flex;align-items:flex-start;gap:10px;cursor:pointer;font-size:13px;color:var(--lm-text-primary)}
.lpb-check input{position:absolute;opacity:0;pointer-events:none}
.lpb-box{display:grid;place-items:center;width:18px;height:18px;margin-top:1px;flex-shrink:0;border-radius:3px;border:1px solid ${AMBER};color:${CARBON};transition:background-color .12s}
.lpb-check input:checked + .lpb-box{background:${AMBER}}
.lpb-check input:focus-visible + .lpb-box{outline:2px solid ${CORAL};outline-offset:2px}
.lpb-approved{display:flex;align-items:center;gap:12px;font-size:13.5px}
.lpb-approved b{font-weight:700}
.lpb-approved-mark{display:grid;place-items:center;width:28px;height:28px;border-radius:999px;background:${TEAL};color:${CARBON};flex-shrink:0}

.lpb-rows{display:grid;gap:0;margin:0}
.lpb-row{display:grid;grid-template-columns:104px minmax(0,1fr);gap:12px;align-items:baseline;padding:7px 0;border-bottom:1px dashed var(--lm-border-subtle)}
.lpb-row:last-child{border-bottom:0}
.lpb-rows dt{font-size:9.5px;font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:var(--lm-text-tertiary)}
.lpb-rows dd{margin:0;min-width:0;font-size:13px;color:var(--lm-text-primary)}
.lpb-link{display:inline-flex;align-items:center;gap:4px;color:var(--lm-text-primary);text-decoration:underline;text-decoration-color:var(--lm-border-strong);text-underline-offset:3px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lpb-link:hover{text-decoration-color:${CORAL}}
.lpb-live{color:${TEAL};text-decoration-color:color-mix(in srgb,${TEAL} 45%,transparent)}
.lpb-path{display:flex;align-items:center;gap:8px;max-width:100%;padding:5px 8px;border-radius:var(--lm-radius);background:var(--lm-surface-2);font-size:11px;color:var(--lm-text-secondary);text-align:left;transition:color .12s}
.lpb-path:hover{color:var(--lm-text-primary)}
.lpb-path-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;direction:rtl}
.lpb-tags{display:flex;flex-wrap:wrap;gap:4px 8px;font-size:12px;color:var(--lm-text-secondary)}

/* form */
.lpb-form{display:flex;flex-direction:column;gap:14px}
.lpb-field{display:flex;flex-direction:column;gap:6px;min-width:0}
.lpb-field-head{display:flex;align-items:baseline;justify-content:space-between;gap:10px}
.lpb-label{font-size:9.5px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:var(--lm-text-tertiary)}
.lpb-hint{margin-left:8px;font-weight:500;letter-spacing:.06em;text-transform:none;color:var(--lm-text-ghost)}
.lpb-count{font-size:9.5px;letter-spacing:.06em;color:var(--lm-text-ghost);font-variant-numeric:tabular-nums}
.lpb-count[data-near]{color:${AMBER}}
.lpb-field input,.lpb-field textarea,.lpb-field select{width:100%;min-width:0;padding:8px 10px;border-radius:var(--lm-radius);border:1px solid var(--lm-border);background:var(--lm-surface-1);color:var(--lm-text-primary);font-size:13.5px;line-height:1.45;outline:none;transition:border-color .12s,background-color .12s;font-family:inherit}
.lpb-field textarea{resize:vertical;min-height:40px}
.lpb-field input:hover,.lpb-field textarea:hover,.lpb-field select:hover{border-color:var(--lm-border-strong)}
.lpb-field input:focus,.lpb-field textarea:focus,.lpb-field select:focus{border-color:${CORAL};background:var(--lm-surface-2)}
.lpb-field input::placeholder,.lpb-field textarea::placeholder{color:var(--lm-text-ghost)}
.lpb-field input[type=datetime-local]{color-scheme:dark;font-family:var(--font-geist-mono),ui-monospace,monospace;font-size:12.5px}
.lpb-field select{appearance:none;background-image:linear-gradient(45deg,transparent 50%,var(--lm-text-tertiary) 50%),linear-gradient(135deg,var(--lm-text-tertiary) 50%,transparent 50%);background-position:calc(100% - 15px) 55%,calc(100% - 10px) 55%;background-size:5px 5px;background-repeat:no-repeat;padding-right:28px}
.lpb-lint-inline{font-size:11.5px;line-height:1.4;color:${AMBER}}
.lpb-lint{margin:0;padding:0;list-style:none;display:grid;gap:3px;font-size:12px;color:${AMBER}}
.lpb-error{margin:0;font-size:12.5px;line-height:1.4;color:${CORAL}}
.lpb-saved{display:inline-flex;align-items:center;gap:5px;font-size:9.5px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:${TEAL}}
.lpb-savebar{position:sticky;bottom:-40px;display:flex;align-items:center;justify-content:space-between;gap:12px;margin:2px -20px 0;padding:10px 20px;background:var(--lm-paper-muted);border-top:1px solid var(--lm-border-subtle)}
.lpb-savebar[data-dirty]{bottom:0;border-top-color:color-mix(in srgb,${CORAL} 40%,transparent)}
.lpb-savebar[data-dirty] .lpb-kicker{color:${CORAL}}
.lpb-thread ol{margin:6px 0 0;padding:0;list-style:none;display:grid;gap:8px}
.lpb-thread li{display:grid;grid-template-columns:24px minmax(0,1fr);gap:6px;font-size:12.5px;line-height:1.45;color:var(--lm-text-secondary);white-space:pre-line}
.lpb-ord-inline{font-size:9.5px;font-weight:600;letter-spacing:.1em;color:var(--lm-text-ghost);padding-top:2px}
.lpb-choices{display:flex;flex-wrap:wrap;gap:4px}
.lpb-trail{margin:8px 20px 0;padding-top:16px;border-top:1px solid var(--lm-border-subtle);font-size:9.5px;letter-spacing:.1em;text-transform:uppercase;color:var(--lm-text-ghost);line-height:1.7}

/* plan dialog */
.lpb-modal-wrap{position:fixed;inset:0;z-index:50;display:grid;place-items:center;padding:16px}
.lpb-scrim-modal{z-index:0}
.lpb-modal{position:relative;z-index:1;display:flex;flex-direction:column;width:min(640px,100%);max-height:min(860px,calc(100dvh - 32px));background:var(--lm-paper-muted);border:1px solid var(--lm-border-strong);border-radius:var(--lm-radius);box-shadow:0 40px 100px -40px rgba(0,0,0,.8);animation:lpb-rise .18s cubic-bezier(.2,.8,.2,1)}
.lpb-modal-title{font-size:18px;font-weight:900;text-transform:uppercase;letter-spacing:-.02em;line-height:1}
.lpb-modal-body{flex:1;min-height:0;overflow-y:auto;padding:18px 20px}
.lpb-modal-foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:12px 20px;border-top:1px solid var(--lm-border-subtle)}

.lpb-empty{max-width:460px;margin:56px auto 0;text-align:center;display:flex;flex-direction:column;align-items:center;gap:10px;padding:0 20px}
.lpb-empty h2{margin:0;font-size:26px;font-weight:900;text-transform:uppercase;letter-spacing:-.02em;line-height:1}
.lpb-empty p{margin:0;font-size:13.5px;color:var(--lm-text-secondary)}
.lpb-empty .lpb-btn{margin-top:8px}
.lpb-skel{display:inline-block;border-radius:var(--lm-radius);background:var(--lm-surface-1);animation:lpb-pulse 1.4s ease-in-out infinite}
@keyframes lpb-pulse{50%{opacity:.5}}
@keyframes lpb-fade{from{opacity:0}}
@keyframes lpb-slide{from{transform:translateX(24px);opacity:0}}
@keyframes lpb-rise{from{transform:translateY(10px);opacity:0}}
@media (prefers-reduced-motion:reduce){.lpb-skel,.lpb-scrim,.lpb-drawer,.lpb-modal{animation:none}}
`;
