import type { FunctionReturnType } from "convex/server";
import type { api } from "@/convex/_generated/api";

type PoolPhoto = FunctionReturnType<typeof api.sparkCards.listBackdropPool>[number];
/** From the pool, or from a saved combo. */
export type Photo = Omit<PoolPhoto, "weight"> & { weight: number };

const FADE_MS = 750;
export const RECENT_PHOTOS = 16;
const TWIN_CAPTION = 36;
const DEFAULT_LIGHT = 170;
const SHARP_WAIT_MS = 700;

type Plate = { el: HTMLElement; photo: Photo | null; ratio: number; zoom: number; fill: number; sharp: boolean };
type Loaded = { photo: Photo; ratio: number; light: number; zoom: number };

/** The page's own image route: a right-sized WebP instead of a many-megabyte original, readable by a canvas. */
const optimized = (url: string, width: number) => `/_next/image?url=${encodeURIComponent(url)}&w=${width}&q=75`;

const load = async (src: string) => {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
};

/**
 * A photo sharp enough for a full screen. The image route gives up on a very
 * large original after a few seconds, so it gets a second try; then the
 * original itself. The small copy stays on screen meanwhile.
 */
const loadSharp = async (photo: Photo) => {
  const width = Math.min(window.innerWidth * window.devicePixelRatio, photo.width) > 1920 ? 2048 : 1920;
  const src = optimized(photo.url, width);
  for (let attempt = 0; attempt < 2; attempt++) {
    try { await load(src); return src; } catch { /* once more, then the original */ }
  }
  await load(photo.url);
  return photo.url;
};

/**
 * How bright the photo's highlights are (0-255) and how far to zoom past black
 * bars baked into it, read from a thumb-nail sized copy. A sunlit frame is then
 * graded down to the same night as a dark one, so the words read on both.
 */
const measure = async (photo: Photo): Promise<{ light: number; zoom: number }> => {
  try {
    const img = await load(optimized(photo.thumbUrl, 64));
    const [w, h] = [64, 36];
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const pen = canvas.getContext("2d", { willReadFrequently: true })!;
    pen.drawImage(img, 0, 0, w, h);
    const { data } = pen.getImageData(0, 0, w, h);
    const lum = Array.from({ length: w * h }, (_, i) => data[i * 4] * 0.2126 + data[i * 4 + 1] * 0.7152 + data[i * 4 + 2] * 0.0722);
    const light = Math.max(40, [...lum].sort((a, b) => a - b)[Math.floor(lum.length * 0.93)]);
    const darkRow = (y: number) => Math.max(...lum.slice(y * w, (y + 1) * w)) < 26;
    let top = 0, bottom = 0;
    while (top < h / 4 && darkRow(top)) top++;
    while (bottom < h / 4 && darkRow(h - 1 - bottom)) bottom++;
    const bar = Math.min(top, bottom) >= 2 ? Math.max(top, bottom) : 0;
    return { light, zoom: bar ? h / (h - 2 * bar) + 0.02 : 1 };
  } catch {
    return { light: DEFAULT_LIGHT, zoom: 1 };
  }
};

const settle = (ms: number) => new Promise<null>((done) => setTimeout(done, ms, null));
const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export type Backdrop = ReturnType<typeof createBackdrop>;

/**
 * The gallery photo behind the cards: two plates that dissolve into each
 * other. The next photo is always chosen, loaded and graded ahead, so a press
 * on B answers at once. The blurred wall uses the small copy; the full-size
 * one loads only when the photo is shown sharp (vivid, deck, peek).
 */
export function createBackdrop(a: HTMLElement, b: HTMLElement, options: {
  photos: Photo[]; recent: string[]; onShow: (photo: Photo, recent: string[]) => void;
}) {
  const plates: Plate[] = [a, b].map((el) => ({ el, photo: null, ratio: 1.5, zoom: 1, fill: 1, sharp: false }));
  let photos = options.photos;
  let recent = options.recent.slice(-RECENT_PHOTOS);
  let front = 0;
  let fading = false;
  let wanted = false;
  let sharp = false;
  let whole = false;
  let stopped = false;
  let ready: Promise<Loaded | null> | null = null;
  /** One exact photo to show before drawing goes on. */
  let asked: Photo | null = null;

  /** Weighted draw. Skips the last 16 shown, and near-twins of the last few (several stills share one scene). */
  const draw = () => {
    const scene = (photo: Photo) => photo.caption.slice(0, TWIN_CAPTION);
    const twins = new Set(recent.slice(-5).flatMap((id) => photos.filter((photo) => photo.assetId === id && photo.caption).map(scene)));
    let pool = photos.filter((photo) => !recent.includes(photo.assetId) && !twins.has(scene(photo)));
    if (!pool.length) pool = photos.filter((photo) => photo !== plates[front].photo);
    let at = Math.random() * pool.reduce((sum, photo) => sum + photo.weight, 0);
    return pool.find((photo) => (at -= photo.weight) < 0) ?? pool[pool.length - 1] ?? null;
  };

  const lineUp = (): Promise<Loaded | null> => {
    const photo = asked ?? draw();
    ready = !photo ? Promise.resolve(null) : (async () => {
      try {
        const [img, grade] = await Promise.all([load(photo.thumbUrl), Promise.race([measure(photo), settle(1500)])]);
        if (sharp) void loadSharp(photo).catch(() => {});
        return { photo, ratio: img.naturalWidth / img.naturalHeight, light: grade?.light ?? DEFAULT_LIGHT, zoom: grade?.zoom ?? 1 };
      } catch {
        // Gone from storage: drop it and take another.
        photos = photos.filter((other) => other !== photo);
        if (asked === photo) asked = null;
        return stopped ? null : lineUp();
      }
    })();
    return ready;
  };

  const frame = (plate: Plate, all: boolean) => {
    const view = window.innerWidth / window.innerHeight;
    plate.fill = Math.max(view / plate.ratio, plate.ratio / view) * plate.zoom;
    plate.el.style.backgroundSize = all && plate.fill > 1.06 ? "contain" : "cover";
    plate.el.style.transform = all ? "none" : `scale(${(plate.zoom * 1.035).toFixed(3)})`;
  };

  /** Puts the full-size copy over the small one, same picture, no dip. */
  const sharpen = (plate: Plate) => {
    const photo = plate.photo;
    if (!photo || plate.sharp) return;
    void loadSharp(photo).then((src) => {
      if (stopped || plate.photo !== photo) return;
      plate.sharp = true;
      plate.el.style.backgroundImage = `url("${src}"), url("${photo.thumbUrl}")`;
    }).catch(() => { /* the small copy stays */ });
  };

  /** The new still fades in over the old one, which stays solid underneath, so the picture never dips to black. */
  const next = async () => {
    if (!photos.length || stopped) return;
    if (fading) { wanted = true; return; }
    fading = true;
    const loaded = await (ready ?? lineUp());
    if (!loaded || stopped) { fading = false; return; }
    const source = sharp ? await Promise.race([loadSharp(loaded.photo).catch(() => null), settle(SHARP_WAIT_MS)]) : null;
    if (stopped) return;
    if (asked === loaded.photo) asked = null;
    const old = plates[front];
    const plate = plates[1 - front];
    const grade = (name: string, target: number) => plate.el.style.setProperty(name, Math.min(1.3, target / loaded.light).toFixed(2));
    grade("--soft", 140); grade("--vivid", 150); grade("--film", 185);
    plate.photo = loaded.photo; plate.ratio = loaded.ratio; plate.zoom = loaded.zoom; plate.sharp = source !== null;
    for (const animation of plate.el.getAnimations()) animation.cancel();
    frame(plate, whole);
    plate.el.style.backgroundImage = source ? `url("${source}"), url("${loaded.photo.thumbUrl}")` : `url("${loaded.photo.thumbUrl}")`;
    plate.el.style.zIndex = "1"; old.el.style.zIndex = "0";
    const duration = calm() ? 1 : FADE_MS;
    const timing = { duration, easing: "cubic-bezier(.4,0,.3,1)" };
    plate.el.style.opacity = "1";
    plate.el.animate([{ opacity: 0 }, { opacity: 1 }], timing);
    // A whole frame with bars at its sides lets the old photo show through them, so there both plates cross over.
    if (whole && old.photo) old.el.animate([{ opacity: 1 }, { opacity: 0 }], timing);
    front = 1 - front;
    recent = [...recent, loaded.photo.assetId].slice(-RECENT_PHOTOS);
    options.onShow(loaded.photo, recent);
    if (sharp) sharpen(plate);
    void lineUp();
    setTimeout(() => {
      old.el.style.opacity = "0";
      fading = false;
      if (wanted) { wanted = false; void next(); }
    }, duration + 20);
  };

  return {
    next,
    /** Brings back one exact photo, from the pool or not. */
    show(photo: Photo) {
      if (!fading && plates[front].photo?.assetId === photo.assetId) return;
      asked = photo;
      void lineUp();
      void next();
    },
    showing: () => plates[front].photo,
    /** Vivid, deck and peek show the photo without blur. */
    setSharp(on: boolean) {
      sharp = on;
      if (on) sharpen(plates[front]);
    },
    /** Peek: the frame pulls back until all of it is in view. */
    setWhole(on: boolean) {
      if (whole === on) return;
      whole = on;
      const plate = plates[front];
      if (!plate.photo) return;
      for (const animation of plate.el.getAnimations()) if (animation.id === "pull") animation.cancel();
      frame(plate, true);
      const full = `scale(${(plate.el.style.backgroundSize === "contain" ? plate.fill : 1) * 1.035})`;
      const keys = on ? [{ transform: full }, { transform: "none" }] : [{ transform: "none" }, { transform: full }];
      const pull = plate.el.animate(keys, { duration: calm() ? 1 : 450, easing: "cubic-bezier(.3,0,.2,1)", id: "pull" });
      if (!on) pull.onfinish = () => { if (!whole) frame(plate, false); };
    },
    resize() { if (plates[front].photo) frame(plates[front], whole); },
    stop() { stopped = true; },
  };
}
