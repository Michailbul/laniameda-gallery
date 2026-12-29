/**
 * Songs for Spark Cards (/cards): reading pasted Spotify links, dealing a fresh
 * song, and the text that goes to the clipboard. No imports, no card text.
 */

export const UNKNOWN_SONG = "Spotify track";
export type SongText = { title: string; artist?: string; note?: string; spotifyUrl: string };

export const isSpotifyId = (id: string) => /^[A-Za-z0-9]{22}$/.test(id);
export const spotifyUri = (id: string) => `spotify:track:${id}`;
export const spotifyUrl = (id: string) => `https://open.spotify.com/track/${id}`;

const TRACK = /(?:open\.spotify\.com\/(?:intl-[a-z]+(?:-[a-z0-9]+)*\/)?(?:embed\/)?track\/|spotify:track:)([A-Za-z0-9]{22})(?![A-Za-z0-9])/gi;
const LINK = /https?:\/\/|spotify\.com\/|spotify\.link\/|^spotify:/i;

/** Every song in a pasted text, once each and in order. Plain words are ignored; `invalid` counts links that are not a song. */
export const parseSpotifyTracks = (text: string): { ids: string[]; invalid: number } => {
  const ids = new Set<string>();
  let invalid = 0;
  for (const piece of text.split(/[\s,;<>"'()]+/)) {
    const found = [...piece.matchAll(TRACK)];
    for (const [, id] of found) ids.add(id);
    if (!found.length && LINK.test(piece)) invalid += 1;
  }
  return { ids: [...ids], invalid };
};

/** A song not played yet this round. When all have played, a new round starts, never with the song that just ended the last one. */
export const drawSong = <T extends { spotifyId: string }>(songs: readonly T[], played: readonly string[]): { song: T; played: string[] } | null => {
  if (!songs.length) return null;
  let round = [...played];
  let left = songs.filter((song) => !round.includes(song.spotifyId));
  if (!left.length) {
    round = round.slice(-1);
    left = songs.length > 1 ? songs.filter((song) => song.spotifyId !== round[0]) : [...songs];
  }
  const song = left[Math.floor(Math.random() * left.length)];
  return { song, played: [...round.filter((id) => id !== song.spotifyId), song.spotifyId] };
};

export const songName = (song: Pick<SongText, "title" | "artist">) => (song.artist ? `${song.title} · ${song.artist}` : song.title);

export const songListText = (songs: readonly SongText[]) =>
  songs.map((song) => `${songName(song)}${song.note ? ` (${song.note})` : ""}\n${song.spotifyUrl}`).join("\n\n");

/** The words, the frame and the song as one block to send to someone. */
export const comboText = (combo: { hook?: string; text: string; imageUrl?: string; song?: SongText | null }) => [
  combo.hook && !combo.text.startsWith(combo.hook) ? `${combo.hook}\n${combo.text}` : combo.text,
  combo.imageUrl && `Image: ${combo.imageUrl}`,
  combo.song && `Song: ${songName(combo.song)}\n${combo.song.spotifyUrl}`,
].filter(Boolean).join("\n\n");
