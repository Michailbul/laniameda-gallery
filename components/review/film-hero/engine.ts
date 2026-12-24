import { tipPath } from "./mark";

// The film's opening scene. The server sends a finished picture (the still,
// the title, the menu and the button; film-hero.css plays their entrance).
// This brings it to life: a seven-second loop of the roof, the title standing
// in its sky behind the antennas with birds passing in front, a little depth
// that follows the pointer, and the sea that rises when a story is picked.
// Plain WebGL and SVG, no library. Without WebGL or video the picture stays.

/** The still, in its own pixels, and where the loop lies on it. */
export const PLATE = { w: 1920, h: 1884 };
const LOOP = { y: 390, h: 1200, /** rows of the bird-free sky picture */ sky: 420 };
/** One breath: every idle movement repeats with the loop. */
const BREATH = 7;
const VIEW = { x: -6, y: -1086, w: 7706, h: 1106 };

export type HeroAssets = { video: string; still: string; front: string; depth: string; move: string };
export type HeroOptions<Section extends string> = {
  assets: HeroAssets;
  mode: "door" | "enter";
  openAtStart?: boolean;
  /** A menu word or the button was picked (the button keeps the last word). */
  onSection?: (section: Section) => void;
  /** The sea covers the whole screen: put the page underneath now. */
  onEnter?: (section: Section) => void;
  /** The sea has drawn off. */
  onGone?: () => void;
};

const VERTEX = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";
const FRAGMENT = `precision highp float;
uniform vec2 res,ptr;uniform vec3 map;uniform vec4 rect;uniform float dpr,live,occ,ink;
uniform sampler2D plate,loop,still,front,depth,mark,move;
const vec2 S=vec2(${PLATE.w}.,${PLATE.h}.);
void main(){
  vec2 s=vec2(gl_FragCoord.x,res.y-gl_FragCoord.y)/dpr;
  vec2 q=map.xy+s*map.z;
  vec2 o=ptr*24.*(texture2D(depth,q/S).r-.36);
  o=ptr*24.*(texture2D(depth,(q+o)/S).r-.36);
  q+=o;
  vec2 u=q/S,l=vec2(u.x,(q.y-${LOOP.y}.)/${LOOP.h}.);
  float m=smoothstep(0.,.022,l.y)*smoothstep(1.,.978,l.y)*live;
  vec3 c=texture2D(plate,u).rgb,v=texture2D(loop,l).rgb,k=texture2D(still,vec2(l.x,l.y*${(LOOP.h / LOOP.sky).toFixed(5)})).rgb;
  // The film only where something moves; everything else is the sharper still.
  // In the sky band that is whatever differs from the sky without birds.
  float below=smoothstep(.31,.345,l.y),g=distance(v,k);
  vec3 rest=mix(k,c,below);
  c=mix(c,mix(rest,v,mix(smoothstep(.016,.05,g),texture2D(move,l).r,below)),m);
  vec2 t=(s-rect.xy-ptr*2.)/rect.zw;
  if(ink>0.&&t.x>0.&&t.x<1.&&t.y>0.&&t.y<1.){
    float f=texture2D(front,u).r;
    float b=smoothstep(.09,.2,g)*m;
    float a=texture2D(mark,t).a*(1.-max(f,b)*occ)*ink;
    float g=dot(c,vec3(.3,.59,.11));
    c=mix(c,vec3(.034,.17,.216)*(.8+.34*g),a);
  }
  gl_FragColor=vec4(c,1.);
}`;

const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const backOut = (x: number) => 1 + 2.1 * (x - 1) ** 3 + 1.1 * (x - 1) ** 2;
const TAU = Math.PI * 2;

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(src));
    image.src = src;
  });

/** The button's outline: its right end is a small wave, crest above and foot running out below. */
export const buttonPath = (w: number, h: number, phase = 0, swell = 0) => {
  const r = 9;
  const x = w - 13;
  const s = Math.sin(phase) * (1.2 + swell * 2.6);
  const c = Math.cos(phase) * (0.8 + swell * 1.8);
  const n = (value: number) => value.toFixed(2);
  return `M${r} 0H${n(x - 8)}C${n(x + 7 + s)} 0 ${n(x + 13 + s)} ${n(h * 0.17)} ${n(x + 8 + s)} ${n(h * 0.35)}C${n(x + 4)} ${n(h * 0.5)} ${n(x - 6 - c)} ${n(h * 0.55)} ${n(x - 5 - c)} ${n(h * 0.72)}C${n(x - 4 - c)} ${n(h * 0.89)} ${n(x + 5)} ${n(h * 0.975)} ${n(x + 13 - s * 0.4)} ${n(h)}H${r}Q0 ${n(h)} 0 ${n(h - r)}V${r}Q0 0 ${r} 0Z`;
};

/** One layer of the sea: pointed crests rolling along a level, closed below the screen. */
const seaPath = (w: number, h: number, level: number, height: number, length: number, phase: number) => {
  const count = Math.max(10, Math.ceil(w / length) * 10);
  const span = w + length * 2;
  const points: Array<[number, number]> = [];
  // Crests come to a point but never fold over themselves.
  const lean = Math.min(height * 1.9, length * 0.125);
  for (let i = 0; i <= count; i += 1) {
    const x = (i / count) * span - length;
    const at = (x / length) * TAU - phase;
    points.push([x - lean * Math.sin(at), level - height * (Math.cos(at) + 0.22 * Math.cos(at * 0.5 + phase * 1.5))]);
  }
  let d = `M${points[0]![0].toFixed(1)} ${h + 60}L${points[0]![0].toFixed(1)} ${points[0]![1].toFixed(1)}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const [x, y] = points[i]!;
    const [nx, ny] = points[i + 1]!;
    d += `Q${x.toFixed(1)} ${y.toFixed(1)} ${((x + nx) / 2).toFixed(1)} ${((y + ny) / 2).toFixed(1)}`;
  }
  return `${d}V${h + 60}Z`;
};

export function mountFilmHero<Section extends string>(root: HTMLElement, options: HeroOptions<Section>) {
  const need = <T extends Element>(selector: string) => root.querySelector<T>(selector)!;
  // Made here, not by the page: a canvas whose context was given up cannot be used again.
  const canvas = document.createElement("canvas");
  canvas.className = "fh-canvas";
  need(".fh-scene").appendChild(canvas);
  const poster = need<HTMLImageElement>(".fh-poster");
  const title = need<SVGSVGElement>(".fh-mark");
  const letters = Array.from(title.querySelectorAll<SVGPathElement>(".fh-l > path:first-child"));
  const tip = need<SVGPathElement>(".fh-tip");
  const go = need<HTMLButtonElement>(".fh-go");
  const goShape = need<SVGPathElement>(".fh-go-shape path");
  const goSvg = need<SVGSVGElement>(".fh-go-shape");
  const door = need<HTMLElement>(".fh-door");
  const sea = need<SVGSVGElement>(".fh-sea");
  const layers = Array.from(sea.querySelectorAll<SVGPathElement>("path"));
  const words = Array.from(root.querySelectorAll<HTMLButtonElement>(".fh-nav button"));

  const stop = new AbortController();
  const on = <K extends keyof WindowEventMap>(target: EventTarget, type: K, run: (event: WindowEventMap[K]) => void, extra?: AddEventListenerOptions) =>
    target.addEventListener(type, run as EventListener, { signal: stop.signal, ...extra });
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const touch = window.matchMedia("(hover: none)").matches;
  const saveData = Boolean((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData);
  const born = performance.now();
  const clock = () => (performance.now() - born) / 1000;

  // ---------------------------------------------------------- size
  let w = 1;
  let h = 1;
  let dpr = 1;
  let shore = 0.46;
  let goBox = { w: 1, h: 1 };
  let markBox = { x: 0, y: 0, w: 1, h: 1 };
  let map: [number, number, number] = [0, 0, 1];
  let dirty = true;
  const measure = () => {
    w = root.clientWidth;
    h = root.clientHeight;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    const style = getComputedStyle(root);
    const fx = parseFloat(style.getPropertyValue("--fx")) || 0.5;
    const fy = parseFloat(style.getPropertyValue("--fy")) || 0.5;
    shore = parseFloat(style.getPropertyValue("--shore")) || 0.46;
    // The same crop as the picture under the canvas (film-hero.css, --W).
    const zoom = parseFloat(style.getPropertyValue("--z")) || 1;
    const px = 1 / (Math.max(w / PLATE.w, h / PLATE.h) * zoom);
    map = [(PLATE.w - w * px) * fx, (PLATE.h - h * px) * fy, px];
    const base = root.getBoundingClientRect();
    const box = title.getBoundingClientRect();
    // Room around the letters for the swell.
    const pad = box.height * 0.14;
    markBox = { x: box.left - base.left - pad, y: box.top - base.top - pad, w: box.width + pad * 2, h: box.height + pad * 2 };
    goBox = { w: go.offsetWidth, h: go.offsetHeight };
    goSvg.setAttribute("viewBox", `0 0 ${goBox.w} ${goBox.h}`);
    goShape.setAttribute("d", buttonPath(goBox.w, goBox.h));
    sea.setAttribute("viewBox", `0 0 ${w} ${h}`);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    dirty = true;
  };

  // ---------------------------------------------------------- title, drawn by letter
  const outlines = letters.map((path) => new Path2D(path.getAttribute("d") ?? ""));
  const centres = letters.map((path) => { const box = path.getBBox(); return [box.x + box.width / 2, box.y + box.height] as const; });
  const paper = document.createElement("canvas");
  const pen = paper.getContext("2d");
  let curl = 1;
  const drawMark = (time: number, swell: number) => {
    if (!pen) return;
    // Drawn a little finer than an ordinary screen needs, for clean edges while it moves.
    const fine = Math.max(1.5, dpr);
    const pw = Math.max(1, Math.round(markBox.w * fine));
    const ph = Math.max(1, Math.round(markBox.h * fine));
    if (paper.width !== pw || paper.height !== ph) { paper.width = pw; paper.height = ph; }
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.clearRect(0, 0, pw, ph);
    const pad = (markBox.h / 1.28) * 0.14 * fine;
    const unit = (pw - pad * 2) / VIEW.w;
    const wave = new Path2D(tipPath(curl));
    outlines.forEach((outline, i) => {
      const at = (time / BREATH - i * 0.085) * TAU;
      const [cx, cy] = centres[i]!;
      pen.setTransform(unit, 0, 0, unit, pad - VIEW.x * unit, pad - VIEW.y * unit);
      pen.translate(cx, cy + Math.sin(at) * 34 * swell);
      pen.rotate(Math.cos(at) * 0.009 * swell);
      pen.translate(-cx, -cy);
      pen.fill(outline);
      if (i === 0) pen.fill(wave);
    });
  };

  // ---------------------------------------------------------- picture
  const gl = canvas.getContext("webgl", { alpha: false, antialias: false, powerPreference: "low-power" });
  let ready = false;
  let paint: ((time: number) => void) | null = null;
  const video = document.createElement("video");
  let playing = false;
  let newFrame = false;
  let everyFrame = false;
  let shownAt = 0;
  let inkAt = 0;
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };

  const setUp = async () => {
    if (!gl) return;
    const shader = (type: number, source: string) => {
      const built = gl.createShader(type)!;
      gl.shaderSource(built, source);
      gl.compileShader(built);
      return built;
    };
    const program = gl.createProgram()!;
    gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, "p");
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    const uniform = (name: string) => gl.getUniformLocation(program, name);
    const names = ["plate", "loop", "still", "front", "depth", "mark", "move"];
    names.forEach((name, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      for (const [key, value] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]] as const) gl.texParameteri(gl.TEXTURE_2D, key, value);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array(3));
      gl.uniform1i(uniform(name), unit);
    });
    const put = (unit: number, source: TexImageSource, format: number = gl.RGB) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.texImage2D(gl.TEXTURE_2D, 0, format, format, gl.UNSIGNED_BYTE, source);
    };
    const [picture, still, front, depth, moves] = await Promise.all([
      loadImage(poster.currentSrc || poster.src), loadImage(options.assets.still), loadImage(options.assets.front), loadImage(options.assets.depth), loadImage(options.assets.move),
    ]);
    if (stop.signal.aborted) return;
    put(0, picture);
    put(2, still);
    put(3, front, gl.LUMINANCE);
    put(4, depth, gl.LUMINANCE);
    put(6, moves, gl.LUMINANCE);
    const at = Object.fromEntries(["res", "ptr", "map", "rect", "dpr", "live", "occ", "ink"].map((name) => [name, uniform(name)]));
    let loopOn = 0;
    paint = (time) => {
      if (playing && (newFrame || everyFrame) && video.readyState >= 2) { put(1, video); newFrame = false; loopOn ||= time; }
      const ink = inkAt > 0;
      if (ink) {
        const since = time - inkAt;
        drawMark(time, calm ? 0 : ease(clamp(since / 2.5)));
        put(5, paper, gl.ALPHA);
        gl.uniform1f(at.occ!, ease(clamp(since / 0.9)));
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(at.res!, canvas.width, canvas.height);
      gl.uniform2f(at.ptr!, pointer.x, pointer.y);
      gl.uniform3f(at.map!, ...map);
      gl.uniform4f(at.rect!, markBox.x, markBox.y, markBox.w, markBox.h);
      gl.uniform1f(at.dpr!, dpr);
      // The birds fade in; everything else already stands where the film begins.
      gl.uniform1f(at.live!, loopOn ? ease(clamp((time - loopOn) / 0.8)) : 0);
      gl.uniform1f(at.ink!, ink ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    ready = true;
    dirty = true;
  };

  const startVideo = () => {
    if (!gl || calm || saveData) return;
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    video.preload = "auto";
    video.setAttribute("muted", "");
    video.setAttribute("playsinline", "");
    video.src = options.assets.video;
    on(video, "playing", () => { playing = true; dirty = true; });
    const seen = () => { newFrame = true; video.requestVideoFrameCallback?.(seen); };
    if ("requestVideoFrameCallback" in video) video.requestVideoFrameCallback(seen);
    else everyFrame = true;
    void video.play().catch(() => {
      // Autoplay refused (low-power mode): the first touch starts it.
      on(root, "pointerdown", () => void video.play().catch(() => undefined), { once: true });
    });
  };

  // ---------------------------------------------------------- the sea
  // `level` is how much of the screen is under water, 0 to a little over 1.
  type Phase = "calm" | "rise" | "shore" | "ebb" | "flood" | "leave" | "gone";
  let phase: Phase = "calm";
  let level = 0;
  let from = 0;
  let to = 0;
  let began = 0;
  let lasts = 1;
  let section = (words[0]?.dataset.section ?? "") as Section;
  let entered = false;
  const move = (next: Phase, target: number, seconds: number) => {
    phase = next;
    from = level;
    to = target;
    began = clock();
    lasts = calm ? 0.01 : seconds;
    dirty = true;
  };
  const drawSea = (time: number) => {
    const p = clamp((time - began) / lasts);
    level = from + (to - from) * ease(p);
    const surge = phase === "calm" || phase === "gone" || calm ? 0 : Math.sin(Math.PI * p);
    const small = Math.min(1, w / 900);
    const settled = phase === "ebb" ? 1 - p : 1;
    layers.forEach((path, i) => {
      // The back swell runs ahead on the way up and lags on the way down.
      const lead = (2 - i) * (0.012 * settled + surge * 0.075) * (to >= from ? 1 : 1.25);
      const under = level <= 0 ? -0.2 : level + lead * clamp(level * 6);
      const height = (9 + (2 - i) * 3) * (0.6 + 0.4 * small) + surge * (30 - i * 6) * (0.5 + 0.5 * small);
      const length = (400 - i * 70) * (0.55 + 0.45 * small);
      const turns = [1, -1, 2][i]!;
      path.setAttribute("d", seaPath(w, h, h * (1 - under), calm ? 0 : height, length, ((time * turns) / BREATH) * TAU + i * 1.9 + surge * 2.2 * turns));
    });
    if (p < 1) return;
    from = to;
    if (phase === "rise") phase = "shore";
    else if (phase === "ebb") { phase = "calm"; root.removeAttribute("data-open"); }
    else if (phase === "flood" && !entered) {
      entered = true;
      options.onEnter?.(section);
      root.setAttribute("data-entered", "");
      // Two frames and a moment, so the page underneath has painted.
      window.setTimeout(() => { if (!stop.signal.aborted) move("leave", -0.12, 1.15); }, calm ? 60 : 420);
    } else if (phase === "leave") { phase = "gone"; options.onGone?.(); }
  };

  const pick = (next: Section) => {
    section = next;
    words.forEach((word) => { if (word.dataset.section === next) word.setAttribute("aria-current", "true"); else word.removeAttribute("aria-current"); });
    options.onSection?.(next);
  };
  const open = (next: Section = section) => {
    pick(next);
    if (options.mode === "enter") {
      if (phase === "calm") { root.setAttribute("data-open", "enter"); move("flood", 1.14, 1.25); }
      return;
    }
    if (phase === "rise" || phase === "shore") return;
    root.setAttribute("data-open", "door");
    door.inert = false;
    go.setAttribute("aria-expanded", "true");
    move("rise", 1 - shore, 1.2);
    window.setTimeout(() => door.querySelector<HTMLElement>('[role="radio"][aria-checked="true"], [role="radio"], button')?.focus({ preventScroll: true }), calm ? 0 : 1000);
  };
  const close = () => {
    if (phase !== "rise" && phase !== "shore") return;
    door.inert = true;
    root.setAttribute("data-open", "closing");
    go.setAttribute("aria-expanded", "false");
    words.forEach((word) => word.removeAttribute("aria-current"));
    move("ebb", 0, 1);
    go.focus({ preventScroll: true });
  };

  on(go, "click", () => open());
  words.forEach((word) => on(word, "click", () => open(word.dataset.section as Section)));
  on(window, "keydown", (event) => { if (event.key === "Escape") close(); });
  on(need(".fh-close"), "click", close);
  on(need(".fh-scene"), "click", close);

  // ---------------------------------------------------------- pointer
  if (!calm && !touch) {
    on(window, "pointermove", (event) => {
      pointer.tx = clamp((event.clientX / w) * 2 - 1, -1, 1);
      pointer.ty = clamp((event.clientY / h) * 2 - 1, -1, 1);
    }, { passive: true });
    on(document.documentElement, "pointerleave" as "pointermove", () => { pointer.tx = 0; pointer.ty = 0; });
  }
  let hovered = 0;
  let lapping = 0;
  let rolled = 0;
  on(go, "pointerenter", () => { hovered = 1; });
  on(go, "pointerleave", () => { hovered = 0; });
  on(go, "focus", () => { hovered = go.matches(":focus-visible") ? 1 : 0; });
  on(go, "blur", () => { hovered = 0; });

  // ---------------------------------------------------------- frames
  let frame = 0;
  let last = 0;
  // Entrance of the wave on the C: only when this arrives while the title is still washing in.
  const washed = title.getAnimations({ subtree: true }).reduce((most, row) => Math.max(most, Number(row.currentTime ?? 0)), 0) / 1000;
  const curls = !calm && washed < 0.9;
  if (curls) curl = 0.12;
  const TITLE_IN = calm ? 0 : Math.max(0, 2.1 - washed);

  const tick = (now: number) => {
    frame = window.requestAnimationFrame(tick);
    if (phase === "gone") return;
    const moving = phase !== "calm" && phase !== "shore";
    const due = now - last >= (moving ? 12 : 30);
    if (!due) return;
    const step = Math.min(0.1, (now - last) / 1000);
    last = now;
    const time = clock();
    if (curls && curl < 1 && inkAt === 0) {
      curl = 0.12 + 0.88 * backOut(clamp((time + washed - 1) / 0.95));
      if (time + washed >= 1.95) curl = 1;
      tip.setAttribute("d", tipPath(curl));
    } else if (inkAt > 0 && !calm) curl = 1 - 0.05 * (1 - Math.cos((time / BREATH) * TAU)) * clamp((time - inkAt) / 3);
    if (phase !== "calm") drawSea(time);
    if (!calm) {
      lapping += ((hovered ? 1 : 0) - lapping) * Math.min(1, step * 7);
      rolled += lapping * step * 6;
      goShape.setAttribute("d", buttonPath(goBox.w, goBox.h, (time / BREATH) * TAU + rolled, lapping));
      const drift = touch ? 0.55 : 0.12;
      const tx = pointer.tx + Math.sin((time / BREATH) * TAU) * drift;
      const ty = pointer.ty * 0.6 + Math.cos((time / BREATH) * TAU) * drift * 0.5;
      pointer.x += (tx - pointer.x) * Math.min(1, step * 3.2);
      pointer.y += (ty - pointer.y) * Math.min(1, step * 3.2);
    }
    // Under full water there is nothing to see of the scene.
    // With motion off one finished picture is enough, once the letters stand in their place.
    if (!ready || !paint || entered || (calm && !dirty && inkAt > 0 && time - inkAt > 1.2)) return;
    if (inkAt === 0 && time >= TITLE_IN) { inkAt = time; curl = 1; }
    paint(time);
    dirty = false;
    if (!shownAt) { shownAt = time; canvas.setAttribute("data-on", ""); }
    // The drawn title takes over from the page's own only once the canvas has faded in.
    if (inkAt > 0 && time - shownAt > 0.45 && !title.hasAttribute("data-drawn")) title.setAttribute("data-drawn", "");
  };

  measure();
  const resize = new ResizeObserver(measure);
  resize.observe(root);
  on(document, "visibilitychange" as "focus", () => {
    if (document.hidden) { window.cancelAnimationFrame(frame); video.pause(); }
    else { last = 0; frame = window.requestAnimationFrame(tick); if (playing) void video.play().catch(() => undefined); }
  });
  void setUp().catch(() => undefined);
  startVideo();
  frame = window.requestAnimationFrame(tick);
  if (options.openAtStart) window.setTimeout(() => { if (!stop.signal.aborted) open(); }, calm ? 0 : 1500);

  return {
    open,
    close,
    destroy() {
      stop.abort();
      window.cancelAnimationFrame(frame);
      resize.disconnect();
      video.pause();
      video.removeAttribute("src");
      video.load();
      canvas.remove();
      title.removeAttribute("data-drawn");
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
