"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useConvexAuth, useQuery } from "convex/react";
import { ArrowLeft, Check, PencilLine, Plus, Search, Undo2, X } from "lucide-react";
import { api } from "@/convex/_generated/api";
import { InboxGate } from "@/components/inbox/inbox-ui";
import { SOCIAL_LIMITS, type SocialPlatform, type SocialStatus } from "@/lib/social-publications";
import { groupPosts, inTab, postShape, type GroupBy, type Tab } from "@/lib/social-preview";
import { PostPreview, type PhoneView } from "./post-preview";
import {
  CopyButton, Empty, FORMAT_LABEL, PLATFORM_LABEL, PLATFORM_ORDER, PlatformName, PrivacyBadge, STATUS_LABEL, StatusPill,
  isTyping, number, projectName, when, type Item,
} from "./shared";
import { QuickEdit, anyDraft, hasDraft } from "./quick-edit";
import { useDrop } from "./use-drop";
import "./publications.css";
import "./post-review.css";

// /publications[?pub=<id>]: the social queue agents and Michael share
// (convex/socialPublications.ts), as a wall of posts drawn the way their
// platform shows them. A post opens full screen (post-stage.tsx), where its
// film plays with sound, its words are edited and it is released.

const loadStage = () => import("./post-stage");
const PostStage = dynamic(loadStage, { ssr: false });
const PlanDialog = dynamic(() => import("./plan-dialog").then((module) => module.PlanDialog), { ssr: false });

const TABS: { id: Tab; label: string }[] = [
  { id: "review", label: "To review" },
  { id: "ready", label: "Approved" },
  { id: "posted", label: "Posted" },
  { id: "all", label: "All" },
  { id: "archived", label: "Archive" },
];
const GROUPS: { id: GroupBy; label: string }[] = [
  { id: "platform", label: "Platform" },
  { id: "project", label: "Project" },
  { id: "status", label: "Status" },
];
type Size = "s" | "m" | "l";
const SIZES: Size[] = ["s", "m", "l"];
const PREFS_KEY = "publications.wall";
type Prefs = { size: Size; group: GroupBy; view: PhoneView };
const DEFAULT_PREFS: Prefs = { size: "m", group: "platform", view: "phone" };

const readPubParam = () => new URLSearchParams(window.location.search).get("pub")?.trim().replace(/^pub:/i, "") || null;

export function PublicationsPage() {
  return (
    <InboxGate title="Publications" prompt="Sign in to manage publications">
      {(ownerUserId) => <Publications ownerUserId={ownerUserId} />}
    </InboxGate>
  );
}

function usePrefs() {
  const [prefs, setPrefs] = useState<Prefs>(() => {
    if (typeof window === "undefined") return DEFAULT_PREFS;
    try { return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") as Partial<Prefs> }; } catch { return DEFAULT_PREFS; }
  });
  const change = useCallback((next: Partial<Prefs>) => setPrefs((current) => {
    const merged = { ...current, ...next };
    localStorage.setItem(PREFS_KEY, JSON.stringify(merged));
    return merged;
  }), []);
  return [prefs, change] as const;
}

function Publications({ ownerUserId }: { ownerUserId: string }) {
  const { isAuthenticated } = useConvexAuth();
  const [tab, setTab] = useState<Tab>("review");
  const [platform, setPlatform] = useState<SocialPlatform | "all">("all");
  const [query, setQuery] = useState("");
  const [prefs, setPrefs] = usePrefs();
  const [openId, setOpenId] = useState<string | null>(() => (typeof window === "undefined" ? null : readPubParam()));
  const [planning, setPlanning] = useState(false);
  const [notices, setNotices] = useState<{ id: string; lines: string[] } | null>(null);
  const [nudge, setNudge] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const dirty = useRef(false);
  const pointed = useRef<string | null>(null);

  // One read holds every live post, so tabs and platforms switch at once. The
  // archive is its own read, made only when that tab is open.
  const active = useQuery(api.socialPublications.list, isAuthenticated ? { ownerUserId, status: "active", limit: SOCIAL_LIMITS.listMax } : "skip");
  const archive = useQuery(api.socialPublications.list, isAuthenticated && tab === "archived" ? { ownerUserId, status: "archived", limit: SOCIAL_LIMITS.listMax } : "skip");
  const list = tab === "archived" ? archive : active;
  const { items: live, dropped, approved, change, setApproved, undo, say, toast } = useDrop(ownerUserId, active?.items);

  // The server puts the last changed post first. Here every post keeps its place
  // while the page is open, and only new ones come in at the front.
  const [order, setOrder] = useState<readonly string[]>([]);
  const fresh = (live ?? []).filter((item) => !order.includes(item._id));
  if (fresh.length) setOrder([...fresh.map((item) => item._id), ...order]);

  const inThisTab = useMemo(() => {
    if (tab === "archived") return archive?.items ?? [];
    return (live ?? []).filter((item) => inTab(tab, item.status) || (tab === "review" && approved.has(item._id))).sort((a, b) => order.indexOf(a._id) - order.indexOf(b._id));
  }, [approved, archive, live, order, tab]);
  const isDropped = useCallback((item: Item) => item.status === "archived" || (tab !== "archived" && dropped.has(item._id)), [dropped, tab]);
  const found = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return inThisTab;
    return inThisTab.filter((item) => {
      const hay = [item.title, item.caption, item.hook, item.firstComment, item.ctaKeyword, item.accountHandle, item.notes, item.hashtags?.join(" "),
        item.worldName, item.styleName, item.projectSlug, item.pubId, PLATFORM_LABEL[item.platform], FORMAT_LABEL[item.format]]
        .filter(Boolean).join(" ").toLowerCase();
      return terms.every((term) => hay.includes(term));
    });
  }, [inThisTab, query]);
  const groups = useMemo(
    () => groupPosts(found.filter((item) => platform === "all" || item.platform === platform), prefs.group, prefs.group === "status" ? Object.keys(STATUS_LABEL) : PLATFORM_ORDER),
    [found, platform, prefs.group],
  );
  // The order on screen is the order the arrows walk.
  const shown = useMemo(() => groups.flatMap((group) => [...group.tall, ...group.feed]), [groups]);
  const walk = useMemo(
    () => shown.filter((item) => item._id === openId || tab === "archived" || (!dropped.has(item._id) && !(tab === "review" && approved.has(item._id)))),
    [approved, dropped, openId, shown, tab],
  );
  const position = walk.findIndex((item) => item._id === openId);
  const count = (items: Item[]) => number(tab === "archived" ? items.length : items.filter((item) => !dropped.has(item._id) && !(tab === "review" && approved.has(item._id))).length);

  const tabCount = (id: Tab) => {
    const counts = active?.countsByStatus ?? {};
    return Object.entries(counts).reduce((sum, [status, n]) => (inTab(id, status as SocialStatus) ? sum + n : sum), 0);
  };
  const platforms = PLATFORM_ORDER.filter((id) => id === platform || inThisTab.some((item) => item.platform === id));

  const setDirty = useCallback((value: boolean) => { dirty.current = value; if (!value) setNudge(0); }, []);
  const open = useCallback((id: string | null) => {
    if (dirty.current) { setNudge((n) => n + 1); return; }
    setOpenId(id);
    const url = new URL(window.location.href);
    const hadPost = url.searchParams.has("pub");
    if (id) url.searchParams.set("pub", id);
    else url.searchParams.delete("pub");
    if (url.toString() === window.location.href) return;
    // Walking from post to post is one step for the back button.
    if (id && hadPost) window.history.replaceState(null, "", url.toString());
    else window.history.pushState(null, "", url.toString());
  }, []);

  const close = useCallback(() => {
    open(null);
    if (!dirty.current && openId) requestAnimationFrame(() => document.getElementById(`post-${openId}`)?.scrollIntoView({ block: "nearest" }));
  }, [open, openId]);
  const move = useCallback((step: number) => {
    const next = walk[position + step];
    if (next && position >= 0) open(next._id);
  }, [open, position, walk]);

  // Dropping or approving the open post goes on to the next one; bringing one back stays.
  const dropOpen = useCallback((item: Item) => {
    if (dirty.current) { setNudge((n) => n + 1); return; }
    const drop = !isDropped(item);
    void change(item, drop);
    if (drop && position >= 0) open((walk[position + 1] ?? walk[position - 1])?._id ?? null);
  }, [change, isDropped, open, position, walk]);
  const approvePost = useCallback((item: Item) => {
    if (hasDraft(item._id)) { say(SAVE_FIRST); return; }
    void setApproved(item, !approved.has(item._id));
  }, [approved, say, setApproved]);
  const approveOpen = useCallback((item: Item) => {
    if (dirty.current) { setNudge((n) => n + 1); return; }
    if (approved.has(item._id)) { void setApproved(item, false); return; }
    void setApproved(item, true).then((ok) => {
      if (ok && tab === "review" && position >= 0) open((walk[position + 1] ?? walk[position - 1])?._id ?? null);
    });
  }, [approved, open, position, setApproved, tab, walk]);
  const openPost = useCallback((id: string) => { if (hasDraft(id)) say(SAVE_FIRST); else open(id); }, [open, say]);
  const bringBack = useCallback((item: Item) => void change(item, false), [change]);
  const point = useCallback((id: string | null) => { pointed.current = id; }, []);

  // The keys act on the post under the pointer (or the focused one). An open
  // post has its own keys (post-stage.tsx); undo works in both.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.shiftKey || event.repeat || planning || isTyping(event.target)) return;
      const key = event.key.toLowerCase();
      const command = event.metaKey || event.ctrlKey;
      if (key === "z") {
        event.preventDefault();
        if (dirty.current) setNudge((n) => n + 1); else undo();
        return;
      }
      if (command || openId) return;
      if (key === "/") { event.preventDefault(); search.current?.focus(); return; }
      const id = pointed.current ?? document.activeElement?.closest(".pr-tile")?.id.replace(/^post-/, "");
      const item = shown.find((entry) => entry._id === id);
      if (!item) return;
      const press = (what: string) => document.querySelector<HTMLButtonElement>(`#post-${item._id} [data-${what}`)?.click();
      const act: Record<string, () => void> = {
        "1": () => approvePost(item),
        "2": () => { if (hasDraft(item._id)) say(SAVE_FIRST); else void change(item, !isDropped(item)); },
        o: () => openPost(item._id),
        e: () => press("edit]"),
        i: () => press("copyid] button"),
      };
      act.a = act["1"];
      act.d = act["2"];
      if (!act[key]) return;
      event.preventDefault();
      act[key]();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [approvePost, change, isDropped, openId, openPost, planning, say, shown, undo]);

  // The back button closes a post. Text that is not saved yet is never dropped
  // by it, nor by closing the tab.
  useEffect(() => {
    const onPop = () => {
      if (dirty.current && openId) {
        const url = new URL(window.location.href);
        url.searchParams.set("pub", openId);
        window.history.pushState(null, "", url.toString());
        setNudge((n) => n + 1);
        return;
      }
      setOpenId(readPubParam());
    };
    const onLeave = (event: BeforeUnloadEvent) => { if (dirty.current || anyDraft()) event.preventDefault(); };
    window.addEventListener("popstate", onPop);
    window.addEventListener("beforeunload", onLeave);
    return () => { window.removeEventListener("popstate", onPop); window.removeEventListener("beforeunload", onLeave); };
  }, [openId]);

  const reset = () => { setQuery(""); setPlatform("all"); setTab("all"); };

  return (
    <main className="lpb pr min-h-dvh pb-24" data-size={prefs.size}>
      <header className="lpb-bar sticky top-0 z-30">
        <div className="pr-bar">
          <Link href="/" className="inline-flex items-center gap-2"><ArrowLeft size={13} aria-hidden />Gallery</Link>
          <h1 className="lpb-title">Publications</h1>
          <span className="pr-tabs" role="group" aria-label="Which posts">
            {TABS.map((entry) => (
              <button key={entry.id} type="button" data-on={tab === entry.id || undefined} aria-pressed={tab === entry.id} onClick={() => setTab(entry.id)}>
                {entry.label}{active ? <i>{number(tabCount(entry.id))}</i> : null}
              </button>
            ))}
          </span>
          <span className="pr-bar-end">
            <label className="lpb-search">
              <Search size={14} aria-hidden style={{ color: "var(--lm-text-tertiary)", flexShrink: 0 }} />
              <input ref={search} value={query} onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Escape") { if (query) setQuery(""); else event.currentTarget.blur(); } }}
                placeholder="Find a post" aria-label="Find a post" spellCheck={false} autoComplete="off" />
              {query ? <button type="button" aria-label="Clear search" className="lpb-clear" onClick={() => { setQuery(""); search.current?.focus(); }}><X size={12} /></button>
                : <kbd className="lpb-kbd hidden md:inline-grid" aria-hidden>/</kbd>}
            </label>
            <button type="button" className="lpb-btn lpb-btn-line shrink-0" onClick={() => setPlanning(true)}><Plus size={13} aria-hidden />Plan post</button>
          </span>
        </div>
        <div className="pr-bar pr-bar-2">
          <span className="pr-platforms" role="group" aria-label="Platform">
            <button type="button" data-on={platform === "all" || undefined} aria-pressed={platform === "all"} onClick={() => setPlatform("all")}>All platforms{list ? <i>{count(found)}</i> : null}</button>
            {platforms.map((id) => (
              <button key={id} type="button" data-on={platform === id || undefined} aria-pressed={platform === id} onClick={() => setPlatform(platform === id ? "all" : id)}>
                <PlatformName platform={id} size={15} /><i>{count(found.filter((item) => item.platform === id))}</i>
              </button>
            ))}
          </span>
          <span className="pr-bar-end pr-look">
            <span className="pr-keys">Point at a post<span><kbd>1</kbd>approve</span><span><kbd>2</kbd>{tab === "archived" ? "bring back" : "drop"}</span><span><kbd>O</kbd>open</span><span><kbd>E</kbd>edit</span><span><kbd>Z</kbd>undo</span></span>
            <label className="lpb-filter">Group by
              <select value={prefs.group} onChange={(event) => setPrefs({ group: event.target.value as GroupBy })}>
                {GROUPS.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
              </select>
            </label>
            <span className="pr-seg" role="group" aria-label="Post size">
              {SIZES.map((size) => <button key={size} type="button" data-on={prefs.size === size || undefined} aria-pressed={prefs.size === size} aria-label={{ s: "Small", m: "Medium", l: "Large" }[size]} onClick={() => setPrefs({ size })}>{size.toUpperCase()}</button>)}
            </span>
          </span>
        </div>
      </header>

      <div className="pr-wall">
        {list === undefined ? <Skeleton /> : shown.length === 0 ? (
          query || platform !== "all" || (tab !== "review" && tab !== "all")
            ? <Empty kicker="Nothing here" title={query ? `No post matches “${query.trim()}”` : "No posts here"} line="Try another tab or platform." action={<button type="button" className="lpb-btn lpb-btn-line" onClick={reset}>Show all posts</button>} />
            : <Empty kicker="All done" title="Nothing waits for you" line="New posts from the agents show up here." />
        ) : (
          <>
            {list.total > list.count ? <p className="lpb-kicker">Showing the {number(list.count)} most recent of {number(list.total)}</p> : null}
            {groups.map((group, groupIndex) => (
              <section key={group.key} className="pr-group">
                <h2>
                  {prefs.group === "platform" ? <PlatformName platform={group.key as SocialPlatform} size={22} /> : prefs.group === "status" ? STATUS_LABEL[group.key as SocialStatus] : projectName(group.key)}<i>{count([...group.tall, ...group.feed])}</i>
                </h2>
                {([["tall", group.tall], ["feed", group.feed]] as const).map(([shape, items]) => (items.length ? (
                  <div key={shape} className="pr-grid" data-shape={shape}>
                    {items.map((item, index) => <PostTile key={item._id} item={item} view={prefs.view} ownerUserId={ownerUserId} eager={groupIndex === 0 && index < 4}
                      dropped={tab !== "archived" && dropped.has(item._id)} approved={tab === "review" && approved.has(item._id)}
                      onOpen={openPost} onPoint={point} onBringBack={bringBack} onApprove={approvePost} onSay={say} />)}
                  </div>
                ) : null))}
              </section>
            ))}
          </>
        )}
      </div>

      {openId ? (
        <PostStage ownerUserId={ownerUserId} id={openId} item={walk[position] ?? live?.find((item) => item._id === openId)} position={position} total={walk.length}
          view={prefs.view} onView={(view) => setPrefs({ view })}
          notices={notices?.id === openId ? notices.lines : NO_NOTICES} onDismissNotices={() => setNotices(null)}
          onMove={move} onClose={close} onDirty={setDirty} nudge={nudge} dropped={dropped.has(openId)} onDrop={dropOpen} onApprove={approveOpen} />
      ) : null}

      <div className="pr-toasts" role="status" data-open={openId ? "" : undefined}>
        {toast ? (
          <div key={toast.key} className="pr-toast" data-bad={toast.bad || undefined}>
            <span>{toast.text}{toast.note ? <small>{toast.note}</small> : null}</span>
            {toast.undo ? <button type="button" onClick={undo}>Undo<kbd>Z</kbd></button> : null}
          </div>
        ) : null}
      </div>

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

const NO_NOTICES: string[] = [];
const SAVE_FIRST = "Save or cancel your text on the card first";
const PostTile = memo(function PostTile({ item, view, ownerUserId, eager, dropped, approved, onOpen, onPoint, onBringBack, onApprove, onSay }: {
  item: Item; view: PhoneView; ownerUserId: string; eager: boolean; dropped: boolean; approved: boolean;
  onOpen: (id: string) => void; onPoint: (id: string | null) => void; onBringBack: (item: Item) => void; onApprove: (item: Item) => void; onSay: ReturnType<typeof useDrop>["say"];
}) {
  const { isAuthenticated } = useConvexAuth();
  const [playing, setPlaying] = useState(false);
  const [editing, setEditing] = useState<{ top?: number } | null>(() => (hasDraft(item._id) ? {} : null));
  const post = useRef<HTMLDivElement>(null);
  const [slide, setSlide] = useState(0);
  // The list carries four frames a post; the rest are read once he turns a slide.
  const full = useQuery(api.socialPublications.get, isAuthenticated && slide > 0 && item.assetCount > item.assets.length ? { ownerUserId, id: item._id } : "skip");
  // The words are typed where they are read: over the text itself, or over the
  // lower part of a post whose text sits at the bottom.
  const edit = () => {
    const words = item.platform === "instagram" || item.platform === "youtube_shorts" ? null : post.current?.querySelector(".pr-text");
    setEditing({ top: words ? words.getBoundingClientRect().top - post.current!.getBoundingClientRect().top : undefined });
  };
  const date = item.status === "published" ? item.publishedAt : item.scheduledFor;
  const canApprove = !dropped && !approved && (item.status === "draft" || item.status === "review");
  return (
    <article id={`post-${item._id}`} className="pr-tile" data-shape={postShape(item)} data-dropped={dropped || undefined} data-approved={approved && !dropped ? "" : undefined} data-editing={editing ? "" : undefined}
      onPointerEnter={(event) => { void loadStage(); onPoint(item._id); if (event.pointerType === "mouse") setPlaying(true); }} onPointerLeave={() => { onPoint(null); setPlaying(false); }}>
      <div ref={post} className="pr-tile-post"
        onClick={(event) => {
          const target = event.target as HTMLElement;
          if (editing || target.closest("a, button")) return;
          if (!dropped && target.closest(".pr-text, .pr-lower")) { edit(); return; }
          setPlaying(false);
          onOpen(item._id);
        }}>
        <PostPreview item={full ?? item} view={view} playing={playing && !dropped && !editing} eager={eager} slide={slide} onSlide={setSlide} />
        {editing ? <QuickEdit ownerUserId={ownerUserId} item={item} top={editing.top} onDone={(saved) => {
          setEditing(null);
          if (saved) onSay("Saved", { note: saved.warnings.join(" ") || undefined });
        }} /> : null}
        {dropped ? <span className="pr-gone">Dropped</span> : approved ? <span className="pr-gone" data-ok>Approved</span> : null}
      </div>
      <a className="pr-tile-title" href={`/publications?pub=${item._id}`}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
          event.preventDefault();
          setPlaying(false);
          onOpen(item._id);
        }}>{item.title}</a>
      <div className="pr-tile-foot">
        <StatusPill status={dropped ? "archived" : approved ? "approved" : item.status} />
        {item.privateWorldBlocked ? <PrivacyBadge cleared={Boolean(item.privacyOverride)} /> : null}
        {date ? <span className="pr-mono">{when(date)}</span> : null}
        <span className="pr-tile-acts">
          {dropped || item.status === "archived"
            ? <button type="button" className="pr-copy" onClick={() => onBringBack(item)}><Undo2 size={13} aria-hidden />Bring back</button>
            : <>
                {canApprove ? <button type="button" className="pr-copy pr-ok" data-approve onClick={() => onApprove(item)}><Check size={13} aria-hidden />Approve</button> : null}
                {approved ? <button type="button" className="pr-copy" onClick={() => onApprove(item)}><Undo2 size={13} aria-hidden />Undo</button> : null}
                <button type="button" className="pr-copy" data-edit onClick={edit}><PencilLine size={13} aria-hidden />Edit text</button>
              </>}
          <span data-copyid><CopyButton text={item.pubId} label="Copy ID" /></span>
        </span>
      </div>
    </article>
  );
});

function Skeleton() {
  return (
    <div className="pr-grid" data-shape="tall" aria-label="Loading posts">
      {Array.from({ length: 5 }, (_, index) => <span key={index} className="lpb-skel" style={{ aspectRatio: "417 / 876" }} />)}
    </div>
  );
}
