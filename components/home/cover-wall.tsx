"use client";

/* eslint-disable @next/next/no-img-element */
import { useMemo, useState, type CSSProperties, type DragEvent, type MouseEvent, type ReactNode } from "react";
import { FolderClosed } from "lucide-react";
import { useContentWidth } from "@/components/masonry-grid";
import { layoutJustified } from "@/lib/masonry-layout";
import { hasAssetDragPayload, readAssetDragPayload } from "@/lib/asset-drag";
import { CollectionMenu } from "./collection-menu";
import type { HomeCollection, HomeCover, HomeModel } from "./types";

export const piecesLabel = (count: number) => `${count.toLocaleString("en-US")} ${count === 1 ? "piece" : "pieces"}`;

/** "63 folders" for a world, "214 pieces" for a plain collection. */
export const sizeLabel = (collection: Pick<HomeCollection, "count" | "childCount">) =>
  collection.childCount > 0
    ? `${collection.childCount} ${collection.childCount === 1 ? "folder" : "folders"}`
    : piecesLabel(collection.count);

const plainClick = (event: MouseEvent) =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

/** Link props that open a collection in place, and leave ⌘-click to the browser. */
export const openProps = (model: HomeModel, collection: HomeCollection, after?: () => void) => ({
  href: collection.href,
  onClick: (event: MouseEvent) => {
    if (!plainClick(event)) return;
    event.preventDefault();
    model.open(collection.id);
    after?.();
  },
});

/** Makes an element take pieces dragged from the grid. */
export function useDropPieces(model: HomeModel, collectionId: string) {
  const [over, setOver] = useState(false);
  const drop = model.dropPieces;
  const takes = (event: DragEvent) => Boolean(drop) && hasAssetDragPayload(event.dataTransfer);
  return {
    over,
    props: {
      onDragOver: (event: DragEvent) => {
        if (!takes(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        if (!over) setOver(true);
      },
      onDragLeave: (event: DragEvent) => {
        if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) setOver(false);
      },
      onDrop: (event: DragEvent) => {
        if (!takes(event)) return;
        event.preventDefault();
        event.stopPropagation();
        setOver(false);
        const ids = readAssetDragPayload(event.dataTransfer);
        if (ids.length > 0) drop?.(collectionId, ids);
      },
    },
  };
}

/** A collection's picture. A cover that fails to load gives way to the next. */
export function Cover({ covers, className, eager }: { covers: HomeCover[]; className?: string; eager?: boolean }) {
  const [failed, setFailed] = useState(0);
  const cover = covers[failed];
  if (!cover) {
    return (
      <span className={`home-cover-empty ${className ?? ""}`} aria-hidden>
        <FolderClosed strokeWidth={1.5} />
      </span>
    );
  }
  return (
    <img
      className={className}
      src={cover.src}
      alt=""
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      draggable={false}
      onError={() => setFailed((index) => index + 1)}
    />
  );
}

export type CoverWallProps = {
  model: HomeModel;
  items: HomeCollection[];
  /** Height a full row aims for, by the wall's width. */
  rowHeight?: number | ((width: number) => number);
  gap?: number;
  /** Name over the picture's foot, or on its own line under it. */
  caption?: "over" | "under";
  /** Height of the caption line when it stands under the picture. */
  captionHeight?: number;
  /** Rows shown before "Show all". Everything when unset. */
  maxRows?: number;
  /** Replaces the caption's inside; the wall keeps the link, the menu and the drop target. */
  renderCaption?: (collection: HomeCollection, tile: { width: number; height: number }) => ReactNode;
  className?: string;
  label: string;
  /** The first covers load at once: set on the wall at the top of the page. */
  eagerCount?: number;
  /**
   * Every row runs edge to edge, the last one too: a short last row joins the
   * one above it or grows, cropping its pictures a little rather than leaving
   * a hole. Rows may grow up to `maxGrow` times the target height.
   */
  closeRows?: boolean;
  maxGrow?: number;
};

const defaultRowHeight = (width: number) => (width < 560 ? width * 0.62 : Math.min(420, Math.max(220, width * 0.24)));

/**
 * A wall of covers: rows fill the width edge to edge and every picture keeps
 * its own shape, as on the public Worlds page. One wall serves the worlds, the
 * collections and the folders inside a world; only its size changes.
 */
export function CoverWall(props: CoverWallProps) {
  // Nothing to picture: names in a line, still open to a click or a drop.
  if (props.items.length > 0 && props.items.every((item) => item.count === 0 && item.childCount === 0)) {
    return (
      <div role="list" aria-label={props.label} className="home-empties">
        {props.items.map((item) => <EmptyFolder key={item.id} model={props.model} collection={item} />)}
      </div>
    );
  }
  return <PictureWall {...props} />;
}

function EmptyFolder({ model, collection }: { model: HomeModel; collection: HomeCollection }) {
  const drop = useDropPieces(model, collection.id);
  return (
    <div role="listitem" className="home-empty-folder" data-over={drop.over || undefined} {...drop.props}>
      <a {...openProps(model, collection)} draggable={false}><FolderClosed aria-hidden />{collection.name}</a>
      <CollectionMenu model={model} collection={collection} className="home-empty-folder-menu" />
    </div>
  );
}

function PictureWall({
  model, items, rowHeight = defaultRowHeight, gap = 10, caption = "over", captionHeight = 40, maxRows, renderCaption, className, label, eagerCount = 0, closeRows = false, maxGrow = 1.6,
}: CoverWallProps) {
  const [attach, width] = useContentWidth();
  const [expanded, setExpanded] = useState(false);
  const layout = useMemo(() => {
    if (!width) return null;
    const target = typeof rowHeight === "function" ? rowHeight(width) : rowHeight;
    if (closeRows) return layoutClosed(items.map(({ covers }) => (covers[0]?.width ?? 16) / (covers[0]?.height ?? 9)), width, gap, target, maxGrow);
    return layoutJustified(
      items.map(({ covers }) => ({ width: covers[0]?.width ?? 16, height: covers[0]?.height ?? 9 })),
      { containerWidth: width, gap, targetRowHeight: target, maxRowHeight: target * 1.35, portraitRowBoost: 1, tallPortraitRowBoost: 1 },
    );
  }, [closeRows, gap, items, maxGrow, rowHeight, width]);

  const under = caption === "under" ? captionHeight : 0;
  const rows = layout?.rowCount ?? 0;
  const cut = !expanded && maxRows !== undefined && rows > maxRows;
  const shown = layout ? items.map((item, index) => ({ item, tile: layout.tiles[index]! })).filter(({ tile }) => tile && (!cut || tile.row < maxRows!)) : [];
  const last = shown.at(-1)?.tile;
  const height = last ? last.top + last.height + under * (last.row + 1) : undefined;

  return (
    <div className={`home-wall ${className ?? ""}`}>
      <div ref={attach} role="list" aria-label={label} className="home-wall-tiles" style={{ height }}>
        {shown.map(({ item, tile }, index) => (
          <CoverTile
            key={item.id}
            model={model}
            collection={item}
            caption={caption}
            eager={index < eagerCount}
            style={{ top: tile.top + under * tile.row, left: tile.left, width: tile.width, height: tile.height + under, "--tile-w": `${tile.width}px`, "--caption-h": `${under}px` } as CSSProperties}
          >
            {renderCaption?.(item, tile)}
          </CoverTile>
        ))}
      </div>
      {maxRows !== undefined && rows > maxRows ? (
        <button type="button" className="home-wall-more" aria-expanded={expanded} onClick={() => setExpanded((on) => !on)}>
          {expanded ? "Show fewer" : `Show all ${items.length}`}
        </button>
      ) : null}
    </div>
  );
}

export function CoverTile({ model, collection, caption, eager, style, children }: {
  model: HomeModel; collection: HomeCollection; caption: "over" | "under"; eager: boolean; style: CSSProperties; children?: ReactNode;
}) {
  const drop = useDropPieces(model, collection.id);
  return (
    <div role="listitem" className="home-tile" data-caption={caption} data-over={drop.over || undefined} data-hidden={collection.hidden || undefined} style={style} {...drop.props}>
      <a className="home-tile-link" {...openProps(model, collection)} draggable={false}>
        <span className="home-tile-media"><Cover covers={collection.covers} eager={eager} /></span>
        <span className="home-tile-caption">
          {children ?? (
            <>
              <span className="home-tile-name">{collection.name}</span>
              <span className="home-tile-size">{sizeLabel(collection)}</span>
            </>
          )}
        </span>
      </a>
      <CollectionMenu model={model} collection={collection} className="home-tile-menu" />
      {drop.over ? <span className="home-tile-drop" aria-hidden>Add here</span> : null}
    </div>
  );
}

type Tile = { row: number; top: number; left: number; width: number; height: number };

/** Narrower than this and a folder's name no longer reads. */
const MIN_TILE = 116;

/** Tall covers get at least the smallest width; their wider neighbours give up the difference. */
function evenOut(widths: number[], smallest: number) {
  const total = widths.reduce((sum, value) => sum + value, 0);
  const floor = Math.min(smallest, total / widths.length);
  const missing = widths.reduce((sum, value) => sum + Math.max(0, floor - value), 0);
  if (missing <= 0) return widths;
  const spare = widths.reduce((sum, value) => sum + Math.max(0, value - floor), 0);
  return widths.map((value) => (value <= floor ? floor : value - ((value - floor) / spare) * missing));
}

/**
 * Justified rows that always close: the folders are shared out over the number
 * of rows that keeps them nearest the target height, every row runs edge to
 * edge, and a row that would grow too tall crops its pictures up to 1.5 times.
 */
export function layoutClosed(aspectsIn: number[], width: number, gap: number, target: number, maxGrow = 1.6) {
  const aspects = aspectsIn.map((aspect) => Math.min(2.6, Math.max(0.5, Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9)));
  const total = aspects.reduce((sum, aspect) => sum + aspect, 0);
  // How many rows: the count whose height comes nearest the target, leaning bigger.
  const heightFor = (rows: number) => (width - gap * Math.max(0, aspects.length / rows - 1)) / (total / rows);
  let count = 1;
  let best = Infinity;
  for (let rows = 1; rows <= aspects.length; rows += 1) {
    const score = Math.abs(Math.log(heightFor(rows) / target)) - (heightFor(rows) > target ? 0.08 : 0);
    if (score < best) { best = score; count = rows; }
    if (heightFor(rows) > target * 2) break;
  }
  // Balanced rows: each break falls where the running width is nearest its share.
  const rows: number[][] = [];
  let row: number[] = [];
  let running = 0;
  aspects.forEach((aspect, index) => {
    const share = (total * (rows.length + 1)) / count;
    const left = aspects.length - index;
    const rowsLeft = count - rows.length;
    if (row.length > 0 && rowsLeft > 1 && (left <= rowsLeft - 1 || Math.abs(running + aspect - share) > Math.abs(running - share))) {
      rows.push(row);
      row = [];
    }
    row.push(index);
    running += aspect;
  });
  if (row.length > 0) rows.push(row);
  const tiles: Tile[] = [];
  let top = 0;
  rows.forEach((list, rowIndex) => {
    const aspectSum = list.reduce((sum, index) => sum + aspects[index]!, 0);
    const available = width - gap * (list.length - 1);
    const height = Math.round(Math.min(available / aspectSum, target * maxGrow));
    // Taller than allowed: widen the tiles by cropping, at most 1.5 times; past that, leave the rest.
    const stretch = Math.min(1.5, available / (aspectSum * height));
    const widths = evenOut(list.map((index) => aspects[index]! * height * stretch), MIN_TILE);
    let left = 0;
    list.forEach((index, position) => {
      const full = position === list.length - 1 && stretch * aspectSum * height >= available - 1;
      const tileWidth = Math.max(1, full ? width - left : Math.round(widths[position]!));
      tiles[index] = { row: rowIndex, top, left, width: tileWidth, height };
      left += tileWidth + gap;
    });
    top += height + gap;
  });
  return { tiles, rowCount: rows.length, totalHeight: Math.max(0, top - gap) };
}

/** Quiet boxes in a wall's shape while the first covers are on their way. */
export function CoverWallSkeleton({ rows = 2, perRow = 4 }: { rows?: number; perRow?: number }) {
  return (
    <div className="home-wall-skeleton" aria-busy="true" aria-label="Loading worlds" style={{ gridTemplateColumns: `repeat(${perRow}, 1fr)` }}>
      {Array.from({ length: rows * perRow }, (_, index) => <span key={index} />)}
    </div>
  );
}
