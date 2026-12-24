"""CASANDRA lettering: draws every letter as exact geometry (cap height 1000 units), rounds every
corner with one radius, spaces the pairs by eye-weight and writes components/review/film-hero/mark.ts.

Needs numpy, shapely and pillow:  python lettering.py [proof.png]
"""
import math, os, sys
import numpy as np
from shapely.geometry import Polygon, MultiPolygon, LineString, box
from shapely.ops import unary_union
from shapely import affinity
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
MARK = os.path.normpath(os.path.join(HERE, '../../../components/review/film-hero/mark.ts'))

H = 1000      # cap height
SV = 192      # vertical stroke
SH = 166      # horizontal stroke
SD = 184      # diagonal stroke (perpendicular)
OS = 14       # overshoot of round shapes
R = 26        # corner radius, the same everywhere
N = 2.7       # superellipse exponent: broad, soft-square rounds
Q = 16        # buffer quality


def superellipse(cx, cy, a, b, n=N, k=720, half=None):
    t = np.linspace(0, 2 * np.pi, k, endpoint=False)
    c, s = np.cos(t), np.sin(t)
    x = cx + a * np.sign(c) * np.abs(c) ** (2 / n)
    y = cy + b * np.sign(s) * np.abs(s) ** (2 / n)
    return Polygon(np.c_[x, y])


def ring(cx, cy, a, b, sv=SV, sh=SH):
    return superellipse(cx, cy, a, b).difference(superellipse(cx, cy, a - sv, b - sh))


def wedge(cx, cy, a0, a1, r=4000):
    """Pie slice from angle a0 to a1 (degrees, counter-clockwise)."""
    ts = np.radians(np.linspace(a0, a1, 64))
    return Polygon([(cx, cy)] + [(cx + r * math.cos(t), cy + r * math.sin(t)) for t in ts])


def soften(g, r=R):
    """Round convex and concave corners with the same radius."""
    return g.buffer(r, quad_segs=Q).buffer(-2 * r, quad_segs=Q).buffer(r, quad_segs=Q)


def band(p0, p1, w):
    """Straight stroke of perpendicular width w along p0->p1, long enough to be clipped."""
    (x0, y0), (x1, y1) = p0, p1
    dx, dy = x1 - x0, y1 - y0; L = math.hypot(dx, dy); nx, ny = -dy / L * w / 2, dx / L * w / 2
    ex, ey = dx / L * 400, dy / L * 400
    return Polygon([(x0 - ex + nx, y0 - ey + ny), (x1 + ex + nx, y1 + ey + ny), (x1 + ex - nx, y1 + ey - ny), (x0 - ex - nx, y0 - ey - ny)])


CAPBOX = box(-2000, 0, 4000, H)

# ---------------------------------------------------------------- letters

def letter_A():
    W, top = 930, 120                       # width, flat apex width
    L = [(0, 0), ((W - top) / 2, H)]; Rr = [(W, 0), ((W + top) / 2, H)]
    outer = Polygon([(0, 0), (W, 0), ((W + top) / 2, H), ((W - top) / 2, H)])
    left = band(*L, SD * 2).intersection(outer)   # we keep the outer edge, the inner edge comes from the offset below
    # inner edges: outer edges moved inward by SD (perpendicular)
    def inner_line(p, q, side):
        (x0, y0), (x1, y1) = p, q; dx, dy = x1 - x0, y1 - y0; L_ = math.hypot(dx, dy)
        nx, ny = -dy / L_ * side, dx / L_ * side
        return (x0 + nx * SD, y0 + ny * SD), (x1 + nx * SD, y1 + ny * SD)
    li = inner_line(*L, -1); ri = inner_line(*Rr, 1)
    # half-planes right of li and left of ri, as big polygons
    def halfplane(p, q, keep_right):
        (x0, y0), (x1, y1) = p, q; dx, dy = x1 - x0, y1 - y0; L_ = math.hypot(dx, dy); ux, uy = dx / L_, dy / L_
        nx, ny = (uy, -ux) if keep_right else (-uy, ux)
        A_ = (x0 - ux * 5000, y0 - uy * 5000); B_ = (x0 + ux * 5000, y0 + uy * 5000)
        return Polygon([A_, B_, (B_[0] + nx * 5000, B_[1] + ny * 5000), (A_[0] + nx * 5000, A_[1] + ny * 5000)])
    counter = halfplane(*li, True).intersection(halfplane(*ri, False)).intersection(box(-99, -99, 2000, 2000))
    bar0, bar1 = 196, 196 + SH * 0.94           # low crossbar
    hole = counter.intersection(box(-99, bar1, 2000, 2000))
    foot = counter.intersection(box(-99, -99, 2000, bar0))
    g = outer.difference(hole).difference(foot)
    return soften(g), W


def letter_C():
    W = 830; a, b = W / 2, H / 2 + OS; cx, cy = a, H / 2
    rg = ring(cx, cy, a, b)
    xs = cx - 40                               # upper arm stops here; the wave tip carries on
    body = soften(rg.difference(wedge(cx, cy, -36, 0))).difference(box(xs, cy, 3000, 3000))
    # medial line of the upper arm at x = xs - 60, for the tip to start inside the arm
    def edge_y(x, aa, bb):
        u = min(abs(x - cx) / aa, 1); return cy + bb * (1 - u ** N) ** (1 / N)
    x0 = xs - 4
    yo, yi = edge_y(x0, a, b), edge_y(x0, a - SV, b - SH)
    tip = dict(x0=x0, y0=(yo + yi) / 2, w0=yo - yi, cx=cx + 0.90 * a, lift=66, r0=212, sweep=240, shrink=0.46, wend=0.22)
    return body, W, tip


def tip_points(t, curl=1.0, n_lead=18, n_sp=96, n_cap=12):
    """The C's wave tip as a polygon. Same formula as tipPath() in hero.js."""
    x0, y0, w0 = t['x0'], t['y0'], t['w0']
    top = y0 + t['lift']; qx, qy = t['cx'], top - t['r0']
    sweep = math.radians(t['sweep']) * curl
    pts = []
    # lead-in: cubic from the arm to the top of the spiral, heading right
    P0 = (x0, y0); P3 = (qx, top); d = (qx - x0) * 0.5
    P1 = (x0 + d, y0); P2 = (qx - d, top)
    for i in range(n_lead):
        u = i / n_lead; m = 1 - u
        pts.append((m**3 * P0[0] + 3*m*m*u * P1[0] + 3*m*u*u * P2[0] + u**3 * P3[0],
                    m**3 * P0[1] + 3*m*m*u * P1[1] + 3*m*u*u * P2[1] + u**3 * P3[1], w0))
    for i in range(n_sp + 1):
        u = i / n_sp; ph = sweep * u; r = t['r0'] * (1 - t['shrink'] * ph / math.radians(t['sweep']))
        s = u * u * (3 - 2 * u); w = w0 * (1 - (1 - t['wend']) * s)
        pts.append((qx + r * math.sin(ph), qy + r * math.cos(ph), w))
    P = np.array(pts)
    # normals from finite differences
    T = np.gradient(P[:, :2], axis=0); T /= np.linalg.norm(T, axis=1)[:, None]
    Nn = np.c_[-T[:, 1], T[:, 0]]
    L = P[:, :2] + Nn * P[:, 2:3] / 2; Rr = P[:, :2] - Nn * P[:, 2:3] / 2
    end = P[-1]; ang = math.atan2(Nn[-1, 1], Nn[-1, 0]); rr = end[2] / 2
    cap = [(end[0] + rr * math.cos(ang - math.pi * k / n_cap), end[1] + rr * math.sin(ang - math.pi * k / n_cap)) for k in range(1, n_cap)]
    return [tuple(p) for p in L] + cap + [tuple(p) for p in Rr[::-1]]


def letter_S():
    W = 770; aL = W / 2; aU = aL * 0.93; cx = W / 2
    sp = H * 0.52                               # spine centre, a little high
    tU, bU0 = H + OS, sp - SH / 2               # upper bowl outer top / bottom
    bL0, tL = -OS, sp + SH / 2
    cyU, bU = (tU + bU0) / 2, (tU - bU0) / 2
    cyL, bL = (tL + bL0) / 2, (tL - bL0) / 2
    up = ring(cx, cyU, aU, bU, sv=SV * 0.97).difference(wedge(cx, cyU, -92, 24))
    lo = ring(cx, cyL, aL, bL).difference(wedge(cx, cyL, 88, 204))
    return soften(unary_union([up, lo])), W


def letter_N():
    W, st = 840, SV * 0.94
    # diagonal: from top-left to bottom-right, perpendicular width SD*1.06
    w = SD * 1.06; ang = math.atan2(H, W - st)  # rough
    dx = w / math.sin(ang)
    diag = Polygon([(0, H), (dx, H), (W, 0), (W - dx, 0)])
    g = unary_union([box(0, 0, st, H), box(W - st, 0, W, H), diag]).intersection(box(0, 0, W, H))
    return soften(g), W


def letter_D():
    W, cxD = 850, 300; a, b = W - cxD, H / 2
    outer = unary_union([box(0, 0, cxD, H), superellipse(cxD, H / 2, a, b).intersection(box(cxD, -99, 3000, 2000))])
    inner = unary_union([box(SV, SH, cxD + 1, H - SH), superellipse(cxD, H / 2, a - SV, b - SH).intersection(box(cxD, -99, 3000, 2000))])
    return soften(outer.difference(inner)), W


def letter_R():
    W, cxR = 830, 290; yb = 404                 # bowl bottom (outer)
    a = 790 - cxR; b = (H - yb) / 2; cy = (H + yb) / 2
    outer = unary_union([box(0, yb, cxR, H), superellipse(cxR, cy, a, b).intersection(box(cxR, -99, 3000, 2000))])
    inner = unary_union([box(SV, yb + SH, cxR + 1, H - SH), superellipse(cxR, cy, a - SV, b - SH).intersection(box(cxR, -99, 3000, 2000))])
    bowl = outer.difference(inner)
    leg = band((cxR + 40, yb + SH * 0.6), (W - SD * 0.55, 0), SD * 1.04).intersection(box(0, 0, W, yb + SH * 0.6))
    g = unary_union([box(0, 0, SV, H), bowl, leg]).intersection(box(0, 0, W + 200, H))
    return soften(g), W

# ---------------------------------------------------------------- spacing

def profile(g, side, ys):
    out = []
    for y in ys:
        seg = g.intersection(LineString([(-3000, y), (4000, y)]))
        if seg.is_empty: out.append(None); continue
        xs = [c[0] for s in getattr(seg, 'geoms', [seg]) for c in s.coords]
        out.append(max(xs) if side == 'r' else min(xs))
    return out


def gap_area(gl, gr, ys, depth=150, cap=520):
    pr = profile(gl, 'r', ys); pl = profile(gr, 'l', ys)
    mr = max(v for v in pr if v is not None); ml = min(v for v in pl if v is not None)
    def f(dx):
        s = 0
        for a_, b_ in zip(pr, pl):
            a_ = mr - depth if a_ is None else max(a_, mr - depth)
            b_ = ml + depth if b_ is None else min(b_, ml + depth)
            s += min(cap, b_ + dx - a_)
        return s / len(ys)
    return f


def solve(f, target):
    lo, hi = -800, 1600
    for _ in range(50):
        m = (lo + hi) / 2
        lo, hi = (m, hi) if f(m) < target else (lo, m)
    return (lo + hi) / 2


def write_ts(m):
    t=m['tip']; keys=['x0','y0','w0','cx','lift','r0','sweep','shrink','wend']
    L=",\n".join(f'  "{l["d"]}"' for l in m['letters'])
    s=f'''// CASANDRA, drawn for the film (not a font): broad upright capitals with one
// soft corner radius, low bars on the A's and a breaking wave on the C.
// 1000 units to the cap height, one outline per letter so each can ride the
// swell by itself; the wave tip is computed, so it can curl.
// Generated from the lettering script; edit the numbers there, not the paths.

export const MARK_VIEWBOX = "{' '.join(map(str,m['viewBox']))}";

export const LETTERS = [
{L},
];

/** The C's wave tip: where it leaves the arm, how it rises and how it winds in. */
export const TIP = {{ {', '.join(f'{k}: {round(t[k],2):g}' for k in keys)} }};

/** Outline of the wave tip; `curl` 1 is the resting shape, 0 a wave that has not broken yet. */
export const tipPath = (curl = 1) => {{
  const {{ x0, y0, w0, cx, lift, r0, shrink, wend }} = TIP;
  const top = y0 + lift;
  const cy = top - r0;
  const full = (TIP.sweep * Math.PI) / 180;
  const sweep = full * Math.max(0.02, curl);
  const line: Array<[number, number, number]> = [];
  const d = (cx - x0) / 2;
  for (let i = 0; i < 14; i += 1) {{
    const u = i / 14;
    const v = 1 - u;
    line.push([v ** 3 * x0 + 3 * v * v * u * (x0 + d) + 3 * v * u * u * (cx - d) + u ** 3 * cx, (v ** 3 + 3 * v * v * u) * y0 + (3 * v * u * u + u ** 3) * top, w0]);
  }}
  for (let i = 0; i <= 44; i += 1) {{
    const u = i / 44;
    const at = sweep * u;
    const r = r0 * (1 - (shrink * at) / full);
    line.push([cx + r * Math.sin(at), cy + r * Math.cos(at), w0 * (1 - (1 - wend) * u * u * (3 - 2 * u))]);
  }}
  const outer: string[] = [];
  const inner: string[] = [];
  const at = (x: number, y: number) => `${{x.toFixed(1)}} ${{(-y).toFixed(1)}}`;
  line.forEach(([x, y, width], i) => {{
    const [ax, ay] = line[Math.max(0, i - 1)]!;
    const [bx, by] = line[Math.min(line.length - 1, i + 1)]!;
    const long = Math.hypot(bx - ax, by - ay) || 1;
    const nx = (-(by - ay) / long) * (width / 2);
    const ny = ((bx - ax) / long) * (width / 2);
    outer.push(at(x + nx, y + ny));
    inner.push(at(x - nx, y - ny));
  }});
  const end = (line[line.length - 1]![2] / 2).toFixed(1);
  // A round end cap, then back along the inside.
  return `M${{outer.join(" ")}}A${{end}} ${{end}} 0 0 1 ${{inner.pop()}}L${{inner.reverse().join(" ")}}Z`;
}};
'''
    open(MARK, 'w', encoding='utf8', newline='\n').write(s)


def main():
    A, wA = letter_A(); C, wC, tip = letter_C(); S, wS = letter_S(); Nn, wN = letter_N(); D, wD = letter_D(); Rr, wR = letter_R()
    tipg = Polygon(tip_points(tip)).buffer(0)
    Cfull = unary_union([C, tipg])
    seq = [('C', Cfull), ('A', A), ('S', S), ('A', A), ('N', Nn), ('D', D), ('R', Rr), ('A', A)]
    ys = np.linspace(8, H - 8, 70)
    MIND = 112; TARGET = 204                                # mean optical gap in units: open, title-like tracking
    xs = [0.0]
    for (l0, g0), (l1, g1) in zip(seq, seq[1:]):
        f = gap_area(g0, g1, ys)
        # dx = position of the right glyph's own origin relative to the left glyph's origin
        dx = solve(f, TARGET)
        while g0.distance(affinity.translate(g1, dx, 0)) < MIND: dx += 2
        xs.append(xs[-1] + dx)
        print(f'{l0}{l1}: {dx:7.1f}   gap at that = {f(dx):.1f}')
    # place
    placed = [affinity.translate(g, x, 0) for (_, g), x in zip(seq, xs)]
    tipw = affinity.translate(tipg, xs[0], 0)
    allg = unary_union(placed)
    minx, miny, maxx, maxy = allg.bounds
    pad = 6
    vb = (math.floor(minx) - pad, math.floor(-maxy) - pad, math.ceil(maxx - minx) + 2 * pad, math.ceil(maxy - miny) + 2 * pad)
    print('viewBox', vb, 'width/cap', (maxx - minx) / H)

    def to_d(g, tol=0.5):
        g = g.simplify(tol, preserve_topology=True)
        polys = g.geoms if isinstance(g, MultiPolygon) else [g]
        out = []
        for p in polys:
            for ring_ in [p.exterior] + list(p.interiors):
                c = list(ring_.coords)[:-1]
                out.append('M' + ' '.join(f'{round(x)} {round(-y)}' for x, y in c) + 'Z')
        return ''.join(out)

    bodies = [affinity.translate(C, xs[0], 0)] + placed[1:]
    names = ['C', 'A', 'S', 'A', 'N', 'D', 'R', 'A']
    paths = [to_d(g) for g in bodies]
    tip_d = to_d(tipw, 0.3)
    mark = dict(viewBox=vb, cap=H, letters=[dict(ch=n, x=round(x, 1), d=d) for n, x, d in zip(names, xs, paths)],
                tip=dict(d=tip_d, **{k: round(v, 2) for k, v in tip.items()}))
    write_ts(mark)

    # proofs
    def proof(width, path, guides):
        s = width / vb[2]; hgt = int(vb[3] * s) + 2 * int(60 * s * 4) if guides else int(vb[3] * s)
        SS = 4; mg = int(width * 0.06)
        im = Image.new('L', ((width + 2 * mg) * SS, (int(vb[3] * s) + 2 * mg) * SS), 255); dr = ImageDraw.Draw(im)
        def X(x): return ((x - vb[0]) * s + mg) * SS
        def Y(y): return ((-y - vb[1]) * s + mg) * SS
        if guides:
            for gy in (0, H, H + OS, -OS, 196, 196 + SH * 0.94):
                dr.line([(0, Y(gy)), (im.width, Y(gy))], fill=215, width=SS)
        for g in bodies + [tipw]:
            polys = g.geoms if isinstance(g, MultiPolygon) else [g]
            for p in polys:
                dr.polygon([(X(x), Y(y)) for x, y in p.exterior.coords], fill=0)
                for it in p.interiors:
                    dr.polygon([(X(x), Y(y)) for x, y in it.coords], fill=255)
        im.resize((im.width // SS, im.height // SS), Image.LANCZOS).save(path)
    if len(sys.argv) > 1: proof(1800, sys.argv[1], True)
    print('paths bytes', sum(len(p) for p in paths) + len(tip_d))


if __name__ == '__main__':
    main()
