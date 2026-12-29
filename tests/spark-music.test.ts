import { expect, test } from "bun:test";
import { comboText, drawSong, parseSpotifyTracks, songListText, spotifyUrl } from "../lib/spark-music";

const A = "4cOdK2wGLETKBW3PvgPWqT";
const B = "0000000000000000000abc";
const C = "1111111111111111111xyz";

test("every way Spotify writes a song link is read once, in order", () => {
  const text = `https://open.spotify.com/track/${A}?si=abc123&utm_source=copy-link
    a line about it: http://open.spotify.com/intl-pt-BR/track/${B}, spotify:track:${C}
    open.spotify.com/intl-de/track/${A}`;
  expect(parseSpotifyTracks(text)).toEqual({ ids: [A, B, C], invalid: 0 });
});

test("links that are not songs are counted, plain words are not", () => {
  const text = `My songs\nhttps://open.spotify.com/album/${A}\nspotify:playlist:${A}\nhttps://youtu.be/x\nhttps://open.spotify.com/track/${A}toolong\nhttps://open.spotify.com/track/${B}`;
  expect(parseSpotifyTracks(text)).toEqual({ ids: [B], invalid: 4 });
  expect(parseSpotifyTracks("only words")).toEqual({ ids: [], invalid: 0 });
});

test("a copied song list can be pasted back", () => {
  const list = songListText([{ title: "One", note: "slow", spotifyUrl: spotifyUrl(A) }, { title: "Two", artist: "Her", spotifyUrl: spotifyUrl(B) }]);
  expect(parseSpotifyTracks(list)).toEqual({ ids: [A, B], invalid: 0 });
});

test("no song repeats before all have played, nor across the turn of a round", () => {
  const songs = [A, B, C].map((spotifyId) => ({ spotifyId }));
  let played: string[] = [];
  const heard: string[] = [];
  for (let i = 0; i < 60; i++) {
    const drawn = drawSong(songs, played)!;
    played = drawn.played;
    heard.push(drawn.song.spotifyId);
  }
  for (let i = 1; i < heard.length; i++) expect(heard[i]).not.toBe(heard[i - 1]);
  expect(new Set(heard.slice(0, 3)).size).toBe(3);
  expect(drawSong([], [])).toBeNull();
  expect(drawSong([songs[0]], [A])!.song.spotifyId).toBe(A);
});

test("a combo copies as words, image and song, without the missing parts", () => {
  expect(comboText({ hook: "Hook", text: "Words", imageUrl: "https://g/?asset=1", song: { title: "One", spotifyUrl: spotifyUrl(A) } }))
    .toBe(`Hook\nWords\n\nImage: https://g/?asset=1\n\nSong: One\n${spotifyUrl(A)}`);
  expect(comboText({ hook: "Hook", text: "Hook\nWords", song: null })).toBe("Hook\nWords");
});
