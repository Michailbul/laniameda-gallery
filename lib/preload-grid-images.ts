import { isCardThumbSharp } from "./card-thumbnail";
import { buildGridImageAttrs } from "./grid-image";
import type { GalleryAssetRecord } from "./gallery-entries";

const MAX_PRELOADED_KEYS = 400;
const preloadedKeys = new Set<string>();

type NavigatorWithConnection = Navigator & {
  connection?: { saveData?: boolean };
};

const isSaveDataEnabled = (): boolean => {
  if (typeof navigator === "undefined") return false;
  return Boolean((navigator as NavigatorWithConnection).connection?.saveData);
};

const pickDisplaySrc = (asset: GalleryAssetRecord): string | undefined => {
  const sharp = isCardThumbSharp(asset) ? asset.thumbUrl : undefined;
  return sharp ?? asset.url ?? asset.thumbUrl ?? asset.sourceUrl ?? undefined;
};

/**
 * Warms the browser image cache for the top masonry tiles of an upcoming or
 * freshly shuffled batch, using the exact srcset/sizes attributes ImageCard
 * will mount so the browser reuses the exact 480w/960w WebP rendition.
 *
 * Returns a cancel function when scheduled on idle.
 */
export function schedulePreloadGridAssets(
  assets: ReadonlyArray<GalleryAssetRecord>,
  options: { count?: number; tileWidth?: number } = {},
): () => void {
  if (typeof window === "undefined" || assets.length === 0 || isSaveDataEnabled()) {
    return () => {};
  }

  const limit = options.count ?? 24;
  const tileWidth = options.tileWidth;
  let cancelled = false;

  const run = () => {
    if (cancelled) return;
    let warmed = 0;
    for (const asset of assets) {
      if (warmed >= limit) break;
      const src = pickDisplaySrc(asset);
      if (!src || src === "/placeholder.svg") continue;
      // Videos only preload their poster thumbnail (never the full video file).
      const imageSrc = asset.kind === "video" ? asset.thumbUrl : src;
      if (!imageSrc) continue;

      const attrs = buildGridImageAttrs(
        {
          src: imageSrc,
          variants:
            asset.thumbVariants && asset.thumbVariants.length > 0
              ? asset.thumbVariants.map((variant) => ({
                  url: variant.url,
                  width: variant.width,
                }))
              : undefined,
          thumbSrc: asset.thumbUrl,
          thumbWidth: asset.thumbWidth,
          fullSrc: asset.kind === "video" ? undefined : (asset.url ?? asset.sourceUrl),
          fullWidth: asset.kind === "video" ? undefined : asset.width,
        },
        tileWidth,
        asset.kind,
      );

      const cacheKey = `${attrs.sizes}|${attrs.srcSet ?? attrs.src}`;
      if (preloadedKeys.has(cacheKey)) {
        warmed += 1;
        continue;
      }

      if (preloadedKeys.size >= MAX_PRELOADED_KEYS) {
        const oldest = preloadedKeys.values().next().value;
        if (oldest !== undefined) preloadedKeys.delete(oldest);
      }
      preloadedKeys.add(cacheKey);

      const img = new window.Image();
      img.decoding = "async";
      if ("fetchPriority" in img) {
        (img as HTMLImageElement & { fetchPriority?: string }).fetchPriority = "low";
      }
      img.sizes = attrs.sizes;
      if (attrs.srcSet) img.srcset = attrs.srcSet;
      img.src = attrs.src;
      warmed += 1;
    }
  };

  const idle = (
    window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    }
  ).requestIdleCallback;

  if (idle) {
    const id = idle(run, { timeout: 250 });
    return () => {
      cancelled = true;
      (
        window as Window & { cancelIdleCallback?: (handle: number) => void }
      ).cancelIdleCallback?.(id);
    };
  }

  const timer = window.setTimeout(run, 16);
  return () => {
    cancelled = true;
    window.clearTimeout(timer);
  };
}
