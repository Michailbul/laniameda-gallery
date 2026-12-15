// Image agent. Point at a generated picture on midjourney.com and press ⌥Z
// (or hold ⌥ and click the EDIT tag): a card opens beside the frame. Say what
// you want in plain words and press Enter: the agent writes the edit prompt
// and runs it on the image model (Seedream 5.5 unless you pick another), with
// the frame and every reference picture of the edit. ⌘↵ (or the Direct switch)
// sends your words to the model as they are. The gallery runs it on fal with
// its own keys; the takes come back into the card next to the source.
//
// The image model is the "thinking" model: it builds a controlled picture.
// Midjourney is the artistic one. So every take has To Midjourney (M): the take
// is described and the original frame's own codes are put back on it, and the
// command lands in the Imagine bar (never Enter) or the MJ Queue. A take can
// also be dragged straight into Midjourney's prompt box.
//
// Review: ←/→ pick a take, hold Space (or press the small source picture) to
// see the source, 1 keep (the gallery collection you are working in, and the
// Laniameda Studio project when one is picked), 2 drop, E edit this take
// further, R run again, G grow it, B put it in the Imagine bar as an image
// prompt, F send it to Studio as a waiting Seedance 2.5 draft.
// ⇧-click another frame on the page, or drag a picture in, to add a reference.
// Nothing here ever sends a Midjourney job.

(function registerMjFastHelper(globalScope) {
  "use strict";

  // ── Pure helpers (tested) ──

  // Beside the picture; over an edge only when neither side has room.
  function placeBeside(rect, view, size, gap = 12, margin = 10) {
    const roomRight = view.width - rect.right - gap - margin;
    const roomLeft = rect.left - gap - margin;
    let x;
    if (roomRight >= size.width) x = rect.right + gap;
    else if (roomLeft >= size.width) x = rect.left - gap - size.width;
    else if (roomRight >= roomLeft) x = view.width - size.width - margin;
    else x = margin;
    const y = Math.min(Math.max(margin, rect.top), Math.max(margin, view.height - size.height - margin));
    return { x: Math.round(Math.max(margin, x)), y: Math.round(y) };
  }

  const clean = (value) => String(value == null ? "" : value).replace(/\s+/g, " ").trim();

  // The bar text with a picture as the first image prompt. Image prompts lead
  // a Midjourney command; one already there is left where it is.
  function barWithImage(barText, url) {
    const text = clean(barText);
    if (!url) return text;
    if (text.split(" ").includes(url)) return text;
    return text ? `${url} ${text}` : `${url} `;
  }

  // The addresses to read a Midjourney tile from: the PNG original, the WebP,
  // then whatever the page rendered.
  function frameUrls(tile, rendered) {
    const out = [];
    if (tile && tile.jobId) {
      out.push(`https://cdn.midjourney.com/${tile.jobId}/0_${tile.index}.png`);
      out.push(`https://cdn.midjourney.com/${tile.jobId}/0_${tile.index}.webp`);
    }
    if (rendered && /^https:\/\//.test(rendered) && !out.includes(rendered)) out.push(rendered);
    return out;
  }

  // A picture address from a drop: uri-list first, then plain text, then an <img src> in the html.
  // The picture to edit must be a Midjourney one; a reference (`any`) can be any https picture.
  function urlFromDrop(drop, any = false) {
    const fromList = String(drop?.uri || "").split(/\r?\n/).map((line) => line.trim()).find((line) => line && !line.startsWith("#"));
    const fromText = clean(drop?.text);
    const fromHtml = /<img[^>]+src="([^"]+)"/i.exec(String(drop?.html || ""))?.[1];
    const fits = any ? /^https:\/\/[^\s"<>]+$/i : /^https:\/\/([a-z0-9-]+\.)*(midjourney\.com|mj\.run)\//i;
    for (const candidate of [fromList, fromText, fromHtml]) {
      if (candidate && fits.test(candidate)) return candidate.replace(/&amp;/g, "&");
    }
    return "";
  }

  // A Midjourney command as typed: image prompts at the head, the words, then every flag.
  function splitCommandText(text) {
    let rest = clean(text);
    const images = [];
    for (;;) {
      const match = /^(https?:\/\/\S+)\s*/.exec(rest);
      if (!match) break;
      images.push(match[1]);
      rest = rest.slice(match[0].length);
    }
    const at = rest.search(/(^|\s)--[a-z]/i);
    return { images, words: (at < 0 ? rest : rest.slice(0, at)).trim(), tail: at < 0 ? "" : rest.slice(at).trim() };
  }

  // The same command with a picture riding another way: "image" = image prompt
  // at the head, "sref" = first style reference, "none" = words only.
  function reattach(command, url, mode) {
    const parts = splitCommandText(command);
    if (!url) return clean(command);
    const images = parts.images.filter((entry) => entry !== url);
    let tail = parts.tail.replace(/(^|\s)--sref\s+([^-][^]*?)(?=\s--[a-z]|$)/i, (whole, lead, values) => {
      const kept = values.split(/\s+/).filter((value) => value && value.replace(/::-?[\d.]+$/, "") !== url);
      return kept.length ? `${lead}--sref ${kept.join(" ")}` : "";
    }).replace(/\s+/g, " ").trim();
    if (mode === "image") images.unshift(url);
    if (mode === "sref") {
      tail = /(^|\s)--sref\s/i.test(tail) ? tail.replace(/(^|\s)--sref\s+/i, (whole, lead) => `${lead}--sref ${url} `) : `${tail} --sref ${url}`.trim();
    }
    return [...images, parts.words, tail].filter(Boolean).join(" ");
  }

  // The codes after the words, one chip each. Style codes (--profile, --sref,
  // --p, moodboards) are the look; the rest are settings. Links are shortened,
  // and the take's own link reads "this take".
  function tailChips(tail, takeUrl = "") {
    return clean(tail).split(/\s+(?=--[a-z])/i).filter((part) => /^--[a-z]/i.test(part)).map((part) => {
      const [flag, ...values] = part.split(/\s+/);
      const short = values.map((value) => {
        const bare = value.replace(/::-?[\d.]+$/, "");
        if (!/^https?:\/\//.test(bare)) return value;
        return bare === takeUrl ? "this take" : `…${bare.replace(/[?#].*$/, "").slice(-12)}`;
      });
      return { flag, text: [flag, ...short].join(" "), look: /^--(profile|p|sref|sw|moodboard|personalize)$/i.test(flag), title: part };
    });
  }

  // The collections to keep into: the world's own shelves (every level under
  // it), or every collection when no world is picked. Each with its path.
  function folderChoices(folders, rootId) {
    const list = (folders || []).filter((folder) => folder && folder.id);
    const kids = new Map();
    for (const folder of list) {
      const key = folder.parent || "";
      if (!kids.has(key)) kids.set(key, []);
      kids.get(key).push(folder);
    }
    for (const group of kids.values()) group.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    const out = [];
    const walk = (parent, depth, path) => {
      if (depth > 6) return;
      for (const folder of kids.get(parent) || []) {
        const here = [...path, clean(folder.name) || "Untitled"];
        out.push({ id: folder.id, name: clean(folder.name) || "Untitled", depth, path: here.join(" › ") });
        walk(folder.id, depth + 1, here);
      }
    };
    if (rootId) walk(rootId, 0, []);
    else {
      const known = new Set(list.map((folder) => folder.id));
      for (const folder of list) if (folder.parent && !known.has(folder.parent)) { if (!kids.has("")) kids.set("", []); kids.get("").push(folder); }
      walk("", 0, []);
    }
    return out.slice(0, 400);
  }

  // Where a keep goes, in plain words (the card's line and the agent's context).
  function savesToText(world, folder, studio) {
    const gallery = [world, folder].filter(Boolean).join(" › ") || "the gallery";
    return studio ? `${gallery} + Studio · ${studio}` : gallery;
  }

  const inFlight = (run) => Boolean(run && (run.status === "queued" || run.status === "running"));
  const anyInFlight = (runs) => (runs || []).some(inFlight);

  // The takes on screen, newest run first, each with its run.
  function flattenTakes(runs) {
    const out = [];
    for (const run of runs || []) {
      for (const take of run.takes || []) out.push({ run, take, key: `${run._id}:${take.index}` });
    }
    return out;
  }

  // Runs are named in the order they ran (r1, r2 …) and takes r3t2, the same
  // names the agent uses, so "about r3t2" means one picture to both of you.
  function runNumbers(runs) {
    const ordered = [...(runs || [])].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    return new Map(ordered.map((run, i) => [run._id, i + 1]));
  }
  function takeName(numbers, ref) {
    const n = ref && numbers.get(ref.runId);
    return n ? `r${n}t${ref.index + 1}` : "";
  }
  // Resolve the writer's picture names in the same order as the server.
  // An omitted list uses the card's references. An empty list means none.
  function actionRefs(names, thread, runs) {
    if (!names) return undefined;
    const numbers = runNumbers(runs);
    return names.map((name) => {
      const text = name.trim();
      const image = /^image\s*(\d{1,2})$/i.exec(text);
      if (/^(the )?original$/i.test(text)) return thread.source;
      if (image) return thread.refs?.[Number(image[1]) - 2];
      if (/^https:\/\/\S+$/.test(text)) return { url: text };
      const entry = flattenTakes(runs).find(({ run, take }) =>
        takeName(numbers, { runId: run._id, index: take.index }) === text.toLowerCase());
      if (entry?.take.status === "done" && entry.take.url) return { url: entry.take.url };
      return undefined;
    });
  }
  // The most one agent answer may spend running an edit by itself (the
  // gallery's DEFAULT_AGENT_CAP_USD is the default; 0 = it only suggests).
  const CAP_CHOICES = [[0, "Nothing: it only suggests"], [0.2, "Up to $0.20 a send"], [0.5, "Up to $0.50 a send"], [1, "Up to $1 a send"], [2, "Up to $2 a send"], [5, "Up to $5 a send"], [10, "Up to $10 a send"]];
  const DEFAULT_CAP = 2;

  // The conversation as it happened: messages and runs in time order.
  // A run the agent started sits right under the answer that started it.
  function timelineOf(messages, runs) {
    const numbers = runNumbers(runs);
    const startedBy = new Map((messages || []).flatMap((message) => (message.runs?.length ? message.runs : message.ran ? [message.ran] : []).map((ran) => [ran.runId, message.createdAt || 0])));
    const runAt = (run) => Math.max(run.createdAt || 0, startedBy.has(run._id) ? startedBy.get(run._id) + 0.5 : 0);
    return [
      ...(messages || []).map((message) => ({ kind: "message", at: message.createdAt || 0, message })),
      ...(runs || []).map((run) => ({ kind: "run", at: runAt(run), run, n: numbers.get(run._id) })),
    ].sort((a, b) => a.at - b.at || (a.kind === "run" ? 1 : -1));
  }

  function stepSelection(count, current, delta) {
    if (!count) return -1;
    if (current < 0) return delta < 0 ? count - 1 : 0;
    return Math.min(count - 1, Math.max(0, current + delta));
  }

  // The plain line a Fantasy draft carries, so Michael sees where it came from.
  function fantasyNote(run) {
    const what = clean(run?.instruction).slice(0, 120);
    return `From Midjourney · ${run?.modelName || "fast helper"}${what ? `: ${what}` : ""}`.slice(0, 200);
  }

  // "now", "5 min", "2 h", "3 d" for the thread list.
  function ago(at, now = Date.now()) {
    const minutes = Math.max(0, Math.round((now - (at || now)) / 60000));
    if (minutes < 1) return "now";
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.round(minutes / 60);
    return hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} d`;
  }

  // One way to write money: cents, and the third digit only when it says something ($0.035).
  const usd = (n) => { const v = Number(n || 0); const s = v.toFixed(3); return `$${s.endsWith("0") ? v.toFixed(2) : s}`; };
  function priceText(perTake, count) {
    if (!(perTake > 0)) return "";
    return `~${usd(perTake * (count > 1 ? count : 1))}`;
  }

  // Merged, not replaced: a second load keeps the running copy's open/close hooks.
  globalScope.SaveToGalleryFastHelper = Object.assign(globalScope.SaveToGalleryFastHelper || {}, {
    placeBeside, barWithImage, frameUrls, urlFromDrop, anyInFlight, flattenTakes, stepSelection, fantasyNote, priceText, ago,
    runNumbers, takeName, actionRefs, timelineOf, CAP_CHOICES, splitCommandText, reattach, tailChips, folderChoices, savesToText,
  });

  const panelMode = typeof location !== "undefined" && location.protocol === "chrome-extension:" && location.pathname.endsWith("/image-edit.html");
  if (typeof document === "undefined" || typeof location === "undefined" || (!panelMode && !/(^|\.)midjourney\.com$/i.test(location.hostname))) return;
  if (globalScope.__saveToGalleryFastHelper) return;
  globalScope.__saveToGalleryFastHelper = true;

  // A reloaded extension leaves the old copy's nodes behind.
  document.querySelectorAll(".stg-fh-root, .stg-fh-tag, .stg-fh-ring, .stg-fh-toast, .stg-fh-dock, .stg-fh-all").forEach((node) => node.remove());

  const money = usd;
  const adapter = () => globalScope.SaveToGalleryMidjourney;
  const STORE = { model: "stgFhModel", count: "stgFhCount", section: "stgFhSection", world: "stgFhWorld", dockWorld: "stgMoodboardWorld", project: "stgFhFantasyProject", asRef: "stgFhFantasyAsRef",
    mode: "stgFhMode", folders: "stgFhFolderByWorld", lastPlace: "stgFhLastPlace", studio: "stgFhStudio", studioSent: "stgFhStudioSent", attach: "stgFhAttach", gallery: "stgFhGallery" };
  // How the take itself goes along: [value, button, tooltip, the line under the take].
  const ATTACH = [
    ["image", "Image reference", "Midjourney also sees the take, so the layout stays closest.", "goes in as an image reference"],
    ["sref", "Style reference", "The take is a second style reference: its colour and light, a freer layout.", "goes in as a style reference"],
    ["none", "Not at all", "Only the description and the original’s codes.", "is left out: words only"],
  ];
  const CARD_WIDTH = 432;
  const POLL_MS = 3000;
  const SECTIONS = [["scene", "Scene"], ["location", "Location"], ["character", "Character"], ["inspiration", "Inspiration"]];
  const FALLBACK_MODELS = [
    { id: "seedream-5.5", chip: "Seedream 5.5", name: "Seedream 5.5", hint: "Edit and restyle. Keeps the look of the frame.", default: true },
    { id: "krea-3", chip: "Krea 3", name: "Krea 3", hint: "The edit model. Keeps the frame, changes what you name." },
    { id: "gpt-flare", chip: "GPT 2.6", name: "GPT Image 2.6 Flare", hint: "Change one thing. Never for composing scenes." },
    { id: "nano-3", chip: "Nano 3", name: "Nano Banana 3", hint: "Object-level edits that keep the rest of the frame. Strong with many references." },
    { id: "nano-21", chip: "Nano 2.1", name: "Nano Banana 2.1", hint: "Good at keeping a face from a reference." },
    { id: "upscale-2k", chip: "Upscale 2K", name: "SeedVR2 upscale", hint: "Twice the size, same picture.", tool: true },
  ];
  const FALLBACK_TEMPLATES = [
    { key: "night", label: "Night", instruction: "Make it night: the same place and moment after dark, lit by its own lamps, windows and moonlight. Keep the composition, the camera and every person as they are." },
    { key: "wider", label: "Wider shot", instruction: "Pull the camera back to a wide shot of the same place: show more of the surroundings around the same subject, same light and same style." },
    { key: "face", label: "Close-up of the face", instruction: "A close-up of the main person's face from this frame: the same person, the same light and the same style, framed from the shoulders up." },
    { key: "clean", label: "Remove text and logos", instruction: "Remove every piece of text, lettering, watermark, signature and logo. Change nothing else." },
    { key: "angle", label: "Same place, other angle", instruction: "The same place and the same moment seen from another camera angle: a different camera position looking across the scene, same light and same style." },
    { key: "upscale", label: "Upscale 2K", instruction: "Upscale", model: "upscale-2k" },
  ];

  const alive = () => { try { return Boolean(chrome.runtime && chrome.runtime.id); } catch { return false; } };
  const ask = (action, payload = {}) => new Promise((resolve) => {
    if (!alive()) { resolve({ ok: false, error: "Extension reloaded. Refresh the page." }); return; }
    try {
      chrome.runtime.sendMessage({ action: `fast:${action}`, ...payload }, (res) => {
        const error = chrome.runtime.lastError?.message;
        resolve(error ? { ok: false, error } : res || { ok: false, error: "No answer." });
      });
    } catch (err) { resolve({ ok: false, error: String(err?.message || err) }); }
  });
  const local = (keys) => new Promise((resolve) => { try { chrome.storage.local.get(keys, (v) => resolve(v || {})); } catch { resolve({}); } });
  const setLocal = (value) => { try { chrome.storage.local.set(value); } catch { /* reloaded */ } };
  const esc = (value) => String(value ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const el = (tag, cls, html) => { const node = document.createElement(tag); if (cls) node.className = cls; if (html != null) node.innerHTML = html; return node; };
  const noFocusSteal = (node) => node.addEventListener("mousedown", (event) => { if (!event.target.closest("input, textarea, select")) event.preventDefault(); });

  // ── Which picture ──

  let pointer = { x: -1, y: -1 };
  document.addEventListener("pointermove", (event) => { pointer = { x: event.clientX, y: event.clientY }; }, { capture: true, passive: true });

  const isOurs = (node) => Boolean(node && node.closest && node.closest(".stg-fh-root, .stg-fh-tag, .stg-fh-dock, .stg-fh-all"));

  function mediaAt(x, y) {
    const mj = adapter();
    if (!mj || x < 0) return null;
    const candidates = [];
    for (const node of document.querySelectorAll("img")) {
      if (isOurs(node)) continue;
      const rect = node.getBoundingClientRect();
      if (rect.width < 96 || rect.height < 96) continue;
      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) continue;
      if (!mj.isMidjourneyMediaUrl(mj.getMediaUrl(node))) continue;
      candidates.push(node);
    }
    if (candidates.length <= 1) return candidates[0] || null;
    for (const node of document.elementsFromPoint(x, y)) {
      if (isOurs(node)) continue;
      const hit = candidates.find((candidate) => node === candidate || node.contains(candidate));
      if (hit) return hit;
    }
    return candidates[0];
  }

  function mainMedia() {
    const mj = adapter();
    if (!mj || !mj.getJobPageSelection(location.href)) return null;
    let best = null;
    for (const node of document.querySelectorAll("img")) {
      if (isOurs(node)) continue;
      const rect = node.getBoundingClientRect();
      const area = rect.width * rect.height;
      if (rect.width < 200 || rect.height < 200 || !mj.isMidjourneyMediaUrl(mj.getMediaUrl(node))) continue;
      if (rect.bottom < 0 || rect.top > innerHeight) continue;
      if (!best || area > best.area) best = { node, area };
    }
    return best?.node || null;
  }

  function sourceOf(node) {
    const mj = adapter();
    const rendered = mj.getMediaUrl(node);
    const tile = mj.getSaveSelection(rendered, location.href);
    return {
      key: tile ? `${tile.jobId}-${tile.index}` : rendered,
      rendered,
      tile,
      urls: frameUrls(tile, rendered),
      pageUrl: tile ? `https://www.midjourney.com/jobs/${tile.jobId}?index=${tile.index}` : location.href,
      aspect: node.naturalWidth && node.naturalHeight ? node.naturalWidth / node.naturalHeight : 16 / 9,
      command: "",
      upload: null,
    };
  }

  function readCommand(source) {
    const mj = adapter();
    if (!source.tile || !mj?.collectSaveMetadata) return Promise.resolve("");
    return mj.collectSaveMetadata({
      imageUrl: source.urls[0],
      pageUrl: location.href,
      lightboxRoot: document.querySelector("#lightboxPrompt"),
      readPageJob: (jobId) => new Promise((resolve) => {
        try { chrome.runtime.sendMessage({ action: "readMidjourneyPageJob", jobId }, (res) => { void chrome.runtime.lastError; resolve(res || null); }); } catch { resolve(null); }
      }),
    }).then((collected) => { source.meta = collected?.metadata || null; return clean(collected?.promptText || ""); }).catch(() => "");
  }

  // ── The bar ──

  function findBar() {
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
  function writeBar(text, quiet = false) {
    const area = findBar();
    if (!area) return { ok: false, error: "No Imagine bar on this page. Open Create." };
    const previous = area.value;
    globalScope.SaveToGalleryMoodboardDock?.holdSticky?.();
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    if (setter) setter.call(area, text); else area.value = text;
    const tracker = area._valueTracker;
    if (tracker && typeof tracker.setValue === "function") tracker.setValue(previous);
    area.dispatchEvent(new Event("input", { bubbles: true }));
    area.dispatchEvent(new Event("change", { bubbles: true }));
    if (!quiet) { area.focus(); area.setSelectionRange(text.length, text.length); }
    return { ok: true };
  }

  // ── DOM ──

  const ring = el("div", "stg-fh-ring");
  const tag = el("div", "stg-fh-tag", "<i></i>Edit<kbd>⌥Z</kbd>");
  const toast = el("div", "stg-fh-toast");
  const root = el("div", "stg-fh-root");
  root.tabIndex = -1;
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label", "Image edit");
  root.innerHTML = `
    <div class="stg-fh-head">
      <div class="stg-fh-name"><i></i>Image agent</div>
      <select class="stg-fh-threads" aria-label="Edit threads" title="This edit and earlier ones, on any of your browsers"><option value="">Earlier edits…</option></select>
      <button type="button" class="stg-fh-gear" title="What the agent may do" aria-expanded="false"><svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M2 4.5h7M12 4.5h2M2 11.5h2M7 11.5h7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="10.5" cy="4.5" r="1.8" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="5.5" cy="11.5" r="1.8" fill="none" stroke="currentColor" stroke-width="1.5"/></svg></button>
      <button type="button" class="stg-fh-x" title="Close (Esc)">×</button>
    </div>
    <div class="stg-fh-settings" hidden>
      <label><span>Runs edits without asking</span><select class="stg-fh-cap" aria-label="What the agent may run by itself" title="The most one answer may spend running an edit by itself"></select></label>
      <label><span>Prompts written by</span><select class="stg-fh-writer" aria-label="Prompt writer" title="Who writes the prompts. If it does not answer, the next one takes over."></select></label>
      <label class="stg-fh-check" title="Let the agent read your gallery: worlds, style locks, characters, the Midjourney Queue"><span>Gallery</span><input type="checkbox" class="stg-fh-gallery"><em>The agent reads your worlds, styles and queue</em></label>
    </div>
    <div class="stg-fh-body">
      <div class="stg-fh-mini"><div class="stg-fh-mini-in"><img alt=""><b></b><span></span><button type="button" class="stg-fh-mini-keep"></button><button type="button" class="stg-fh-mini-mj"><kbd>M</kbd>To Midjourney</button></div></div>
      <div class="stg-fh-source-drop" tabindex="0">Drop a Midjourney image here<br><span>or press ⌥Z on a frame on midjourney.com</span></div>
      <div class="stg-fh-stage">
        <img class="stg-fh-main" alt="" draggable="false">
        <div class="stg-fh-pip" title="The picture this edit works on. Press and hold it (or hold Space) to see it full size."><img alt="" draggable="false"></div>
        <button type="button" class="stg-fh-chip"></button>
        <div class="stg-fh-draghint"><i></i><span>Drag into Midjourney</span></div>
        <div class="stg-fh-wait"><span class="stg-fh-spin"></span><span></span></div>
      </div>
      <div class="stg-fh-takes"></div>
      <div class="stg-fh-acts"></div>
      <div class="stg-fh-dest" hidden>
        <label><span>World</span><select class="stg-fh-world" aria-label="World"></select></label>
        <label><span>Collection</span><select class="stg-fh-folder" aria-label="Collection"></select></label>
        <label><span>Kind</span><select class="stg-fh-section" aria-label="What the piece is"></select></label>
        <label><span>Also in Laniameda Studio</span><select class="stg-fh-studio" aria-label="Laniameda Studio project" title="A keep also lands in this Laniameda Studio project's library"></select></label>
      </div>
      <div class="stg-fh-mj"></div>
      <div class="stg-fh-fantasy"></div>
      <div class="stg-fh-chatlog" role="log" aria-label="Edit conversation"></div>
    </div>
    <div class="stg-fh-foot">
      <div class="stg-fh-line"></div>
      <div class="stg-fh-tpls"></div>
      <div class="stg-fh-composer">
        <div class="stg-fh-refs"></div>
        <textarea class="stg-fh-idea" rows="2" maxlength="6000" spellcheck="false" autocomplete="off"></textarea>
        <div class="stg-fh-bar">
          <div class="stg-fh-mode" role="group" aria-label="Who reads your words"><button type="button" data-mode="agent" title="The agent writes the edit prompt and runs it (Tab switches)">Agent</button><button type="button" data-mode="direct" title="Your words go to the image model as they are (Tab switches)">Direct</button></div>
          <select class="stg-fh-modelsel" aria-label="Image model" title="The image model that makes the takes (1–4 while the line is empty)"></select>
          <div class="stg-fh-count" title="How many takes (⇧1–⇧4)"></div>
          <button type="button" class="stg-fh-go" title="Send (Enter)">Send</button>
        </div>
      </div>
      <div class="stg-fh-keys"></div>
    </div>`;

  const $ = (selector) => root.querySelector(selector);
  const ui = {
    threads: $(".stg-fh-threads"), sourceDrop: $(".stg-fh-source-drop"), body: $(".stg-fh-body"), gear: $(".stg-fh-gear"),
    mini: $(".stg-fh-mini"), miniImg: $(".stg-fh-mini img"), miniName: $(".stg-fh-mini b"), miniNote: $(".stg-fh-mini span"), miniKeep: $(".stg-fh-mini-keep"), miniMj: $(".stg-fh-mini-mj"),
    chatlog: $(".stg-fh-chatlog"), gallery: $(".stg-fh-gallery"), writer: $(".stg-fh-writer"),
    cap: $(".stg-fh-cap"), mj: $(".stg-fh-mj"), mode: $(".stg-fh-mode"), modelsel: $(".stg-fh-modelsel"),
    folder: $(".stg-fh-folder"), section: $(".stg-fh-section"), studio: $(".stg-fh-studio"), dest: $(".stg-fh-dest"),
    settings: $(".stg-fh-settings"), draghint: $(".stg-fh-draghint"),
    world: $(".stg-fh-world"), stage: $(".stg-fh-stage"), main: $(".stg-fh-main"), pip: $(".stg-fh-pip"), pipImg: $(".stg-fh-pip img"),
    chip: $(".stg-fh-chip"), wait: $(".stg-fh-wait"), takes: $(".stg-fh-takes"), acts: $(".stg-fh-acts"),
    fantasy: $(".stg-fh-fantasy"), idea: $(".stg-fh-idea"), go: $(".stg-fh-go"), tpls: $(".stg-fh-tpls"),
    count: $(".stg-fh-count"), refs: $(".stg-fh-refs"), line: $(".stg-fh-line"), keys: $(".stg-fh-keys"),
  };

  const mount = () => {
    if (!alive()) { teardown(); return false; }
    for (const node of [ring, tag, toast, root]) if (!node.isConnected) (panelMode ? document.body : document.documentElement).appendChild(node);
    return true;
  };
  function teardown() {
    for (const node of [ring, tag, toast, root, dock, all]) node.remove();
    state.open = false;
  }

  const state = {
    thread: null, threads: [], threadReady: null, chatting: false,
    open: false, node: null, source: null, catalog: null, models: FALLBACK_MODELS, templates: FALLBACK_TEMPLATES,
    model: "seedream-5.5", count: 1, section: "scene", worlds: [], worldKey: "", refs: [],
    runs: [], sel: -1, comparing: false, fantasyOpen: false, projects: null, project: "", asRef: false, motion: "",
    busy: false, href: location.href,
    origin: null, // the picture the edit started from (the first tile of the strip)
    mode: "agent", // agent: the agent writes and runs the edit; direct: the words go to the model as typed
    folders: [], folderByWorld: {}, studio: "", studioSent: {}, galleryPref: true,
    attach: "image", mjOpen: false, queued: new Set(), writer: null, destOpen: false, sourceKept: false, lastPlace: null,
  };
  // What is in flight, per picture (the frame an edit started from): you can give
  // one picture a task, move to the next and give it another while the first works.
  const pendingBy = new Map(); // origin key → "chat" | "run"
  const pendKey = () => state.origin?.key || state.source?.key || "";
  delete state.busy; delete state.chatting;
  Object.defineProperty(state, "busy", { get: () => pendingBy.get(pendKey()) === "run", enumerable: true });
  Object.defineProperty(state, "chatting", { get: () => pendingBy.get(pendKey()) === "chat", enumerable: true });
  const requestKeys = new Map(); // thread id → the send key of a run not yet confirmed
  const recreated = new Map(); // take key → { status, command, attach, error, wrote, inBar, queued }
  const bySource = new Map(); // source key → runs started on it this session

  function framePayload(source) {
    return { url: source.upload?.url || source.rendered, ...(source.upload || {}),
      ...(source.tile ? { mjJobId: source.tile.jobId, mjIndex: source.tile.index } : {}),
      ...(source.pageUrl ? { pageUrl: source.pageUrl } : {}), ...(source.command ? { prompt: source.command.slice(0, 6000) } : {}) };
  }
  function sourceFromFrame(frame, key) {
    return { key: key || `run:${frame.parentRunId}:${frame.parentIndex}`, rendered: frame.url, tile: frame.mjJobId ? { jobId: frame.mjJobId, index: frame.mjIndex || 0 } : null,
      urls: [], pageUrl: frame.pageUrl, command: frame.prompt || "", aspect: frame.width && frame.height ? frame.width / frame.height : 16 / 9, upload: { ...frame } };
  }
  function paintChat() {
    ui.gallery.checked = state.thread ? Boolean(state.thread.galleryEnabled) : state.galleryPref;
    paintThreadBar();
    paintPrice();
    const cap = state.thread?.agentCapUsd ?? DEFAULT_CAP;
    if (!ui.cap.options.length) ui.cap.replaceChildren(...CAP_CHOICES.map(([value, label]) => new Option(label, String(value))));
    ui.cap.value = String(CAP_CHOICES.some(([value]) => value === cap) ? cap : DEFAULT_CAP);
    // The conversation: your messages, the agent's answers and every run with its takes.
    const timeline = state.thread ? timelineOf(state.thread.messages, state.runs) : [];
    const numbers = runNumbers(state.runs);
    ui.chatlog.classList.toggle("stg-fh-has", timeline.length > 0);
    ui.chatlog.replaceChildren(...timeline.map((item) => item.kind === "run" ? runRow(numbers, item.run, item.n) : messageRow(numbers, item.message)));
    // Something new was said or run: bring it into view above the composer.
    if (timeline.length !== paintChat.count && paintChat.count !== undefined && timeline.length) {
      requestAnimationFrame(() => ui.chatlog.lastElementChild?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
    }
    paintChat.count = timeline.length;
    paintSettings();
    scheduleLayout();
  }
  // The gear says what is set, so it rarely needs opening.
  function paintSettings() {
    const cap = Number(ui.cap.value);
    const writer = ui.writer.selectedOptions?.[0]?.textContent || "";
    ui.gear.title = [cap > 0 ? `The agent runs edits up to $${cap.toFixed(2)} by itself` : "The agent only suggests", writer ? `writes on ${writer}` : "", ui.gallery.checked ? "reads the gallery" : "does not read the gallery"].filter(Boolean).join(" · ");
  }
  ui.gear.addEventListener("click", () => {
    const open = ui.settings.hidden;
    ui.settings.hidden = !open; ui.gear.setAttribute("aria-expanded", String(open)); ui.gear.classList.toggle("stg-fh-on", open);
    paintKeys();
    scheduleLayout();
  });
  function chatButton(label, onClick, cls = "") {
    const button = el("button", cls); button.type = "button"; button.textContent = label;
    button.addEventListener("click", onClick); return button;
  }
  function takeOf(ref) {
    const owner = ref && state.runs.find((item) => item._id === ref.runId);
    const take = owner?.takes.find((item) => item.index === ref.index);
    return owner && take ? { run: owner, take } : null;
  }
  // Show a take on the stage.
  function showTake(ref) {
    const i = takes().findIndex((entry) => entry.run._id === ref.runId && entry.take.index === ref.index);
    if (i >= 0) pickTake(i);
  }
  // A take in the conversation: click shows it and makes your next message about it.
  function takeThumb(numbers, owner, take) {
    const ref = { runId: owner._id, index: take.index };
    const done = take.status === "done";
    const staged = selected();
    const onStage = Boolean(done && staged && staged.run._id === owner._id && staged.take.index === take.index);
    const thumb = el("button", `stg-fh-tthumb stg-fh-tthumb--${take.status === "error" ? "error" : take.review || "pending"}${onStage ? " stg-fh-tthumb--stage" : ""}`,
      done ? `<img alt="" src="${esc(take.thumbUrl || take.url || "")}">` : take.status === "error" ? "<i>!</i>" : `<span class="stg-fh-spin"></span>`);
    thumb.type = "button";
    thumb.append(el("em", "", esc(takeName(numbers, ref))));
    if (onStage) thumb.append(el("strong", "", "Editing this"));
    thumb.title = onStage ? "On the stage: your next words are about it" : done ? "Pick it: your next words are about it" : take.error || "Still running";
    if (done) {
      thumb.addEventListener("click", () => { showTake(ref); ui.idea.focus(); });
      dragTake(thumb, take, takeName(numbers, ref));
    }
    return thumb;
  }
  function runRow(numbers, owner, n) {
    const row = el("div", "stg-fh-runrow");
    const from = owner.source?.parentRunId ? takeName(numbers, { runId: owner.source.parentRunId, index: owner.source.parentIndex || 0 }) : "";
    const cost = owner.costUsd ?? owner.estimateUsd;
    row.append(el("div", "stg-fh-runhead", `<b>r${n}</b><span>${esc(owner.modelName)}${from ? ` · from <i>${esc(from)}</i>` : ""}</span><small>${Number.isFinite(cost) ? esc(money(cost)) : ""}</small>`));
    // The prompt the model got: one line, opened on a click.
    const prompt = el("button", "stg-fh-runprompt", `<span>${esc(owner.instruction)}</span><i>More</i>`);
    prompt.type = "button"; prompt.title = "The edit prompt the model got";
    noFocusSteal(prompt);
    prompt.addEventListener("click", () => { const open = prompt.classList.toggle("stg-fh-open"); prompt.lastElementChild.textContent = open ? "Less" : "More"; });
    row.append(prompt);
    const strip = el("div", `stg-fh-tstrip stg-fh-tstrip--${Math.min(4, owner.takes.length)}`);
    const first = owner.takes.find((take) => take.width && take.height);
    strip.style.setProperty("--fh-take-aspect", String(first ? first.width / first.height : state.source?.aspect || 16 / 9));
    strip.append(...owner.takes.map((take) => takeThumb(numbers, owner, take)));
    row.append(strip);
    return row;
  }
  function messageRow(numbers, message) {
    const row = el("div", `stg-fh-message stg-fh-message--${message.role}`);
    const label = el("b"); label.textContent = message.role === "michael" ? "You" : "Agent";
    const text = el("p"); text.textContent = message.text;
    row.append(label);
    const about = message.take && takeOf(message.take);
    if (about) {
      const chip = el("button", "stg-fh-aboutchip", `<img alt="" src="${esc(about.take.thumbUrl || about.take.url || "")}"><span>${esc(takeName(numbers, message.take))}</span>`);
      chip.type = "button"; chip.addEventListener("click", () => showTake(message.take)); row.append(chip);
    }
    row.append(text);
    const buttons = el("div", "stg-fh-msgacts");
    if (message.prompt && !message.ran) buttons.append(chatButton("Edit this prompt", () => { ui.idea.value = message.prompt; setMode("direct"); ui.idea.focus(); void saveThread({ draft: message.prompt }).catch(() => {}); }));
    let first = true;
    for (const [i, action] of (message.actions || []).entries()) {
      if (action.type === "run") {
        // Older answers name only their first run (ran); newer ones mark each action with its run.
        const ran = action.runId || (first && !message.runs && message.ran); first = false;
        if (!ran && !action.after) {
          const on = action.take ? ` on ${takeName(numbers, action.take)}` : action.original ? " on the original" : "";
          buttons.append(chatButton(`Run it${on}`, (event) => { event.currentTarget.disabled = true; void runAction(action); }, "stg-fh-primary"));
        }
      } else if (action.type === "queue") {
        const inQueue = state.queued.has(`${message.id}:${i}`);
        buttons.append(chatButton(inQueue ? "In the Midjourney Queue" : "Add to Midjourney Queue", (event) => void queueAction(message, i, action, event.currentTarget), inQueue ? "stg-fh-done" : ""));
      } else if (action.type === "recreate") {
        if (!takeOf(action.take)) continue;
        buttons.append(chatButton(`${takeName(numbers, action.take)} to Midjourney`, () => { showTake(action.take); void toMidjourney({ attach: action.attach, note: action.note }); }, "stg-fh-primary"));
      } else if (action.type === "grow") {
        const found = action.take && takeOf(action.take);
        buttons.append(chatButton(`Grow ${found ? takeName(numbers, action.take) : "the original"}`, () => void growFrom(found, action.idea)));
      } else if (action.type === "save") {
        const found = takeOf(action.take);
        const kept = found?.take.review === "kept";
        const name = takeName(numbers, action.take);
        buttons.append(chatButton(kept ? `${name} is in the gallery` : `Save ${name} to gallery`, (event) => void saveAction(action, event.currentTarget), kept ? "stg-fh-done" : ""));
      }
    }
    if (message.role === "michael" && !state.thread.messages.some(entry => entry.id === `${message.id}:answer`)) {
      const retry = chatButton("Ask again", () => void chat(message.id)); retry.disabled = state.chatting; buttons.append(retry);
    }
    if (buttons.childNodes.length) row.append(buttons);
    if (message.skipped) row.append(el("small", "", esc(`Not run by itself: ${message.skipped}`)));
    if (message.reads?.length) row.append(el("small", "", esc(`Read in the gallery: ${[...new Set(message.reads)].join(", ")}`)));
    return row;
  }
  // The agent's offers, done on your click.
  function runAction(action) {
    const found = action.take && takeOf(action.take);
    const refs = actionRefs(action.refs, state.thread, state.runs);
    if ((action.take && (!found?.take.url || found.take.status !== "done")) || refs?.some((ref) => !ref?.url && !ref?.r2Key)) {
      setLine("A requested picture is unavailable. Check the references before running.", "err");
      paintChat();
      return;
    }
    const source = found ? sourceOfTake(found.run, found.take)
      : action.original ? sourceFromFrame(state.thread.source, state.thread.key) : undefined;
    return run({ instruction: action.prompt, model: action.model || state.model, count: action.count || 1,
      source, refs: refs?.map((ref) => refFromThread(ref).upload) });
  }
  async function queueAction(message, i, action, button) {
    if (state.queued.has(`${message.id}:${i}`)) return;
    if (button) button.disabled = true;
    const found = action.take && takeOf(action.take);
    const title = clean(state.thread?.title || "").slice(0, 60) || "Image edit";
    const res = await ask("queue", {
      batch: `Image edits · ${title}`, world: state.worldKey || undefined,
      item: { ingestKey: `edit:${message.id}:${i}`, title: action.title || undefined, prompt: action.prompt,
        ...(found ? { imagePrompts: [{ url: found.take.url, label: takeName(runNumbers(state.runs), action.take) }] } : {}),
        ...(action.profileCodes?.length ? { profileCodes: action.profileCodes } : {}), ...(action.params ? { params: action.params } : {}),
        note: "From the image edit conversation." },
    });
    if (!res?.ok) { if (button) button.disabled = false; setLine(esc(res?.error || "Could not add it to the queue."), "err"); return; }
    state.queued.add(`${message.id}:${i}`);
    setLine("Added to your Midjourney Queue. Send it from there.");
    paintChat();
  }
  async function saveAction(action, button) {
    const found = takeOf(action.take);
    if (!found || found.take.review === "kept") return;
    button.disabled = true;
    await keepTake(found, action.section);
    button.disabled = false;
    paintChat();
  }
  // The head's menu: this edit, earlier ones (cloud, any browser), and what can be done with this one.
  function paintThreadBar() {
    ui.sourceDrop.hidden = !panelMode || Boolean(state.source);
    root.classList.toggle("stg-fh-empty", !state.source);
    paintThreads();
  }
  const threadLabel = (thread) => {
    const title = clean(thread.title) && thread.title !== "Midjourney edit" ? clean(thread.title) : "Untitled edit";
    return title.length > 34 ? `${title.slice(0, 33)}…` : title;
  };
  function paintThreads() {
    const current = state.thread && !state.threads.some((thread) => thread.id === state.thread._id)
      ? [{ id: state.thread._id, title: state.thread.title, updatedAt: state.thread.updatedAt }] : [];
    const list = [...current, ...state.threads];
    const nodes = [new Option(state.thread ? "This edit" : list.length ? "Earlier edits…" : "New edit", ""), new Option("All edits with their pictures… (⌥⇧Z)", "__all")];
    if (state.thread) {
      const own = document.createElement("optgroup"); own.label = "This edit";
      own.append(new Option("Start a new edit of this picture", "__new"));
      if (state.source?.upload?.parentRunId) own.append(new Option("Go back to editing the original", "__original"));
      own.append(new Option("Delete this edit…", "__forget"));
      nodes.push(own);
    }
    if (list.length) {
      const earlier = document.createElement("optgroup"); earlier.label = "Your edits";
      earlier.append(...list.map((thread) => new Option(threadLabel(thread), thread.id)));
      nodes.push(earlier);
    }
    ui.threads.replaceChildren(...nodes);
    ui.threads.value = state.thread?._id || "";
  }
  async function loadThreads() {
    const res = await ask("threadList");
    if (!res?.ok) return;
    state.threads = res.threads || [];
    paintThreads();
  }
  // replaceDraft: the thread's draft replaces what is typed (picking another
  // thread, or a reply from another browser); otherwise typing is never lost.
  function adoptThread(thread, runs, keepSource, replaceDraft = false, keepRefs = false) {
    state.thread = thread;
    state.model = thread.model; state.count = Math.min(4, thread.count); state.worldKey = thread.world || state.worldKey || "";
    // Only words still waiting to be sent come back; an instruction that already ran is history.
    if (replaceDraft) ui.idea.value = (runs || []).some((run) => run.instruction === thread.draft) ? "" : thread.draft;
    const restored = sourceFromFrame(thread.activeSource, thread.activeSource.parentRunId ? undefined : thread.key);
    if (keepSource && state.source) Object.assign(state.source, restored); else state.source = restored;
    state.origin = thread.activeSource.parentRunId ? sourceFromFrame(thread.source, thread.key) : state.source;
    state.runs = runs || [];
    // Back on the take that was being worked on, else the newest one.
    const active = thread.activeSource.parentRunId ? takes().findIndex((entry) => entry.run._id === thread.activeSource.parentRunId && entry.take.index === (thread.activeSource.parentIndex || 0)) : -1;
    state.sel = active >= 0 ? active : state.runs.length ? 0 : -1;
    if (!keepRefs) state.refs = (thread.refs || []).map(refFromThread);
    state.fantasyOpen = false; state.mjOpen = false;
    setLocal({ stgImageEditLastThread: thread._id });
    tracker.seen(thread._id);
    paintChat(); paintSource(); paintRefs(); paintWorlds(); paintControls(); paintAll(); pollSoon();
  }
  // A reference as the thread keeps it ↔ as the card holds it.
  function refFromThread(ref) {
    const tile = ref.mjJobId ? { jobId: ref.mjJobId, index: ref.mjIndex || 0 } : null;
    return { key: tile ? `${tile.jobId}-${tile.index}` : ref.url, preview: ref.url, urls: [ref.url], tile, label: ref.label || "",
      upload: { ...(ref.r2Key ? { r2Key: ref.r2Key } : { url: ref.url }), ...(tile ? { mjJobId: tile.jobId, mjIndex: tile.index } : {}) } };
  }
  async function refsForThread(list = state.refs) {
    await refPayloads(list);
    return list.map((ref) => ({ url: /^https:\/\//.test(ref.preview) ? ref.preview : ref.urls[0], ...(ref.upload?.r2Key ? { r2Key: ref.upload.r2Key } : {}),
      ...(ref.tile ? { mjJobId: ref.tile.jobId, mjIndex: ref.tile.index } : {}), ...(ref.label ? { label: ref.label } : {}) })).filter((ref) => /^https:\/\//.test(ref.url || ""));
  }
  let refsTimer;
  // References belong to the edit: saved with it, so the agent's runs carry them too.
  function saveRefs() {
    clearTimeout(refsTimer);
    const id = state.thread?._id;
    if (!id) return;
    refsTimer = setTimeout(() => { void refsForThread().then((refs) => saveThread({ refs }, id)).catch((error) => setLine(esc(error.message), "err")); }, 300);
  }
  // Opening another edit is always allowed: what runs on this one keeps going (the dock watches it).
  async function loadThread(id) {
    const res = await ask("threadRead", { id });
    if (!res?.ok) { setLine(esc(res?.error || "Could not reopen the edit."), "err"); return; }
    if (state.thread?._id !== id) handOff();
    state.node = null;
    state.open = true; mount(); root.classList.add("stg-fh-show", "stg-fh-in");
    adoptThread(res.thread, res.runs, false, true);
    state.threadReady = Promise.resolve();
    void loadThreads(); layout(); toNewest();
  }
  // Opening a picture only looks for its thread: a reopened frame resumes its
  // last selected take, with every earlier run. Nothing is created until Run
  // or Ask (threadFor), so looking at frames leaves no empty threads behind.
  async function lookupThread(source) {
    const res = await ask("threadFind", { key: source.key });
    if (!res?.ok || !res.thread || state.source !== source || state.thread) return;
    adoptThread(res.thread, res.runs, !res.thread.activeSource.parentRunId);
    void loadThreads(); toNewest();
  }
  // A thread with runs opens on its newest entry, the take pinned above it.
  function toNewest() {
    if (!state.runs.length) return;
    requestAnimationFrame(() => { ui.body.scrollTop = ui.body.scrollHeight; placeMini(); });
  }
  function ensureThread(source) {
    return lookupThread(source).catch(() => {});
  }
  // The picture's thread, created on its first Run or Ask. It also works for a
  // picture you already moved away from: the thread is made, just not shown.
  async function threadFor(source) {
    if (source === state.source) {
      await state.threadReady;
      if (state.thread && source === state.source) return state.thread;
    }
    if (source.thread) return source.thread;
    if (source.creating) return source.creating;
    source.creating = (async () => {
      const upload = source.upload?.r2Key || source.upload?.url ? source.upload : await prepareSource(source);
      if (!source.command) source.command = await readCommand(source);
      source.upload = { ...(source.upload || {}), ...upload };
      const res = await ask("threadCreate", { body: { key: source.key, source: framePayload(source) } });
      if (!res?.ok || !res.thread) throw new Error(res?.error || "Could not save the edit thread.");
      source.thread = res.thread;
      if (state.source === source && !state.thread) {
        // A thread found by key may already have runs: read them in.
        const full = res.thread.runIds?.length ? await ask("threadRead", { id: res.thread._id }) : null;
        if (state.source === source && !state.thread) {
          const pending = state.refs.length > 0;
          adoptThread(full?.ok ? full.thread : res.thread, full?.ok ? full.runs : state.runs, true, false, pending);
          // What was set before the thread existed goes in with it.
          const first = { ...(pending ? { refs: await refsForThread() } : {}), ...(state.thread.galleryEnabled !== state.galleryPref ? { galleryEnabled: state.galleryPref } : {}),
            ...(state.worldKey && state.thread.world !== state.worldKey ? { world: state.worldKey } : {}) };
          if (Object.keys(first).length) await saveThread(first, res.thread._id);
        }
      }
      void loadThreads();
      return state.thread?._id === res.thread._id ? state.thread : res.thread;
    })();
    try { return await source.creating; } finally { source.creating = null; }
  }
  async function saveThread(patch, id = state.thread?._id) {
    if (!id) return;
    const res = await ask("threadUpdate", { body: { id, ...patch } });
    if (!res?.ok) throw new Error(res?.error || "Could not save the edit.");
    if (state.thread?._id === id) { state.thread = res.thread; paintChat(); }
    return res.thread;
  }
  let draftTimer;
  function saveControls() {
    clearTimeout(draftTimer);
    const id = state.thread?._id;
    if (!id) return;
    const patch = { draft: ui.idea.value, model: state.model, count: state.count, world: state.worldKey };
    draftTimer = setTimeout(() => { void saveThread(patch, id).catch(error => setLine(esc(error.message), "err")); }, 400);
  }
  async function chat(retryId) {
    if (state.chatting) return;
    const text = retryId ? state.thread?.messages.find(message => message.id === retryId)?.text : ui.idea.value.trim(); if (!text) { ui.idea.focus(); return; }
    if (!state.source) { setLine("Open an image first.", "err"); return; }
    // Everything the message needs is read now, so you can move to another picture while it works.
    const source = state.source;
    const key = pendKey();
    const here = () => pendKey() === key;
    const snap = { model: state.model, count: state.count, world: state.worldKey, refs: state.refs.slice(), savesTo: savesTo(), frame: framePayload(source),
      title: clean(state.thread?.title || source.command || "").slice(0, 80), image: source.upload?.url || source.rendered };
    const shown = selected();
    const about = !retryId && shown?.take.status === "done" ? { runId: shown.run._id, index: shown.take.index } : null;
    pendingBy.set(key, "chat"); paintChat();
    if (!retryId) ui.idea.value = "";
    setLine("<span class='stg-fh-spin'></span><span>The agent is looking… You can open another picture meanwhile.</span>");
    let id;
    try { id = (await threadFor(source))._id; } catch (error) {
      pendingBy.delete(key); if (!retryId && here() && !ui.idea.value) ui.idea.value = text;
      if (here()) { paintChat(); setLine(esc(error?.message || error), "err"); } else showToast(`Edit not sent: ${error?.message || error}`);
      return;
    }
    if (state.thread?._id === id) { clearTimeout(draftTimer); clearTimeout(refsTimer); }
    const messageId = retryId || crypto.randomUUID();
    tracker.note(id, { key, title: snap.title, image: snap.image, chatting: true });
    try {
      const consent = globalScope.SaveToGalleryEditConsent?.galleryConsent(text);
      if (consent !== undefined) { state.galleryPref = consent; setLocal({ [STORE.gallery]: consent }); }
      if (!retryId) {
        await saveThread({ draft: "", model: snap.model, count: snap.count, world: snap.world, activeSource: snap.frame, refs: await refsForThread(snap.refs),
          ...(consent !== undefined ? { galleryEnabled: consent } : {}), message: { id: messageId, role: "michael", text, ...(about ? { take: about } : {}) } }, id);
      }
      const res = await ask("chat", { id, messageId, savesTo: snap.savesTo });
      if (!res?.ok) throw new Error(res?.error || "The writer could not answer.");
      const started = res.runs?.length ? res.runs : res.ran ? [res.ran] : [];
      tracker.note(id, { chatting: false, runIds: started.map((ran) => ran.runId), answered: !(state.thread?._id === id && state.open) });
      if (state.thread?._id !== id) {
        showToast(started.length ? `The agent started ${started.length} run${started.length > 1 ? "s" : ""} on another picture` : "The agent answered on another picture");
        return;
      }
      if (res.thread) state.thread = res.thread;
      const moved = res.moved ? ` Answered by ${esc(res.wrote?.label || "another writer")}: ${esc(res.moved.from)} did not answer.` : "";
      const answer = state.thread?.messages?.find((message) => message.id === `${messageId}:answer`);
      if (started.length) {
        // The agent started runs within its limit: bring them (and the picture they edit) in.
        const full = await ask("threadRead", { id });
        if (full?.ok && state.thread?._id === id) {
          state.thread = full.thread; state.runs = full.runs || []; state.sel = 0;
          if (state.source) bySource.set(state.source.key, state.runs);
          paintAll(); pollSoon(POLL_MS);
        }
        const total = started.reduce((sum, ran) => sum + (ran.estimateUsd || 0), 0);
        setLine(`<span class="stg-fh-spin"></span><span>The agent is running ${started.length > 1 ? `${started.length} edits` : "it"} · ${esc(money(total))}.${answer?.skipped ? ` Not run: ${esc(answer.skipped)}` : ""}${moved}</span>`);
      } else if (answer?.skipped) setLine(`<span>Not run by itself: ${esc(answer.skipped)} Press “Run it” under the answer if you want it.${moved}</span>`);
      else setLine(moved ? `<span>${moved.trim()}</span>` : "");
      // "Put it in my queue": the agent's queue offer is added at once when he asked for it.
      (answer?.actions || []).forEach((action, i) => { if (action.type === "queue" && action.now) void queueAction(answer, i, action, null); });
      paintChat();
    } catch (error) {
      tracker.note(id, { chatting: false, failed: String(error?.message || error).slice(0, 200) });
      if (here()) setLine(`${esc(error?.message || error)}`, "err"); else showToast(`The agent stopped on another picture: ${error?.message || error}`);
    } finally { pendingBy.delete(key); paintChat(); }
  }
  // Enter: the agent in Agent mode, the model in Direct mode. ⌘↵ is the other one, once.
  function send(other = false) {
    const direct = (state.mode === "direct") !== other;
    if (direct || modelOf(state.model)?.tool) return run();
    return chat();
  }
  function setMode(mode) {
    state.mode = mode === "direct" ? "direct" : "agent";
    setLocal({ [STORE.mode]: state.mode });
    paintMode(); paintRefs();
  }
  function paintMode() {
    for (const button of ui.mode.querySelectorAll("button")) button.classList.toggle("stg-fh-on", button.dataset.mode === state.mode);
    ui.idea.closest(".stg-fh-composer")?.classList.toggle("stg-fh-composer--direct", state.mode === "direct");
    ui.idea.placeholder = !state.source ? "Open a picture first"
      : state.mode === "agent" ? (takes().length ? "Tell the agent what to change next…" : "Tell the agent what to change: “move her to the window, evening light”…")
        : "The exact edit prompt for the model…";
    root.classList.toggle("stg-fh-direct", state.mode === "direct");
    paintPrice();
    paintKeys();
  }
  for (const button of ui.mode.querySelectorAll("button")) {
    noFocusSteal(button);
    button.addEventListener("click", () => { setMode(button.dataset.mode); ui.idea.focus(); });
  }
  ui.gallery.addEventListener("change", () => {
    const on = ui.gallery.checked;
    state.galleryPref = on; setLocal({ [STORE.gallery]: on }); paintSettings();
    if (!state.thread) return;
    void saveThread({ galleryEnabled: on }).catch(error => { ui.gallery.checked = !on; setLine(esc(error.message), "err"); });
  });
  ui.cap.addEventListener("change", () => {
    const value = Number(ui.cap.value);
    paintSettings();
    if (!state.source || !Number.isFinite(value)) return;
    void threadFor(state.source).then(() => saveThread({ agentCapUsd: value }))
      .then(() => setLine(value ? `The agent may run edits up to $${value.toFixed(2)} an answer.` : "The agent only suggests; you run every edit."))
      .catch(error => setLine(esc(error.message), "err"));
  });
  ui.idea.addEventListener("input", saveControls);
  ui.idea.addEventListener("input", () => ui.go.classList.toggle("stg-fh-go--idle", !modelOf(state.model)?.tool && !clean(ui.idea.value)));
  ui.threads.addEventListener("change", () => {
    const value = ui.threads.value;
    if (value === "__all") { ui.threads.value = state.thread?._id || ""; void openAll(); return; }
    if (value === "__new") { ui.threads.value = state.thread?._id || ""; newThread(); return; }
    if (value === "__original") { ui.threads.value = state.thread?._id || ""; backToOriginal(); return; }
    if (value === "__forget") { ui.threads.value = state.thread?._id || ""; askForget(); return; }
    if (value && value !== state.thread?._id) void loadThread(value);
  });
  // Delete an edit: asked once more, so a stray pick never removes a thread.
  function askForget() {
    if (!state.thread || state.busy || state.chatting) return;
    setLine("<span>Delete this edit? Kept takes stay in the gallery.</span>", "warn");
    const yes = el("button", "stg-fh-link stg-fh-link--danger", "Delete it"); yes.type = "button";
    const no = el("button", "stg-fh-link", "No"); no.type = "button";
    yes.addEventListener("click", () => void forgetThread());
    no.addEventListener("click", () => setLine(""));
    ui.line.append(yes, no);
  }
  async function forgetThread() {
    if (!state.thread || state.busy || state.chatting) return;
    const id = state.thread._id;
    const res = await ask("threadRemove", { id });
    if (!res?.ok) { setLine(esc(res?.error || "Could not delete it."), "err"); return; }
    if (state.thread?._id === id) {
      state.thread = null; state.runs = []; state.sel = -1;
      if (state.source) { state.source.key = `edit:${crypto.randomUUID()}`; bySource.delete(state.source.key); }
    }
    setLine("Deleted. Kept takes stay in the gallery.");
    paintAll(); paintChat(); void loadThreads();
  }
  function newThread() {
    if (!state.thread || state.busy || state.chatting) return;
    const source = sourceFromFrame(state.thread.source, `edit:${crypto.randomUUID()}`);
    state.source = source; state.origin = source; state.thread = null; state.runs = []; state.sel = -1;
    ui.idea.value = ""; paintSource(); paintAll(); paintChat(); void loadThreads();
    state.threadReady = Promise.resolve();
    setLine("A fresh edit of the same picture.");
    ui.idea.focus();
  }
  function backToOriginal() {
    if (!state.thread || state.busy || state.chatting) return;
    pickTake(-1);
    ui.body.scrollTo({ top: 0, behavior: "smooth" });
    setLine("Editing the original picture.");
  }
  void ask("writer").then(res => {
    if (res?.ok) globalScope.SaveToGalleryWriterChoice?.fill(ui.writer, res, { vision: true });
    paintSettings();
  });
  ui.writer.addEventListener("change", () => {
    const choice = globalScope.SaveToGalleryWriterChoice?.parse(ui.writer.value);
    if (choice) void ask("writer", { choice });
    paintSettings();
  });

  function openUrl(url) {
    const tile = adapter()?.getSaveSelection(url, "");
    const source = { key: tile ? `${tile.jobId}-${tile.index}` : url, rendered: url, tile, urls: frameUrls(tile, url), pageUrl: tile ? `https://www.midjourney.com/jobs/${tile.jobId}?index=${tile.index}` : "", command: "", aspect: 16 / 9, upload: null };
    state.source = source; state.origin = source; state.node = null; state.thread = null; state.runs = []; state.sel = -1; state.refs = []; state.sourceKept = false; state.mjOpen = false;
    state.open = true; mount(); root.classList.add("stg-fh-show", "stg-fh-in");
    paintSource(); paintRefs(); paintControls(); paintAll(); paintChat();
    state.threadReady = ensureThread(source);
    void loadCatalog(); void loadThreads(); scheduleLayout();
  }
  ui.sourceDrop.addEventListener("dragover", event => { event.preventDefault(); event.stopPropagation(); });
  ui.sourceDrop.addEventListener("drop", event => {
    event.preventDefault(); event.stopPropagation();
    const dt = event.dataTransfer;
    const url = urlFromDrop({ uri: dt?.getData("text/uri-list"), text: dt?.getData("text/plain"), html: dt?.getData("text/html") });
    if (url) openUrl(url); else setLine("Drop a Midjourney image here.");
  });

  let toastTimer = null;
  function showToast(text) {
    if (!mount()) return;
    toast.textContent = text;
    toast.classList.add("stg-fh-toast--in");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("stg-fh-toast--in"), 2400);
  }
  function setLine(html, kind = "") {
    ui.line.className = `stg-fh-line${kind ? ` stg-fh-line--${kind}` : ""}`;
    ui.line.innerHTML = html;
  }

  // ── Layout ──

  let frame = 0;
  function layout() {
    if (!state.open) return;
    if (panelMode) return;
    const node = state.node;
    const rect = node && node.isConnected ? node.getBoundingClientRect() : null;
    const visible = rect && rect.width > 0 && rect.bottom > 0 && rect.top < innerHeight;
    if (visible) Object.assign(ring.style, { display: "block", left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    else ring.style.display = "none";
    const anchor = visible ? rect : { left: innerWidth, right: innerWidth, top: 70, bottom: 70 };
    const spot = placeBeside(anchor, { width: innerWidth, height: innerHeight }, { width: root.offsetWidth || CARD_WIDTH, height: root.offsetHeight || 480 });
    root.style.left = `${spot.x}px`;
    root.style.top = `${spot.y}px`;
  }
  const scheduleLayout = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(layout); };
  addEventListener("scroll", scheduleLayout, true);
  addEventListener("resize", scheduleLayout);

  // ── Models, count, templates, world ──

  const modelOf = (id) => state.models.find((model) => model.id === id) || state.models[0];
  const editModels = () => state.models.filter((model) => !model.tool).slice(0, 4);

  function paintControls() {
    ui.modelsel.replaceChildren(...editModels().map((model, index) => {
      const option = new Option(`${model.chip || model.name}`, model.id, false, model.id === state.model);
      option.title = `${model.name}: ${model.hint || ""} (${index + 1} while the line is empty)`;
      return option;
    }));
    if (!editModels().some((model) => model.id === state.model)) ui.modelsel.selectedIndex = -1;
    ui.modelsel.title = `${modelOf(state.model)?.name || "Image model"}: ${modelOf(state.model)?.hint || ""}\n1–4 while the line is empty.`;
    ui.count.replaceChildren(...[1, 2, 3, 4].map((n) => {
      const button = el("button", `stg-fh-n${n === state.count ? " stg-fh-on" : ""}`, `×${n}`);
      button.type = "button";
      button.title = `${n} take${n > 1 ? "s" : ""} (⇧${n})`;
      noFocusSteal(button);
      button.addEventListener("click", () => pickCount(n));
      return button;
    }));
    ui.tpls.replaceChildren(...state.templates.map((template) => {
      const button = el("button", "stg-fh-tpl", esc(template.label));
      button.type = "button";
      button.title = template.model ? modelOf(template.model)?.hint || template.label : template.instruction;
      noFocusSteal(button);
      button.addEventListener("click", () => useTemplate(template));
      return button;
    }));
    paintMode();
  }

  function perTake(modelId) {
    const model = state.catalog?.models?.find((entry) => entry.id === modelId);
    return model ? model.perTakeUsd : 0;
  }
  function paintPrice() {
    const tool = modelOf(state.model)?.tool;
    const price = priceText(perTake(state.model), state.count);
    const label = tool ? esc(modelOf(state.model).chip) : state.chatting ? "Thinking" : state.busy ? "Running" : "Send";
    ui.go.innerHTML = `${state.chatting || state.busy ? '<span class="stg-fh-spin"></span>' : ""}${label}${price && !state.chatting && !state.busy ? `<em>${esc(price)}</em>` : ""}`;
    ui.go.title = state.mode === "agent" ? "Agent: it writes the edit and runs it (Enter). ⌘↵ sends direct, your words as they are." : "Direct: your words go to the model as they are (Enter). ⌘↵ sends to the agent instead.";
    ui.go.disabled = state.busy || state.chatting || !state.source;
    ui.go.classList.toggle("stg-fh-go--idle", !tool && !clean(ui.idea.value) && !state.busy && !state.chatting);
    ui.idea.disabled = state.chatting;
  }
  ui.modelsel.addEventListener("change", () => { pickModel(ui.modelsel.value); ui.idea.focus(); });

  function pickModel(id) {
    state.model = id;
    setLocal({ [STORE.model]: id });
    paintControls(); paintRefs();
    saveControls();
  }
  function pickCount(n) {
    state.count = n;
    setLocal({ [STORE.count]: n });
    paintControls();
    saveControls();
  }
  function useTemplate(template) {
    if (template.model) {
      // A tool chip runs at once (the upscaler takes no words).
      void run({ model: template.model, instruction: template.instruction, count: 1 });
      return;
    }
    ui.idea.value = template.instruction;
    ui.idea.focus();
    ui.idea.setSelectionRange(0, ui.idea.value.length);
  }

  async function loadCatalog() {
    const upload = state.source?.upload;
    const res = await ask("catalog", { width: upload?.width, height: upload?.height, refs: state.refs.length });
    if (!res?.ok) return;
    state.catalog = res;
    if (Array.isArray(res.models) && res.models.length) state.models = res.models;
    if (Array.isArray(res.templates) && res.templates.length) state.templates = res.templates;
    if (!state.models.some((model) => model.id === state.model)) state.model = (state.models.find((model) => model.default) || state.models[0]).id;
    paintControls();
  }

  function paintWorlds() {
    const options = [{ key: "", name: "No world" }, ...state.worlds];
    ui.world.replaceChildren(...options.map((world) => {
      const option = document.createElement("option");
      option.value = world.key;
      option.textContent = world.name;
      option.selected = world.key === state.worldKey;
      return option;
    }));
    paintFolders();
  }
  let worldsLoaded = false;
  async function loadWorlds() {
    // The dock's world unless a world was picked here.
    state.worldKey = state.thread?.world || "";
    paintWorlds();
    if (worldsLoaded) return;
    const res = await ask("worlds");
    if (!res?.ok) return;
    worldsLoaded = true;
    state.worlds = res.worlds || [];
    if (state.worldKey && !state.worlds.some((world) => world.key === state.worldKey)) state.worldKey = "";
    paintWorlds();
  }
  ui.world.addEventListener("change", () => {
    state.worldKey = ui.world.value; setLocal({ [STORE.world]: state.worldKey });
    // A world's own look is in the gallery: the agent reads it unless you turned that off.
    if (state.worldKey && state.thread && !state.thread.galleryEnabled && state.galleryPref) void saveThread({ galleryEnabled: true }).catch(() => {});
    saveControls(); paintFolders(); rememberPlace();
  });
  const currentWorld = () => state.worlds.find((world) => world.key === state.worldKey) || null;

  // ── Where keeps go: world › collection, and a Laniameda Studio project ──
  const folderKey = () => state.worldKey || "_";
  const folderList = () => folderChoices(state.folders, currentWorld()?.worldId || "");
  const currentFolder = () => folderList().find((folder) => folder.id === state.folderByWorld[folderKey()]) || null;
  // Studio: a picked project, "No", or (the default) the project named like the picked world,
  // so a keep in the NOVEMBER world also lands in Studio's November project.
  const studioName = (name) => clean(name).toLowerCase().replace(/[^a-z0-9]+/g, "");
  const worldStudio = () => {
    const world = currentWorld();
    return world ? (state.projects?.list || []).find((project) => studioName(project.name) === studioName(world.name)) || null : null;
  };
  const currentStudio = () => (state.studio === "__none" ? null : state.studio
    ? (state.projects?.list || []).find((project) => project.id === state.studio) || null : worldStudio());
  const savesTo = () => savesToText(currentWorld()?.name || "", currentFolder()?.path || "", currentStudio()?.name || "");
  function paintFolders() {
    const world = currentWorld();
    const list = folderList();
    const picked = currentFolder()?.id || "";
    ui.folder.replaceChildren(new Option(world ? "The world itself" : "No collection", ""),
      ...list.map((folder) => new Option(folder.path, folder.id, false, folder.id === picked)));
    ui.folder.value = picked;
    ui.folder.disabled = !list.length;
    ui.section.replaceChildren(...SECTIONS.map(([value, label]) => new Option(label, value, false, value === state.section)));
    const projects = state.projects?.list || [];
    const auto = worldStudio();
    ui.studio.replaceChildren(new Option(state.projects?.offline ? "Studio is closed" : auto ? `Same as the world · ${auto.name}` : "Same as the world (none yet)", ""),
      new Option("No", "__none"), ...projects.map((project) => new Option(project.name, project.id, false, project.id === state.studio)));
    ui.studio.value = state.studio === "__none" || projects.some((project) => project.id === state.studio) ? state.studio : "";
    ui.dest.hidden = !state.destOpen || !state.source;
    paintDestLine();
  }
  const sourceTile = () => (state.thread?.source?.mjJobId ? { jobId: state.thread.source.mjJobId, index: state.thread.source.mjIndex || 0 } : state.source?.tile || null);
  const sectionLabel = () => SECTIONS.find(([value]) => value === state.section)?.[1] || "Scene";
  // The line under Keep: where a keep lands, in plain words. Click to change it.
  function paintDestLine() {
    const line = ui.acts.querySelector(".stg-fh-destline");
    if (!line) return;
    const world = currentWorld();
    const folder = currentFolder();
    const studio = currentStudio();
    const arrow = (text) => esc(text).replace(/ › /g, " <i>›</i> ");
    const place = world ? arrow([world.name, folder?.path].filter(Boolean).join(" › ")) : folder ? arrow(folder.path) : "";
    const last = !world && !folder && state.lastPlace && state.worlds.some((entry) => entry.key === state.lastPlace.world) ? state.lastPlace : null;
    // Studio is named only when its project is not the world's namesake.
    const also = studio ? ` <span>+ Studio${world && studio.name.toLowerCase() === world.name.toLowerCase() ? "" : ` · ${esc(studio.name)}`}</span>` : "";
    line.innerHTML = `<span>Keeps go to</span><b title="${esc(savesTo())} · ${esc(sectionLabel().toLowerCase())}">${place || "Gallery, no world"}</b>${place ? also : studio ? " <span>+ Studio</span>" : ""}`;
    const change = el("button", place || state.destOpen ? "stg-fh-destchange" : "stg-fh-destchange stg-fh-btn", state.destOpen ? "Done" : place ? "Change" : "Pick a world"); change.type = "button";
    noFocusSteal(change);
    change.addEventListener("click", toggleDest);
    line.append(change);
    const old = ui.acts.querySelector(".stg-fh-destlast");
    if (old) old.remove();
    if (last && !state.destOpen) {
      const name = state.worlds.find((entry) => entry.key === last.world)?.name || "";
      const again = el("button", "stg-fh-destlast stg-fh-btn", `Same as last time: <b>${esc([name, last.path].filter(Boolean).join(" › "))}</b>`); again.type = "button";
      noFocusSteal(again);
      again.addEventListener("click", () => {
        state.worldKey = last.world; setLocal({ [STORE.world]: last.world });
        if (last.folder) state.folderByWorld = { ...state.folderByWorld, [last.world]: last.folder };
        saveControls(); paintWorlds(); paintActions();
      });
      (ui.dest.isConnected ? ui.dest : line).after(again);
    }
  }
  function toggleDest() {
    state.destOpen = !state.destOpen;
    paintFolders(); paintKeys();
    if (state.destOpen) { void loadFolders(true); ui.dest.scrollIntoView({ block: "nearest" }); }
    scheduleLayout();
  }
  // What was picked last, offered on the next picture with one click (never applied by itself).
  function rememberPlace() {
    if (!state.worldKey) return;
    state.lastPlace = { world: state.worldKey, folder: currentFolder()?.id || "", path: currentFolder()?.path || "" };
    setLocal({ [STORE.lastPlace]: state.lastPlace });
  }
  let foldersAt = 0;
  async function loadFolders(fresh = false) {
    if (!fresh && Date.now() - foldersAt < 60000) { paintFolders(); return; }
    foldersAt = Date.now();
    const [folders, projects] = await Promise.all([ask("folders"), ask("fantasyProjects")]);
    if (folders?.ok) state.folders = folders.folders || [];
    state.projects = projects?.ok ? { list: projects.projects || [] } : { error: projects?.error || "Open Laniameda Studio first.", offline: Boolean(projects?.offline), list: [] };
    paintFolders();
  }
  ui.folder.addEventListener("change", () => { state.folderByWorld = { ...state.folderByWorld, [folderKey()]: ui.folder.value }; setLocal({ [STORE.folders]: state.folderByWorld }); rememberPlace(); paintDestLine(); });
  ui.section.addEventListener("change", () => { state.section = ui.section.value; setLocal({ [STORE.section]: state.section }); paintDestLine(); });
  ui.studio.addEventListener("focus", () => { if (state.projects?.offline) void loadFolders(true); });
  ui.studio.addEventListener("change", () => { state.studio = ui.studio.value; setLocal({ [STORE.studio]: state.studio }); paintDestLine(); });

  // ── References ──

  // The pictures a run receives, in the order the model sees them: image 1 is
  // the frame being edited, image 2 … are the references.
  function paintRefs() {
    const numbers = runNumbers(state.runs);
    const parent = state.source?.upload?.parentRunId ? { runId: state.source.upload.parentRunId, index: state.source.upload.parentIndex || 0 } : null;
    const editing = parent ? takeName(numbers, parent) : "the original";
    const frame = el("div", "stg-fh-ref stg-fh-ref--frame", `<img alt="" src="${esc(state.source?.rendered || "")}"><em>img 1</em>`);
    frame.title = `Image 1: the picture the next edit works on (${editing})`;
    const tiles = state.refs.map((ref, index) => {
      const tile = el("div", "stg-fh-ref", `<img alt="" src="${esc(ref.preview)}"><em>img ${index + 2}</em><button type="button" title="Remove this reference">×</button>`);
      tile.title = `Image ${index + 2}: a reference. Name it in your words (“the coat from image ${index + 2}”).`;
      tile.querySelector("button").addEventListener("click", () => { state.refs.splice(index, 1); paintRefs(); saveRefs(); void loadCatalog(); });
      noFocusSteal(tile);
      return tile;
    });
    const hint = el("span", "stg-fh-refhint", `${state.mode === "direct" ? `Direct to ${esc(modelOf(state.model)?.name || "the model")}, on` : "Editing"} <b${parent ? ' class="stg-fh-id"' : ""}>${esc(editing)}</b>${state.refs.length ? ` · ${state.refs.length} reference${state.refs.length > 1 ? "s" : ""}` : " · ⇧-click a frame to add a reference"}`);
    // Shown while the field is not focused: the key that puts the cursor in it.
    const ekey = el("span", "stg-fh-ekey", "<kbd>E</kbd>"); ekey.title = "E puts the cursor in the field";
    const nodes = [frame, ...tiles, hint, ekey];
    ui.refs.replaceChildren(...nodes);
  }

  function addRef(node) {
    const mj = adapter();
    const rendered = node ? mj.getMediaUrl(node) : "";
    const tile = mj.getSaveSelection(rendered, "");
    addRefUrl(rendered, tile);
  }
  function addRefUrl(url, tile, label = "") {
    if (!url) return;
    const mj = adapter();
    const sel = tile || mj?.getSaveSelection?.(url, "") || null;
    const key = sel ? `${sel.jobId}-${sel.index}` : url;
    if (state.source && key === state.source.key) { showToast("That is the original itself"); return; }
    if (state.refs.some((ref) => ref.key === key)) return;
    if (state.refs.length >= 6) { showToast("Up to 6 references"); return; }
    state.refs.push({ key, preview: url, urls: frameUrls(sel, url), tile: sel, label });
    paintRefs();
    saveRefs();
    void loadCatalog();
    showToast(`Reference added as image ${state.refs.length + 1}`);
    if (state.mode === "agent" && !ui.idea.value) ui.idea.placeholder = `Say what to take from image ${state.refs.length + 1}…`;
  }

  root.addEventListener("dragover", (event) => { event.preventDefault(); root.classList.add("stg-fh-drop"); });
  root.addEventListener("dragleave", (event) => { if (!root.contains(event.relatedTarget)) root.classList.remove("stg-fh-drop"); });
  root.addEventListener("drop", (event) => {
    event.preventDefault();
    root.classList.remove("stg-fh-drop");
    const dt = event.dataTransfer;
    const url = urlFromDrop({ uri: dt?.getData("text/uri-list"), text: dt?.getData("text/plain"), html: dt?.getData("text/html") }, true);
    const label = dt?.getData("application/x-stg-take") || "";
    if (!state.source && url) { openUrl(url); return; }
    if (url) addRefUrl(url, null, label ? `take ${label}` : ""); else showToast("Drop a picture");
  });

  // ── Open / close ──

  function open(node) {
    if (!adapter()) return;
    const target = node || mediaAt(pointer.x, pointer.y) || mainMedia();
    if (!target) { showToast("Point at a picture, then ⌥Z"); return; }
    if (!mount()) return;
    globalScope.SaveToGalleryExpand?.close?.();
    hideTag();
    const source = sourceOf(target);
    const same = state.source && state.source.key === source.key;
    if (!same) handOff();
    state.node = target;
    state.href = location.href;
    if (!same) {
      state.source = source; state.origin = source;
      state.runs = bySource.get(source.key) || [];
      state.sel = state.runs.length ? 0 : -1;
      state.refs = [];
      state.fantasyOpen = false; state.mjOpen = false; state.sourceKept = false;
      state.thread = null;
      ui.idea.value = "";
      void readCommand(source).then((command) => { source.command = command; if (state.source === source) paintSource(); });
      void prepareSource(source);
      state.threadReady = ensureThread(source);
    }
    if (same && !state.thread) state.threadReady = ensureThread(state.source);
    state.open = true;
    root.classList.add("stg-fh-show");
    requestAnimationFrame(() => root.classList.add("stg-fh-in"));
    paintSource();
    paintRefs();
    paintControls();
    paintAll();
    void loadWorlds();
    void loadFolders();
    void loadCatalog();
    void loadThreads();
    pollSoon();
    layout();
    ui.idea.focus();
  }

  // Runs still going on the picture you leave keep going: the dock watches them.
  function handOff() {
    if (!state.thread) return;
    const live = (state.runs || []).filter((entry) => entry.status === "queued" || entry.status === "running").map((entry) => entry._id);
    if (live.length) tracker.note(state.thread._id, { key: pendKey(), title: clean(state.thread.title).slice(0, 80), image: state.thread.source?.url, runIds: live });
  }
  function close() {
    if (!state.open) return;
    handOff();
    state.open = false;
    state.comparing = false;
    root.classList.remove("stg-fh-in", "stg-fh-show");
    ring.style.display = "none";
    clearTimeout(pollTimer);
  }

  // Read the frame once and hand it to the gallery's storage, so Run is quick.
  function prepareSource(source) {
    if (source.ready) return source.ready;
    source.ready = ask("upload", { urls: source.urls }).then((res) => {
      if (!res?.ok) { source.ready = null; throw new Error(res?.error || "Could not read the picture."); }
      source.upload = { r2Key: res.r2Key, width: res.width, height: res.height };
      if (state.source === source) void loadCatalog();
      return source.upload;
    });
    source.ready.catch(() => {});
    return source.ready;
  }

  function paintSource() {
    const source = state.source;
    if (!source) return;
    paintRefs();
    paintFolders();
  }

  // ── Run ──

  async function refPayloads(list = state.refs) {
    const out = [];
    for (const ref of list) {
      if (ref.upload) { out.push(ref.upload); continue; }
      const res = await ask("upload", { urls: ref.urls });
      if (!res?.ok) throw new Error(res?.error || "Could not read a reference.");
      ref.upload = { r2Key: res.r2Key, ...(ref.tile ? { mjJobId: ref.tile.jobId, mjIndex: ref.tile.index } : {}) };
      out.push(ref.upload);
    }
    return out;
  }

  async function run(opts = {}) {
    if (state.busy || state.chatting || !state.source) return;
    clearTimeout(draftTimer);
    const model = opts.model || state.model;
    const instruction = clean(opts.instruction != null ? opts.instruction : ui.idea.value);
    if (!instruction && !modelOf(model)?.tool) { setLine("Say what to change, or click a chip."); ui.idea.focus(); return; }
    // Read now: the run goes on if you open another picture before it starts.
    const key = pendKey();
    let source = opts.source || state.source;
    if (opts.source) state.source = opts.source;
    const count = opts.count || state.count;
    const refList = state.refs.slice();
    const world = currentWorld();
    pendingBy.set(key, "run");
    paintPrice();
    setLine(`<span class="stg-fh-spin"></span><span>${source.upload?.r2Key || source.upload?.url ? "Sending to fal…" : "Reading the frame…"}</span>`);
    try {
      const thread = await threadFor(source);
      await saveThread({ draft: instruction, model, count, activeSource: framePayload(source) }, thread._id);
      const upload = source.upload?.url ? source.upload : await prepareSource(source);
      const refs = opts.refs || await refPayloads(refList);
      if (!requestKeys.has(thread._id)) requestKeys.set(thread._id, crypto.randomUUID());
      const res = await ask("start", {
        run: {
          threadId: thread._id, requestKey: requestKeys.get(thread._id),
          model, instruction, count,
          source: {
            ...(upload.r2Key ? { r2Key: upload.r2Key } : { url: upload.url }),
            ...(source.tile ? { mjJobId: source.tile.jobId, mjIndex: source.tile.index } : {}),
            ...(source.pageUrl ? { pageUrl: source.pageUrl } : {}),
            ...(source.command ? { prompt: source.command.slice(0, 6000) } : {}),
            ...(upload.parentRunId ? { parentRunId: upload.parentRunId, parentIndex: upload.parentIndex } : {}),
            ...(upload.width ? { width: upload.width } : {}),
            ...(upload.height ? { height: upload.height } : {}),
          },
          refs,
          ...(world ? { world: { key: world.key, name: world.name, folderId: world.worldId || undefined } } : {}),
        },
      });
      if (!res?.ok || !res.run) throw new Error(res?.error || "The gallery did not start it.");
      requestKeys.delete(thread._id);
      tracker.note(thread._id, { key, title: clean(thread.title || source.command || "").slice(0, 80), image: thread.source?.url || source.rendered, runIds: [res.run._id] });
      bySource.set(source.key, [res.run, ...(bySource.get(source.key) || []).filter((entry) => entry._id !== res.run._id)]);
      if (state.source !== source) { showToast(`${res.run.modelName} is running on the other picture`); return; }
      state.runs = [res.run, ...state.runs.filter((entry) => entry._id !== res.run._id)];
      bySource.set(source.key, state.runs);
      state.sel = 0;
      setLine(`<span class="stg-fh-spin"></span><span>${esc(res.run.modelName)} · ${res.run.count} take${res.run.count > 1 ? "s" : ""} · ${esc(priceText(res.estimateUsd / res.run.count, res.run.count))}</span>`);
      paintAll();
      pollSoon(POLL_MS);
      root.focus();
    } catch (err) {
      if (pendKey() === key) setLine(esc(err?.message || err), "err"); else showToast(`Run not started: ${err?.message || err}`);
    } finally {
      pendingBy.delete(key);
      paintPrice();
      paintChat();
    }
  }

  // ── Poll (every 3 s, only while a run is in flight and the card is open) ──

  let pollTimer = null;
  function pollSoon(delay = 0) {
    clearTimeout(pollTimer);
    if (!state.open || !anyInFlight(state.runs)) return;
    pollTimer = setTimeout(poll, delay);
  }
  async function poll() {
    if (!state.open || !alive()) return;
    const ids = state.runs.filter((entry) => entry.status === "queued" || entry.status === "running").map((entry) => entry._id);
    const threadId = state.thread?._id;
    if (!ids.length) return;
    const res = await ask("runs", { ids });
    if (state.thread?._id !== threadId) return;
    if (res?.ok && Array.isArray(res.runs)) {
      const fresh = new Map(res.runs.map((entry) => [entry._id, entry]));
      const before = state.runs.map((entry) => entry.status).join();
      state.runs = state.runs.map((entry) => fresh.get(entry._id) || entry);
      if (state.source) bySource.set(state.source.key, state.runs);
      paintAll();
      const after = state.runs.map((entry) => entry.status).join();
      if (before !== after && !anyInFlight(state.runs)) {
        const latest = state.runs[0];
        if (latest?.status !== "error" && document.activeElement === ui.idea && !ui.idea.value.trim()) root.focus();
        const errors = (latest?.takes || []).filter((take) => take.status === "error");
        if (latest?.status === "error") setLine(esc(errors[0]?.error || latest.error || "Nothing came back."), "err");
        else setLine(`<span>${esc(latest.modelName)} · ${latest.takes.filter((t) => t.status === "done").length} back${latest.costUsd ? ` · ${esc(usd(latest.costUsd))}` : ""}${errors.length ? ` · ${errors.length} failed` : ""}</span>`);
      }
    }
    pollSoon(POLL_MS);
  }

  // ── Drag a take into Midjourney ──
  // A finished take drags like a file: Midjourney's prompt box takes it as an
  // image, exactly as if it were dropped from the desktop. The picture is read
  // ahead of time (a drag cannot wait for a download); its link rides along for
  // anything that takes links instead.
  const pictures = new Map(); // url → File | "loading"
  function warmPicture(url) {
    if (!url || pictures.has(url)) return;
    pictures.set(url, "loading");
    void ask("picture", { url }).then((res) => {
      if (!res?.ok || typeof res.dataUrl !== "string") { pictures.delete(url); return; }
      try {
        const bytes = atob(res.dataUrl.slice(res.dataUrl.indexOf(",") + 1));
        const buffer = new Uint8Array(bytes.length);
        for (let i = 0; i < bytes.length; i++) buffer[i] = bytes.charCodeAt(i);
        const ext = /jpe?g/.test(res.type) ? "jpg" : /webp/.test(res.type) ? "webp" : "png";
        pictures.set(url, new File([buffer], `take-${url.split("/").pop().replace(/[^a-z0-9]+/gi, "").slice(-10) || "edit"}.${ext}`, { type: res.type || "image/png" }));
        // A handful of full pictures at most.
        for (const key of [...pictures.keys()].slice(0, Math.max(0, pictures.size - 8))) pictures.delete(key);
      } catch { pictures.delete(url); }
    });
  }
  function startDrag(event, take, name) {
    const dt = event.dataTransfer;
    if (!dt || !take?.url) return;
    dt.effectAllowed = "copy";
    const file = pictures.get(take.url);
    if (file instanceof File) { try { dt.items.add(file); } catch { /* links still ride along */ } }
    dt.setData("text/uri-list", take.url);
    dt.setData("text/plain", take.url);
    dt.setData("text/html", `<img src="${esc(take.url)}" alt="">`);
    dt.setData("application/x-stg-take", name || "");
    try { dt.setData("DownloadURL", `${file instanceof File ? file.type : "image/png"}:${file instanceof File ? file.name : "take.png"}:${take.url}`); } catch { /* not every browser */ }
    root.classList.add("stg-fh-dragging");
    if (!(file instanceof File)) warmPicture(take.url);
  }
  function dragTake(node, take, name) {
    node.draggable = true;
    node.addEventListener("pointerenter", () => warmPicture(take.url));
    node.addEventListener("dragstart", (event) => startDrag(event, take, name));
    node.addEventListener("dragend", () => root.classList.remove("stg-fh-dragging"));
  }
  ui.main.addEventListener("dragstart", (event) => {
    const entry = selected();
    if (!entry || entry.take.status !== "done") { event.preventDefault(); return; }
    startDrag(event, entry.take, takeName(runNumbers(state.runs), { runId: entry.run._id, index: entry.take.index }));
  });
  ui.main.addEventListener("dragend", () => root.classList.remove("stg-fh-dragging"));

  // ── Takes and review ──

  const takes = () => flattenTakes(state.runs);
  const selected = () => takes()[state.sel] || null;

  // What is on the stage is what the next edit works on: a finished take, or
  // the picture the edit started from (the strip's first tile).
  let activeTimer;
  function syncTarget() {
    if (!state.source || state.busy || state.chatting) return;
    const entry = selected();
    let next = null;
    if (entry && entry.take.status === "done") {
      if (state.source.key !== `run:${entry.run._id}:${entry.take.index}`) next = sourceOfTake(entry.run, entry.take);
    } else if (!entry && state.origin && state.source !== state.origin && state.source.upload?.parentRunId) next = state.origin;
    if (!next) return;
    state.source = next;
    clearTimeout(activeTimer);
    const id = state.thread?._id;
    if (id) activeTimer = setTimeout(() => { if (state.thread?._id === id && state.source === next) void saveThread({ activeSource: framePayload(next) }, id).catch(() => {}); }, 700);
    void loadCatalog();
  }
  function pickTake(index) {
    state.sel = index; state.fantasyOpen = false;
    paintAll();
  }
  // The strip reads left to right as it happened: the frame, then every take,
  // oldest first. (Runs are held newest first.)
  function stripOrder() {
    const list = takes();
    const rank = new Map(state.runs.map((run, at) => [run._id, at]));
    return [-1, ...list.map((entry, index) => index).sort((a, b) => (rank.get(list[b].run._id) - rank.get(list[a].run._id)) || (list[a].take.index - list[b].take.index))];
  }
  function stepTake(by) {
    const order = stripOrder();
    const at = Math.max(0, order.indexOf(state.sel));
    pickTake(order[Math.min(order.length - 1, Math.max(0, at + by))]);
  }

  function paintAll() {
    const list = takes();
    if (state.sel >= list.length) state.sel = list.length - 1;
    syncTarget();
    const numbers = runNumbers(state.runs);
    paintStage();
    // The picture it all started from leads the strip: pick it to work on the original again.
    const first = el("button", `stg-fh-take stg-fh-take--frame${state.sel < 0 ? " stg-fh-sel" : ""}`, `<img alt="" src="${esc(state.origin?.rendered || state.thread?.source?.url || "")}"><em>original</em>`);
    first.type = "button"; first.title = "The picture this edit started from. Pick it to edit or keep the original.";
    noFocusSteal(first);
    first.addEventListener("click", () => { pickTake(-1); root.focus(); });
    const tiles = list.map((entry, index) => {
      const { take, run: owner } = entry;
      const cls = ["stg-fh-take"];
      if (index === state.sel) cls.push("stg-fh-sel");
      if (take.review === "dropped") cls.push("stg-fh-dropped");
      if (take.review === "kept") cls.push("stg-fh-kept");
      const pending = take.status !== "done" && take.status !== "error";
      const tile = el("button", cls.join(" "), pending
        ? `<span class="stg-fh-spin"></span>`
        : take.status === "error"
          ? `<span class="stg-fh-x2">!</span>`
          : `<img alt="" loading="lazy" decoding="async" src="${esc(take.thumbUrl || take.url)}">`);
      tile.type = "button";
      const name = takeName(numbers, { runId: owner._id, index: take.index });
      const studio = studioSentTo(entry);
      tile.title = take.status === "error" ? take.error || "Failed" : `${name} · ${owner.modelName}${take.review === "kept" ? " · kept" : ""}${studio ? ` · in Studio · ${studio}` : ""}\n${owner.instruction}`;
      tile.appendChild(el("em", "", esc(name)));
      noFocusSteal(tile);
      tile.addEventListener("click", () => { pickTake(index); root.focus(); });
      if (take.status === "done") dragTake(tile, take, name);
      return tile;
    });
    ui.takes.replaceChildren(...stripOrder().map((index) => (index < 0 ? first : tiles[index])));
    ui.takes.classList.toggle("stg-fh-has", list.length > 0);
    ui.tpls.hidden = list.length > 0;
    // The picked tile stays in sight in a long strip.
    const picked = state.sel < 0 ? first : tiles[state.sel];
    if (picked && ui.takes.scrollWidth > ui.takes.clientWidth) {
      const left = picked.offsetLeft - ui.takes.offsetLeft;
      if (left < ui.takes.scrollLeft + 12 || left + picked.offsetWidth > ui.takes.scrollLeft + ui.takes.clientWidth - 12) ui.takes.scrollLeft = Math.max(0, left - (ui.takes.clientWidth - picked.offsetWidth) / 2);
    }
    paintThreadBar();
    paintActions();
    paintRefs();
    paintFolders();
    paintMidjourney();
    paintFantasy();
    paintMode();
    paintChat();
  }

  function paintStage() {
    const entry = selected();
    const source = state.source;
    const take = entry?.take;
    const done = take?.status === "done";
    // What this take was made from: shown small, and big while Space or the small picture is held.
    const before = entry ? entry.run.source?.url || source?.rendered : "";
    const showBefore = Boolean(done && state.comparing);
    const src = done && !showBefore ? take.url : entry ? before : state.sel < 0 && state.origin ? state.origin.rendered : source?.rendered;
    if (src && ui.main.getAttribute("src") !== src) ui.main.src = src;
    if (source?.aspect) ui.stage.style.aspectRatio = String(done && take.width && take.height && !showBefore ? take.width / take.height : (entry ? source : state.origin || source).aspect || source.aspect);
    ui.pip.style.display = done ? "block" : "none";
    if (done && before && ui.pipImg.getAttribute("src") !== before) ui.pipImg.src = before;
    ui.pip.classList.toggle("stg-fh-pip--held", showBefore);
    const name = entry ? takeName(runNumbers(state.runs), { runId: entry.run._id, index: take.index }) : "";
    const isFrame = Boolean(sourceTile());
    ui.chip.innerHTML = showBefore ? "Before" : entry ? `<b>${esc(name)}</b> · ${esc(entry.run.modelName)}${done ? '<svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true"><rect x="4" y="4" width="6.5" height="6.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M2.2 8V2.9c0-.4.3-.7.7-.7H8" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>' : ""}` : isFrame ? "Original" : "The picture";
    ui.chip.classList.toggle("stg-fh-chip--src", !entry || showBefore);
    const tile = !entry && !showBefore && isFrame ? sourceTile() : null;
    const frameId = tile ? `mj-${tile.jobId}-${tile.index}` : "";
    if (frameId) ui.chip.innerHTML = `Original · <b>${esc(String(tile.jobId).slice(0, 8))}-${tile.index + 1}</b><svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true"><rect x="4" y="4" width="6.5" height="6.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M2.2 8V2.9c0-.4.3-.7.7-.7H8" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>`;
    ui.chip.disabled = showBefore || !(done || frameId);
    ui.chip.dataset.copy = showBefore ? "" : done ? name : frameId;
    ui.chip.title = showBefore ? "" : done ? `Copy “${name}” to paste to an agent` : frameId ? `Copy this frame's id (${frameId})` : "";
    const waiting = take && take.status !== "done" && take.status !== "error";
    ui.wait.style.display = waiting ? "flex" : "none";
    if (waiting) ui.wait.lastElementChild.textContent = `${entry.run.modelName} is working…`;
    ui.stage.classList.toggle("stg-fh-dim", Boolean(take?.review === "dropped" && !showBefore));
    // A finished take can be dragged straight into Midjourney's prompt box.
    const draggable = Boolean(done && !showBefore);
    ui.main.draggable = draggable;
    ui.stage.classList.toggle("stg-fh-draggable", draggable);
    if (draggable) warmPicture(take.url);
  }

  const copyName = (name) => { if (name) void navigator.clipboard?.writeText(name).then(() => showToast(`Copied ${name}`)).catch(() => showToast("Could not copy")); };
  const pickedName = () => {
    const entry = selected();
    if (entry) return takeName(runNumbers(state.runs), { runId: entry.run._id, index: entry.take.index });
    const tile = sourceTile();
    return tile ? `mj-${tile.jobId}-${tile.index}` : "";
  };
  ui.chip.addEventListener("click", () => copyName(ui.chip.dataset.copy));
  ui.miniName.addEventListener("click", () => copyName(pickedName()));
  ui.miniName.title = "Copy the take's name";
  noFocusSteal(ui.chip);

  function paintActions() {
    const entry = selected();
    const done = entry && entry.take.status === "done";
    const act = (key, label, fn, cls = "", title = "") => {
      const button = el("button", `stg-fh-act ${cls}`.trim(), `<kbd>${key}</kbd>${label}`);
      button.type = "button";
      if (title) button.title = title;
      noFocusSteal(button);
      button.addEventListener("click", () => void fn());
      return button;
    };
    const destLine = el("div", "stg-fh-destline");
    if (!done) {
      // Nothing made yet: the frame itself can be kept where the project lives, or grown.
      if (!state.source || entry) { ui.acts.replaceChildren(); ui.acts.classList.remove("stg-fh-has"); paintMini(); return; }
      const row = el("div", "stg-fh-acts-more");
      const canKeep = Boolean(sourceTile());
      if (canKeep) row.append(act("1", state.sourceKept ? "Original kept" : "Keep the original", keepSource, state.sourceKept ? "stg-fh-act--done" : "", `Save this Midjourney frame to ${savesTo()}`));
      row.append(act("G", "Grow", () => growFrom(null), "", "Write a set of Midjourney prompts from this frame"));
      ui.acts.replaceChildren(row, ...(canKeep ? [destLine, ui.dest] : []));
      ui.acts.classList.add("stg-fh-has");
      paintDestLine(); paintMini();
      return;
    }
    const { take } = entry;
    const kept = take.review === "kept";
    const main = el("div", "stg-fh-acts-main");
    main.append(
      act("1", kept ? "Kept" : "Keep", keep, kept ? "stg-fh-act--done" : "", `Save it to ${savesTo()}`),
      act("2", take.review === "dropped" ? "Undrop" : "Drop", drop, "stg-fh-act--drop", "Grey it out; it stays in the strip"),
      act("M", "To Midjourney", toMidjourney, state.mjOpen && recreated.get(entry.key) ? "stg-fh-act--main stg-fh-act--open" : "stg-fh-act--main", "Describe this take and put it in Midjourney's prompt box in the original frame's look. Nothing is sent."),
    );
    const more = el("div", "stg-fh-acts-more");
    more.append(
      act("R", "Again", again, "", "The same edit once more"),
      act("G", "Grow", () => growFrom(entry), "", "Write a set of Midjourney prompts from this take"),
      act("F", take.fantasyDraftIds?.length ? "Video draft" : "Video", toggleFantasy, take.fantasyDraftIds?.length ? "stg-fh-act--done" : "", "Send it to Laniameda Studio as a waiting Seedance 2.5 draft"),
    );
    ui.acts.replaceChildren(main, destLine, ui.dest, more);
    ui.acts.classList.toggle("stg-fh-acts--mj", Boolean(state.mjOpen && recreated.get(entry.key)));
    ui.acts.classList.add("stg-fh-has");
    paintDestLine(); paintMini();
  }

  // The take in one line, pinned to the top once the picture has scrolled away.
  function paintMini() {
    const entry = selected();
    const done = Boolean(entry && entry.take.status === "done");
    ui.mini.classList.toggle("stg-fh-has", done);
    if (!done) { ui.mini.classList.remove("stg-fh-in"); return; }
    const kept = entry.take.review === "kept";
    ui.miniImg.src = entry.take.thumbUrl || entry.take.url || "";
    ui.miniName.textContent = takeName(runNumbers(state.runs), { runId: entry.run._id, index: entry.take.index });
    ui.miniNote.textContent = entry.run.modelName;
    ui.miniKeep.innerHTML = `<kbd>1</kbd>${kept ? "Kept" : "Keep"}`;
    ui.miniKeep.classList.toggle("stg-fh-done", kept);
    placeMini();
  }
  function placeMini() {
    // Once Keep and To Midjourney have scrolled away, they ride in the pinned line.
    const main = ui.acts.querySelector(".stg-fh-acts-main");
    const gone = Boolean(main) && main.offsetTop - ui.body.scrollTop < 2;
    ui.mini.classList.toggle("stg-fh-in", gone && ui.mini.classList.contains("stg-fh-has"));
  }
  ui.body.addEventListener("scroll", placeMini, { passive: true });
  ui.body.addEventListener("scroll", () => root.classList.toggle("stg-fh-scrolled", ui.body.scrollTop > 2), { passive: true });
  ui.idea.addEventListener("focus", () => paintKeys());
  document.addEventListener("focusin", () => { if (state.open) paintKeys(); }, true);
  root.addEventListener("focus", () => paintKeys());
  // His own Enter in Midjourney's box, with our command in it: once Midjourney
  // has emptied the box, the panel says it went. Reads the page only.
  document.addEventListener("keydown", (event) => {
    if (!state.open || !event.isTrusted || event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    const bar = findBar();
    if (!bar || event.target !== bar) return;
    const key = selected()?.key;
    const made = key ? recreated.get(key) : null;
    if (!made?.inBar) return;
    let tries = 0;
    const check = () => {
      const now = findBar();
      if (!now || recreated.get(key) !== made || !made.inBar) return;
      if (!now.value.trim()) {
        made.inBar = false; made.sent = true;
        if (selected()?.key === key) { paintMidjourney(); paintKeys(); }
      } else if ((tries += 1) < 10) setTimeout(check, 300);
    };
    setTimeout(check, 300);
  }, true);
  root.addEventListener("focusout", () => setTimeout(() => { if (state.open) paintKeys(); }, 0));
  ui.idea.addEventListener("blur", () => setTimeout(paintKeys, 0));
  ui.miniKeep.addEventListener("click", () => void keep());
  ui.miniMj.addEventListener("click", () => void toMidjourney());
  ui.miniImg.addEventListener("click", () => ui.body.scrollTo({ top: 0, behavior: "smooth" }));
  for (const node of [ui.miniKeep, ui.miniMj]) noFocusSteal(node);

  // One pinned line of keys, for where the hands are.
  function paintKeys() {
    const sends = state.mode === "agent" ? "<span><b>Enter</b> send</span><span><b>⌘Enter</b> send direct</span>" : "<span><b>Enter</b> send</span><span><b>⌘Enter</b> send to agent</span>";
    const typing = document.activeElement === ui.idea || (root.getRootNode().activeElement === ui.idea);
    const has = takes().length > 0;
    const active = document.activeElement;
    const away = Boolean(active && !root.contains(active) && active.matches?.("textarea, input, [contenteditable]"));
    if (away) {
      root.classList.add("stg-fh-typing");
      ui.keys.innerHTML = "<span>Cursor in Midjourney’s box</span><span><b>Enter</b> sends</span><span><b>Click the card</b> for keys</span>";
      return;
    }
    // The cursor is in another field of the card (the description, a code, a name): letters are letters there too.
    if (active && active !== ui.idea && root.contains(active) && active.matches?.("input, textarea")) {
      root.classList.add("stg-fh-typing");
      ui.keys.innerHTML = `<span>${active.classList.contains("stg-fh-mj-text") ? "Editing the description" : "Typing"}</span>${active.closest(".stg-fh-mj") ? "<span>Midjourney’s box follows</span>" : ""}<span><b>Esc</b> leave field</span>`;
      return;
    }
    // While he types, the letter keys on the card are letters: their caps step back.
    root.classList.toggle("stg-fh-typing", typing);
    const esc1 = `<span><b>Esc</b> ${state.fantasyOpen ? "close video" : !ui.settings.hidden ? "close settings" : state.mjOpen ? "close panel" : state.destOpen ? "close list" : "close"}</span>`;
    const entry = selected();
    const kept = entry?.take.review === "kept";
    const studio = kept ? currentStudio() : null;
    const one = !kept ? "<span><b>1</b> keep</span>"
      : studio && state.studioSent[`${entry.run._id}:${entry.take.index}`] !== studio.name ? "<span><b>1</b> to Studio</span>" : "";
    const made = entry && state.mjOpen ? recreated.get(entry.key) : null;
    ui.keys.innerHTML = typing
      ? `${sends}<span><b>Tab</b> agent / direct</span><span><b>Esc</b> leave field</span>`
      : has
        ? made?.status === "ready"
          ? `<span><b class="stg-fh-arrows">← →</b> takes</span><span><b>Q</b> queue</span><span><b>C</b> copy</span><span><b>W</b> reword</span><span><b>E</b> type</span>${esc1}`
          : `<span><b class="stg-fh-arrows">← →</b> takes</span>${one}<span><b>2</b> drop</span>${state.mjOpen ? "" : "<span><b>M</b> Midjourney</span>"}<span><b>N</b> copy name</span><span><b>E</b> type</span>${esc1}`
        : `<span><b>E</b> type</span><span><b>1</b> keep the original</span><span><b>G</b> grow</span><span><b>N</b> copy id</span>${esc1}`;
  }

  function replaceRun(updated) {
    if (!updated?._id) return;
    state.runs = state.runs.map((entry) => (entry._id === updated._id ? updated : entry));
    if (state.source) bySource.set(state.source.key, state.runs);
    paintAll();
  }
  function flash() { ui.takes.querySelector(".stg-fh-sel")?.classList.add("stg-fh-flash"); }

  // Which Studio project a take already landed in (remembered on this browser).
  const studioSentTo = (entry) => state.studioSent[`${entry.run._id}:${entry.take.index}`] || "";
  function rememberStudio(key, name) {
    const all = { ...state.studioSent, [key]: name };
    const keys = Object.keys(all);
    for (const old of keys.slice(0, Math.max(0, keys.length - 300))) delete all[old];
    state.studioSent = all;
    setLocal({ [STORE.studioSent]: all });
  }
  // A kept picture into the picked Laniameda Studio project's library. Studio closed: the keep still stands.
  async function toStudio(key, imageUrl, name) {
    const project = currentStudio();
    if (!project) return "";
    if (state.studioSent[key] === project.name) return ` It is in Studio · ${esc(project.name)} already.`;
    const res = await ask("studioImport", { project: project.id, imageUrl, name });
    if (!res?.ok) {
      if (res?.offline) { state.projects = { ...state.projects, offline: true }; paintFolders(); }
      return ` <b>Not in Studio:</b> ${esc(res?.offline ? "Laniameda Studio is closed. Open it and press 1 again." : res?.error || "Studio refused it.")}`;
    }
    rememberStudio(key, project.name);
    return ` Also in Studio · ${esc(project.name)}.`;
  }
  const fileStem = (name) => `${clean(state.thread?.title || "edit").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "edit"}-${name}`;

  // Keep (1): the take into the gallery, in the world and collection picked
  // under "Keeps go to", and into the Studio project when one is picked.
  async function keepTake(entry, section = state.section) {
    const world = currentWorld();
    const folder = currentFolder();
    const where = savesToText(world?.name || "", folder?.path || "", "");
    const key = `${entry.run._id}:${entry.take.index}`;
    const name = takeName(runNumbers(state.runs), { runId: entry.run._id, index: entry.take.index });
    let already = entry.take.review === "kept";
    if (!already) {
      setLine(`<span class="stg-fh-spin"></span><span>Saving to ${esc(where)}…</span>`);
      const folderId = folder?.id || world?.worldId;
      const res = await ask("save", { body: { runId: entry.run._id, index: entry.take.index, section, ...(folderId ? { folderId } : {}) } });
      if (!res?.ok) { setLine(esc(res?.error || "Could not save."), "err"); return false; }
      if (res.run) replaceRun(res.run);
      already = Boolean(res.already);
    } else if (!currentStudio() || state.studioSent[key] === currentStudio().name) { showToast("Already in the gallery"); return true; }
    const studio = await toStudio(key, entry.take.url, fileStem(name));
    flash(); rememberPlace();
    setLine(`<span>${name} is in ${esc(where)}${already ? " (it was there already)" : ""}.${studio}</span>`, studio.includes("Not in Studio") ? "warn" : "");
    paintAll();
    return true;
  }
  async function keep() {
    const entry = selected();
    if (!entry || entry.take.status !== "done") return;
    await keepTake(entry);
  }

  // The frame the edit started from (the Midjourney picture itself), into the same place.
  async function keepSource() {
    const frame = state.thread?.source;
    const source = state.source;
    const tile = frame?.mjJobId ? { jobId: frame.mjJobId, index: frame.mjIndex || 0 } : source?.tile;
    if (!tile || state.sourceKept) return;
    const world = currentWorld();
    const folder = currentFolder();
    const where = savesToText(world?.name || "", folder?.path || "", "");
    setLine(`<span class="stg-fh-spin"></span><span>Saving the frame to ${esc(where)}…</span>`);
    const urls = frameUrls(tile, frame?.url || source?.rendered);
    const folderId = folder?.id || world?.worldId;
    const res = await ask("saveSource", { urls, pageUrl: `https://www.midjourney.com/jobs/${tile.jobId}?index=${tile.index}`,
      promptText: frame?.prompt || source?.command || undefined, midjourneyMetadata: source?.meta || undefined, section: state.section, ...(folderId ? { folderId } : {}) });
    if (!res?.ok) { setLine(esc(res?.error || "Could not save the frame."), "err"); return; }
    state.sourceKept = true;
    const studio = await toStudio(`source:${tile.jobId}:${tile.index}`, frame?.url || urls[0], `mj-${tile.jobId.slice(0, 8)}-${tile.index}`);
    setLine(`<span>The frame is in ${esc(where)}.${studio}</span>`, studio.includes("Not in Studio") ? "warn" : "");
    rememberPlace();
    paintActions(); paintFolders();
  }

  async function drop() {
    const entry = selected();
    if (!entry || entry.take.status !== "done" || entry.take.review === "kept") return;
    const review = entry.take.review === "dropped" ? "pending" : "dropped";
    const res = await ask("review", { body: { runId: entry.run._id, index: entry.take.index, review } });
    if (!res?.ok) { setLine(esc(res?.error || "Could not drop it."), "err"); return; }
    replaceRun(res.run);
    if (review === "dropped") {
      const next = stepSelection(takes().length, state.sel, 1);
      if (next !== state.sel) { state.sel = next; paintAll(); }
    }
  }

  // A finished take as the picture a new run edits (a chained edit).
  function sourceOfTake(owner, take) {
    return {
      key: `run:${owner._id}:${take.index}`,
      rendered: take.url, tile: null, urls: [], pageUrl: owner.source.pageUrl, command: owner.source.prompt || "",
      aspect: take.width && take.height ? take.width / take.height : state.source?.aspect || 16 / 9,
      upload: { url: take.url, width: take.width, height: take.height, parentRunId: owner._id, parentIndex: take.index },
    };
  }

  // R: the same run again, same frame, words, model and count.
  function again() {
    const entry = selected();
    const owner = entry?.run || state.runs[0];
    if (!owner) return;
    const source = state.source;
    const repeatedSource = sourceFromFrame(owner.source, source?.key);
    void run({ model: owner.model, instruction: owner.instruction, count: Math.min(3, owner.count), source: repeatedSource });
  }

  // The Imagine bar, from the page or (side panel) through the Midjourney tab. Never Enter.
  async function barValue() {
    if (panelMode) return "";
    return findBar()?.value || "";
  }
  async function putInBar(text, quiet = false) {
    if (panelMode) return ask("bar", { text });
    return writeBar(text, quiet);
  }
  async function toBar() {
    const entry = selected();
    if (!entry || entry.take.status !== "done") return;
    const done = await putInBar(barWithImage(await barValue(), entry.take.url));
    if (!done?.ok) { setLine(esc(done?.error || "No Imagine bar."), "err"); return; }
    setLine("<span>In the Imagine bar as an image prompt. Edit it, then press Enter yourself.</span>");
    showToast("In the bar as an image prompt. Edit it, then Enter.");
  }

  // ── To Midjourney: the take described, in the original frame's look ──
  // Seedream builds the controlled picture; Midjourney makes the finished one.
  const originalCommand = () => clean(state.thread?.source?.prompt || state.source?.command || "");
  async function toMidjourney(opts = {}) {
    const entry = selected();
    if (!entry || entry.take.status !== "done") return;
    state.mjOpen = true; state.fantasyOpen = false;
    const have = recreated.get(entry.key);
    if (have?.status === "writing") { paintMidjourney(); return; }
    if (have?.status === "ready" && !opts.again && !opts.note) {
      paintActions(); paintMidjourney(); showMidjourney();
      if (!have.inBar) void sendToBar(entry.key);
      return;
    }
    const attach = ATTACH.some(([key]) => key === opts.attach) ? opts.attach : state.attach;
    recreated.set(entry.key, { status: "writing", attach });
    paintActions(); paintMidjourney(); showMidjourney();
    const res = await ask("recreate", { imageUrl: entry.take.url, command: originalCommand(), attach, note: opts.note || "" });
    if (!res?.ok || !res.prompt) {
      recreated.set(entry.key, { status: "error", attach, error: res?.error || "The writer could not describe it." });
      paintActions(); paintMidjourney();
      return;
    }
    recreated.set(entry.key, { status: "ready", attach, command: res.prompt, url: entry.take.url, styled: Boolean(res.styled),
      wrote: res.wrote?.label || "", moved: res.moved ? res.moved.from : "", title: res.title || "" });
    paintActions(); paintMidjourney(); showMidjourney();
    await sendToBar(entry.key);
  }
  // Bring the panel up under the pinned take line, whole.
  function showMidjourney() {
    requestAnimationFrame(() => {
      // With room, the strip and its buttons stay above the panel; else the panel sits under the pinned line.
      const end = ui.mj.offsetTop + ui.mj.offsetHeight + 8;
      const fromStrip = ui.takes.offsetTop + 2;
      const top = end <= ui.body.clientHeight ? 0 : end - fromStrip <= ui.body.clientHeight ? end - ui.body.clientHeight : ui.mj.offsetTop - 54;
      ui.body.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    });
  }
  // quiet: only the status line and the buttons repaint, so typing in the panel is never interrupted.
  async function sendToBar(key, quiet = false) {
    const made = recreated.get(key);
    if (!made || made.status !== "ready") return;
    clearTimeout(made.refill);
    const done = await putInBar(made.command, quiet);
    made.pending = false;
    made.inBar = Boolean(done?.ok);
    made.sent = false;
    made.barError = done?.ok ? "" : done?.error || "No Imagine bar on this page.";
    if (quiet && made.paintState && state.mjOpen && selected()?.key === key) made.paintState(); else paintMidjourney();
  }
  async function queueRecreated(key) {
    const made = recreated.get(key);
    const entry = takes().find((item) => item.key === key);
    if (!made || made.status !== "ready" || made.queued || !entry) return;
    const parts = splitCommandText(made.command);
    const title = clean(state.thread?.title || "").slice(0, 60) || "Image edit";
    const name = takeName(runNumbers(state.runs), { runId: entry.run._id, index: entry.take.index });
    const res = await ask("queue", { batch: `Image edits · ${title}`, world: state.worldKey || undefined,
      item: { ingestKey: `recreate:${key}:${made.attach}`, title: (made.title || `Recreate ${name}`).slice(0, 120), prompt: parts.words,
        ...(parts.tail ? { params: parts.tail } : {}), ...(parts.images.length ? { imagePrompts: parts.images.slice(0, 5).map((url) => ({ url, label: url === made.url ? name : undefined })) } : {}),
        note: `Recreated from an edited take (${name}).` } });
    if (!res?.ok) { setLine(esc(res?.error || "Could not add it to the queue."), "err"); return; }
    made.queued = true;
    paintMidjourney();
  }
  function copyRecreated(key) {
    const made = recreated.get(key);
    if (made?.status !== "ready") return;
    void navigator.clipboard?.writeText(made.command).then(() => showToast("Copied the whole command")).catch(() => showToast("Could not copy"));
  }
  function paintMidjourney() {
    const entry = selected();
    const made = entry && recreated.get(entry.key);
    const show = Boolean(state.mjOpen && entry && entry.take.status === "done" && made);
    ui.mj.classList.toggle("stg-fh-has", show);
    if (!show) { ui.mj.replaceChildren(); return; }
    const name = takeName(runNumbers(state.runs), { runId: entry.run._id, index: entry.take.index });
    paintKeys();
    // No title of its own: the button above already says where this goes.
    const head = el("div", "stg-fh-mj-head");
    const shut = el("button", "stg-fh-mj-x", "×"); shut.type = "button"; shut.title = "Close the panel (Esc)";
    shut.addEventListener("click", () => { state.mjOpen = false; paintActions(); paintMidjourney(); paintKeys(); root.focus(); });
    if (made.status === "writing") { head.append(el("div", "stg-fh-mj-msg", '<span class="stg-fh-spin"></span>Describing the take…'), shut); ui.mj.replaceChildren(head); scheduleLayout(); return; }
    if (made.status === "error") {
      const msg = el("div", "stg-fh-mj-msg stg-fh-mj-msg--err", `${esc(made.error)} `);
      const retry = el("button", "stg-fh-link", "Try again"); retry.type = "button";
      retry.addEventListener("click", () => void toMidjourney({ again: true }));
      msg.append(retry);
      head.append(msg, shut);
      ui.mj.replaceChildren(head); scheduleLayout(); return;
    }
    // Any change goes back into Midjourney's box by itself, a moment after the last keystroke.
    const changed = () => {
      made.inBar = false; made.sent = false; made.queued = false; made.barError = ""; made.pending = true; paintState();
      clearTimeout(made.refill);
      made.refill = setTimeout(() => void sendToBar(entry.key, true), 700);
    };
    const setParts = (next) => { made.command = [...next.images, clean(next.words), clean(next.tail)].filter(Boolean).join(" "); };

    // Where it stands: said in words, apart from the buttons.
    const status = el("div", "stg-fh-mj-status");
    // The command as it goes into the box, one block: the take (when it rides
    // as a picture), the words, then every code at the end.
    const block = el("div", "stg-fh-mj-cmd");
    const token = el("div", `stg-fh-mj-token${made.attach === "none" ? " stg-fh-mj-token--off" : ""}`,
      `<img alt="" src="${esc(entry.take.thumbUrl || entry.take.url || "")}"><b>${esc(name)}</b>`);
    token.title = `${name} ${ATTACH.find(([value]) => value === made.attach)?.[3] || ""}. Click its name to copy it.`;
    token.querySelector("b").addEventListener("click", () => copyName(name));
    const area = el("textarea", "stg-fh-mj-text");
    area.spellcheck = false; area.rows = 3; area.value = splitCommandText(made.command).words;
    area.setAttribute("aria-label", "The description Midjourney will read");
    area.addEventListener("input", () => { setParts({ ...splitCommandText(made.command), words: area.value }); changed(); });
    const look = el("div", "stg-fh-mj-look");
    const original = state.origin?.rendered || state.thread?.source?.url || "";
    const paintLook = () => {
      const parts = splitCommandText(made.command);
      const label = el("span", "stg-fh-mj-label", made.styled ? "The look, from the original" : "Settings from the original (it carried no style codes)");
      if (made.editTail) {
        const input = el("input", "stg-fh-mj-tail"); input.type = "text"; input.spellcheck = false; input.value = parts.tail;
        input.setAttribute("aria-label", "The codes after the words");
        input.addEventListener("input", () => { setParts({ ...splitCommandText(made.command), tail: input.value }); changed(); });
        input.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === "Escape") { event.preventDefault(); event.stopPropagation(); made.editTail = false; paintLook(); root.focus(); } });
        input.addEventListener("blur", () => { if (made.editTail) { made.editTail = false; paintLook(); } });
        look.replaceChildren(label, input);
        input.focus();
        return;
      }
      const chips = tailChips(parts.tail, made.url);
      // Style codes first: they are the look. Then the settings.
      const ordered = [...chips.filter((chip) => chip.look), ...chips.filter((chip) => !chip.look)].map((chip) => { const node = el("code", "", esc(chip.text)); node.title = chip.title; return node; });
      const edit = el("button", "stg-fh-link", "Edit"); edit.type = "button"; edit.title = "Change the codes";
      edit.addEventListener("click", () => { made.editTail = true; paintLook(); });
      const row = el("div", "stg-fh-mj-codes");
      if (original) { const thumb = el("img", ""); thumb.alt = ""; thumb.src = original; thumb.title = "The original"; row.append(thumb); }
      row.append(...ordered, edit);
      look.replaceChildren(label, row);
    };
    const top = el("div", "stg-fh-mj-top");
    top.append(area);

    // What Midjourney gets from the take itself.
    const seg = el("div", "stg-fh-seg");
    for (const [value, label, title] of ATTACH) {
      const button = el("button", value === made.attach ? "stg-fh-on" : "", label);
      button.type = "button"; button.title = title;
      noFocusSteal(button);
      button.addEventListener("click", () => {
        made.attach = value; state.attach = value; setLocal({ [STORE.attach]: value });
        made.command = reattach(made.command, made.url, value); made.inBar = false; made.sent = false; made.queued = false; made.barError = "";
        paintMidjourney();
        void sendToBar(entry.key);
      });
      seg.append(button);
    }
    const use = el("div", "stg-fh-mj-use");
    const how = el("div", "stg-fh-mj-how");
    how.append(el("span", "stg-fh-mj-label", "Use the take as"), seg);
    use.append(token, how);
    block.append(top, use, look);

    const buttons = el("div", "stg-fh-mj-acts");
    const paintState = () => {
      const moved = made.moved ? ` (${esc(made.wrote)} wrote it: ${esc(made.moved)} did not answer.)` : "";
      status.className = `stg-fh-mj-status${made.queued || made.inBar || made.sent ? " stg-fh-mj-status--ok" : made.barError ? " stg-fh-mj-status--err" : made.pending ? " stg-fh-mj-status--wait" : ""}`;
      const where = [made.inBar ? "Midjourney’s box" : "", made.queued ? "your queue" : ""].filter(Boolean).join(" and ");
      status.innerHTML = made.sent && !made.inBar ? `<i></i><span><b>Sent to Midjourney.</b>${made.queued ? " Also in your queue." : " Change the words to fill the box again."}</span>`
        : where ? `<i></i><span><b>In ${where}.</b>${made.inBar ? " Check it, press Enter there." : " Send it from the queue."}${moved}</span>`
        : `<i></i><span>${esc(made.barError || (made.pending ? "Updating Midjourney’s box…" : "Not in Midjourney’s box."))}</span>`;
      const mk = (key, label, fn, cls = "", title = "") => {
        const button = el("button", `stg-fh-btn ${cls}`.trim(), `<kbd>${key}</kbd>${label}`); button.type = "button"; if (title) button.title = title;
        noFocusSteal(button); button.addEventListener("click", fn); return button;
      };
      const quiet = (key, label, fn, title) => {
        const button = el("button", "stg-fh-act", `<kbd>${key}</kbd>${label}`); button.type = "button"; button.title = title;
        noFocusSteal(button); button.addEventListener("click", fn); return button;
      };
      buttons.replaceChildren(
        // The box fills by itself; the button only shows when that did not work.
        ...(made.inBar || made.pending || made.sent ? [] : [mk("B", "Fill the box", () => void sendToBar(entry.key), "stg-fh-btn--fill", "Write the whole command into Midjourney's prompt box. Nothing is sent.")]),
        mk("Q", made.queued ? "In your queue" : "Hold in queue", () => void queueRecreated(entry.key), made.queued ? "stg-fh-done" : "", "Keep it in your Midjourney Queue to send later, instead of now"),
        quiet("C", "Copy", () => copyRecreated(entry.key), "Copy the whole command"),
        quiet("W", "Reword", () => void toMidjourney({ again: true }), "Describe the take again"),
      );
    };
    made.paintState = paintState;
    paintLook(); paintState();
    head.append(status, shut);
    ui.mj.replaceChildren(head, block, buttons);
    scheduleLayout();
  }

  // ── Grow: a set of Midjourney prompts from a take or the frame ──
  async function growFrom(entry, idea = "") {
    const picture = entry ? entry.take.url : state.thread?.source?.url || state.source?.rendered;
    if (!picture) return;
    const source = { key: entry ? `edit:${entry.run._id}:${entry.take.index}` : state.source.key, rendered: picture, imageUrl: picture, srefUrl: /^https:/.test(picture) ? picture : "",
      pageUrl: state.source?.pageUrl || "", tile: null, command: originalCommand(), commandRead: true };
    if (panelMode) {
      const res = await ask("growTab", { source, idea });
      if (!res?.ok) setLine(esc(res?.error || "Could not open Grow."), "err"); else setLine("<span>Grow is open on the Midjourney page.</span>");
      return;
    }
    const grow = globalScope.SaveToGalleryExpand;
    if (!grow?.openSource) { setLine("Grow is not loaded on this page. Reload it.", "err"); return; }
    close();
    void grow.openSource(source, idea);
  }

  // ── To Fantasy · Seedance 2.5 ──

  function toggleFantasy() {
    const entry = selected();
    if (!entry || entry.take.status !== "done") return;
    state.fantasyOpen = !state.fantasyOpen;
    paintFantasy();
    if (state.fantasyOpen) void loadProjects();
  }

  async function loadProjects(fresh = false) {
    const stored = await local([STORE.project, STORE.asRef]);
    state.asRef = stored[STORE.asRef] === true;
    if (!state.projects?.list?.length || fresh) {
      state.projects = { loading: true };
      paintFantasy();
      const res = await ask("fantasyProjects");
      state.projects = res?.ok ? { list: res.projects || [] } : { error: res?.error || "Open Laniameda Studio first.", offline: Boolean(res?.offline), list: [] };
      paintFolders();
    }
    const list = state.projects.list || [];
    const remembered = String(stored[STORE.project] || "");
    state.project = list.some((project) => project.id === remembered) ? remembered : list[0]?.id || "";
    paintFantasy();
  }

  function paintFantasy() {
    const entry = selected();
    const show = state.fantasyOpen && entry && entry.take.status === "done";
    ui.fantasy.classList.toggle("stg-fh-has", Boolean(show));
    if (!show) { ui.fantasy.replaceChildren(); return; }
    const projects = state.projects;
    const head = el("div", "stg-fh-fs-head", "<b>Video in Studio</b><span>Seedance 2.5 · a waiting draft, nothing runs</span>");
    if (!projects || projects.loading) { ui.fantasy.replaceChildren(head, el("div", "stg-fh-fs-msg", '<span class="stg-fh-spin"></span>Looking for Laniameda Studio…')); return; }
    if (projects.error) {
      const msg = el("div", "stg-fh-fs-msg", `${esc(projects.offline ? "Open Laniameda Studio first." : projects.error)} `);
      const retry = el("button", "stg-fh-link", "Check again");
      retry.type = "button";
      retry.addEventListener("click", () => void loadProjects(true));
      msg.appendChild(retry);
      ui.fantasy.replaceChildren(head, msg);
      return;
    }
    if (!projects.list.length) { ui.fantasy.replaceChildren(head, el("div", "stg-fh-fs-msg", "Laniameda Studio has no project yet.")); return; }
    const select = el("select", "stg-fh-fs-project");
    for (const project of projects.list) {
      const option = document.createElement("option");
      option.value = project.id; option.textContent = project.name; option.selected = project.id === state.project;
      select.appendChild(option);
    }
    select.addEventListener("change", () => { state.project = select.value; setLocal({ [STORE.project]: state.project }); });
    const motion = el("input", "stg-fh-fs-motion");
    motion.type = "text";
    motion.placeholder = "Motion: what moves, how the camera goes (else a slow push-in)";
    motion.value = state.motion;
    motion.spellcheck = false;
    motion.addEventListener("input", () => { state.motion = motion.value; });
    motion.addEventListener("keydown", (event) => { if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); void sendFantasy(); } });
    const as = el("div", "stg-fh-seg");
    for (const [value, label, title] of [[false, "First frame", "The take opens the shot"], [true, "Reference", "The take guides the look"]]) {
      const button = el("button", value === state.asRef ? "stg-fh-on" : "", label);
      button.type = "button";
      button.title = title;
      noFocusSteal(button);
      button.addEventListener("click", () => { state.asRef = value; setLocal({ [STORE.asRef]: value }); paintFantasy(); });
      as.appendChild(button);
    }
    const send = el("button", "stg-fh-fs-send", "Send to Studio");
    send.type = "button";
    noFocusSteal(send);
    send.addEventListener("click", () => void sendFantasy());
    const row = el("div", "stg-fh-fs-row");
    row.append(select, as);
    const row2 = el("div", "stg-fh-fs-row");
    row2.append(motion, send);
    ui.fantasy.replaceChildren(head, row, row2);
  }

  async function sendFantasy() {
    const entry = selected();
    if (!entry || entry.take.status !== "done" || !state.project) return;
    const project = state.projects?.list?.find((item) => item.id === state.project);
    setLine(`<span class="stg-fh-spin"></span><span>Sending to Studio · ${esc(project?.name || "your project")}…</span>`);
    const res = await ask("fantasySend", {
      project: state.project, projectName: project?.name, imageUrl: entry.take.url, prompt: clean(state.motion),
      note: fantasyNote(entry.run), asReference: state.asRef, runId: entry.run._id, index: entry.take.index,
    });
    if (!res?.ok) {
      if (res?.offline) { state.projects = { error: "Open Laniameda Studio first.", offline: true, list: [] }; paintFantasy(); }
      setLine(esc(res?.offline ? "Open Laniameda Studio first. Nothing was lost." : res?.error || "Laniameda Studio refused it."), "err");
      return;
    }
    if (res.run) replaceRun(res.run);
    state.fantasyOpen = false;
    paintAll();
    setLine(`<span>In Studio · ${esc(project?.name || "your project")}: a Seedance 2.5 draft waits in Drafts. Nothing ran.</span>`);
  }

  // ── Keys ──

  const plain = (event) => !event.metaKey && !event.ctrlKey && !event.altKey;
  function onCardKey(event) {
    const active = document.activeElement;
    const inIdea = active === ui.idea;
    const inField = Boolean(active && active !== ui.idea && active.matches?.("input, textarea, select"));
    const digit = /^Digit([1-4])$/.exec(event.code)?.[1];

    if (event.key === "Escape") {
      event.preventDefault();
      if (state.fantasyOpen) { state.fantasyOpen = false; paintFantasy(); root.focus(); }
      else if (!ui.settings.hidden) ui.gear.click();
      else if (state.mjOpen && !inIdea) { state.mjOpen = false; paintActions(); paintMidjourney(); root.focus(); }
      else if (state.destOpen && !inIdea) toggleDest();
      else if (inField || inIdea) root.focus();
      else close();
      return;
    }
    if (digit && Number(digit) <= 4 && event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey && !inField) { event.preventDefault(); pickCount(Number(digit)); return; }
    if (inField) return;
    if (inIdea) {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); void send(event.metaKey || event.ctrlKey); return; }
      if (event.key === "Tab" && !event.shiftKey) { event.preventDefault(); setMode(state.mode === "agent" ? "direct" : "agent"); return; }
      if (digit && plain(event) && !ui.idea.value) { event.preventDefault(); const model = editModels()[Number(digit) - 1]; if (model) { pickModel(model.id); showToast(model.name); } return; }
      if (event.key === "ArrowUp" && takes().length && !ui.idea.value) { event.preventDefault(); root.focus(); return; }
      return;
    }
    if (!plain(event)) return;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (key === " ") {
      event.preventDefault();
      if (!state.comparing) { state.comparing = true; paintStage(); }
      return;
    }
    const entry = selected();
    const handlers = {
      // Left is older, down to the frame it started from; right is newer.
      ArrowRight: () => stepTake(1),
      ArrowLeft: () => stepTake(-1),
      1: () => { if (entry) void keep(); else void keepSource(); }, 2: () => void drop(),
      n: () => copyName(pickedName()),
      e: () => ui.idea.focus(), r: again, f: toggleFantasy, m: () => void toMidjourney(),
      b: () => { if (entry && state.mjOpen && recreated.get(entry.key)?.status === "ready") void sendToBar(entry.key); else void toBar(); },
      g: () => { if (entry?.take.status === "done") void growFrom(entry); else if (!entry && state.source) void growFrom(null); },
      q: () => { if (entry && state.mjOpen) void queueRecreated(entry.key); },
      c: () => { if (entry && state.mjOpen) copyRecreated(entry.key); },
      w: () => { if (entry && state.mjOpen && recreated.get(entry.key)?.status === "ready") void toMidjourney({ again: true }); },
      "/": () => ui.idea.focus(), i: () => ui.idea.focus(), Tab: () => ui.idea.focus(),
      Enter: () => ui.idea.focus(),
    };
    const handler = handlers[key];
    if (handler) { event.preventDefault(); handler(); }
  }

  function showTag() {
    if (state.open) return;
    const node = mediaAt(pointer.x, pointer.y);
    if (!node || !mount()) return;
    const rect = node.getBoundingClientRect();
    // Right of Grow's tag when it shows, else where Grow's would be.
    const grow = document.getElementById("stg-expand")?.shadowRoot?.querySelector(".tag");
    const growRect = grow && grow.style.display !== "none" ? grow.getBoundingClientRect() : null;
    const left = growRect && growRect.width ? growRect.right + 6 : Math.max(8, rect.left + 8);
    tag.style.left = `${left}px`;
    tag.style.top = `${Math.max(8, rect.bottom - 30)}px`;
    tag.classList.add("stg-fh-tag--in");
    tag.__node = node;
  }
  let altTimer = null;
  const hideTag = () => { clearTimeout(altTimer); tag.classList.remove("stg-fh-tag--in"); };
  tag.addEventListener("mousedown", (event) => { event.preventDefault(); event.stopPropagation(); });
  tag.addEventListener("click", (event) => { event.stopPropagation(); const node = tag.__node; hideTag(); open(node && node.isConnected ? node : null); });

  window.addEventListener("keydown", (event) => {
    if (!alive()) { teardown(); return; }
    if (event.altKey && event.shiftKey && !event.metaKey && !event.ctrlKey && event.code === "KeyZ" && !event.repeat) {
      if (event.target?.closest?.("input, textarea, [contenteditable='true']") && !all.contains(event.target)) return;
      event.preventDefault(); event.stopPropagation();
      if (allOpen) closeAll(); else void openAll();
      return;
    }
    if (allOpen && event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeAll(); return; }
    if (event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey && ["KeyF", "KeyZ"].includes(event.code)) {
      if (event.target?.closest?.("input, textarea, [contenteditable='true']") || event.isComposing || event.repeat) return;
      event.preventDefault();
      event.stopPropagation();
      hideTag();
      const under = mediaAt(pointer.x, pointer.y);
      const other = under && state.open && state.source && sourceOf(under).key !== state.source.key;
      if (state.open && !other) close(); else open(under);
      return;
    }
    // Grow (⌥X) opening closes this card.
    if (state.open && event.altKey && event.code === "KeyX") { close(); return; }
    if (event.key === "Alt" && !state.open && !event.repeat) { clearTimeout(altTimer); altTimer = setTimeout(showTag, 380); return; }
    if (!state.open) return;
    if (!event.composedPath().includes(root)) {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
      return;
    }
    event.stopPropagation();
    onCardKey(event);
  }, true);
  window.addEventListener("keyup", (event) => {
    if (event.key === "Alt") hideTag();
    if (state.open && event.composedPath().includes(root)) {
      event.stopPropagation();
      if (event.key === " " && state.comparing) { state.comparing = false; paintStage(); }
    }
  }, true);
  window.addEventListener("keypress", (event) => { if (state.open && event.composedPath().includes(root)) event.stopPropagation(); }, true);
  addEventListener("blur", () => { hideTag(); if (state.comparing) { state.comparing = false; paintStage(); } });

  // Press the small source picture: the source while held. (The big picture is for dragging.)
  ui.pip.addEventListener("pointerdown", (event) => { event.preventDefault(); state.comparing = true; paintStage(); ui.pip.setPointerCapture?.(event.pointerId); });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    ui.pip.addEventListener(type, () => { if (state.comparing) { state.comparing = false; paintStage(); } });
  }

  // A click elsewhere closes the card; ⇧-click on a frame adds it as a reference.
  document.addEventListener("mousedown", (event) => {
    if (panelMode) return;
    if (!state.open || !alive()) return;
    if (event.composedPath().includes(root) || event.composedPath().includes(tag) || event.composedPath().includes(dock) || event.composedPath().includes(all)) return;
    if (event.shiftKey) {
      const node = mediaAt(event.clientX, event.clientY);
      if (node) { event.preventDefault(); event.stopPropagation(); if (node !== state.node) addRef(node); return; }
    }
    if (state.busy) return;
    close();
  }, true);
  document.addEventListener("click", (event) => {
    // The ⇧-click that added a reference must not also open the frame.
    if (state.open && event.shiftKey && !event.composedPath().includes(root) && mediaAt(event.clientX, event.clientY)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);

  ui.go.addEventListener("click", (event) => void send(event.metaKey || event.ctrlKey));
  $(".stg-fh-x").addEventListener("click", close);
  noFocusSteal(ui.go);

  // Midjourney is a single-page app: a route change closes the card. A dead
  // extension context takes every node with it.
  setInterval(() => {
    if (!alive()) { teardown(); return; }
    if (state.open && location.href !== state.href) close();
  }, 500);

  void local([STORE.model, STORE.count, STORE.section, STORE.mode, STORE.folders, STORE.studio, STORE.studioSent, STORE.attach, STORE.gallery, STORE.lastPlace]).then((stored) => {
    if (stored[STORE.lastPlace] && typeof stored[STORE.lastPlace].world === "string") state.lastPlace = stored[STORE.lastPlace];
    if (typeof stored[STORE.model] === "string") state.model = stored[STORE.model];
    const n = Number(stored[STORE.count]);
    if (n >= 1 && n <= 4) state.count = n;
    if (SECTIONS.some(([value]) => value === stored[STORE.section])) state.section = stored[STORE.section];
    if (stored[STORE.mode] === "direct") state.mode = "direct";
    if (stored[STORE.folders] && typeof stored[STORE.folders] === "object") state.folderByWorld = stored[STORE.folders];
    if (typeof stored[STORE.studio] === "string") state.studio = stored[STORE.studio];
    if (stored[STORE.studioSent] && typeof stored[STORE.studioSent] === "object") state.studioSent = stored[STORE.studioSent];
    if (ATTACH.some(([key]) => key === stored[STORE.attach])) state.attach = stored[STORE.attach];
    if (stored[STORE.gallery] === false) state.galleryPref = false;
    paintMode();
  });

  // The side panel's card asks the Midjourney page to write the bar or open Grow.
  if (!panelMode) {
    try {
      chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
        if (message?.action === "mjFastBar") { sendResponse(writeBar(String(message.text || ""))); return false; }
        if (message?.action === "mjFastGrow") {
          const grow = globalScope.SaveToGalleryExpand;
          if (!grow?.openSource || !message.source) { sendResponse({ ok: false, error: "Grow is not loaded on that page. Reload it." }); return false; }
          close();
          void grow.openSource(message.source, String(message.idea || ""));
          sendResponse({ ok: true });
          return false;
        }
        return false;
      });
    } catch { /* reloaded */ }
  }

  // ── Edits in flight on other pictures: the dock, and All edits ──
  // Give one picture a task, open the next and give it another: each run keeps
  // going on the gallery, this page watches them (every 4 s while any is live)
  // and the dock in the corner shows each picture with a spinner, then how many
  // takes came back. Click one to open it. Kept on this browser for a day.
  const TRACK_KEY = "stgFhTracked";
  const tracker = {
    items: {},
    note(id, patch) {
      if (!id) return;
      const old = this.items[id] || { id, runIds: [], live: [], unseen: 0 };
      const next = { ...old, ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)), at: Date.now() };
      if (patch.runIds) {
        next.live = [...new Set([...(old.live || []), ...patch.runIds])];
        next.runIds = [...new Set([...(old.runIds || []), ...patch.runIds])].slice(-30);
      }
      if (patch.answered) next.unseen = (old.unseen || 0) + (patch.runIds?.length ? 0 : 1);
      delete next.answered;
      if (patch.failed === undefined && patch.runIds) next.failed = "";
      this.items[id] = next;
      this.save(); paintDock(); kickTracker();
    },
    seen(id) {
      const item = this.items[id];
      if (!item) return;
      item.unseen = 0; item.failed = "";
      if (!item.live.length && !item.chatting) delete this.items[id];
      this.save(); paintDock();
    },
    save() {
      for (const [id, item] of Object.entries(this.items)) if (Date.now() - (item.at || 0) > 864e5) delete this.items[id];
      setLocal({ [TRACK_KEY]: this.items });
    },
  };
  let trackTimer = null;
  function kickTracker(delay = 4000) { if (!trackTimer) trackTimer = setTimeout(trackPoll, delay); }
  async function trackPoll() {
    trackTimer = null;
    if (!alive()) return;
    const items = Object.values(tracker.items);
    const ids = [...new Set(items.flatMap((item) => item.live || []))].slice(0, 30);
    if (!ids.length) return;
    if (document.hidden) { kickTracker(10000); return; }
    const res = await ask("runs", { ids });
    if (res?.ok && Array.isArray(res.runs)) {
      const byId = new Map(res.runs.map((entry) => [entry._id, entry]));
      let changed = false;
      for (const item of Object.values(tracker.items)) {
        for (const runId of [...(item.live || [])]) {
          const found = byId.get(runId);
          if (!found || (found.status !== "done" && found.status !== "error")) continue;
          item.live = item.live.filter((id) => id !== runId); changed = true;
          const back = found.takes.filter((take) => take.status === "done");
          if (!(state.open && state.thread?._id === item.id)) item.unseen = (item.unseen || 0) + back.length;
          if (back[0]) item.thumb = back[0].thumbUrl || back[0].url;
          if (!back.length) item.failed = found.error || found.takes.find((take) => take.error)?.error || "Nothing came back.";
        }
        if (!item.live.length && !item.chatting && !item.unseen && !item.failed) { delete tracker.items[item.id]; changed = true; }
      }
      if (changed) { tracker.save(); paintDock(); if (allOpen) void loadAll(); }
    }
    kickTracker();
  }

  const dock = el("div", "stg-fh-dock");
  function paintDock() {
    if (panelMode || !alive()) return;
    const items = Object.values(tracker.items).sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 8);
    const chips = items.map((item) => {
      const working = item.chatting || (item.live || []).length > 0;
      const chip = el("button", `stg-fh-dchip${working ? " stg-fh-dchip--live" : ""}${item.failed ? " stg-fh-dchip--err" : ""}`,
        `<img alt="" src="${esc(item.thumb || item.image || "")}">${working ? '<span class="stg-fh-spin"></span>' : ""}${item.unseen ? `<em>${item.unseen}</em>` : item.failed ? "<em>!</em>" : ""}`);
      chip.type = "button";
      chip.title = `${item.title || "Image edit"} · ${item.chatting ? "the agent is thinking" : working ? `${item.live.length} run${item.live.length > 1 ? "s" : ""} going` : item.failed ? item.failed : `${item.unseen} new`}`;
      chip.addEventListener("click", () => { tracker.seen(item.id); void loadThread(item.id); });
      return chip;
    });
    const live = items.filter((item) => item.chatting || (item.live || []).length).length;
    const allButton = el("button", "stg-fh-dall", `All edits${live ? `<span>${live} going</span>` : ""}`); allButton.type = "button";
    allButton.title = "Every edit with its pictures (⌥⇧Z)";
    allButton.addEventListener("click", () => void openAll());
    dock.replaceChildren(...chips, allButton);
    if (!dock.isConnected) document.documentElement.appendChild(dock);
  }

  const all = el("div", "stg-fh-all");
  all.innerHTML = `<div class="stg-fh-all-in" role="dialog" aria-label="All edits"><div class="stg-fh-all-head"><b>All edits</b><span></span><button type="button" class="stg-fh-all-x" title="Close (Esc)">×</button></div><div class="stg-fh-all-list"></div></div>`;
  let allOpen = false;
  let allTimer = null;
  all.addEventListener("mousedown", (event) => { if (event.target === all) closeAll(); });
  all.querySelector(".stg-fh-all-x").addEventListener("click", () => closeAll());
  async function openAll() {
    if (!alive()) return;
    allOpen = true;
    if (!all.isConnected) (panelMode ? document.body : document.documentElement).appendChild(all);
    all.classList.add("stg-fh-all--in");
    dock.hidden = true;
    all.querySelector(".stg-fh-all-list").innerHTML = '<p class="stg-fh-all-empty"><span class="stg-fh-spin"></span> Reading your edits…</p>';
    // World names for the rows, without touching the card's own pick.
    if (!state.worlds.length) { const res = await ask("worlds"); if (res?.ok && !state.worlds.length) state.worlds = res.worlds || []; }
    await loadAll();
  }
  function closeAll() {
    allOpen = false; clearTimeout(allTimer);
    all.classList.remove("stg-fh-all--in");
    dock.hidden = false;
  }
  async function loadAll() {
    clearTimeout(allTimer);
    const res = await ask("threadOverview");
    if (!allOpen) return;
    const list = all.querySelector(".stg-fh-all-list");
    if (!res?.ok) { list.innerHTML = `<p class="stg-fh-all-empty">${esc(res?.error || "Could not read your edits.")}</p>`; return; }
    const threads = res.threads || [];
    const running = threads.reduce((sum, thread) => sum + thread.running, 0);
    all.querySelector(".stg-fh-all-head span").textContent = `${threads.length} edits${running ? ` · ${running} running` : ""}`;
    if (!threads.length) { list.innerHTML = '<p class="stg-fh-all-empty">No edits yet. Press ⌥Z on a picture.</p>'; return; }
    const worldName = (key) => state.worlds.find((world) => world.key === key)?.name || "";
    const open = (thread, take) => { closeAll(); void loadThread(thread.id).then(() => { if (take) showTake({ runId: take.runId, index: take.index }); }); };
    list.replaceChildren(...threads.map((thread) => {
      const row = el("div", `stg-fh-arow${state.thread?._id === thread.id ? " stg-fh-arow--here" : ""}`);
      const src = el("button", "stg-fh-asrc", `<img alt="" src="${esc(thread.image)}"><i>Original</i>`); src.type = "button";
      src.title = "Open this edit";
      src.addEventListener("click", () => open(thread));
      const meta = el("button", "stg-fh-ameta"); meta.type = "button";
      const tracked = tracker.items[thread.id];
      meta.innerHTML = `<b>${esc(thread.title)}</b><span>${esc([worldName(thread.world), ago(thread.updatedAt), `${thread.runCount} run${thread.runCount === 1 ? "" : "s"}`].filter(Boolean).join(" · "))}</span>`
        + `<span class="stg-fh-apills">${thread.running || tracked?.chatting ? `<em class="stg-fh-apill stg-fh-apill--live"><span class="stg-fh-spin"></span>${tracked?.chatting && !thread.running ? "Thinking" : `${thread.running} running`}</em>` : ""}${thread.kept ? `<em class="stg-fh-apill stg-fh-apill--kept">${thread.kept} kept</em>` : ""}${tracked?.unseen ? `<em class="stg-fh-apill">${tracked.unseen} new</em>` : ""}</span>`;
      meta.addEventListener("click", () => open(thread));
      const strip = el("div", "stg-fh-atakes");
      strip.append(...thread.takes.map((take) => {
        const done = take.status === "done";
        const node = el("button", `stg-fh-atake stg-fh-atake--${take.status === "error" ? "error" : take.review}${done ? "" : " stg-fh-atake--wait"}`,
          done ? `<img alt="" loading="lazy" src="${esc(take.thumbUrl || take.url || "")}">` : take.status === "error" ? "<i>!</i>" : '<span class="stg-fh-spin"></span>');
        node.type = "button";
        if (take.width && take.height) node.style.aspectRatio = String(take.width / take.height);
        if (take.review === "kept") node.append(el("em", "", "Kept"));
        node.title = `${take.model}: ${take.instruction}`;
        node.addEventListener("click", () => open(thread, take));
        return node;
      }));
      if (!thread.takes.length) strip.append(el("span", "stg-fh-all-none", "Nothing run yet"));
      row.append(src, meta, strip);
      return row;
    }));
    if (running || Object.values(tracker.items).some((item) => item.chatting)) allTimer = setTimeout(() => void loadAll(), 5000);
  }
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes[TRACK_KEY]) return;
      tracker.items = changes[TRACK_KEY].newValue || {};
      paintDock(); kickTracker(1000);
    });
  } catch { /* reloaded */ }
  void local([TRACK_KEY]).then((stored) => {
    if (stored[TRACK_KEY] && typeof stored[TRACK_KEY] === "object") tracker.items = stored[TRACK_KEY];
    paintDock(); kickTracker(500);
  });

  globalScope.SaveToGalleryFastHelper.open = open;
  globalScope.SaveToGalleryFastHelper.openUrl = openUrl;
  globalScope.SaveToGalleryFastHelper.close = close;
  let refreshingThread = false;
  setInterval(async () => {
    if (!state.open || state.busy || state.chatting || !state.thread || refreshingThread || root.contains(document.activeElement) && document.activeElement?.matches("input, textarea, select")) return;
    refreshingThread = true;
    const id = state.thread._id;
    try {
      const head = await ask("threadHead", { id });
      if (!head?.ok || state.thread?._id !== id || head.updatedAt <= state.thread.updatedAt) return;
      const fresh = await ask("threadRead", { id });
      if (fresh?.ok && state.thread?._id === id && !state.busy && !state.chatting) {
        const selection = state.sel;
        adoptThread(fresh.thread, fresh.runs, false, true);
        state.sel = Math.min(selection, takes().length - 1); paintAll();
      }
    } finally { refreshingThread = false; }
  }, 15000);
  if (panelMode) {
    mount(); state.open = true; root.classList.add("stg-fh-show", "stg-fh-in");
    paintControls(); paintChat(); void loadThreads(); void loadWorlds(); void loadFolders();
    void local("stgImageEditLastThread").then(stored => { if (stored.stgImageEditLastThread) void loadThread(stored.stgImageEditLastThread); });
    addEventListener("message", event => {
      if (event.source !== parent || event.origin !== location.origin || event.data?.type !== "image-edit-visible") return;
      state.open = Boolean(event.data.visible); if (state.open) pollSoon(); else clearTimeout(pollTimer);
    });
  }
})(typeof globalThis !== "undefined" ? globalThis : self);
