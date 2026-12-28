"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  Bookmark, ChartNoAxesColumn, ChevronLeft, ChevronRight, CirclePlus, Clapperboard, Ellipsis, EllipsisVertical, Equal, Forward, Globe,
  HardDrive, Heart, House, MessageCircle, MessageSquareText, Music2, Repeat2, Search, Send, Share, SquarePlay, ThumbsDown, ThumbsUp,
} from "lucide-react";
import type { SocialPlatform } from "@/lib/social-publications";
import { carouselShape, foldText, postedText, postShape } from "@/lib/social-preview";
import { CopyButton, PlatformIcon, type Item, type LiveFrame } from "./shared";
import { HoverVideo, Player } from "./post-video";

// One post drawn the way its platform shows it. The icons are pictures, never
// buttons. "wall" is the big tile in the list; "open" is the full view, where
// the film plays with sound and the text follows what is being typed.

export type PhoneView = "phone" | "covered" | "clean";
/** The words being edited, laid over the stored ones. */
export type LiveText = Partial<Pick<Item, "title" | "caption" | "accountHandle" | "firstComment" | "hashtags" | "threadItems">>;

type PreviewProps = {
  item: Item; view: PhoneView; open?: boolean; playing?: boolean; eager?: boolean; slide?: number;
  onSlide?: (index: number) => void; onZoom?: (frame: LiveFrame) => void;
};

const DEFAULT_ACCOUNT: Record<SocialPlatform, string> = {
  instagram: "mbulbulby", x: "michail_bul", linkedin: "Michael Buloichyk", youtube_shorts: "Your channel",
  threads: "mbulbulby", bluesky: "Your account", mastodon: "Your account",
};
const account = (item: Item) => (item.accountHandle || DEFAULT_ACCOUNT[item.platform]).replace(/^@/, "");
const live = (item: Item): LiveFrame[] => item.assets.filter((frame): frame is LiveFrame => !frame.missing);
const aspectOf = (frame: LiveFrame | undefined, fallback: number) => (frame?.width && frame?.height ? frame.width / frame.height : fallback);
const letter = (name: string) => name.replace(/[^\p{L}\p{N}]/gu, "").charAt(0).toUpperCase() || "M";

export function PostPreview(props: PreviewProps) {
  const { item } = props;
  if (postShape(item) === "tall") return <PhonePost {...props} />;
  if (item.platform === "instagram") return <InstagramPost {...props} />;
  if (item.platform === "linkedin") return <LinkedInPost {...props} />;
  if (item.platform === "youtube_shorts") return <YouTubePost {...props} />;
  return <TextPost {...props} />;
}

/* ── Media ────────────────────────────────────────────────────────────────── */

function Media({ frame, open, playing, eager, over, onZoom, children }: {
  frame: LiveFrame; open?: boolean; playing?: boolean; eager?: boolean; over?: boolean; onZoom?: (frame: LiveFrame) => void; children?: ReactNode;
}) {
  const alt = frame.caption ?? "";
  if (frame.kind === "video" && frame.url) {
    return open
      ? <Player src={frame.url} poster={frame.thumbUrl} over={over}>{children}</Player>
      : <><HoverVideo src={frame.url} poster={frame.thumbUrl} playing={Boolean(playing)} alt={alt} />{children}</>;
  }
  const still = open ? frame.url ?? frame.thumbUrl : frame.thumbUrl ?? frame.url;
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={still} alt={alt} loading={eager ? "eager" : "lazy"} decoding="async" draggable={false} data-zoom={onZoom ? "" : undefined}
        style={open && frame.thumbUrl ? { backgroundImage: `url("${frame.thumbUrl}")` } : undefined}
        onClick={onZoom ? () => onZoom(frame) : undefined} />
      {children}
    </>
  );
}

/** The media lives only as a file on Michael's Mac, so a web page cannot show it. */
function NotHere({ item, aspect }: { item: Item; aspect?: number }) {
  const files = item.localMediaPaths ?? [];
  return (
    <div className="pr-nothere" style={aspect ? { aspectRatio: aspect } : undefined}>
      {files.length ? <HardDrive size={22} aria-hidden /> : null}
      <b>{files.length ? "Only on your Mac" : "No picture or film yet"}</b>
      {files.length ? (
        <>
          <span>{files.length === 1 ? "This file is not in the gallery, so it cannot show here." : `These ${files.length} files are not in the gallery, so they cannot show here.`}</span>
          <span className="pr-mono">{files[0].split("/").pop()}</span>
          <CopyButton text={files.join("\n")} label="Copy file path" />
        </>
      ) : null}
    </div>
  );
}

function Carousel({ item, open, playing, eager, slide = 0, onSlide, onZoom, shape }: PreviewProps & { shape: number }) {
  const track = useRef<HTMLDivElement>(null);
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(settle.current), []);
  const frames = live(item);
  const count = Math.max(item.assetCount - (item.assets.length - frames.length), frames.length);
  const go = (step: number) => {
    const el = track.current;
    if (!el) return;
    const next = Math.min(count - 1, Math.max(0, slide + step));
    // Slides past the first few arrive after the first press; the track catches up when they land.
    onSlide?.(next);
    el.scrollTo({ left: next * el.clientWidth, behavior: "smooth" });
  };
  return (
    <div className="pr-carousel" data-carousel style={{ aspectRatio: shape }}>
      <div ref={track} className="pr-track" onScroll={(event) => {
        // Read a swipe once it has come to rest, so a run of quick presses keeps its count.
        const el = event.currentTarget;
        clearTimeout(settle.current);
        settle.current = setTimeout(() => onSlide?.(Math.round(el.scrollLeft / Math.max(1, el.clientWidth))), 160);
      }}>
        {frames.map((frame, index) => (
          <div key={frame.id + index} className="pr-slide">
            {/* A film leaves the page when its slide does, so two never play together. */}
            {Math.abs(index - slide) <= 2 || frame.kind !== "video"
              ? <Media frame={frame} open={open && (frame.kind !== "video" || index === slide)} playing={playing && index === slide} eager={eager && index === 0} over onZoom={onZoom} />
              : null}
          </div>
        ))}
        {frames.length < count ? <div className="pr-slide" aria-hidden /> : null}
      </div>
      {count > 1 ? (
        <>
          <span className="pr-count">{slide + 1}/{count}</span>
          <button type="button" className="pr-arrow" data-prev aria-label="Previous slide" disabled={slide === 0} onClick={() => go(-1)}><ChevronLeft size={20} /></button>
          <button type="button" className="pr-arrow" data-next aria-label="Next slide" disabled={slide === count - 1} onClick={() => go(1)}><ChevronRight size={20} /></button>
        </>
      ) : null}
    </div>
  );
}

/* ── Text ─────────────────────────────────────────────────────────────────── */

const TOKEN = /(https?:\/\/[^\s]+|[#@][\p{L}\p{N}_]+)/u;
const linked = (text: string) => text.split(TOKEN).map((part, index) => (index % 2 ? <em key={index}>{part}</em> : part));

/** The text as the timeline cuts it. Pointing at it lays the whole text on top. */
function PostText({ item, text, all = text, more, open, playing, lead }: { item: Item; text: string; all?: string; more: string; open?: boolean; playing?: boolean; lead?: string }) {
  const [full, setFull] = useState(false);
  const fold = foldText(item.platform, text);
  if (!text) return <p className="pr-text pr-none">{lead ? <b>{lead} </b> : null}No text yet</p>;
  const name = lead ? <b>{lead} </b> : null;
  const cut = (Boolean(fold) && !full) || all !== text;
  return (
    <div className="pr-text" data-cut={cut || undefined}>
      {name}
      {linked(full || !fold ? text : `${fold}… `)}
      {fold && !full ? (open ? <button type="button" className="pr-more" onClick={() => setFull(true)}>{more}</button> : <span className="pr-more">{more}</span>) : null}
      {cut && (open || playing) ? <div className="pr-full">{name}{linked(all)}</div> : null}
    </div>
  );
}

function Avatar({ name }: { name: string }) {
  return <span className="pr-avatar" aria-hidden>{letter(name)}</span>;
}

/** Outside Instagram no tool posts the first comment, so it is marked as his to add. */
function FirstComment({ item, name }: { item: Item; name: string }) {
  if (!item.firstComment) return null;
  return (
    <div className="pr-part">
      <Avatar name={name} />
      <p className="pr-text"><span className="pr-by-hand">First comment, added by hand</span>{linked(item.firstComment)}</p>
    </div>
  );
}

/* ── Reel and Short: a phone in the hand ──────────────────────────────────── */

/**
 * The film on an iPhone, inside the app. Drawn in points of a 393 x 852 screen.
 * Measured on a screenshot of one of Michael's reels: the app gives the film
 * everything above its bottom bar (769 points), centred, and fills that space
 * with a 9:16 film, so a tall iPhone trims about 4.5% off each side. A film of
 * another shape is shown whole.
 */
function PhonePost({ item, view, open, playing, eager }: PreviewProps) {
  const [frame] = live(item);
  const name = account(item);
  const text = postedText(item.platform, item.caption ?? "", item.hashtags);
  const aspect = aspectOf(frame, 9 / 16);
  const cover = view === "clean" ? null : <PhoneCover item={item} name={name} text={text} covered={view === "covered"} labels={open} />;
  const media = frame ? <Media frame={frame} open={open} playing={playing} eager={eager}>{cover}</Media> : <><NotHere item={item} />{cover}</>;
  return (
    <div className="pr-phone" data-platform={item.platform} data-open={open || undefined} data-iphone={view === "clean" ? undefined : ""}
      data-fill={(aspect > 0.5 && aspect < 0.6) || undefined}>
      {/* The player brings its own screen, with the controls under it. */}
      {open && frame?.kind === "video" && frame.url ? media : <div className="pr-screen">{media}</div>}
    </div>
  );
}

/** What the iPhone and the app put on and around the film. */
function PhoneCover({ item, name, text, covered, labels }: { item: Item; name: string; text: string; covered: boolean; labels?: boolean }) {
  const shorts = item.platform === "youtube_shorts";
  return (
    <div className="pr-cover" data-covered={covered || undefined} aria-hidden>
      <span className="pr-zone" data-z="top">{covered && labels ? <i>Clock and camera</i> : null}</span>
      <span className="pr-zone" data-z="side">{covered && labels ? <i>Buttons</i> : null}</span>
      <span className="pr-zone" data-z="bottom">{covered && labels ? <i>Name and text</i> : null}</span>
      <span className="pr-clock">9:41</span>
      <span className="pr-island" />
      <span className="pr-battery"><s /><s /><s /><b /></span>
      <span className="pr-back">{shorts ? <><Search /><EllipsisVertical /></> : <ChevronLeft />}</span>
      <span className="pr-rail">
        {shorts ? <><ThumbsUp /><ThumbsDown /><MessageSquareText /><Forward /><Repeat2 /></> : <><Heart /><MessageCircle /><Repeat2 /><Send /><Equal /></>}
        <span className="pr-disc">{shorts ? <Music2 /> : letter(name)}</span>
      </span>
      <span className="pr-lower">
        <span className="pr-who">
          <Avatar name={name} />
          <span className="pr-names"><b>{shorts ? `@${name}` : name}</b>{shorts ? null : <span>Original audio</span>}</span>
          <span className="pr-follow">{shorts ? "Subscribe" : "Follow"}</span>
        </span>
        {/* A Short shows its title; a Reel shows the start of its caption. Pointing at it opens the whole text. */}
        <span className="pr-line">{(shorts ? item.title : text) || "No text yet"}{shorts && text ? <span className="pr-desc">{text}</span> : null}</span>
      </span>
      <span className="pr-bar-app">
        {shorts
          ? <><span><House />Home</span><span data-on><SquarePlay />Shorts</span><span><CirclePlus className="pr-plus" /></span><span><Clapperboard />Subscriptions</span><span><Avatar name={name} />You</span></>
          : <><span><House /></span><span data-on><SquarePlay /></span><span><Send /></span><span><Search /></span><span><Avatar name={name} /></span></>}
      </span>
      <span className="pr-homebar" />
    </div>
  );
}

/* ── Instagram feed ───────────────────────────────────────────────────────── */

function InstagramPost(props: PreviewProps) {
  const { item, open } = props;
  const frames = live(item);
  const name = account(item);
  const shape = carouselShape(aspectOf(frames[0], 0.8));
  const count = item.assetCount;
  return (
    <div className="pr-card pr-ig" style={{ "--a": shape } as CSSProperties}>
      <div className="pr-head"><Avatar name={name} /><b>{name}</b><Ellipsis className="pr-end" /></div>
      {frames.length ? <div className="pr-media"><Carousel {...props} shape={shape} /></div> : <NotHere item={item} aspect={1} />}
      <div className="pr-icons">
        <Heart /><MessageCircle /><Repeat2 /><Send />
        {count > 1 ? <span className="pr-dots">{Array.from({ length: Math.min(count, 10) }, (_, i) => <i key={i} data-on={i === Math.min(props.slide ?? 0, 9) || undefined} />)}</span> : null}
        <Bookmark className="pr-end" />
      </div>
      <PostText item={item} text={postedText("instagram", item.caption ?? "", item.hashtags)} more="more" open={open} playing={props.playing} lead={name} />
      {open && item.firstComment ? <p className="pr-text pr-reply"><b>{name}</b> {linked(item.firstComment)}</p> : null}
    </div>
  );
}

/* ── X, Threads, Bluesky, Mastodon ────────────────────────────────────────── */

function TextPost(props: PreviewProps) {
  const { item, open } = props;
  const name = account(item);
  const frames = live(item);
  const x = item.platform === "x";
  // The posting tool sends a thread's parts and leaves the caption out, so the first part leads.
  const parts = (item.threadItems ?? []).filter((part) => part.trim());
  return (
    <div className="pr-card pr-x" style={{ "--a": frames.length > 1 ? 16 / 9 : aspectOf(frames[0], 16 / 9) } as CSSProperties}>
      <div className="pr-head">
        <Avatar name={name} />
        <span className="pr-names"><b>{x ? "Michael Buloichyk" : name}</b><span>@{name} · now</span></span>
        <span className="pr-end"><PlatformIcon platform={item.platform} size={18} /></span>
      </div>
      <PostText item={item} text={parts[0] ?? item.caption ?? ""} all={open || parts.length < 2 ? undefined : parts.join("\n\n")} more="Show more" open={open} playing={props.playing} />
      <MediaGrid {...props} frames={frames} />
      <div className="pr-icons"><MessageCircle /><Repeat2 /><Heart />{x ? <ChartNoAxesColumn /> : null}<Bookmark /><Share /></div>
      {(open ? parts.slice(1) : []).map((part, index) => (
        <div key={index} className="pr-part"><Avatar name={name} /><p className="pr-text">{linked(part)}</p></div>
      ))}
      {open ? <FirstComment item={item} name={name} /> : null}
    </div>
  );
}

/** One film or picture keeps its shape; two to four pictures share a 16:9 grid, as X lays them out. */
function MediaGrid({ item, frames, open, playing, eager, onZoom }: PreviewProps & { frames: LiveFrame[] }) {
  if (!frames.length) return item.localMediaPaths?.length ? <div className="pr-media"><NotHere item={item} aspect={16 / 9} /></div> : null;
  if (frames.length === 1) {
    const video = frames[0].kind === "video";
    return (
      <div className="pr-media pr-single" data-player={(open && video) || undefined} style={{ "--a": aspectOf(frames[0], 16 / 9) } as CSSProperties}>
        <Media frame={frames[0]} open={open} playing={playing} eager={eager} onZoom={onZoom} />
      </div>
    );
  }
  return (
    <div className="pr-media pr-quad" data-n={Math.min(frames.length, 4)}>
      {frames.slice(0, 4).map((frame, index) => <div key={frame.id + index}><Media frame={frame} open={open} playing={playing && index === 0} eager={eager} over onZoom={onZoom} /></div>)}
    </div>
  );
}

/* ── LinkedIn ─────────────────────────────────────────────────────────────── */

function LinkedInPost(props: PreviewProps) {
  const { item, open } = props;
  const name = account(item);
  const frames = live(item);
  return (
    <div className="pr-card pr-li" style={{ "--a": aspectOf(frames[0], 16 / 9) } as CSSProperties}>
      <div className="pr-head">
        <Avatar name={name} />
        <span className="pr-names"><b>{name}</b><span>Now · <Globe className="pr-globe" /></span></span>
        <Ellipsis className="pr-end" />
      </div>
      <PostText item={item} text={item.caption ?? ""} more="more" open={open} playing={props.playing} />
      {item.format === "carousel" && frames.length > 1
        ? <div className="pr-media"><Carousel {...props} shape={aspectOf(frames[0], 0.8)} /></div>
        : <MediaGrid {...props} frames={frames} />}
      <div className="pr-icons pr-words"><span><ThumbsUp />Like</span><span><MessageCircle />Comment</span><span><Repeat2 />Repost</span><span><Send />Send</span></div>
      {open ? <FirstComment item={item} name={name} /> : null}
    </div>
  );
}

/* ── A wide YouTube video ─────────────────────────────────────────────────── */

function YouTubePost(props: PreviewProps) {
  const { item, open } = props;
  const name = account(item);
  const frames = live(item);
  return (
    <div className="pr-card pr-yt" style={{ "--a": aspectOf(frames[0], 16 / 9) } as CSSProperties}>
      <MediaGrid {...props} frames={frames} />
      <h3>{item.title}</h3>
      <div className="pr-head"><Avatar name={name} /><b>{name}</b><span className="pr-follow">Subscribe</span></div>
      <div className="pr-about"><PostText item={item} text={item.caption ?? ""} more="more" open={open} playing={props.playing} /></div>
      {open ? <FirstComment item={item} name={name} /> : null}
    </div>
  );
}
