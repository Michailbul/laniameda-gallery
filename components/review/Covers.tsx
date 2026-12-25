"use client";

import type { CSSProperties } from "react";
import { layoutClosed } from "@/components/home/cover-wall";
import { useContentWidth } from "@/components/masonry-grid";
import { mediaUrl, thumbAtLeast, type ReviewItem } from "@/lib/review-client";
import type { WallTile } from "./Chrome";
import { useDrop } from "./Places";

// Living covers. The places as big covers in the closed masonry of
// the worlds page, names on them. Their light spills softly onto the page, like
// a lamp, and is gone before the frames. On hover a cover wakes with one motion
// that belongs to it: water ripples, lights flicker; anything else only leans in.

type Motion = "water" | "lights" | "lean";
const motionOf = (name: string): Motion =>
  /sea|ocean|pirate|crab|mermaid|beach|cave|sandcastle|lake|river|harbou?r|port|wave|swim/i.test(name) ? "water"
    : /night|robbery|lantern|candle|fire|party|festival|city|street|shop|star/i.test(name) ? "lights"
      : "lean";

const srcOf = (mediaBase: string, item: ReviewItem | undefined, min: number) => {
  const thumb = item ? thumbAtLeast(item.thumbs, min) : undefined;
  return thumb ? mediaUrl(mediaBase, thumb.src) : "";
};

/** The water filter the covers share: fine, slow, low ripples. */
function RippleFilter() {
  return (
    <svg className="rv-lc-defs" aria-hidden="true" width="0" height="0">
      <filter id="rv-ripple" x="0" y="0" width="100%" height="100%">
        <feTurbulence type="fractalNoise" baseFrequency="0.004 0.035" numOctaves="2" seed="3">
          <animate attributeName="baseFrequency" dur="7s" values="0.004 0.035;0.005 0.041;0.004 0.035" repeatCount="indefinite" />
        </feTurbulence>
        <feDisplacementMap in="SourceGraphic" scale="4" xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </svg>
  );
}

export function LivingWall({ tiles, mediaBase, onDropFrames }: { tiles: WallTile[]; mediaBase: string; onDropFrames?: (folderId: string) => void }) {
  const drop = useDrop(onDropFrames);
  const [attach, width] = useContentWidth();
  const shown = tiles.filter((tile) => tile.cover);
  const aspects = shown.map((tile) => (tile.cover ? tile.cover.width / Math.max(1, tile.cover.height) : 16 / 9));
  const layout = width ? layoutClosed(aspects, width, 10, width > 1800 ? 300 : 220, 1.35) : null;
  return (
    <div ref={attach} className="rv-lc" style={{ height: layout ? layout.totalHeight : undefined } as CSSProperties} role="list" aria-label="Places">
      <RippleFilter />
      {layout ? shown.map((tile, index) => {
        const box = layout.tiles[index]!;
        const src = srcOf(mediaBase, tile.cover, Math.min(1600, Math.round(box.width * 1.5)));
        const motion = motionOf(tile.name);
        return (
          <button
            key={tile.key}
            type="button"
            role="listitem"
            className="rv-lc-tile"
            data-motion={motion}
            style={{ left: box.left, top: box.top, width: box.width, height: box.height, "--spill": `url("${srcOf(mediaBase, tile.cover, 160)}")` } as CSSProperties}
            onClick={tile.go}
            {...drop(tile.dropId)}
          >
            <span className="spill" aria-hidden="true" />
            <span className="cv">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt="" decoding="async" />
              {motion === "water" ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img className="wake" src={src} alt="" decoding="async" />
              ) : null}
            </span>
            <span className="nm">
              <b>{tile.name}</b>
              {tile.fresh ? <span className="dot" title="New feedback" /> : null}
              <span className="n">{tile.count}</span>
            </span>
          </button>
        );
      }) : null}
    </div>
  );
}
