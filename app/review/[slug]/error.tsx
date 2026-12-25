"use client";

import { useEffect, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { reviewFontClass } from "@/components/review/fonts";
import "@/components/review/review.css";

// The database did not answer. Nothing is lost and nobody is signed out: the
// page keeps asking on its own, less often each time, and at once when the
// connection comes back. The count lives outside because every failed try
// mounts this screen anew.
const WAITS = [2500, 6000, 15000, 30000];
let tries = 0;

export default function ReviewError({ reset }: { error: Error; reset: () => void }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const again = () => start(() => { router.refresh(); reset(); });
  useEffect(() => {
    const timer = window.setTimeout(again, WAITS[Math.min(tries++, WAITS.length - 1)]);
    window.addEventListener("online", again);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", again);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per arrival
  }, []);
  return (
    <div className={reviewFontClass}>
      <div className="rv rv-unanswered" data-theme="board">
        <div role="alert">
          <h1>The review did not load</h1>
          <p>The connection is slow right now. Your notes and picks are safe.</p>
          <button type="button" className="rv-btn solid" disabled={busy} onClick={again}>{busy ? "Trying again" : "Try again"}</button>
          <Link className="rv-btn" href="/">Back to the gallery</Link>
        </div>
      </div>
    </div>
  );
}
