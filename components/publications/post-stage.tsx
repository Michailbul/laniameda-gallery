"use client";

import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useConvexAuth, useQuery } from "convex/react";
import { ArrowDown, ArrowUp, ArrowUpRight, X } from "lucide-react";
import { api } from "@/convex/_generated/api";
import { postShape } from "@/lib/social-preview";
import { PostEditor } from "./post-editor";
import { PostPreview, type LiveText, type PhoneView } from "./post-preview";
import { CopyButton, Empty, FORMAT_LABEL, PlatformName, PrivacyBadge, StatusPill, bareAsset, isTyping, projectName, type Item, type LiveFrame } from "./shared";

// One post, full screen: the post as it will look on its platform on the left,
// its words and its release on the right. Up and down walk the list behind it.

const VIEWS: { id: PhoneView; label: string; title: string }[] = [
  { id: "phone", label: "On a phone", title: "With the clock, the camera and the app's buttons on top" },
  { id: "covered", label: "What is covered", title: "Marks the parts of the film the phone and the app hide" },
  { id: "clean", label: "Film only", title: "Nothing on top" },
];

type StageProps = {
  ownerUserId: string; id: string; item: Item | undefined; position: number; total: number;
  view: PhoneView; onView: (view: PhoneView) => void;
  notices: string[]; onDismissNotices: () => void; onMove: (step: number) => void; onClose: () => void;
  onDirty: (dirty: boolean) => void; nudge: number; dropped: boolean; onDrop: (item: Item) => void; onApprove: (item: Item) => void;
};

export default function PostStage(props: StageProps) {
  // The page behind stays where it is.
  useEffect(() => {
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    return () => { root.style.overflow = before; };
  }, []);
  return (
    <div className="pr-stage" role="dialog" aria-modal="true" aria-label="Post">
      <StageBoundary key={props.id} onClose={props.onClose}><StageBody {...props} /></StageBoundary>
    </div>
  );
}

function StageBody({ ownerUserId, id, item, position, total, view, onView, notices, onDismissNotices, onMove, onClose, onDirty, nudge, dropped, onDrop, onApprove }: StageProps) {
  const { isAuthenticated } = useConvexAuth();
  const detail = useQuery(api.socialPublications.get, isAuthenticated ? { ownerUserId, id } : "skip");
  // The list already holds the post, so it opens at once; the full read brings every slide.
  const pub = detail ?? item;
  const root = useRef<HTMLDivElement>(null);
  const [slide, setSlide] = useState(0);
  const [zoom, setZoom] = useState<LiveFrame | null>(null);
  const [text, setText] = useState<LiveText | null>(null);
  const tall = pub ? postShape(pub) === "tall" : false;
  const pubId = pub?.pubId;

  const cycleView = useCallback(() => onView(VIEWS[(VIEWS.findIndex((entry) => entry.id === view) + 1) % VIEWS.length].id), [onView, view]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "Escape") {
        if (document.fullscreenElement) return;
        if (isTyping(event.target)) { (event.target as HTMLElement).blur(); return; }
        if (zoom) setZoom(null); else onClose();
        return;
      }
      if (isTyping(event.target) || !root.current) return;
      const film = root.current.querySelector("video");
      const press = (selector: string) => root.current?.querySelector<HTMLButtonElement>(selector)?.click();
      const inSlides = Boolean(root.current.querySelector("[data-next]"));
      const act: Record<string, () => void> = {
        ArrowUp: () => onMove(-1),
        ArrowDown: () => onMove(1),
        ArrowLeft: () => (inSlides ? press("[data-prev]") : film && (film.currentTime = Math.max(0, film.currentTime - 1))),
        ArrowRight: () => (inSlides ? press("[data-next]") : film && (film.currentTime = Math.min(film.duration || 0, film.currentTime + 1))),
        " ": () => { if (film) { if (film.paused) void film.play().catch(() => undefined); else film.pause(); } },
        m: () => { if (film) film.muted = !film.muted; },
        f: () => press("[data-full]"),
        i: () => press("[data-copyid] button"),
        e: () => root.current?.querySelector<HTMLTextAreaElement>(".pr-main")?.focus(),
        p: () => { if (tall) cycleView(); },
        "1": () => { if (pub && !event.repeat) onApprove(pub); },
        "2": () => { if (pub && !event.repeat) onDrop(pub); },
      };
      act.a = act["1"];
      act.d = act["2"];
      const run = act[event.key.length === 1 ? event.key.toLowerCase() : event.key];
      if (!run) return;
      event.preventDefault();
      run();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cycleView, onApprove, onClose, onDrop, onMove, pub, tall, zoom]);

  const frame = pub?.assets[Math.min(slide, pub.assets.length - 1)];
  const place = pub ? [pub.worldName, pub.styleName].filter(Boolean).map((name) => projectName(name!)).join(", ") || (pub.projectSlug ? projectName(pub.projectSlug) : undefined) : undefined;

  const views = tall ? (
    <span className="pr-seg" role="group" aria-label="What to show over the film">
      {VIEWS.map((entry) => <button key={entry.id} type="button" title={entry.title} data-on={view === entry.id || undefined} aria-pressed={view === entry.id} onClick={() => onView(entry.id)}>{entry.label}</button>)}
    </span>
  ) : null;

  return (
    <div ref={root} className="pr-stage-in">
      <header className="pr-top">
        <span className="pr-top-what">
          {pub ? <><b><PlatformName platform={pub.platform} size={18} /></b><span>{FORMAT_LABEL[pub.format]}</span></> : null}
        </span>
        {views}
        <span className="pr-top-end">
          {pubId ? <span data-copyid><CopyButton text={pubId} label="Copy ID" /></span> : null}
          {total > 0 && position >= 0 ? (
            <span className="pr-step">
              <button type="button" className="lpb-icon" aria-label="Previous post" title="Up" disabled={position === 0} onClick={() => onMove(-1)}><ArrowUp size={16} /></button>
              <span className="pr-mono">{position + 1} / {total}</span>
              <button type="button" className="lpb-icon" aria-label="Next post" title="Down" disabled={position === total - 1} onClick={() => onMove(1)}><ArrowDown size={16} /></button>
            </span>
          ) : null}
          <button type="button" className="lpb-icon" aria-label="Close" title="Esc" onClick={onClose}><X size={18} /></button>
        </span>
      </header>

      <div className="pr-body">
        <div className="pr-show" data-shape={tall ? "tall" : "feed"}>
          {pub ? (
            <>
              <PostPreview item={text ? { ...pub, ...text, title: text.title ?? pub.title } : pub} view={view} open slide={slide} onSlide={setSlide} onZoom={setZoom} />
              {views}
              {frame && !frame.missing ? (
                <p className="pr-under">
                  {pub.assets.length > 1 ? <span>Slide {slide + 1}</span> : null}
                  {frame.width && frame.height ? <span>{shapeName(frame.width / frame.height)}</span> : null}
                  <CopyButton text={frame.id} label={frame.kind === "video" ? "Copy film ID" : "Copy picture ID"} className="pr-quiet" />
                  <a className="pr-quiet" href={`/?asset=${bareAsset(frame.id)}`} target="_blank" rel="noreferrer">Open in gallery<ArrowUpRight size={12} aria-hidden /></a>
                </p>
              ) : null}
            </>
          ) : <span className="lpb-skel" style={{ height: "70vh", aspectRatio: "417 / 876" }} />}
        </div>

        <aside className="pr-side">
          {pub ? (
            <>
              <div className="pr-side-head">
                <StatusPill status={dropped ? "archived" : pub.status} />
                {pub.privateWorldBlocked ? <PrivacyBadge cleared={Boolean(pub.privacyOverride)} /> : null}
                {place ? <span className="pr-place">{place}</span> : null}
              </div>
              {notices.length ? (
                <div className="lpb-notice" role="status">
                  <div className="flex items-start justify-between gap-3">
                    <span className="lpb-kicker">Filed with notes</span>
                    <button type="button" className="lpb-icon !h-6 !w-6" aria-label="Dismiss" onClick={onDismissNotices}><X size={12} /></button>
                  </div>
                  <ul>{notices.map((line) => <li key={line}>{line}</li>)}</ul>
                </div>
              ) : null}
              <PostEditor key={pub._id} ownerUserId={ownerUserId} pub={pub} nudge={nudge} onLive={setText} onDirty={onDirty} dropped={dropped || pub.status === "archived"} onDrop={() => onDrop(pub)} onApprove={() => onApprove(pub)} />
            </>
          ) : <span className="lpb-skel" style={{ height: 240, width: "100%" }} />}
        </aside>
      </div>

      {zoom ? (
        <button type="button" className="pr-zoom" aria-label="Close picture" onClick={() => setZoom(null)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={zoom.url ?? zoom.thumbUrl} alt={zoom.caption ?? ""} />
        </button>
      ) : null}
    </div>
  );
}

const SHAPES: [string, number][] = [["9:16", 9 / 16], ["3:4", 3 / 4], ["4:5", 4 / 5], ["1:1", 1], ["4:3", 4 / 3], ["3:2", 3 / 2], ["16:9", 16 / 9], ["1.85:1", 1.85], ["2:1", 2], ["2.39:1", 2.39]];
const shapeName = (aspect: number) => {
  const [name, value] = SHAPES.reduce((best, entry) => (Math.abs(entry[1] - aspect) < Math.abs(best[1] - aspect) ? entry : best));
  return Math.abs(value - aspect) / value < 0.02 ? name : `${aspect.toFixed(2)}:1`;
};

class StageBoundary extends Component<{ children: ReactNode; onClose: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="pr-stage-in">
        <header className="pr-top"><span className="pr-top-end"><button type="button" className="lpb-icon" aria-label="Close" onClick={this.props.onClose}><X size={18} /></button></span></header>
        <Empty kicker="Not found" title="This post is gone" line="It was deleted, or the link points at another account." />
      </div>
    );
  }
}
