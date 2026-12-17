"use client";
/* eslint-disable @next/next/no-img-element -- this page is also served on another domain through a rewrite, so it uses plain <img>, never next/image. */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import {
  KIND_LABEL, SECTION_LABEL, SECTION_SINGULAR, mediaUrl, plural, reviewBase,
  type ReviewFolder, type ReviewSection, type ReviewStyle,
} from "@/lib/review-client";
import { Check } from "./icons";

// The art director's organising tools on the review page (Michael, 10 Dec
// 2026), loaded only for the owner: a new location (folder), a new style, and
// adding pictures to a round, from his computer or from the gallery. Plain
// words, the page's own dialog language.

const message = (error: unknown) =>
  error instanceof Error ? error.message.replace(/^[\s\S]*ConvexError: /, "").replace(/\s+at [\s\S]*$/, "") : "That did not work.";

type Toast = (text: string, error?: boolean) => void;
export type Stage = "concept" | "final";

const SECTIONS: ReviewSection[] = ["locations", "characters", "scenes", "fantasies"];

/** A dialog over the page: Escape or a click outside closes it (unless busy). */
function Dialog({ label, wide, busy, onClose, children }: { label: string; wide?: boolean; busy?: boolean; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);
  return (
    <div className="rv-dialog-back" onPointerDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <div className={`rv-pop rv-dialog rv-ad${wide ? " wide" : ""}`} role="dialog" aria-modal="true" aria-label={label} style={{ position: "static" }}>
        {children}
      </div>
    </div>
  );
}

/** Stylistic · References · From its model: the kind a frame is filed under. */
export function KindPick({ value, onChange, auto = true }: { value: Stage | null; onChange: (value: Stage | null) => void; auto?: boolean }) {
  return (
    <div className="rv-size rv-kindpick" role="group" aria-label="Kind of frame">
      <button type="button" aria-pressed={value === "final"} onClick={() => onChange("final")}>{KIND_LABEL.final}</button>
      <button type="button" aria-pressed={value === "concept"} onClick={() => onChange("concept")}>{KIND_LABEL.concept}</button>
      {auto ? (
        <button type="button" aria-pressed={value === null} onClick={() => onChange(null)} title="Seedream is a reference, Midjourney and Niji are stylistic">By model</button>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------ new location

type NewFolderProps = {
  slug: string;
  section: ReviewSection;
  folders: ReviewFolder[];
  onClose: () => void;
  onCreated: (section: ReviewSection, folderSlug: string) => void;
  onToast: Toast;
};

export function NewFolderDialog({ slug, section: initialSection, folders, onClose, onCreated, onToast }: NewFolderProps) {
  const upsert = useMutation(api.review.upsertFolder);
  const [section, setSection] = useState<ReviewSection>(initialSection);
  const [name, setName] = useState("");
  const [area, setArea] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const areas = useMemo(
    () => [...new Set(folders.filter((row) => row.section === section && row.area).map((row) => row.area!))],
    [folders, section],
  );
  const run = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      await upsert({ slug, section, name: name.trim(), ...(area.trim() ? { area: area.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}) });
      onToast(`${SECTION_SINGULAR[section]} “${name.trim()}” is in the list. Drag frames onto it to fill it.`);
      onCreated(section, slugOfName(name));
      onClose();
    } catch (error) {
      onToast(message(error), true);
      setBusy(false);
    }
  };
  return (
    <Dialog label="New folder" busy={busy} onClose={onClose}>
      <h4>New {SECTION_SINGULAR[section].toLowerCase()}</h4>
      <div className="rv-size rv-kindpick" role="group" aria-label="Section">
        {SECTIONS.map((value) => (
          <button key={value} type="button" aria-pressed={value === section} onClick={() => setSection(value)}>{SECTION_LABEL[value]}</button>
        ))}
      </div>
      <form className="rv-form" onSubmit={(event) => { event.preventDefault(); void run(); }}>
        <label>
          Name
          <input className="rv-input" value={name} autoFocus maxLength={80} placeholder={section === "characters" ? "Ana" : "Rooftop at dawn"} onChange={(event) => setName(event.target.value)} />
        </label>
        <label>
          Group
          <input className="rv-input" value={area} list="rv-areas" maxLength={60} placeholder={areas[0] ?? "San Pancho"} onChange={(event) => setArea(event.target.value)} />
          <datalist id="rv-areas">{areas.map((row) => <option key={row} value={row} />)}</datalist>
        </label>
        <label>
          One line for the director
          <input className="rv-input" value={note} maxLength={240} placeholder="Optional" onChange={(event) => setNote(event.target.value)} />
        </label>
        <div className="row">
          <button type="button" className="rv-btn ghost" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="submit" className="rv-btn accent" disabled={busy || !name.trim()}>{busy ? "Adding…" : `Add ${SECTION_SINGULAR[section].toLowerCase()}`}</button>
        </div>
      </form>
    </Dialog>
  );
}

const slugOfName = (value: string) =>
  value.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "folder";

// ------------------------------------------------------------ new style

type NewStyleProps = {
  slug: string;
  onClose: () => void;
  /** Called with the new style, so the page can offer to fill it. */
  onCreated: (styleId: Id<"worldStyles">, label: string) => void;
  onToast: Toast;
};

export function NewStyleDialog({ slug, onClose, onCreated, onToast }: NewStyleProps) {
  const create = useMutation(api.review.createStyle);
  const [name, setName] = useState("");
  const [label, setLabel] = useState("");
  const [line, setLine] = useState("");
  const [notes, setNotes] = useState("");
  const [hidden, setHidden] = useState(true);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      const result = await create({
        slug, name: name.trim(),
        ...(label.trim() ? { label: label.trim() } : {}),
        ...(line.trim() ? { line: line.trim() } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        hidden,
      });
      onToast(result.created ? `Style “${name.trim()}” made. Add frames to it.` : `“${name.trim()}” was a style already; it is in the review now.`);
      onCreated(result.styleId, label.trim() || name.trim());
      onClose();
    } catch (error) {
      onToast(message(error), true);
      setBusy(false);
    }
  };
  return (
    <Dialog label="New style" busy={busy} onClose={onClose}>
      <h4>New style</h4>
      <form className="rv-form" onSubmit={(event) => { event.preventDefault(); void run(); }}>
        <label>
          Name
          <input className="rv-input" value={name} autoFocus maxLength={80} placeholder="Warm night film" onChange={(event) => setName(event.target.value)} />
        </label>
        <label>
          Name the director reads
          <input className="rv-input" value={label} maxLength={80} placeholder={name.trim() || "Same as the name"} onChange={(event) => setLabel(event.target.value)} />
        </label>
        <label>
          The look in one line
          <input className="rv-input" value={line} maxLength={200} placeholder="Sodium light, wet streets, deep greens" onChange={(event) => setLine(event.target.value)} />
        </label>
        <label>
          Recipe notes
          <textarea className="rv-input" rows={3} value={notes} maxLength={2000} placeholder="Moodboards, profiles, prompt words" onChange={(event) => setNotes(event.target.value)} />
        </label>
        <label className="rv-check">
          <input type="checkbox" checked={hidden} onChange={(event) => setHidden(event.target.checked)} />
          <span>
            <b>Only you see it for now</b>
            <i>Producers see the style once you show it when you send a round.</i>
          </span>
        </label>
        <div className="row">
          <button type="button" className="rv-btn ghost" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="submit" className="rv-btn accent" disabled={busy || !name.trim()}>{busy ? "Making…" : "Make style"}</button>
        </div>
      </form>
    </Dialog>
  );
}

// ------------------------------------------------------------ add pictures

type AddProps = {
  slug: string;
  mediaBase: string;
  folders: ReviewFolder[];
  styles: ReviewStyle[];
  folderId?: string;
  styleId?: string;
  stage?: Stage | null;
  /** The label of the round the pictures land in ("v0.6"). */
  roundLabel?: string;
  /** Files dropped on the page, ready to upload. */
  files?: File[];
  onClose: () => void;
  onToast: Toast;
};

type Picked = { file: File; url: string; key: string };

const UPLOAD_CHUNK = 6;

export function AddFramesDialog(props: AddProps) {
  const { slug, mediaBase, folders, styles, roundLabel, onClose, onToast } = props;
  const [tab, setTab] = useState<"upload" | "gallery">("upload");
  const [folderId, setFolderId] = useState(props.folderId ?? folders[0]?.id ?? "");
  const [styleId, setStyleId] = useState(props.styleId ?? "");
  const [stage, setStage] = useState<Stage | null>(props.stage ?? null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");

  // ---- upload
  const [picked, setPicked] = useState<Picked[]>(() => (props.files ?? []).map(toPicked));
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // Previews are freed when the dialog closes (or a picture is left out).
  const pickedRef = useRef(picked);
  useEffect(() => { pickedRef.current = picked; }, [picked]);
  useEffect(() => () => { for (const row of pickedRef.current) URL.revokeObjectURL(row.url); }, []);
  const addFiles = useCallback((list: FileList | File[] | null) => {
    const files = [...(list ?? [])].filter((file) => file.type.startsWith("image/") || file.type.startsWith("video/"));
    if (files.length) setPicked((current) => [...current, ...files.map(toPicked)].slice(0, 50));
  }, []);
  const generateUploadUrl = useMutation(api.review.generateUploadUrl);

  // ---- gallery
  const promote = useMutation(api.review.promote);
  const shelves = useQuery(api.review.galleryShelves, tab === "gallery" ? { slug } : "skip");
  const [shelfId, setShelfId] = useState<string>("");
  const picker = usePaginatedQuery(
    api.review.galleryPicker,
    tab === "gallery" ? { slug, ...(shelfId ? { shelfId: shelfId as Id<"folders"> } : {}) } : "skip",
    { initialNumItems: 40 },
  );
  const [chosen, setChosen] = useState<Set<string>>(() => new Set());
  const more = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = more.current;
    if (!node || picker.status !== "CanLoadMore") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) picker.loadMore(40);
    }, { rootMargin: "400px 0px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [picker]);

  const folder = folders.find((row) => row.id === folderId);
  const where = `${folder?.name ?? "a folder"}${styleId ? ` · ${styles.find((row) => row.id === styleId)?.label ?? ""}` : ""}`;

  const uploadAll = async () => {
    if (!folderId || picked.length === 0) return;
    setBusy(true);
    let added = 0;
    let failed = 0;
    let round = roundLabel;
    try {
      for (let start = 0; start < picked.length; start += UPLOAD_CHUNK) {
        const chunk = picked.slice(start, start + UPLOAD_CHUNK);
        const stored: Array<{ storageId: string; fileName: string }> = [];
        for (const [offset, row] of chunk.entries()) {
          setProgress(`Uploading ${start + offset + 1} of ${picked.length}`);
          const url = await generateUploadUrl({ slug });
          const response = await fetch(url, { method: "POST", headers: { "Content-Type": row.file.type || "application/octet-stream" }, body: row.file });
          if (!response.ok) { failed += 1; continue; }
          const { storageId } = (await response.json()) as { storageId: string };
          stored.push({ storageId, fileName: row.file.name });
        }
        if (!stored.length) continue;
        setProgress(`Saving ${Math.min(start + chunk.length, picked.length)} of ${picked.length} to the gallery`);
        const response = await fetch(`${reviewBase()}/api/upload`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ files: stored, folderId, ...(styleId ? { styleId } : {}), ...(stage ? { stage } : {}) }),
        });
        const data = (await response.json().catch(() => ({}))) as { added?: number; updated?: number; failed?: string[]; error?: string; draftLabel?: string };
        if (!response.ok && !data.added) throw new Error(data.error ?? "The pictures could not be saved.");
        added += (data.added ?? 0) + (data.updated ?? 0);
        failed += data.failed?.length ?? 0;
        round = data.draftLabel ?? round;
        if (data.error) onToast(data.error, true);
      }
      onToast(`${plural(added, "picture")} added to ${where}${round ? ` in ${round}` : ""}${failed ? ` · ${failed} could not be read` : ""}.`, failed > 0 && added === 0);
      if (added) onClose();
    } catch (error) {
      onToast(message(error), true);
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  const addChosen = async () => {
    if (!folderId || chosen.size === 0) return;
    setBusy(true);
    try {
      const result = await promote({
        slug,
        assetIds: [...chosen] as Id<"assets">[],
        folderId: folderId as Id<"reviewFolders">,
        ...(styleId ? { styleId: styleId as Id<"worldStyles"> } : {}),
        ...(stage ? { stage } : {}),
        held: true,
      });
      onToast(`${plural(result.added + result.updated, "frame")} added to ${where} in ${result.draftLabel}.`);
      onClose();
    } catch (error) {
      onToast(message(error), true);
      setBusy(false);
    }
  };

  const toggle = (assetId: string) =>
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(assetId)) next.delete(assetId);
      else next.add(assetId);
      return next;
    });

  return (
    <Dialog label="Add frames" wide busy={busy} onClose={onClose}>
      <div className="rv-ad-head">
        <h4>Add frames</h4>
        <div className="rv-mode" role="group" aria-label="From where">
          <button type="button" aria-pressed={tab === "upload"} onClick={() => setTab("upload")}>From your computer</button>
          <button type="button" aria-pressed={tab === "gallery"} onClick={() => setTab("gallery")}>From the gallery</button>
        </div>
      </div>

      <div className="rv-ad-where">
        <label>
          Folder
          <select className="rv-input" value={folderId} onChange={(event) => setFolderId(event.target.value)}>
            {SECTIONS.filter((section) => folders.some((row) => row.section === section)).map((section) => (
              <optgroup key={section} label={SECTION_LABEL[section]}>
                {folders.filter((row) => row.section === section).map((row) => (
                  <option key={row.id} value={row.id}>{row.area && section !== "locations" ? `${row.area} · ` : ""}{row.name}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <label>
          Style
          <select className="rv-input" value={styleId} onChange={(event) => setStyleId(event.target.value)}>
            <option value="">No style</option>
            {styles.map((row) => <option key={row.id} value={row.id}>{row.label}{row.hidden ? " (only you)" : ""}</option>)}
          </select>
        </label>
        <label>
          Kind
          <KindPick value={stage} onChange={setStage} />
        </label>
      </div>

      {tab === "upload" ? (
        <div
          className="rv-drop"
          data-over={over ? "" : undefined}
          onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); setOver(true); } }}
          onDragLeave={() => setOver(false)}
          onDrop={(event) => { event.preventDefault(); setOver(false); addFiles(event.dataTransfer.files); }}
        >
          {picked.length ? (
            <div className="rv-drop-grid">
              {picked.map((row) => (
                <figure key={row.key}>
                  {row.file.type.startsWith("video/") ? <video src={row.url} muted /> : <img src={row.url} alt={row.file.name} />}
                  <button type="button" aria-label={`Leave out ${row.file.name}`} disabled={busy} onClick={() => { URL.revokeObjectURL(row.url); setPicked((current) => current.filter((other) => other.key !== row.key)); }}>×</button>
                </figure>
              ))}
              <button type="button" className="rv-drop-more" disabled={busy} onClick={() => input.current?.click()}>+ More</button>
            </div>
          ) : (
            <button type="button" className="rv-drop-empty" onClick={() => input.current?.click()}>
              <b>Drop pictures here</b>
              <span>or click to choose · stills and clips · up to 50</span>
            </button>
          )}
          <input ref={input} type="file" accept="image/*,video/*" multiple hidden onChange={(event) => { addFiles(event.target.files); event.target.value = ""; }} />
        </div>
      ) : (
        <div className="rv-pick">
          <div className="rv-pick-shelves" role="group" aria-label="Shelf">
            <button type="button" aria-pressed={shelfId === ""} onClick={() => setShelfId("")}>Newest saves</button>
            {(shelves ?? []).map((row) => (
              <button key={row.id} type="button" aria-pressed={shelfId === row.id} onClick={() => setShelfId(row.id)}>
                {row.name}{row.count !== undefined ? <span>{row.count}</span> : null}
              </button>
            ))}
          </div>
          <div className="rv-pick-grid">
            {picker.results.map((row) => (
              <button
                key={row.assetId}
                type="button"
                className="rv-pick-t"
                aria-pressed={chosen.has(row.assetId)}
                title={row.inDraft ? `${row.code} · already in this round` : row.code}
                onClick={() => toggle(row.assetId)}
              >
                {row.thumb ? <img src={mediaUrl(mediaBase, row.thumb)} alt={row.code} loading="lazy" decoding="async" /> : null}
                <span className="cd">{row.code}</span>
                {row.inDraft ? <span className="in">In round</span> : null}
                {row.stage ? <span className="kd">{KIND_LABEL[row.stage]}</span> : null}
                {chosen.has(row.assetId) ? <span className="ok"><Check size={12} /></span> : null}
              </button>
            ))}
            {picker.status === "LoadingFirstPage" ? <div className="rv-pick-empty">Loading…</div> : null}
            {picker.status === "Exhausted" && picker.results.length === 0 ? <div className="rv-pick-empty">Nothing on this shelf yet</div> : null}
            <div ref={more} style={{ height: 1, gridColumn: "1 / -1" }} />
          </div>
        </div>
      )}

      <div className="row rv-ad-foot">
        <span className="rv-ad-note">
          {progress || (roundLabel ? `Private in ${roundLabel}. Press 1 to promote a frame for producers.` : "Frames start private. Press 1 to promote a frame for producers.")}
        </span>
        <button type="button" className="rv-btn ghost" disabled={busy} onClick={onClose}>Cancel</button>
        {tab === "upload" ? (
          <button type="button" className="rv-btn accent" disabled={busy || !folderId || picked.length === 0} onClick={() => void uploadAll()}>
            {busy ? "Adding…" : picked.length ? `Add ${plural(picked.length, "picture")}` : "Add pictures"}
          </button>
        ) : (
          <button type="button" className="rv-btn accent" disabled={busy || !folderId || chosen.size === 0} onClick={() => void addChosen()}>
            {busy ? "Adding…" : chosen.size ? `Add ${plural(chosen.size, "frame")}` : "Add frames"}
          </button>
        )}
      </div>
    </Dialog>
  );
}

let pickedSeq = 0;
const toPicked = (file: File): Picked => {
  pickedSeq += 1;
  return { file, url: URL.createObjectURL(file), key: `${pickedSeq}-${file.name}` };
};
