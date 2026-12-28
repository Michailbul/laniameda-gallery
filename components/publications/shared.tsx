"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ConvexError } from "convex/values";
import type { FunctionReturnType } from "convex/server";
import { AtSign, Check, Cloud, Copy, Instagram, Linkedin, Lock, Youtube } from "lucide-react";
import type { api } from "@/convex/_generated/api";
import type { SocialFormat, SocialHandoffTarget, SocialPlatform, SocialStatus } from "@/lib/social-publications";

export type ListResult = FunctionReturnType<typeof api.socialPublications.list>;
export type Item = ListResult["items"][number];
export type Detail = FunctionReturnType<typeof api.socialPublications.get>;
export type Frame = Item["assets"][number];
export type LiveFrame = Extract<Frame, { missing: false }>;

export const STATUS_LABEL: Record<SocialStatus, string> = {
  draft: "Draft", review: "Review", approved: "Approved", handoff_muse: "Muse queue",
  scheduled: "Scheduled", published: "Published", archived: "Archived",
};
export const PLATFORM_LABEL: Record<SocialPlatform, string> = {
  instagram: "Instagram", x: "X", linkedin: "LinkedIn", youtube_shorts: "YouTube",
  threads: "Threads", bluesky: "Bluesky", mastodon: "Mastodon",
};
/** The account a post goes out from when it names none. */
export const DEFAULT_ACCOUNT: Record<SocialPlatform, string> = {
  instagram: "mbulbulby", x: "michail_bul", linkedin: "Michael Buloichyk", youtube_shorts: "Your channel",
  threads: "mbulbulby", bluesky: "Your account", mastodon: "Your account",
};
export const PLATFORM_ORDER: SocialPlatform[] = ["instagram", "x", "youtube_shorts", "linkedin", "threads", "bluesky", "mastodon"];
export const FORMAT_LABEL: Record<SocialFormat, string> = {
  carousel: "Carousel", single_image: "Single image", reel: "Reel", trial_reel: "Trial reel",
  short: "Short", thread: "Thread", post: "Post", video: "Video",
};
export const HANDOFF_LABEL: Record<SocialHandoffTarget, string> = {
  muse: "Muse", typefully: "Typefully", youtube: "YouTube", meta_graph: "Meta Graph", manual: "Manual",
};

export const number = (value: number) => value.toLocaleString("en-US");
/** "car-film" and "GOTHIC ROMANCE" read as names. */
export const projectName = (key: string) => {
  const words = key.replace(/[-_]+/g, " ").trim().toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "No project";
};
export const bareAsset = (id: string) => id.replace(/^asset:/i, "");
export const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) && (target as HTMLInputElement).type !== "range");

const DATE_FMT = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const DAY_FMT = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
export const when = (ms?: number) => (ms ? DATE_FMT.format(new Date(ms)) : null);
export const day = (ms?: number) => (ms ? DAY_FMT.format(new Date(ms)) : null);

export const errorText = (error: unknown) => {
  if (error instanceof ConvexError) return typeof error.data === "string" ? error.data : JSON.stringify(error.data);
  if (error instanceof Error) {
    const line = error.message.split("\n").find((part) => part.includes("ConvexError")) ?? error.message.split("\n")[0];
    return line.replace(/^.*ConvexError:\s*/, "").replace(/^\[CONVEX[^\]]*\]\s*/, "").trim() || "Something went wrong.";
  }
  return "Something went wrong.";
};

export function useCopy() {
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

/** One click copies; the button says so. */
export function CopyButton({ text, label, title, className }: { text: string; label: string; title?: string; className?: string }) {
  const { copied, copy } = useCopy();
  return (
    <button type="button" className={className ?? "pr-copy"} data-done={copied ? "" : undefined} title={title ?? text} onClick={() => copy("text", text)}>
      {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}{copied ? "Copied" : label}
    </button>
  );
}

export function PlatformIcon({ platform, size = 16 }: { platform: SocialPlatform; size?: number }) {
  if (platform === "x") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
        <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
      </svg>
    );
  }
  const Icon = platform === "instagram" ? Instagram : platform === "linkedin" ? Linkedin : platform === "youtube_shorts" ? Youtube : platform === "threads" ? AtSign : Cloud;
  return <Icon size={size} aria-hidden />;
}

/** The logo and the name; X's logo already is its name. */
export function PlatformName({ platform, size }: { platform: SocialPlatform; size?: number }) {
  return <><PlatformIcon platform={platform} size={size} /><span className={platform === "x" ? "sr-only" : undefined}>{PLATFORM_LABEL[platform]}</span></>;
}

export function StatusPill({ status }: { status: SocialStatus }) {
  return <span className="lpb-status" data-s={status}><span className="lpb-state" data-s={status} aria-hidden />{STATUS_LABEL[status]}</span>;
}

export function PrivacyBadge({ cleared }: { cleared: boolean }) {
  return cleared
    ? <span className="lpb-lock" data-cleared title="Private world, cleared for release"><Lock size={10} aria-hidden />Cleared</span>
    : <span className="lpb-lock" title="Private world: needs your clearance before release"><Lock size={10} aria-hidden />Private</span>;
}

export function Field({ label, children, count, lint, hint }: {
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

export function Empty({ kicker, title, line, action }: { kicker: string; title: string; line: string; action?: ReactNode }) {
  return (
    <div className="lpb-empty">
      <span className="lpb-kicker">{kicker}</span>
      <h2>{title}</h2>
      <p>{line}</p>
      {action}
    </div>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");
export const toLocalInput = (ms?: number) => {
  if (!ms) return "";
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
export const fromLocalInput = (value: string): number | null => {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
};
