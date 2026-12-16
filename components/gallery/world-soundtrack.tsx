"use client";

import { useId, useRef, useState } from "react";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { Music2, Pause, Upload, X } from "lucide-react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { SOUNDTRACK_HINT, SOUNDTRACK_LIMIT, soundtrackType } from "@/lib/world-soundtrack";

async function checkAudio(file: File) {
  const mime = soundtrackType(file.name);
  if (!mime || !file.size || file.size > SOUNDTRACK_LIMIT) {
    throw new Error(SOUNDTRACK_HINT);
  }
  const src = URL.createObjectURL(file);
  try {
    await new Promise<void>((resolve, reject) => {
      const probe = new Audio();
      probe.preload = "metadata";
      probe.onloadedmetadata = () => resolve();
      probe.onerror = () => reject(new Error("This browser can't play the file. Try an MP3."));
      probe.src = src;
    });
  } finally {
    URL.revokeObjectURL(src);
  }
  return mime;
}

export function WorldSoundtrack({ ownerUserId, folderId, hasPitch }: {
  ownerUserId: string;
  folderId: Id<"folders">;
  hasPitch: boolean;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const { isAuthenticated } = useConvexAuth();
  const args = { ownerUserId, folderId };
  const track = useQuery(api.worldSoundtracks.get, isAuthenticated ? args : "skip");
  const uploadUrl = useMutation(api.files.generateUploadUrl);
  const update = useMutation(api.worldSoundtracks.update);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [playing, setPlaying] = useState(false);
  const [removing, setRemoving] = useState<Id<"_storage"> | null>(null);

  async function save(change: Parameters<typeof update>[0]["change"] | File) {
    const expected = track?.storageId ?? null;
    setError("");
    setRemoving(null);
    setBusy(change instanceof File ? "Uploading…" : "Saving…");
    try {
      if (change instanceof File) {
        const contentType = await checkAudio(change);
        const hash = await crypto.subtle.digest("SHA-256", await change.arrayBuffer());
        const sha256 = btoa(String.fromCharCode(...new Uint8Array(hash)));
        const response = await fetch(await uploadUrl({}), {
          method: "POST", headers: { "Content-Type": contentType }, body: change,
        });
        if (!response.ok) throw new Error("Upload failed. Try again.");
        const { storageId } = await response.json();
        await update({ ...args, expected, change: { type: "upload", storageId, name: change.name, sha256 } });
      } else {
        await update({ ...args, expected, change });
      }
      if (change instanceof File || change.type === "remove") setPlaying(false);
    } catch (reason) {
      setError(reason instanceof ConvexError ? String(reason.data)
        : reason instanceof Error ? reason.message : "Could not save the soundtrack. Try again.");
    } finally {
      setBusy("");
    }
  }

  return (
    <span className="ml-2 inline-flex items-center gap-1">
      <button type="button" className="lm-chip" popoverTarget={id} data-active={playing}
        onClick={() => setRemoving(null)}>
        <Music2 size={13} aria-hidden /> Soundtrack
      </button>
      {playing && (
        <button type="button" className="lm-chip" aria-label="Pause soundtrack" onClick={() => audio.current?.pause()}>
          <Pause size={13} />
        </button>
      )}
      <div id={id} popover="auto" role="dialog" aria-label="World soundtrack"
        className="fixed inset-0 m-auto w-[min(360px,calc(100vw-32px))] border p-5 shadow-xl backdrop:bg-black/40"
        style={{ borderColor: "var(--lm-border-strong)", background: "var(--lm-surface-1)", color: "var(--lm-text-primary)", borderRadius: "var(--lm-radius)" }}>
        <div className="mb-4 flex items-center justify-between">
          <strong className="inline-flex items-center gap-2 text-sm"><Music2 size={16} /> Soundtrack</strong>
          <button type="button" aria-label="Close soundtrack" popoverTarget={id} popoverTargetAction="hide" className="cursor-pointer p-1"><X size={17} /></button>
        </div>
        {track && (
          <>
            <p className="mb-2 truncate text-sm" title={track.name}>{track.name}</p>
            <audio ref={audio} className="mb-4 w-full" controls loop preload="none" src={track.url}
              onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
              onError={() => { setPlaying(false); setError("Can't play this track. Try replacing it with an MP3."); }} />
            {(hasPitch || track.shared) && (
              <label className="mb-4 flex items-center gap-2 text-sm">
                <input type="checkbox" checked={track.shared} disabled={!!busy}
                  onChange={event => void save({ type: "share", shared: event.target.checked })} />
                Share on public pitch page
              </label>
            )}
          </>
        )}
        <input ref={input} type="file" hidden accept=".mp3,.m4a,.wav,.ogg"
          onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void save(file);
          }} />
        <div className="flex items-center justify-between gap-2">
          {track && removing === track.storageId ? (
            <>
              <button type="button" className="lm-btn-brutal" onClick={() => void save({ type: "remove" })}>Confirm removal</button>
              <button type="button" className="lm-btn-ghost" onClick={() => setRemoving(null)}>Cancel</button>
            </>
          ) : (
            <>
              <button type="button" className="lm-btn-brutal" disabled={!!busy || track === undefined} onClick={() => input.current?.click()}>
                <Upload size={14} /> {busy || (track === undefined ? "Loading…" : track ? "Replace" : "Upload soundtrack")}
              </button>
              {track && <button type="button" className="lm-btn-ghost" disabled={!!busy} onClick={() => setRemoving(track.storageId)}>Remove</button>}
            </>
          )}
        </div>
        <p className="mt-3 text-xs" style={{ color: "var(--lm-text-secondary)" }}>{SOUNDTRACK_HINT}. New uploads are private.</p>
        {error && <p role="alert" className="mt-2 text-sm" style={{ color: "var(--lm-coral)" }}>{error}</p>}
      </div>
    </span>
  );
}
