#!/usr/bin/env python3
"""Crop full-screen video player screenshots to the bare film frame.

    python3 crop-film-frames.py <in-dir> <out-dir> [--name the-gentlemen]

It finds the picture band between the black letterbox bars (one band for all
screenshots of the same size, read from the whole batch, because a dark frame
hides its own edges) and cuts everything else away: subtitles and the player
bar live in those bars.
When a preview thumbnail (picture-in-picture) overlaps the bottom-right corner
of the picture, the bottom rows it covers are trimmed. Nothing is repainted or
upscaled. Screenshots without black bars above and below (app windows, pages)
are skipped and listed.

Writes <name>-NN.jpg (quality 95) and _check-corners.jpg: the bottom-right
corner of every crop, to look at before uploading. Needs Pillow and numpy.
See references/cinematic-shots.md.
"""
import argparse
import glob
import os
import sys

import numpy as np
from PIL import Image

DARK = 14          # a pixel brighter than this is picture, not bar
MIN_BAND = 0.35    # the picture band is at least this share of the height
MIN_BAR = 0.04     # each black bar is at least this share of the height


def picture_band(gray):
    """(top, bottom) rows of the largest lit band, read from the left 60 % so a
    corner thumbnail cannot stretch it."""
    left = gray[:, : int(gray.shape[1] * 0.6)]
    lit = np.where((left > DARK).mean(axis=1) > 0.25)[0]
    if lit.size == 0:
        return None
    runs = np.split(lit, np.where(np.diff(lit) > 3)[0] + 1)
    run = max(runs, key=len)
    return int(run[0]), int(run[-1]) + 1


def thumbnail_top(gray, bottom):
    """Top row of a preview thumbnail that overlaps the bottom-right corner, or
    None. It shows as lit pixels in the black bar just under the picture."""
    h, w = gray.shape
    x0 = int(w * 0.85)
    under = gray[bottom + 10 : min(h, bottom + int(h * 0.08)), x0:]
    if under.size == 0 or (under > 30).mean() < 0.05:
        return None
    cols = np.where((under > 30).mean(axis=0) > 0.3)[0]
    if cols.size == 0:
        return None
    strip = gray[bottom - int(h * 0.12) : bottom, x0 + cols[0] + 8 : x0 + cols[-1] - 8]
    if strip.size == 0:
        return None
    jump = np.abs(np.diff(strip, axis=0)).mean(axis=1)
    return bottom - int(h * 0.12) + int(np.argmax(jump))


def bars_are_black(gray, top, bottom):
    """True when the rows above and below the band are black apart from small
    overlays (subtitles, a player bar, a thumbnail)."""
    outside = np.concatenate([gray[:top], gray[bottom:]])
    return outside.size > 0 and (outside > 40).mean() < 0.06


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("src")
    parser.add_argument("out")
    parser.add_argument("--name", default="frame")
    args = parser.parse_args()
    os.makedirs(args.out, exist_ok=True)
    files = sorted(
        f for ext in ("png", "jpg", "jpeg", "PNG", "JPG") for f in glob.glob(os.path.join(args.src, f"*.{ext}"))
    )
    # One player gives one picture band for every screenshot of the same size.
    # A dark frame hides its own edges, so the band is read from the whole
    # batch: the widest band any frame of that size shows.
    grays, bands = {}, {}
    for path in files:
        image = Image.open(path).convert("L")
        gray = np.asarray(image).astype(float)
        grays[path] = gray
        band = picture_band(gray)
        h = gray.shape[0]
        if band and band[1] - band[0] >= h * MIN_BAND and band[0] >= h * MIN_BAR and h - band[1] >= h * MIN_BAR:
            top, bottom = bands.get(gray.shape, band)
            bands[gray.shape] = (min(top, band[0]), max(bottom, band[1]))
    corners, skipped = [], []
    for index, path in enumerate(files, 1):
        gray = grays[path]
        band = bands.get(gray.shape)
        if not band or not bars_are_black(gray, *band):
            skipped.append(os.path.basename(path))
            continue
        image = Image.open(path).convert("RGB")
        top, bottom = band[0] + 2, band[1] - 1
        thumb = thumbnail_top(gray, band[1])
        if thumb is not None:
            bottom = thumb - 18
        crop = image.crop((0, top, image.width, bottom))
        target = os.path.join(args.out, f"{args.name}-{index:02d}.jpg")
        crop.save(target, quality=95, subsampling=0)
        corners.append(crop.crop((crop.width - 600, crop.height - 150, crop.width, crop.height)))
        print(f"{os.path.basename(path)} -> {os.path.basename(target)} {crop.width}x{crop.height}" + (" (thumbnail trimmed)" if thumb else ""))
    if corners:
        sheet = Image.new("RGB", (600 * 5, 150 * ((len(corners) + 4) // 5)))
        for i, corner in enumerate(corners):
            sheet.paste(corner, ((i % 5) * 600, (i // 5) * 150))
        sheet.save(os.path.join(args.out, "_check-corners.jpg"), quality=85)
    for name in skipped:
        print(f"skipped (not a letterboxed film frame): {name}", file=sys.stderr)


if __name__ == "__main__":
    main()
