export const SOUNDTRACK_LIMIT = 50 * 1024 * 1024;
const SOUNDTRACK_TYPES = new Map(Object.entries({
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  ogg: "audio/ogg",
}));

export function soundtrackType(name: string) {
  const match = /\.([a-z0-9]+)$/i.exec(name.trim());
  return match && SOUNDTRACK_TYPES.get(match[1].toLowerCase());
}

export const SOUNDTRACK_HINT = "MP3, M4A, WAV or OGG up to 50 MB";
