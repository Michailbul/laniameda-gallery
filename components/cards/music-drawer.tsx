"use client";

import { useEffect, useRef, useState } from "react";
import { useAction, useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import { errorText } from "@/components/inbox/inbox-ui";
import { songListText, songName } from "@/lib/spark-music";
import type { Song, SparkTrack } from "./spotify-player";
import { classes, type SparkCard } from "./words";

export type SparkCombo = FunctionReturnType<typeof api.sparkMusic.listCombos>[number];
export type DrawerTab = "songs" | "combos";

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;
const openingLine = (card: SparkCard | undefined) => card?.hook ?? card?.text.split("\n").find((line) => line.trim()) ?? "This card is no longer here";

/** Asks once more before it removes. */
function Remove({ onRemove }: { onRemove: () => void }) {
  const [sure, setSure] = useState(false);
  useEffect(() => {
    if (!sure) return;
    const timer = setTimeout(() => setSure(false), 3000);
    return () => clearTimeout(timer);
  }, [sure]);
  return <button type="button" className={classes("sc-act sc-remove", sure && "sc-sure")} onClick={() => (sure ? onRemove() : setSure(true))}>{sure ? "SURE?" : "REMOVE"}</button>;
}

function Cover({ url }: { url?: string }) {
  return <span className="sc-cover" aria-hidden>
    {/* eslint-disable-next-line @next/next/no-img-element -- Spotify's own small cover, shown as is */}
    {url ? <img src={url} alt="" width={52} height={52} loading="lazy" /> : "♪"}
  </span>;
}

function Note({ note, onSave }: { note: string; onSave: (note: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  if (draft === null) return <button type="button" className={classes("sc-vibe-note", !note && "sc-none")} title="Change the note" onClick={() => setDraft(note)}>{note || "Add a note"}</button>;
  return <input autoFocus className="sc-vibe-field" value={draft} maxLength={500} placeholder="What it feels like" aria-label="Note on this song"
    onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
    onBlur={() => { if (draft.trim() !== note) onSave(draft); setDraft(null); }} />;
}

function AddSongs({ ownerUserId, first, say }: { ownerUserId: string; first: boolean; say: (text: string) => void }) {
  const importTracks = useAction(api.sparkMusic.importTracks);
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (first) field.current?.focus({ preventScroll: true }); }, [first]);

  const add = async () => {
    if (busy || !text.trim()) { field.current?.focus(); return; }
    setBusy(true); setResult("");
    try {
      const { added, existing, invalid } = await importTracks({ ownerUserId, text, note: note.trim() || undefined });
      const parts = [
        added && `${plural(added, "song")} added`, existing && `${existing} already here`,
        invalid && `${plural(invalid, "link")} skipped, not a Spotify song`,
      ].filter(Boolean);
      setResult(parts.join(" · ") || "No Spotify song links in that text");
      if (added || existing) { setText(""); setNote(""); }
      if (added) say(`${plural(added, "song")} added`);
    } catch (error) {
      setResult(`Not added: ${errorText(error, "try again")}`);
    } finally { setBusy(false); }
  };

  return <form className="sc-add" onSubmit={(event) => { event.preventDefault(); void add(); }}>
    <textarea ref={field} className="sc-m-field" rows={3} value={text} placeholder="Paste Spotify track links, one per line" aria-label="Spotify track links, one per line"
      autoComplete="off" spellCheck={false} onChange={(event) => setText(event.target.value)}
      onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void add(); } }} />
    <div className="sc-add-row">
      <input className="sc-m-field" value={note} maxLength={500} placeholder="Vibe note, if you like" aria-label="Vibe note for these songs" onChange={(event) => setNote(event.target.value)} />
      <button type="submit" className="sc-big sc-solid" disabled={busy}>{busy ? "ADDING…" : "ADD SONGS"}</button>
    </div>
    <p role="status">{result}</p>
  </form>;
}

/** The slide-over with his songs and his saved combos. */
export function MusicDrawer({ ownerUserId, tab, tracks, combos, byKey, playingId, say, actions }: {
  ownerUserId: string; tab: DrawerTab; tracks: SparkTrack[] | undefined; combos: SparkCombo[] | undefined;
  byKey: ReadonlyMap<string, SparkCard>; playingId?: string; say: (text: string) => void;
  actions: {
    tab: (tab: DrawerTab) => void; play: (song: Song) => void; replay: (combo: SparkCombo) => void;
    copy: (text: string, done: string) => void; copyCombo: (combo: SparkCombo) => void; close: () => void;
  };
}) {
  const sheet = useRef<HTMLDivElement>(null);
  const saveNote = useMutation(api.sparkMusic.updateTrackNote);
  const removeTrack = useMutation(api.sparkMusic.removeTrack);
  const removeCombo = useMutation(api.sparkMusic.removeCombo);
  const refused = (error: unknown) => say(`Not saved: ${errorText(error, "try again")}`);
  // With no songs yet the paste box has already taken the cursor.
  useEffect(() => { if (!sheet.current?.contains(document.activeElement)) sheet.current?.focus({ preventScroll: true }); }, []);

  return <div className="sc-modal sc-side" onMouseDown={(event) => { if (event.target === event.currentTarget) actions.close(); }}>
    <div ref={sheet} className="sc-sheet" role="dialog" aria-modal="true" aria-label="Songs and saved combos" tabIndex={-1}>
      <div className="sc-m-head">
        <button type="button" className={classes("sc-tab", tab === "songs" && "sc-on")} aria-pressed={tab === "songs"} onClick={() => actions.tab("songs")}>Songs</button>
        <button type="button" className={classes("sc-tab", tab === "combos" && "sc-on")} aria-pressed={tab === "combos"} onClick={() => actions.tab("combos")}>Saved Combos</button>
        <span className="sc-sp" />
        {tab === "songs" && !!tracks?.length && <button type="button" className="sc-act sc-teal" onClick={() => actions.copy(songListText(tracks), `${plural(tracks.length, "song")} copied`)}>COPY SONG LIST</button>}
        <button type="button" className="sc-act" onClick={actions.close}>CLOSE<i>ESC</i></button>
      </div>

      {tab === "songs" && <>
        <AddSongs ownerUserId={ownerUserId} first={tracks?.length === 0} say={say} />
        <div className="sc-list">
          {!tracks?.length && <p className="sc-hollow">{tracks ? "No songs yet. Paste one link or twenty." : "Opening your songs…"}</p>}
          {tracks?.map((track) => <div key={track.spotifyId} className="sc-song">
            <Cover url={track.coverUrl} />
            <div className="sc-song-text">
              <b>{songName(track)}</b>
              <Note note={track.note ?? ""} onSave={(note) => { saveNote({ ownerUserId, spotifyId: track.spotifyId, note }).catch(refused); }} />
              <div className="sc-song-acts">
                <button type="button" className={classes("sc-act sc-lit", playingId === track.spotifyId && "sc-playing")} onClick={() => actions.play(track)}>{playingId === track.spotifyId ? "PLAYING" : "PLAY"}</button>
                <a className="sc-act" href={track.spotifyUrl} target="_blank" rel="noopener noreferrer">OPEN IN SPOTIFY ↗</a>
                <Remove onRemove={() => { removeTrack({ ownerUserId, spotifyId: track.spotifyId }).then(() => say("Song removed"), refused); }} />
              </div>
            </div>
          </div>)}
        </div>
      </>}

      {tab === "combos" && <div className="sc-list">
        {!combos?.length && <p className="sc-hollow">{combos ? "No combos yet. In the deck, press S when words, picture and song fit." : "Opening your combos…"}</p>}
        {combos?.map((combo) => <div key={combo.comboId} className="sc-combo">
          <span className="sc-frame">
            {/* eslint-disable-next-line @next/next/no-img-element -- an R2 grid copy; next/image adds nothing here */}
            {combo.photo && <img src={combo.photo.thumbUrl} alt={combo.photo.caption} loading="lazy" />}
          </span>
          <div className="sc-song-text">
            <b className="sc-opening">{openingLine(byKey.get(combo.cardKey))}</b>
            <span className="sc-with">{combo.song ? `♪ ${songName(combo.song)}` : "No song"}</span>
            {combo.note && <span className="sc-with">{combo.note}</span>}
            <div className="sc-song-acts">
              <button type="button" className="sc-act sc-lit" onClick={() => actions.replay(combo)}>REPLAY IN DECK</button>
              <button type="button" className="sc-act" onClick={() => actions.copyCombo(combo)}>COPY TO SHARE</button>
              <Remove onRemove={() => { removeCombo({ ownerUserId, comboId: combo.comboId }).then(() => say("Combo removed"), refused); }} />
            </div>
          </div>
        </div>)}
      </div>}
    </div>
  </div>;
}
