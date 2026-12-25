// Rerun random: a small bar under each job on Midjourney's Create feed, below
// the job's settings chips (chaos, ar, raw, profile …). One click puts the
// job's own prompt back in the Imagine bar with a fresh random mix of the
// dock world's profiles and moodboards at the random level (MB · P · MB+P ·
// WILD, one click cycles it) around the locked codes (LOCK: one click locks
// this job's codes, another unlocks), and the style reference as picked: keep the job's own, none, a random one of the
// world's styles, or one named sref from the world's styles and presets.
// It only fills the bar: Michael's own Enter sends it (Midjourney flagged a
// scripted send as a bot on 14 Nov 2026). Nothing here presses or submits.
//
// Short rows (wide pictures, four to a row) with a long prompt: the bar never
// covers the prompt, the settings chips or the moodboard link. In order:
// 1. the bar stays on one line and goes compact (dice icon, short labels, no
//    world name) when its column is narrow;
// 2. the prompt's own box is shortened to the lines that fit (2, then 1), so
//    the chips and the bar sit under it, all clickable;
// 3. only when even one line leaves no room does the bar shrink to a dice
//    button in the row's bottom-right corner (mode "dock"), which opens into
//    the full bar while the pointer is on it.
//
// Midjourney's newer feed has its own hover row under the prompt (Rerun · Use
// · Trash · More), pinned to the bottom of the job's text column. There the
// bar takes no room at all (Michael, 5 Dec 2026: with a dense prompt the bar
// hid the words and that row): a "Random" button joins Midjourney's row, one
// click reruns at the saved level, and the level, lock and sref open in a
// small floating panel above it while the pointer is on the button or panel.
(function registerMjRerun(globalScope) {
  "use strict";

  const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
  const CHIP = /^(ar|aspect|chaos|stylize|weird|profile|p|raw|hd|sref|sw|sv|seed|v|version|niji|draft|exp|tile|quality|iw|oref|ow|cref|cw|relax|fast|turbo)(\s|$)/i;
  // Midjourney's current feed (Dec 2026) puts a hidden `--flag value` span
  // inside each chip button before its visible label, so textContent looks like
  // "--ar 16:9 16:9", "--profile esga8jv DA 5", "--v 9 v9", "--raw raw".
  const CHIP_DASH = /^--(ar|aspect|chaos|c|stylize|s|weird|w|profile|p|raw|hd|sref|sw|sv|seed|v|version|niji|draft|exp|tile|quality|q|iw|oref|ow|cref|cw|relax|fast|turbo)(\s|$)/i;
  const CHIP_COMPACT_VERSION = /^v\d+(?:\.\d+)?$/i;
  // Midjourney's newer feed (Dec 2026, shown to some sessions, the older one
  // to others) puts the value first: "25 chaos", "3:2 AR", "450 strength",
  // "6 styles". Both forms are chips.
  const CHIP_VALUE_FIRST = /^(\d+(?:\.\d+)?|\d+\s*:\s*\d+)\s+(ar|aspect|chaos|stylize|strength|weird|weirdness|variety|seed|quality|styles?|sw|sv|iw|ow|cw|exp|version|v)$/i;
  const BOOL_FLAG = /^(raw|hd|tile|draft|relax|fast|turbo)$/i;
  const space = (value) => String(value == null ? "" : value).replace(/\s+/g, " ").trim();

  // ── Pure helpers (tested) ──

  // Create, Imagine, and individual Midjourney folder feeds (/folders/<id>) all
  // share the prompt+chips feed layout; Organize, Archive, and Explore are grids.
  function isRerunPage(pathname) {
    const path = String(pathname || "");
    return /^\/(imagine|create)(\/|$)/i.test(path) || /^\/folders\/[^/]+/i.test(path);
  }

  // A chip's text: short, a Midjourney parameter name with its value, either way round.
  function isChipText(text) {
    const value = space(text);
    if (!value) return false;
    if (CHIP_DASH.test(value)) {
      return value.length <= 80 && !/--[a-z]/i.test(value.slice(2));
    }
    if (CHIP_COMPACT_VERSION.test(value)) return true;
    return value.length <= 40 && (CHIP.test(value) || CHIP_VALUE_FIRST.test(value));
  }

  // Infer a default gallery world from a Midjourney folder tab title when the
  // user hasn't explicitly picked a world yet. Never overrides a saved pick.
  function inferWorldFromTitle(title, worlds = []) {
    const raw = space(title);
    const list = Array.isArray(worlds) ? worlds.filter((entry) => entry && entry.key) : [];
    if (!raw || !list.length) return "";
    const byKey = new Map(list.map((entry) => [String(entry.key).toLowerCase(), String(entry.key)]));
    const aliases = [
      [/^(?:aizek|(?:isaac\s+)?asimov|end of eternity)\b/i, "the-end-of-eternity"],
      [/^da\s+deco\b/i, "dear-annete-art-deco"],
      [/^da\s+(?:lacquer\s+)?3d\b/i, "dear-annete-3d"],
      [/^da\s+(?:film|crimson)\b/i, "dear-annete"],
    ];
    for (const [pattern, key] of aliases) {
      if (pattern.test(raw) && byKey.has(key)) return byKey.get(key);
    }
    const norm = (value) => space(String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " "));
    const target = norm(raw);
    if (target.length < 3) return "";
    for (const entry of list) {
      if (norm(entry.name) === target || norm(entry.key) === target) return String(entry.key);
    }
    let best = "";
    let bestLen = 0;
    for (const entry of list) {
      for (const candidate of [norm(entry.name), norm(entry.key)]) {
        if (candidate.length < 4) continue;
        if ((target.startsWith(`${candidate} `) || candidate.startsWith(`${target} `)) && candidate.length > bestLen) {
          best = String(entry.key);
          bestLen = candidate.length;
        }
      }
    }
    return best;
  }

  // Whether a box found while looking for a job's prompt sits beside that
  // job's pictures: it overlaps their rows, or starts just under them (the
  // older feed puts the prompt under the pictures). Midjourney's own prompt
  // block at the top of the page is never beside a job further down.
  function besideJob(rect, picture, viewportHeight = 1000) {
    if (!rect || !picture || !(rect.height > 0) || !(picture.height > 0)) return false;
    const reach = Math.min(Math.max(picture.height, 120), viewportHeight * 0.6);
    return rect.bottom > picture.top - 8 && rect.top < picture.bottom + reach;
  }

  // A job's own picture, by its drawn size. Midjourney's newer feed also draws
  // tiny pictures (18 to 22 px) inside a job's settings chips (its style
  // pictures, its profile), in the toolbar under the prompt box and in the
  // side menu. Those carry job ids too, and each got a bar or a dice button of
  // its own, on top of the chips (Michael's screenshot, 4 Dec 2026).
  const MIN_PICTURE = 64;
  function isJobPicture(rect) {
    return Boolean(rect) && rect.width >= MIN_PICTURE && rect.height >= MIN_PICTURE;
  }

  // An older --v in a rerun (8.1, 7 …) becomes --v 8.2; 8.2 and newer (V9,
  // Michael, 9 Dec 2026) stay as written, like isRetiredMjVersion in lib/mj-version.ts.
  function onCurrentVersion(command) {
    return String(command || "").replace(/(^|\s)--(?:v|version)\s+(\d+(?:\.\d+)?)(?=\s|$)/gi, (whole, lead, value) =>
      Number.parseFloat(value) < 8.2 ? `${lead}--v 8.2` : whole);
  }

  // The command that goes in the bar. sref: "keep" | "none" | "random" | a code.
  // level: mb | p | mix | wild (mj-randomize.js); locks: codes that always ride.
  // Without a level (older callers) the moodboard switch decides, as before.
  function rerunCommand({ command, pool, srefs, moodboard = true, level, paramMode, locks = [], sref = "keep", R, rng = Math.random }) {
    const current = R.codesIn(command);
    const avoid = R.signature(current);
    const mix = level || paramMode || (locks && locks.length)
      ? R.mixAt(pool, { level: level || (moodboard ? "random" : "p"), locks, current, avoid, rng, command, paramMode })
      : R.rerunMix(pool, { moodboard, avoid, rng });
    if (paramMode === "only") return { command: R.varyParams(command, rng), mix, sref: null };
    let srefMode = sref;
    let srefPick = null;
    if (sref === "random") {
      const list = (srefs || []).filter((entry) => entry && entry.code);
      srefPick = list.length ? list[Math.floor(rng() * list.length)] : null;
      srefMode = srefPick ? srefPick.code : "keep";
    } else if (sref && sref !== "keep" && sref !== "none") {
      srefPick = (srefs || []).find((entry) => entry.code === sref) || { code: sref, label: sref };
    }
    const next = onCurrentVersion(R.withSref(R.withCodes(command, mix.codes), srefMode));
    return { command: paramMode === "plus" ? R.varyParams(next, rng) : next, mix, sref: srefPick };
  }

  // How many prompt lines to keep so what sits under the prompt fits the row:
  // `height` is the prompt's shown height, `overflow` how far the bar sticks
  // out of the row. 0 when fewer than `min` lines would be left.
  function linesThatFit(height, overflow, lineHeight, min = 2) {
    if (!(lineHeight > 0) || !(height > 0)) return 0;
    const lines = Math.floor((height - Math.max(0, overflow)) / lineHeight + 0.01);
    return lines >= min ? lines : 0;
  }

  // Reconstructs a usable command from a job row's visible text and chips when
  // /api/job-status and the React fiber read both come back empty.
  function chipToFlag(text) {
    const value = space(text);
    if (!value) return "";
    const dash = /^--(ar|aspect|chaos|c|stylize|s|weird|w|profile|p|raw|hd|sref|sw|sv|seed|v|version|niji|draft|exp|tile|quality|q|iw|oref|ow|cref|cw|relax|fast|turbo)(?:\s+(.+))?$/i.exec(value);
    if (dash) {
      const rawKey = dash[1].toLowerCase();
      if (BOOL_FLAG.test(rawKey)) return `--${rawKey}`;
      const arg = space(dash[2] || "").split(/\s+/)[0] || "";
      if (!arg) return "";
      const map = { aspect: "ar", version: "v", s: "stylize", c: "chaos", w: "weird", p: "profile", quality: "q" };
      const key = map[rawKey] || rawKey;
      return `--${key} ${arg}`;
    }
    if (BOOL_FLAG.test(value)) return `--${value.toLowerCase()}`;
    const cv = /^v(\d+(?:\.\d+)?)$/i.exec(value);
    if (cv) return `--v ${cv[1]}`;
    const vf = CHIP_VALUE_FIRST.exec(value);
    if (vf) {
      const amount = vf[1].replace(/\s+/g, "");
      const rawKey = vf[2].toLowerCase();
      const map = { aspect: "ar", strength: "stylize", weirdness: "weird", variety: "chaos", quality: "q", version: "v", style: "sref", styles: "sref" };
      const key = map[rawKey] || rawKey;
      if (key === "sref") return "";
      return `--${key} ${amount}`;
    }
    const kf = /^(ar|aspect|chaos|stylize|weird|profile|p|sref|raw|hd|sw|sv|seed|v|version|niji|draft|exp|tile|quality|iw|relax|fast|turbo)(?:\s+(.+))?$/i.exec(value);
    if (!kf) return "";
    const rawKey = kf[1].toLowerCase();
    const arg = space(kf[2] || "");
    if (!arg) return BOOL_FLAG.test(rawKey) ? `--${rawKey}` : "";
    const map = { aspect: "ar", version: "v", p: "profile" };
    const key = map[rawKey] || rawKey;
    return `--${key} ${arg.split(/\s+/)[0]}`;
  }

  function commandFromTextAndChips(promptText, chipTexts = []) {
    const words = space(promptText);
    if (!words) return "";
    const flags = [];
    const seen = new Set();
    const multi = { "--profile": [], "--sref": [] };
    for (const chip of chipTexts || []) {
      const flag = chipToFlag(chip);
      if (!flag) continue;
      const parts = flag.split(/\s+/);
      const key = parts[0].toLowerCase();
      if (key === "--profile" || key === "--sref") {
        const val = parts[1] || "";
        if (val && !multi[key].includes(val)) multi[key].push(val);
        continue;
      }
      if (seen.has(key)) continue;
      seen.add(key);
      flags.push(flag);
    }
    if (multi["--profile"].length) flags.push(`--profile ${multi["--profile"].join(" ")}`);
    if (multi["--sref"].length) flags.push(`--sref ${multi["--sref"].join(" ")}`);
    return flags.length ? `${words} ${flags.join(" ")}` : words;
  }

  globalScope.SaveToGalleryMjRerun = {
    isRerunPage, isChipText, inferWorldFromTitle, besideJob, isJobPicture, onCurrentVersion, rerunCommand, linesThatFit,
    chipToFlag, commandFromTextAndChips,
  };

  // ── The page ──

  const onMidjourney =
    typeof document !== "undefined" &&
    typeof location !== "undefined" &&
    String(location.hostname || "").includes("midjourney.com");
  if (!onMidjourney || typeof chrome === "undefined" || !chrome.runtime) return;

  const EXT_ID = String(chrome.runtime.id || "stg");
  const OWNER_ATTR = "data-stg-rerun-owner";
  const OWNER_PING = "data-stg-rerun-ping";
  const OWNER_SCORE = "data-stg-rerun-score";
  const BATCH_KEY = "stgMjqBatch";

  try {
    globalScope.__stgMjRerun?.teardown?.();
  } catch {
    // an older copy that cannot be reached
  }
  // Remove only stale/own hosts so a second installed copy cannot nuke an active owner's UI.
  for (const node of document.querySelectorAll(".stg-rerun-host, .stg-rerun-trigger, .stg-bar-rand-toast")) {
    if (!node.dataset.stgExt || node.dataset.stgExt === EXT_ID) node.remove();
  }

  const STORE = { moodboard: "stgRerunMoodboard", sref: "stgRerunSref", random: "stgRandom" };
  const WORLD_KEY = "stgMoodboardWorld";
  const QUEUE_WORLD_KEY = "stgMjqWorld";
  const HOST_ATTR = "data-stg-rerun";
  const cleanups = [];
  // random: the shared level and locks (mj-randomize.js).
  const ALL_WORLDS = "__all__";
  const settings = { moodboard: true, sref: "keep", world: "", queueWorld: "", hasBatch: false, random: { level: "random", locks: {} } };
  const Rz = () => globalScope.SaveToGalleryRandomize;
  const cache = { pool: new Map(), srefs: new Map(), worlds: null };
  // One request per world at a time, however many bars ask.
  const inflight = new Map();
  const once = (key, run) => {
    if (!inflight.has(key)) inflight.set(key, run().finally(() => inflight.delete(key)));
    return inflight.get(key);
  };

  function ownerScore() {
    return (settings.world ? 4 : 0) + (settings.queueWorld ? 2 : 0) + (settings.hasBatch ? 1 : 0);
  }

  // Coordinate a single owner across isolated worlds when two unpacked copies
  // of the extension are loaded in the same browser profile (e.g. symlinked path).
  function claimOwnership() {
    const root = document.documentElement;
    if (!root) return true;
    const now = Date.now();
    const current = root.getAttribute(OWNER_ATTR) || "";
    const ping = Number(root.getAttribute(OWNER_PING) || 0);
    const currentScore = Number(root.getAttribute(OWNER_SCORE) || -1);
    const mine = ownerScore();
    const stale = !current || now - ping > 4500;
    if (current === EXT_ID || stale || mine > currentScore) {
      if (current && current !== EXT_ID) {
        for (const node of document.querySelectorAll(".stg-rerun-host, .stg-rerun-trigger, .stg-bar-rand-toast")) {
          if (node.dataset.stgExt !== EXT_ID) node.remove();
        }
      }
      root.setAttribute(OWNER_ATTR, EXT_ID);
      root.setAttribute(OWNER_PING, String(now));
      root.setAttribute(OWNER_SCORE, String(mine));
      return true;
    }
    return false;
  }

  function isOwner() {
    const root = document.documentElement;
    return !root || root.getAttribute(OWNER_ATTR) === EXT_ID;
  }

  const heartbeat = setInterval(() => {
    if (!alive()) return teardown();
    if (isOwner()) {
      document.documentElement?.setAttribute(OWNER_PING, String(Date.now()));
      document.documentElement?.setAttribute(OWNER_SCORE, String(ownerScore()));
    }
  }, 1500);
  cleanups.push(() => clearInterval(heartbeat));

  function alive() {
    try {
      return Boolean(chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  function send(message) {
    return new Promise((resolve) => {
      if (!alive()) return resolve(null);
      try {
        chrome.runtime.sendMessage(message, (res) => {
          if (chrome.runtime.lastError) return resolve(null);
          resolve(res || null);
        });
      } catch {
        resolve(null);
      }
    });
  }

  function readStore() {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get([STORE.moodboard, STORE.sref, STORE.random, WORLD_KEY, QUEUE_WORLD_KEY, BATCH_KEY], (stored) => resolve(stored || {}));
      } catch {
        resolve({});
      }
    });
  }

  function writeStore(values) {
    try {
      void chrome.storage.local.set(values);
    } catch {
      // storage unavailable
    }
  }

  function activeWorld() {
    return settings.world || settings.queueWorld || "";
  }

  async function resolveWorld() {
    let world = activeWorld();
    if (world) return world;
    const stored = await readStore();
    settings.world = String(stored[WORLD_KEY] || "");
    settings.queueWorld = String(stored[QUEUE_WORLD_KEY] || "");
    settings.hasBatch = Boolean(stored[BATCH_KEY]);
    world = activeWorld();
    if (world) return world;
    const worlds = await worldsOf();
    const inferred = inferWorldFromTitle(document.title, worlds);
    if (inferred) {
      settings.world = inferred;
      writeStore({ [WORLD_KEY]: inferred });
      paintAll();
      return inferred;
    }
    return "";
  }

  // Gallery worlds for the inline world picker, kept 5 minutes.
  async function worldsOf() {
    if (cache.worlds && Date.now() - cache.worlds.at < 300000) return cache.worlds.value;
    const res = await once("worlds", () => send({ action: "listMoodboards" }));
    if (!res || res.ok === false || !Array.isArray(res.worlds)) return cache.worlds?.value || [];
    const value = res.worlds
      .filter((entry) => entry && entry.key)
      .map((entry) => ({ key: String(entry.key), name: space(entry.name || entry.key) }));
    cache.worlds = { at: Date.now(), value };
    return value;
  }

  // All profiles and moodboards across every gallery world, kept 5 minutes.
  async function poolOfAll() {
    const hit = cache.pool.get(ALL_WORLDS);
    if (hit && Date.now() - hit.at < 300000) return hit.value;
    const worlds = await worldsOf();
    if (!worlds.length) return { error: "Could not load gallery worlds." };
    const lists = await Promise.all(worlds.map((w) => once(`rawpool:${w.key}`, () => send({ action: "listMoodboards", world: w.key }))));
    const names = {};
    const profiles = [];
    const boards = [];
    const addProfile = (p) => {
      const code = space(p && p.code);
      if (!code || profiles.includes(code)) return;
      profiles.push(code);
      names[code] = space(p.name) || code;
    };
    const addBoard = (b) => {
      const code = space(b && b.mjCode);
      if (!code || boards.includes(code) || profiles.includes(code)) return;
      boards.push(code);
      names[code] = space(b.shortName || b.name) || code;
    };
    for (const res of lists) {
      if (!res || res.ok === false) continue;
      for (const p of res.profiles || []) addProfile(p);
      for (const p of res.otherProfiles || []) addProfile(p);
      for (const b of res.moodboards || []) addBoard(b);
    }
    const value = { profiles, boards, names };
    cache.pool.set(ALL_WORLDS, { at: Date.now(), value });
    return value;
  }

  // The world's profiles and moodboards, kept 5 minutes.
  async function poolOf(world) {
    if (!world || world === ALL_WORLDS) return poolOfAll();
    const hit = cache.pool.get(world);
    if (hit && Date.now() - hit.at < 300000) return hit.value;
    const res = await once(`pool:${world}`, () => send({ action: "listMoodboards", world }));
    if (!res || res.ok === false) return { error: String(res?.error || "Could not load the world's profiles and moodboards.") };
    if (Array.isArray(res.worlds) && res.worlds.length) {
      cache.worlds = {
        at: Date.now(),
        value: res.worlds.filter((entry) => entry && entry.key).map((entry) => ({ key: String(entry.key), name: space(entry.name || entry.key) })),
      };
    }
    const value = globalScope.SaveToGalleryMjQueue?.poolFromMoodboards?.(res) || { profiles: [], boards: [], names: {} };
    cache.pool.set(world, { at: Date.now(), value });
    return value;
  }

  // The --sref codes the world's styles and presets use, kept 5 minutes.
  async function srefsOf(world) {
    if (!world || world === ALL_WORLDS) return [];
    const hit = cache.srefs.get(world);
    if (hit && Date.now() - hit.at < 300000) return hit.value;
    const res = await once(`srefs:${world}`, () => send({ action: "listWorldSrefs", world }));
    const value = res && res.ok !== false && Array.isArray(res.srefs) ? res.srefs : [];
    cache.srefs.set(world, { at: Date.now(), value });
    return value;
  }

  function findTextarea() {
    // Midjourney's prompt box. The newer composer has no placeholder on it (the
    // words sit in a box beside it), so it is found by its id first, then by
    // the older placeholder, then by its label.
    const areas = [...document.querySelectorAll("textarea")];
    return (
      areas.find((area) => area.id === "desktop_input_bar") ||
      areas.find((area) => /imagine/i.test(area.getAttribute("placeholder") || "")) ||
      areas.find((area) => /^prompt$/i.test(area.getAttribute("aria-label") || "") && /composer/i.test(area.getAttribute("aria-controls") || "")) ||
      null
    );
  }

  function writeBar(area, next) {
    const previous = area.value;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    if (setter) setter.call(area, next);
    else area.value = next;
    const tracker = area._valueTracker;
    if (tracker && typeof tracker.setValue === "function") tracker.setValue(previous);
    area.dispatchEvent(new Event("input", { bubbles: true }));
    area.dispatchEvent(new Event("change", { bubbles: true }));
  }

  // The job's full command, as the save widget reads it (job status, then the
  // page world, then the visible prompt and chips in the row as a fallback).
  async function commandOf(row) {
    const mj = globalScope.SaveToGalleryMidjourney;
    if (mj?.collectSaveMetadata && row.imageUrl) {
      try {
        const collected = await mj.collectSaveMetadata({
          imageUrl: row.imageUrl,
          pageUrl: location.href,
          lightboxRoot: null,
          readPageJob: (jobId) => send({ action: "readMidjourneyPageJob", jobId }),
        });
        const full = space(collected?.promptText || "");
        if (full) return full;
      } catch {
        // fall through to DOM fallback
      }
    }
    const text = space(row.text?.textContent || "");
    if (!text) return "";
    const chipNodes = row.root ? chipsIn(row.root) : [];
    return commandFromTextAndChips(text, chipNodes.map((node) => node.textContent || ""));
  }

  // ── Finding the job rows ──

  const jobIdOf = (img) => {
    const src = img.currentSrc || img.getAttribute("src") || "";
    if (!/cdn\.midjourney\.com\//i.test(src)) return null;
    const match = UUID.exec(src);
    return match ? match[0].toLowerCase() : null;
  };

  const isOurs = (node) => Boolean(node.closest?.(".stg-rerun-host, [class*='stg-']"));
  const isPicture = (img) => isJobPicture(img.getBoundingClientRect());

  // Inside Midjourney's own prompt block (the box and the toolbar under it):
  // nothing there is a job, whatever its size.
  function inComposer(img) {
    let node = findTextarea();
    for (let level = 0; level < 8 && node; level += 1, node = node.parentElement) {
      if (node.contains(img)) return node.getBoundingClientRect().height < 420;
    }
    return false;
  }

  function chipsIn(scope, near = () => true) {
    const out = [];
    for (const node of scope.querySelectorAll("button, [role='button'], span, div, a")) {
      if (node.childElementCount > 3 || isOurs(node)) continue;
      if ([...node.children].some((child) => !/^(svg|span|b|i|em|strong)$/i.test(child.tagName))) continue;
      if (!isChipText(node.textContent)) continue;
      // The outermost chip-like box only (a span inside a chip button is the same chip).
      if (node.parentElement && isChipText(node.parentElement.textContent) && node.parentElement.childElementCount <= 3 && out.includes(node.parentElement)) continue;
      if (!near(node)) continue;
      out.push(node);
    }
    return out.filter((node) => !out.some((other) => other !== node && other.contains(node)));
  }

  // The innermost element that holds the prompt's words.
  function longText(scope, near = () => true) {
    for (const node of scope.querySelectorAll("p, span, div")) {
      if (isOurs(node) || space(node.textContent).length < 40) continue;
      if ([...node.children].some((child) => space(child.textContent).length >= 40)) continue;
      if (!near(node)) continue;
      return node;
    }
    return null;
  }

  // The chips' own row: the smallest element holding every chip.
  function chipRow(chips) {
    let node = chips[0].parentElement;
    while (node && !chips.every((chip) => node.contains(chip))) node = node.parentElement;
    return node;
  }

  // One row per job: the nearest ancestor of its image that also holds its
  // prompt and its chips, and no other job.
  // With no chips found (Midjourney changed them), the bar goes under the
  // prompt text of the row instead, so it still shows.
  // Never the Imagine bar's block: in Midjourney's newer layout its own
  // settings chips sit in the toolbar under the prompt, and a search that
  // climbed that far put every bar there (Michael's screenshot, 4 Dec 2026).
  // So the climb stops at any box holding a text field, and only words and
  // chips beside this job's pictures count.
  function rowFor(img, jobId) {
    let node = img.parentElement;
    let fallback = null;
    const picture = img.getBoundingClientRect();
    const near = (el) => besideJob(el.getBoundingClientRect(), picture, globalScope.innerHeight || 1000);
    // The box of this job's pictures alone, for the corner button when no
    // words or chips can be found beside them.
    let pictures = null;
    const maxPictureBox = Math.max(picture.height * 3, 900);
    for (let level = 0; level < 14 && node && node !== document.body; level += 1, node = node.parentElement) {
      if ([...node.querySelectorAll("textarea, input[type='text'], [contenteditable='true']")].some((field) => !isOurs(field))) break;
      const ids = new Set();
      for (const other of node.querySelectorAll("img")) {
        const id = jobIdOf(other);
        if (id && isPicture(other)) ids.add(id);
        if (ids.size > 1) break;
      }
      if (ids.size > 1) break;
      if (node.getBoundingClientRect().height <= maxPictureBox) pictures = node;
      const text = longText(node, near);
      // The newer feed can show the chips with the prompt only on hover.
      const chips = chipsIn(node, near);
      const row = chips.length ? chipRow(chips) : null;
      if (row && near(row)) return { root: node, chips: row, text, img, jobId, imageUrl: img.currentSrc || img.src };
      if (text) fallback ??= { root: node, chips: text, text, img, jobId, imageUrl: img.currentSrc || img.src };
    }
    if (fallback) return fallback;
    return pictures && pictures !== img ? { root: pictures, chips: null, text: null, img, jobId, imageUrl: img.currentSrc || img.src } : null;
  }

  // ── The bar ──

  const CSS = `
    :host{all:initial;display:block;font-family:Inter,"Helvetica Neue",Arial,sans-serif}
    .bar{position:relative;display:flex;align-items:center;flex-wrap:nowrap;gap:6px;margin:6px 0 2px;padding:4px;border:1px solid rgba(255,244,234,.10);border-radius:12px;background:rgba(10,8,5,.92);max-width:100%;box-sizing:border-box;-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}
    :host([data-mode="compact"]) .bar{gap:4px;padding:3px}
    :host([data-mode="compact"]) .go span,:host([data-mode="dock"]) .go span{display:none}
    :host([data-mode="compact"]) .go,:host([data-mode="dock"]) .go{padding:0 8px;gap:0}
    :host([data-mode="compact"]) .world{display:none}
    :host([data-mode="dock"]) .bar{margin:0;padding:3px;gap:4px;border-radius:999px;box-shadow:0 6px 18px rgba(10,8,5,.7)}
    :host([data-mode="dock"]:not(:hover):not(:focus-within)) .bar>.pill,:host([data-mode="dock"]:not(:hover):not(:focus-within)) .bar>.world{display:none}
    :host([data-mode="dock"]) .note{left:auto;right:0}
    button,select{font:inherit;cursor:pointer}
    .go{flex:none;display:inline-flex;align-items:center;gap:7px;height:28px;padding:0 12px 0 9px;border:0;border-radius:999px;background:#F26157;color:#191919;font:800 11px/1 Inter,sans-serif;letter-spacing:.06em;text-transform:uppercase;white-space:nowrap}
    .go:hover{background:#ff7a6f}
    .go:disabled{opacity:.55;cursor:wait}
    .go svg{width:14px;height:14px;flex:none}
    .pill{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;flex:none;border:1px solid rgba(255,244,234,.14);border-radius:999px;background:#191919;color:rgba(255,244,234,.62);font:700 10px/1 "JetBrains Mono",ui-monospace,monospace;letter-spacing:.06em;text-transform:uppercase;white-space:nowrap}
    .pill:hover{color:#FFF4EA;border-color:rgba(255,244,234,.3)}
    .pill i{width:7px;height:7px;border-radius:50%;background:rgba(255,244,234,.25)}
    .pill.on{color:#FFF4EA;border-color:rgba(121,183,145,.55)}
    .pill.on i{background:#79B791;box-shadow:0 0 6px rgba(121,183,145,.8)}
    .lvl{min-width:52px;justify-content:center;color:#FFF4EA;border-color:rgba(242,97,87,.5)}
    .lvl b{font-weight:800;letter-spacing:.08em}
    .lvl[data-level="mb"]{border-color:rgba(121,183,145,.6);color:#79B791}
    .lvl[data-level="p"]{border-color:rgba(232,168,56,.6);color:#E8A838}
    .lvl[data-level="wild"]{border-color:#F26157;color:#F26157}
    .lock.on{color:#191919;background:#FFF4EA;border-color:#FFF4EA}
    :host([data-mode="compact"]) .lock .t{display:none}
    select.pill{flex:0 1 auto;min-width:96px;appearance:none;-webkit-appearance:none;padding:0 22px 0 10px;max-width:220px;text-overflow:ellipsis;overflow:hidden;background-image:linear-gradient(45deg,transparent 50%,rgba(255,244,234,.55) 50%),linear-gradient(135deg,rgba(255,244,234,.55) 50%,transparent 50%);background-position:calc(100% - 12px) 12px,calc(100% - 8px) 12px;background-size:4px 4px;background-repeat:no-repeat}
    select.pill option{background:#191919;color:#FFF4EA;text-transform:none}
    select.pill.on{border-color:rgba(232,168,56,.55);color:#FFF4EA}
    select.world{min-width:88px;max-width:160px}
    select.world.on{border-color:rgba(121,183,145,.55);color:#FFF4EA}
    select.world.need{border-color:#F26157;color:#FFF4EA}
    .note{position:absolute;left:0;bottom:calc(100% + 6px);z-index:2;width:max-content;max-width:min(360px,80vw);box-sizing:border-box;padding:7px 10px;border:1px solid rgba(255,244,234,.12);border-radius:10px;background:#191919;box-shadow:0 8px 22px rgba(10,8,5,.7);font:600 11px/1.35 Inter,sans-serif;color:rgba(255,244,234,.72);overflow-wrap:anywhere}
    .note b{color:#FFF4EA;font-weight:700}
    .note.warn{color:#E8A838}
    .note:empty{display:none}
    :host([data-mode="float"]) .bar{margin:0;box-shadow:0 10px 28px rgba(10,8,5,.75)}
    :host([data-mode="float"]) .go span{display:none}
    :host([data-mode="float"]) .go{padding:0 9px;gap:0}
  `;

  // The button that joins Midjourney's own hover row. Sized like its Rerun.
  const TRIGGER_CSS = `
    :host{all:initial;display:inline-flex;flex:none;align-items:center}
    button{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 7px;border:0;border-radius:6px;background:transparent;color:#F26157;font:500 12px/1 Inter,"Helvetica Neue",Arial,sans-serif;white-space:nowrap;cursor:pointer}
    button:hover,button:focus-visible{background:rgba(242,97,87,.14);outline:none}
    button:disabled{opacity:.55;cursor:wait}
    svg{width:14px;height:14px;flex:none}
    :host([data-compact]) button{padding:0 5px}
    :host([data-compact]) span{display:none}
  `;

  const DICE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="8.5" cy="8.5" r="1.2" fill="currentColor"/><circle cx="15.5" cy="15.5" r="1.2" fill="currentColor"/><circle cx="15.5" cy="8.5" r="1.2" fill="currentColor"/><circle cx="8.5" cy="15.5" r="1.2" fill="currentColor"/></svg>';

  const hosts = new Set();

  function worldName(key) {
    return space(String(key || "").replace(/[-_]+/g, " ")) || "";
  }

  function srefOptions(select, srefs) {
    const options = [
      ["keep", "Sref: its own"],
      ["none", "Sref: none"],
      ["random", srefs.length ? `Sref: random of ${srefs.length}` : "Sref: random (none in world)"],
      ...srefs.map((entry) => [entry.code, `${entry.label || "Sref"} · ${entry.code}`]),
    ];
    const current = settings.sref;
    select.replaceChildren(...options.map(([value, label]) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      return option;
    }));
    // A named sref the world no longer lists falls back to "its own".
    select.value = options.some(([value]) => value === current) ? current : "keep";
    select.classList.toggle("on", select.value !== "keep");
    select.title = "Style reference for the rerun: the job's own, none, a random one of the world's styles, or one named sref from the world's styles and presets.";
  }

  function worldOptions(select, worlds) {
    const current = activeWorld() || ALL_WORLDS;
    const list = Array.isArray(worlds) ? worlds : [];
    const options = [[ALL_WORLDS, "All · any profile & board"]];
    const seen = new Set([ALL_WORLDS]);
    for (const entry of list) {
      if (!entry || !entry.key || seen.has(entry.key)) continue;
      seen.add(entry.key);
      const label = entry.name || worldName(entry.key);
      options.push([entry.key, entry.key === "the-end-of-eternity" ? `${label} · AIZEK` : label]);
    }
    if (current && !seen.has(current)) options.push([current, worldName(current)]);
    select.replaceChildren(...options.map(([value, label]) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      return option;
    }));
    select.value = current;
    select.classList.toggle("on", true);
    select.classList.toggle("need", false);
    select.title = current === ALL_WORLDS
      ? "All worlds: mixes from any active profile and any synced moodboard across the whole gallery."
      : `World: ${worldName(current)}. Switch to All for any profile and moodboard across the gallery.`;
  }

  function paintAll() {
    for (const host of hosts) host.__paint?.();
  }

  function makeHost(row) {
    const host = document.createElement("div");
    host.className = "stg-rerun-host";
    host.dataset.stgExt = EXT_ID;
    host.setAttribute(HOST_ATTR, row.jobId);
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `<style>${CSS}</style>
      <div class="bar" role="group" aria-label="Rerun with a random profile">
        <button class="go" type="button">${DICE}<span>Rerun random</span></button>
        <button class="pill lvl" type="button"><b></b></button>
        <button class="pill params" type="button"></button>
        <button class="pill lock" type="button"><span class="t"></span></button>
        <select class="pill sref" aria-label="Style reference"></select>
        <select class="pill world" aria-label="World"></select>
        <div class="note" aria-live="polite"></div>
      </div>`;
    const go = shadow.querySelector(".go");
    const params = shadow.querySelector(".params");
    const lvl = shadow.querySelector(".lvl");
    const lock = shadow.querySelector(".lock");
    const select = shadow.querySelector(".sref");
    const worldEl = shadow.querySelector(".world");
    const note = shadow.querySelector(".note");
    let noteTimer = null;
    const say = (html, warn = false) => {
      clearTimeout(noteTimer);
      note.innerHTML = html;
      note.classList.toggle("warn", warn);
      noteTimer = setTimeout(() => { note.textContent = ""; }, warn ? 6000 : 9000);
      host.__onSay?.(warn ? 6000 : 9000);
    };
    // Clicks in the bar stay in the bar (Midjourney opens the job on a row click).
    for (const type of ["click", "mousedown", "pointerdown"]) {
      shadow.querySelector(".bar").addEventListener(type, (event) => event.stopPropagation());
    }
    host.__paint = () => {
      const R = Rz();
      const world = activeWorld();
      const level = R ? R.levelOf(settings.random.level) : "random";
      const info = R ? R.LEVELS.find((entry) => entry.key === level) : null;
      params.textContent = R?.paramLabel(settings.random.params);
      params.title = R?.PARAM_HINT;
      params.classList.toggle("on", Boolean(settings.random.params));
      lvl.dataset.level = level;
      lvl.querySelector("b").textContent = info ? info.label : "RND";
      lvl.title = `Random level: ${info ? `${info.name}. ${info.hint}` : ""}\nClick: RND → MB → P → MB+P → WILD.`;
      const locked = R ? R.locksOf(settings.random, world) : [];
      lock.classList.toggle("on", locked.length > 0);
      lock.querySelector(".t").textContent = locked.length ? `Locked ${locked.length}` : "Lock";
      const names = cache.pool.get(world)?.value?.names || {};
      lock.title = locked.length
        ? `Always in the mix: ${locked.map((code) => names[code] || code).join(" + ")}. Click to unlock.`
        : "Lock this job's profiles and moodboards: they stay in every rerun, and the level randomizes around them. Click again to unlock.";
      worldOptions(worldEl, cache.worlds?.value || []);
      void worldsOf().then((worlds) => worldOptions(worldEl, worlds));
      void srefsOf(world).then((srefs) => srefOptions(select, srefs));
    };
    for (const picker of [select, worldEl]) {
      for (const type of ["mousedown", "focus", "click"]) {
        picker.addEventListener(type, () => host.__onSay?.(8000));
      }
    }
    worldEl.addEventListener("change", () => {
      settings.world = worldEl.value;
      writeStore({ [WORLD_KEY]: settings.world });
      paintAll();
    });
    params.addEventListener("click", () => {
      settings.random = { ...settings.random, params: Rz().nextParams(settings.random.params) };
      writeStore({ [STORE.random]: settings.random });
      paintAll();
    });
    lvl.addEventListener("click", () => {
      const R = Rz();
      if (!R) return;
      settings.random = { ...settings.random, level: R.nextLevel(settings.random.level) };
      writeStore({ [STORE.random]: settings.random });
      paintAll();
    });
    lock.addEventListener("click", async () => {
      const R = Rz();
      if (!R) return;
      const world = activeWorld();
      if (!world) {
        worldEl.focus();
        return say("Pick a world in the bar first: locks are kept per world.", true);
      }
      if (R.locksOf(settings.random, world).length) {
        settings.random = R.withLocks(settings.random, world, []);
        writeStore({ [STORE.random]: settings.random });
        paintAll();
        return say("Unlocked: the level randomizes everything again.");
      }
      const command = await commandOf(row);
      const codes = R.codesIn(command);
      if (!codes.length) return say("This job has no profile or moodboard to lock.", true);
      settings.random = R.withLocks(settings.random, world, codes);
      writeStore({ [STORE.random]: settings.random });
      paintAll();
      const pool = await poolOf(world);
      const names = pool?.names || {};
      say(`Locked: ${codes.map((code) => `<b>${escapeHtml(names[code] || code)}</b>`).join(" + ")}. Every rerun keeps them.`);
    });
    select.addEventListener("change", () => {
      settings.sref = select.value;
      writeStore({ [STORE.sref]: settings.sref });
      paintAll();
    });
    go.title = "Put this job's prompt in the Imagine bar with random profiles of the world (and a moodboard, and the sref you picked). Nothing is sent: press Enter to run it.";
    go.addEventListener("click", (event) => {
      if (!event.isTrusted) return;
      void host.__run();
    });
    host.__run = async () => {
      if (go.disabled) return;
      const R = Rz();
      if (!R) return say("Randomizer not loaded. Reload the page.", true);
      const random = settings.random;
      const onlyParams = random.params === "only";
      const level = R.levelOf(random.level);
      const pickedWorld = activeWorld();
      const world = onlyParams
        ? pickedWorld
        : (pickedWorld === ALL_WORLDS || (!pickedWorld && level === "random") ? ALL_WORLDS : (await resolveWorld()) || ALL_WORLDS);
      const area = findTextarea();
      if (!area) return say("No Imagine bar on this page. Open Create.", true);
      const triggerBtn = host.__trigger?.shadowRoot?.querySelector("button");
      go.disabled = true;
      if (triggerBtn) triggerBtn.disabled = true;
      go.querySelector("span").textContent = "Reading…";
      try {
        const useAll = !onlyParams && (world === ALL_WORLDS || (level === "random" && !settings.world));
        const [command, pool, srefs] = await Promise.all([
          commandOf(row),
          onlyParams ? null : (useAll ? poolOfAll() : poolOf(world)),
          onlyParams ? [] : srefsOf(world),
        ]);
        if (!command) return say("Could not read this job's prompt. Open the job once, then try again.", true);
        if (!onlyParams && pool?.error) return say(escapeHtml(pool.error), true);
        if (!onlyParams && (!pool || (!pool.profiles.length && !pool.boards.length))) return say(`No profiles or moodboards in ${world === ALL_WORLDS ? "the gallery" : worldName(world)} yet. Pick another world.`, true);
        const out = rerunCommand({
          command, pool, srefs, sref: settings.sref, R, paramMode: random.params,
          level, locks: R.locksOf(random, world),
        });
        if (onlyParams && out.command === command) return say("This job has no numeric style settings to vary.", true);
        if (!out.mix.codes.length && !onlyParams) return say("No compatible profiles or moodboards available. Check the level or world.", true);
        writeBar(area, out.command);
        area.focus();
        area.setSelectionRange(area.value.length, area.value.length);
        if (onlyParams) return say("Settings varied. Press Enter to run it.");
        const names = pool.names || {};
        const label = (code) => `<b>${escapeHtml(names[code] || code)}</b>`;
        const locked = new Set(out.mix.locked || []);
        const tag = (code) => `${label(code)}${locked.has(code) ? " (locked)" : ""}`;
        const parts = [...out.mix.profiles.map(tag), ...out.mix.boards.map((code) => `${tag(code)} (moodboard)`)];
        const srefLine = out.sref ? ` · sref <b>${escapeHtml(out.sref.label || out.sref.code)}</b>` : settings.sref === "none" ? " · no sref" : "";
        const levelName = R.LEVELS.find((entry) => entry.key === R.levelOf(settings.random.level))?.label || "";
        say(`${levelName} · in the bar: ${parts.join(" + ") || "no profile"}${srefLine}. Press Enter to run it.`);
      } catch (err) {
        say(escapeHtml(err?.message || "Could not rerun this job."), true);
      } finally {
        go.disabled = false;
        if (triggerBtn) triggerBtn.disabled = false;
        go.querySelector("span").textContent = "Rerun random";
      }
    };
    hosts.add(host);
    host.__paint();
    return host;
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  }

  // The nearest ancestor (inside the row) that hides what overflows it.
  function clipperOf(node, root) {
    for (let at = node.parentElement; at && at !== root.parentElement; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (/(hidden|clip|auto|scroll)/.test(style.overflowY) || /(hidden|clip)/.test(style.overflow)) return at;
    }
    return null;
  }

  // How far the bar sticks out of what clips the row (0 or less = in view).
  function overflowOf(host, row) {
    const box = host.getBoundingClientRect();
    if (!box.height) return 0;
    const clipper = clipperOf(host, row.root);
    return box.bottom - (clipper || row.root).getBoundingClientRect().bottom;
  }

  // The prompt's own box: the outermost non-inline box from its words up that
  // holds neither the chips nor a picture. Shortening this box (not the words
  // inside it) is what frees room when Midjourney sizes the prompt column with
  // flex or a fixed height.
  function promptBox(row) {
    let box = null;
    for (let at = row.text; at && at !== row.root; at = at.parentElement) {
      if (at !== row.text && (at.contains(row.chips) || at.contains(row.img))) break;
      if (!/^(inline|contents)$/.test(getComputedStyle(at).display)) box = at;
    }
    return box;
  }

  // Prompt boxes we shortened, with their own inline style to put back.
  const clamped = new Map();
  function unclamp(el) {
    if (!el || !clamped.has(el)) return;
    const before = clamped.get(el);
    clamped.delete(el);
    if (before) el.setAttribute("style", before);
    else el.removeAttribute("style");
  }
  function clampHeight(el, px) {
    if (!clamped.has(el)) clamped.set(el, el.getAttribute("style") || "");
    el.style.setProperty("max-height", `${Math.max(0, Math.floor(px))}px`, "important");
    el.style.setProperty("min-height", "0", "important");
    // Whole lines only: a flex column must not squeeze it further mid-line.
    el.style.setProperty("flex-shrink", "0", "important");
    el.style.setProperty("overflow", "hidden", "important");
  }

  function lineHeightOf(el) {
    const style = getComputedStyle(el);
    return parseFloat(style.lineHeight) || (parseFloat(style.fontSize) || 14) * 1.3;
  }

  // Shorten the prompt box to whole lines (at least `min`) until the bar fits.
  function shrinkPrompt(host, row, min) {
    const box = promptBox(row);
    if (!box) return false;
    const lineHeight = lineHeightOf(row.text);
    let over = overflowOf(host, row);
    for (let round = 0; round < 4 && over > 1; round += 1) {
      const outer = box.getBoundingClientRect();
      const words = row.text.getBoundingClientRect();
      const top = Math.max(0, words.top - outer.top);
      const shown = Math.min(words.bottom, outer.bottom) - Math.max(words.top, outer.top);
      const lines = linesThatFit(shown, over, lineHeight, min);
      if (!lines) break;
      clampHeight(box, top + lines * lineHeight);
      row.clampEl = box;
      over = overflowOf(host, row);
    }
    return over <= 1;
  }

  const barOf = (host) => host.shadowRoot?.querySelector(".bar");
  const tooWide = (host) => {
    const bar = barOf(host);
    return Boolean(bar && bar.scrollWidth > bar.clientWidth + 1);
  };

  // In the flow under the chips, on one line, never over the prompt or the
  // chips (see the top of the file for the order of steps).
  function place(host, row) {
    unclamp(row.clampEl);
    row.clampEl = null;
    // Midjourney's own hover row is there: join it, take no room.
    const actions = actionRowOf(row);
    if (actions) return float(host, row, actions);
    dropTrigger(host);
    host.dataset.mode = "";
    host.style.cssText = "";
    // No words or chips beside the pictures (a layout we do not know yet):
    // the dice button in the corner of the job's pictures.
    if (!row.chips) return dock(host, row);
    if (host.previousElementSibling !== row.chips || host.parentElement !== row.chips.parentElement) row.chips.after(host);
    if (tooWide(host)) host.dataset.mode = "compact";
    if (fitted(host, row)) return;
    if (shrinkPrompt(host, row, 2)) return snapLines(row);
    host.dataset.mode = "compact";
    if (fitted(host, row)) return;
    if (shrinkPrompt(host, row, 1)) return snapLines(row);
    unclamp(row.clampEl);
    row.clampEl = null;
    dock(host, row);
  }

  function fitted(host, row) {
    if (overflowOf(host, row) > 1) return false;
    snapLines(row);
    return true;
  }

  // A prompt squeezed mid-line (by Midjourney's column or by us) shows whole
  // lines only, so no half-cut line sits on top of the chips. Only ever lowers
  // the box, so the bar still fits.
  function snapLines(row) {
    const box = promptBox(row);
    if (!box) return;
    const lineHeight = lineHeightOf(row.text);
    const outer = box.getBoundingClientRect();
    const words = row.text.getBoundingClientRect();
    const shown = Math.min(words.bottom, outer.bottom) - words.top;
    if (!(lineHeight > 0) || words.height <= shown + 1) return;
    const lines = Math.max(1, Math.floor(shown / lineHeight + 0.01));
    if (Math.abs(shown - lines * lineHeight) <= 1) return;
    clampHeight(box, Math.max(0, words.top - outer.top) + lines * lineHeight);
    row.clampEl = box;
  }

  // Midjourney's hover row of this job (Rerun · Use · Trash · More): the
  // parent of its Rerun button, holding at least three buttons.
  function actionRowOf(row) {
    for (const button of row.root.querySelectorAll("button, [role='button']")) {
      if (isOurs(button) || space(button.textContent).toLowerCase() !== "rerun") continue;
      const parent = button.parentElement;
      if (parent && parent.querySelectorAll(":scope > button, :scope > [role='button']").length >= 3) return parent;
    }
    return null;
  }

  const TRIGGER_CLASS = "stg-rerun-trigger";
  function dropTrigger(host) {
    host.__trigger?.remove();
    host.__trigger = null;
  }

  // The full bar floats (fixed, on the page's body, so no clipping box of
  // Midjourney's cuts it) above the Random button while the pointer is on
  // either, or while a note it just gave is showing.
  function float(host, row, actions) {
    host.dataset.mode = "float";
    if (host.parentElement !== document.body) document.body.appendChild(host);
    if (!host.__trigger || !host.__trigger.isConnected || host.__trigger.parentElement !== actions) {
      dropTrigger(host);
      host.__trigger = makeTrigger(host);
      actions.appendChild(host.__trigger);
    }
    // Midjourney's row scrolls sideways when full: then the dice alone.
    delete host.__trigger.dataset.compact;
    if (actions.scrollWidth > actions.clientWidth + 1) host.__trigger.dataset.compact = "1";
    if (!host.__floating) hidePanel(host);
  }

  function hidePanel(host) {
    host.__floating = false;
    host.style.cssText = "position:fixed;left:0;top:0;z-index:2147483000;visibility:hidden;pointer-events:none";
  }

  function showPanel(host) {
    const trigger = host.__trigger;
    let at = trigger && trigger.isConnected ? trigger.getBoundingClientRect() : null;
    if (at && (at.width > 0 || at.height > 0)) host.__lastRect = at;
    else at = host.__lastRect || null;
    if (!at) return;
    host.__floating = true;
    const width = Math.min(640, globalScope.innerWidth - 16);
    host.style.cssText = `position:fixed;z-index:2147483000;max-width:${width}px;visibility:hidden`;
    const box = host.getBoundingClientRect();
    const left = Math.max(8, Math.min(at.left, globalScope.innerWidth - box.width - 8));
    // Above the button; under it when there is no room above.
    const top = at.top - box.height - 2 >= 8 ? at.top - box.height - 2 : at.bottom + 2;
    host.style.left = `${Math.round(left)}px`;
    host.style.top = `${Math.round(top)}px`;
    host.style.visibility = "visible";
  }

  function makeTrigger(host) {
    const wrap = document.createElement("span");
    wrap.className = TRIGGER_CLASS;
    wrap.dataset.stgExt = EXT_ID;
    const shadow = wrap.attachShadow({ mode: "open" });
    shadow.innerHTML = `<style>${TRIGGER_CSS}</style><button type="button" aria-label="Rerun with a random profile">${DICE}<span>Random</span></button>`;
    const button = shadow.querySelector("button");
    button.title = "Rerun random: this job's prompt in the Imagine bar with a random mix of the world's profiles and moodboards. Nothing is sent: press Enter. Hover for the world, level, lock and sref.";
    let hideTimer = null;
    let pinnedUntil = 0;
    const clearHide = () => clearTimeout(hideTimer);
    const open = () => { clearHide(); showPanel(host); };
    const closeSoon = (ms = 400) => {
      clearHide();
      hideTimer = setTimeout(() => {
        if (host.matches(":hover") || host.matches(":focus-within") || Date.now() < pinnedUntil) return closeSoon(400);
        hidePanel(host);
      }, ms);
    };
    host.__onSay = (ms) => { pinnedUntil = Date.now() + ms; open(); closeSoon(ms + 50); };
    host.__clearHide = clearHide;
    host.__closeSoon = closeSoon;
    if (!host.__floatBound) {
      host.__floatBound = true;
      host.addEventListener("mouseenter", () => host.__clearHide?.());
      host.addEventListener("mouseleave", () => host.__closeSoon?.());
    }
    wrap.addEventListener("mouseenter", open);
    wrap.addEventListener("mouseleave", () => closeSoon());
    button.addEventListener("focus", open);
    button.addEventListener("blur", () => closeSoon());
    // Midjourney opens the job on a click in its row: this click stays ours.
    for (const type of ["click", "mousedown", "pointerdown"]) wrap.addEventListener(type, (event) => event.stopPropagation());
    button.addEventListener("click", (event) => {
      if (!event.isTrusted) return;
      open();
      void host.__run?.();
    });
    return wrap;
  }

  // The panel follows nothing on scroll: it closes, the button stays.
  const closePanels = () => {
    for (const host of hosts) if (host.__floating && !host.matches(":hover")) hidePanel(host);
  };

  // Last resort: a dice button in the row's bottom-right corner; the full bar
  // opens leftward from it while the pointer or focus is on it.
  function dock(host, row) {
    host.dataset.mode = "dock";
    const style = getComputedStyle(row.root);
    if (style.position === "static") row.root.style.position = "relative";
    const width = Math.max(120, row.root.getBoundingClientRect().width - 16);
    host.style.cssText = `position:absolute;right:8px;bottom:8px;z-index:5;max-width:${Math.floor(width)}px`;
    row.root.appendChild(host);
  }

  // ── Imagine-bar randomizer (⌥R / ⌥⇧R): no persistent dock, toast only ──

  let barToast = null;
  let barToastTimer = null;
  let barRolling = false;

  function hideBarToast() {
    clearTimeout(barToastTimer);
    if (barToast) barToast.style.display = "none";
  }

  function ensureBarToast() {
    if (barToast && barToast.isConnected) return barToast;
    const host = document.createElement("div");
    host.className = "stg-bar-rand-toast";
    host.dataset.stgExt = EXT_ID;
    host.style.cssText = "position:fixed;left:50%;transform:translateX(-50%);top:12px;z-index:2147483001;display:none;max-width:min(680px,calc(100vw - 24px))";
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `<style>${CSS}
      .bar{margin:0;box-shadow:0 12px 30px rgba(10,8,5,.8);flex-wrap:wrap}
      .msg{font:600 11px/1.35 Inter,sans-serif;color:rgba(255,244,234,.78);padding:0 6px;max-width:420px;overflow-wrap:anywhere}
      .msg b{color:#FFF4EA;font-weight:700}
      .msg.warn{color:#E8A838}
      .close{flex:none;width:24px;height:24px;border:0;border-radius:999px;background:transparent;color:rgba(255,244,234,.55);font:700 14px/1 Inter,sans-serif}
      .close:hover{color:#FFF4EA;background:rgba(255,244,234,.1)}
    </style>
    <div class="bar" role="status" aria-live="polite">
      <button class="go" type="button" title="Roll another mix (⌥R)">${DICE}<span>⌥R</span></button>
      <button class="pill lvl" type="button"><b></b></button>
      <select class="pill world" aria-label="World"></select>
      <span class="msg"></span>
      <button class="close" type="button" aria-label="Dismiss">×</button>
    </div>`;
    const goBtn = shadow.querySelector(".go");
    const lvlBtn = shadow.querySelector(".lvl");
    const worldSel = shadow.querySelector(".world");
    const msgEl = shadow.querySelector(".msg");
    const closeBtn = shadow.querySelector(".close");
    for (const type of ["click", "mousedown", "pointerdown"]) {
      shadow.querySelector(".bar").addEventListener(type, (event) => event.stopPropagation());
    }
    const paintToast = () => {
      const R = Rz();
      const level = R ? R.levelOf(settings.random.level) : "mix";
      const info = R ? R.LEVELS.find((entry) => entry.key === level) : null;
      lvlBtn.dataset.level = level;
      lvlBtn.querySelector("b").textContent = info ? info.label : "MB+P";
      lvlBtn.title = `Random level: ${info ? `${info.name}. ${info.hint}` : ""}\nClick: MB → P → MB+P → WILD.`;
      worldOptions(worldSel, cache.worlds?.value || []);
      void worldsOf().then((worlds) => worldOptions(worldSel, worlds));
    };
    goBtn.addEventListener("click", (event) => {
      if (!event.isTrusted) return;
      void randomizeImagineBar(event.shiftKey ? "wild" : null);
    });
    lvlBtn.addEventListener("click", () => {
      const R = Rz();
      if (!R) return;
      settings.random = { ...settings.random, level: R.nextLevel(settings.random.level) };
      writeStore({ [STORE.random]: settings.random });
      paintAll();
      paintToast();
      void randomizeImagineBar(null);
    });
    worldSel.addEventListener("change", () => {
      settings.world = worldSel.value;
      writeStore({ [WORLD_KEY]: settings.world });
      paintAll();
      paintToast();
      if (settings.world) void randomizeImagineBar(null);
    });
    closeBtn.addEventListener("click", hideBarToast);
    host.__show = (html, warn = false, ms = 7500) => {
      paintToast();
      msgEl.innerHTML = html;
      msgEl.classList.toggle("warn", warn);
      const area = findTextarea();
      if (area) {
        const rect = area.getBoundingClientRect();
        const top = Math.max(8, Math.min(rect.bottom + 8, globalScope.innerHeight - 64));
        host.style.top = `${Math.round(top)}px`;
      }
      host.style.display = "block";
      clearTimeout(barToastTimer);
      barToastTimer = setTimeout(() => {
        if (host.matches(":hover") || host.matches(":focus-within")) return host.__show(html, warn, 2500);
        hideBarToast();
      }, ms);
    };
    host.__focusWorld = () => setTimeout(() => worldSel.focus(), 0);
    document.body.appendChild(host);
    barToast = host;
    return host;
  }

  async function randomizeImagineBar(levelOverride = null) {
    if (barRolling) return;
    const R = Rz();
    const toast = ensureBarToast();
    if (!R) return toast.__show("Randomizer not loaded. Reload the page.", true);
    const area = findTextarea();
    if (!area) return toast.__show("No Imagine bar on this page.", true);
    const value = String(area.value || "");
    if (!space(value)) return toast.__show("Type or load a prompt in the Imagine bar first, then press <b>⌥R</b>.", true);
    const random = settings.random;
    const onlyParams = random.params === "only" && !levelOverride;
    barRolling = true;
    try {
      const world = onlyParams ? activeWorld() : await resolveWorld();
      if (!onlyParams && !world) {
        toast.__show("Pick a world to roll random moodboards and profiles.", true, 12000);
        toast.__focusWorld();
        return;
      }
      const pool = onlyParams ? null : await poolOf(world);
      if (!onlyParams && pool?.error) return toast.__show(escapeHtml(pool.error), true);
      if (!onlyParams && (!pool || (!pool.profiles.length && !pool.boards.length))) {
        return toast.__show(`No profiles or moodboards in ${escapeHtml(worldName(world))} yet. Pick another world.`, true);
      }
      const level = levelOverride || R.levelOf(random.level);
      const out = rerunCommand({
        command: value,
        pool,
        srefs: [],
        sref: "keep",
        R,
        paramMode: levelOverride ? undefined : random.params,
        level,
        locks: R.locksOf(random, world),
      });
      if (onlyParams && out.command === value) return toast.__show("This prompt has no numeric style settings to vary.", true);
      if (!out.mix.codes.length && !onlyParams) return toast.__show("No compatible profiles or moodboards available. Check the level or world.", true);
      writeBar(area, out.command);
      area.focus();
      area.setSelectionRange(area.value.length, area.value.length);
      if (onlyParams) return toast.__show("Settings varied. Press Enter to send.");
      const names = pool.names || {};
      const label = (code) => `<b>${escapeHtml(names[code] || code)}</b>`;
      const locked = new Set(out.mix.locked || []);
      const tag = (code) => `${label(code)}${locked.has(code) ? " (locked)" : ""}`;
      const parts = [...out.mix.profiles.map(tag), ...out.mix.boards.map((code) => `${tag(code)} (moodboard)`)];
      const levelName = R.LEVELS.find((entry) => entry.key === level)?.label || "";
      toast.__show(`${levelName} · ${parts.join(" + ") || "no profile"} · Enter to send`);
    } catch (err) {
      toast.__show(escapeHtml(err?.message || "Could not randomize this prompt."), true);
    } finally {
      barRolling = false;
    }
  }

  const onKeyDown = (event) => {
    if (!alive() || !isOwner()) return;
    if (event.repeat || event.ctrlKey || event.metaKey || !event.altKey) return;
    if (event.code !== "KeyR") return;
    if (typeof event.getModifierState === "function" && event.getModifierState("AltGraph")) return;
    if (!isRerunPage(location.pathname)) return;
    const area = findTextarea();
    if (!area) return;
    const active = document.activeElement;
    if (active && active !== area && active !== document.body && active !== document.documentElement) {
      if (active.matches?.("input, textarea, select, [contenteditable='true']")) return;
    }
    event.preventDefault();
    event.stopPropagation();
    void randomizeImagineBar(event.shiftKey ? "wild" : null);
  };
  document.addEventListener("keydown", onKeyDown, true);
  cleanups.push(() => document.removeEventListener("keydown", onKeyDown, true));

  // ── Scan: one bar per job row, put back when Midjourney redraws ──

  const rows = new Map();
  const pending = new WeakSet();
  let relayout = true;
  function clearRows() {
    for (const [jobId, row] of rows) {
      unclamp(row.clampEl);
      sizes?.unobserve(row.img);
      dropTrigger(row.host);
      row.host.remove();
      hosts.delete(row.host);
      rows.delete(jobId);
    }
    for (const node of document.querySelectorAll(`.stg-rerun-host[data-stg-ext="${EXT_ID}"], .${TRIGGER_CLASS}[data-stg-ext="${EXT_ID}"]`)) node.remove();
  }

  function scan() {
    if (!alive()) return teardown();
    if (!claimOwnership()) return clearRows();
    // Create, Imagine, and individual folder feeds. Organize and Archive are
    // picture grids with no prompt beside them, so going there clears the bars.
    if (!isRerunPage(location.pathname)) return clearRows();
    const seen = new Set();
    const reach = globalScope.innerHeight * 2;
    const layout = relayout;
    relayout = false;
    for (const img of document.querySelectorAll("img[src*='cdn.midjourney.com/']")) {
      const jobId = jobIdOf(img);
      if (!jobId || seen.has(jobId)) continue;
      // Not drawn yet: looked at again once it has a size.
      const drawn = img.getBoundingClientRect();
      if (!(drawn.width > 0) || !(drawn.height > 0)) { pending.add(img); sizes?.observe(img); continue; }
      if (pending.delete(img) && !rows.has(jobId)) sizes?.unobserve(img);
      if (!isJobPicture(drawn) || inComposer(img)) continue;
      seen.add(jobId);
      const known = rows.get(jobId);
      if (known && known.root.isConnected && (!known.chips || known.chips.isConnected) && known.host.isConnected && (known.host.dataset.mode !== "float" || known.host.__trigger?.isConnected)) {
        if (layout) place(known.host, known);
        continue;
      }
      if (known) unclamp(known.clampEl);
      // Rows far off screen get their bar when they scroll near.
      const box = img.getBoundingClientRect();
      if (box.bottom < -reach || box.top > globalScope.innerHeight + reach) continue;
      const row = rowFor(img, jobId);
      // Pictures with no prompt or settings beside them (a grid view): no bar.
      if (!row || !row.chips) continue;
      // Never adopt a host node from another extension's isolated world.
      const host = known?.host && typeof known.host.__run === "function" ? known.host : makeHost(row);
      rows.set(jobId, { ...row, host });
      place(host, rows.get(jobId));
      sizes?.observe(row.img);
    }
    for (const [jobId, row] of rows) {
      if (!row.root.isConnected) {
        unclamp(row.clampEl);
        sizes?.unobserve(row.img);
        dropTrigger(row.host);
        row.host.remove();
        hosts.delete(row.host);
        rows.delete(jobId);
      }
    }
  }

  let scanTimer = null;
  const scanSoon = () => {
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scan();
    }, 500);
  };
  const observer = new MutationObserver((records) => {
    if (records.every((record) => [...record.addedNodes, ...record.removedNodes].every((node) => node.nodeType === 1 && (node.classList?.contains("stg-rerun-host") || node.classList?.contains(TRIGGER_CLASS) || node.classList?.contains("stg-bar-rand-toast"))))) return;
    scanSoon();
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  cleanups.push(() => observer.disconnect());
  const onResize = () => { relayout = true; scanSoon(); };
  // A row's height is set by its pictures, which load late: measure again
  // when a picture changes size (never on the row itself, which our own
  // shortening resizes).
  const sizes = typeof ResizeObserver === "function" ? new ResizeObserver(onResize) : null;
  cleanups.push(() => sizes?.disconnect());
  globalScope.addEventListener("resize", onResize);
  cleanups.push(() => globalScope.removeEventListener("resize", onResize));
  const onScroll = () => { closePanels(); scanSoon(); };
  globalScope.addEventListener("scroll", onScroll, { passive: true, capture: true });
  cleanups.push(() => globalScope.removeEventListener("scroll", onScroll, { capture: true }));

  const onStorage = (changes, area) => {
    if (area !== "local") return;
    let changed = false;
    if (changes[WORLD_KEY]) { settings.world = String(changes[WORLD_KEY].newValue || ""); changed = true; }
    if (changes[QUEUE_WORLD_KEY]) { settings.queueWorld = String(changes[QUEUE_WORLD_KEY].newValue || ""); changed = true; }
    if (changes[BATCH_KEY]) { settings.hasBatch = Boolean(changes[BATCH_KEY].newValue); changed = true; }
    if (changes[STORE.moodboard]) { settings.moodboard = changes[STORE.moodboard].newValue !== false; changed = true; }
    if (changes[STORE.sref]) { settings.sref = String(changes[STORE.sref].newValue || "keep"); changed = true; }
    if (changes[STORE.random]) { settings.random = Rz()?.randomSettings(changes[STORE.random].newValue) || settings.random; changed = true; }
    if (changed) {
      paintAll();
      scanSoon();
    }
  };
  try {
    chrome.storage.onChanged.addListener(onStorage);
    cleanups.push(() => chrome.storage.onChanged.removeListener(onStorage));
  } catch {
    // storage unavailable
  }

  function teardown() {
    for (const fn of cleanups.splice(0)) {
      try {
        fn();
      } catch {
        // already gone
      }
    }
    clearTimeout(scanTimer);
    clearTimeout(barToastTimer);
    if (barToast) { barToast.remove(); barToast = null; }
    for (const el of [...clamped.keys()]) unclamp(el);
    for (const host of hosts) { dropTrigger(host); host.remove(); }
    for (const node of document.querySelectorAll(`.${TRIGGER_CLASS}[data-stg-ext="${EXT_ID}"]`)) node.remove();
    if (document.documentElement?.getAttribute(OWNER_ATTR) === EXT_ID) {
      document.documentElement.removeAttribute(OWNER_ATTR);
      document.documentElement.removeAttribute(OWNER_PING);
      document.documentElement.removeAttribute(OWNER_SCORE);
    }
    hosts.clear();
    rows.clear();
  }
  globalScope.__stgMjRerun = { teardown };

  void readStore().then((stored) => {
    settings.world = String(stored[WORLD_KEY] || "");
    settings.queueWorld = String(stored[QUEUE_WORLD_KEY] || "");
    settings.hasBatch = Boolean(stored[BATCH_KEY]);
    settings.moodboard = stored[STORE.moodboard] !== false;
    settings.sref = String(stored[STORE.sref] || "keep");
    // No level saved yet: the old Moodboard switch decides (off = profiles only).
    const savedRandom = stored[STORE.random] || (stored[STORE.moodboard] === false ? { level: "p" } : null);
    settings.random = Rz()?.randomSettings(savedRandom) || settings.random;
    scan();
  });
})(typeof globalThis !== "undefined" ? globalThis : self);
