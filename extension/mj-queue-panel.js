// MJ Queue tab of the extension's side panel. Agents queue Midjourney prompts in
// the gallery, grouped in threads (one per direction or round, each with a
// copyable id thr-xxxxxxxx). Here Michael picks a thread and sends it:
// "Next" (⌥⇧N) puts the next queued prompt in the Imagine bar of the
// Midjourney tab; Michael sends it himself: Enter in the bar or a click on
// Midjourney's send button. Then the next prompt goes in the bar, unsent
// ("Next in bar after send", on by default). Skip (⌥⇧S) skips the one in the
// bar and puts the next in. The extension never presses, clicks or submits:
// Midjourney flagged a scripted Enter as a bot (14 Nov 2026), and a scripted
// click is just as untrusted. One job per press, never a timer or a loop. Nothing caps his own sends; the counter shows the account's
// last hour. Test, Random and Extreme copy a prompt into a new thread once per
// profile mix of its world; nothing is sent. The Midjourney page side
// (mj-queue.js) does the bar work and reads the account's pace.
//
// Layout follows the panel's width: narrow is one column (threads, then a
// thread); wide shows the threads on the left and the open thread on the
// right, cards in a grid when there is room. Threads are grouped by world
// with collapsible headers; a world or a thread can be pinned to the top
// (chrome.storage.sync, so pins follow him across his Chromes).
(function registerMjQueuePanel(globalScope) {
  "use strict";

  const root = document.getElementById("mjqRoot");
  if (!root || typeof chrome === "undefined" || !chrome.runtime) return;

  const H = () => globalScope.SaveToGalleryMjQueue;
  const C = () => globalScope.SaveToGalleryMjQueueCompose;
  const KEYS = {
    view: "stgMjqView", batch: "stgMjqBatch", scope: "stgMjqScope2", // was stgMjqScope (default open); new key so everyone starts on All
    collapsed: "stgMjqCollapsed", lastSend: "stgMjqLastSend", variantCount: "stgMjqVariantCount",
    autoNext: "stgMjqAutoNext", // read by mj-queue.js on the page too
    autoFolder: "stgMjqAutoFolderOptIn", // opt-in auto-navigate Midjourney tab to the thread's target folder (off by default)
    pins: "stgMjqPins", // sync
  };
  // New prompts from agents (MCP queue_mj_prompts) show within 30 seconds; focusing
  // the window, opening the panel, or sending a prompt reads at once. Quiet ticks
  // first check a 1-3 row head token so unchanged polls never read 2,500 queue rows.
  const REFRESH_MS = 30000;
  // The account's pace is read at most this often (gentle reading).
  const RATE_MS = 30000;
  const WIDE_PX = 680;
  // Shared world key with Midjourney's Rerun random bar, plus the active MJ Queue world.
  const DOCK_WORLD_KEY = "stgMoodboardWorld";
  const QUEUE_WORLD_KEY = "stgMjqWorld";
  // "Sending…" never sticks: a page that reloads mid-send never answers.
  const SENDING_STALE_MS = 10000;
  const CREATE_URL = "https://www.midjourney.com/imagine";
  const STATUS_LABEL = { queued: "Queued", injected: "In the bar", sent: "Sent", skipped: "Skipped" };
  const FILTER_LABEL = { open: "To send", sent: "Sent", skipped: "Skipped", all: "All" };

  const state = {
    visible: false,
    loading: true,
    error: "",
    message: "",
    batches: [],
    items: [],
    view: "threads",
    batchKey: "",
    scope: "all",
    filter: "open",
    activeId: null,
    signature: "",
    head: "",
    headBatch: "",
    readback: "",
    sending: false,
    editingId: null,
    editDraft: null,
    tab: { id: null, url: "", title: "", folderId: "", onMidjourney: false, bar: false, reachable: false },
    wide: false,
    pins: { worlds: [], threads: [] },
    collapsed: {},
    lastSendAt: 0,
    rate: null,
    rateError: "",
    rateAt: 0,
    stylizing: false,
    flash: "",
    sliding: false,
    requeuing: false,
    sendingAt: 0,
    barValue: "",
    varying: "",
    variantCount: 4,
    random: { level: "mix", locks: {} },
    autoNext: true,
    autoFolder: false,
    navigatingFolder: "",
    folderEditor: null,
    savingFolder: false,
    confirmDelete: "",
    deleting: false,
    // Duplicate a thread, clear its profiles (4 Dec 2026); undo: the last clear, for one click back.
    duplicating: false,
    confirmClear: "",
    clearing: false,
    undo: null,
    // The Archive: deleted threads, kept with their history (20 Nov 2026).
    archive: { open: false, loading: false, batches: [], error: "", restoring: "" },
    paramsDraft: null,
    applyingParams: false,
    // The open thread's runs and chat (its own read brings them), the run
    // shown per thread, the rerun form and the chat's drafts and writer.
    thread: null,
    look: null,
    runFilter: {},
    rerun: null,
    rerunning: false,
    chat: { busy: "", drafts: {}, showAll: {}, error: "", errorFor: "", offer: null, offers: [], retryId: "", writer: "", writerStatus: null },
  };

  const space = (value) => String(value == null ? "" : value).replace(/\s+/g, " ").trim();
  const capital = (value) => (value ? value.charAt(0).toUpperCase() + value.slice(1) : value);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };

  const button = (label, className, onClick, title) => {
    const node = el("button", `mjq-btn ${className || ""}`.trim(), label);
    node.type = "button";
    if (title) node.title = title;
    node.addEventListener("click", onClick);
    return node;
  };

  const remember = (values) => {
    try {
      void chrome.storage.local.set(values);
    } catch {
      // storage unavailable
    }
  };

  function ago(time) {
    if (!time) return "";
    const minutes = Math.max(0, Math.round((Date.now() - time) / 60000));
    if (minutes < 60) return `${minutes}m`;
    const hours = Math.round(minutes / 60);
    return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`;
  }

  // ── Gallery calls (through the background worker) ──

  function callWorker(message) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ action: "mjQueue", ...message }, (res) => {
          const error = chrome.runtime.lastError && chrome.runtime.lastError.message;
          resolve(error ? { ok: false, error, noWorker: /receiving end|establish connection/i.test(error), lost: /message port closed/i.test(error) } : res || { ok: false, error: "No response.", lost: true });
        });
      } catch (err) {
        resolve({ ok: false, error: String(err?.message || err), noWorker: true });
      }
    });
  }

  // The panel is an extension page with the same host access as the worker, so
  // when the worker is asleep, restarting or reloading after a pull ("Receiving
  // end does not exist", 20 Nov 2026), it reads and saves the queue itself.
  const LEGACY_HOSTS = new Set(["gallery.laniameda.space", "laniameda.gallery", "laniameda-galery.vercel.app"]);
  async function callDirect(message) {
    let cfg = {};
    try {
      cfg = await chrome.storage.sync.get(["apiUrl", "apiToken"]);
    } catch {
      // storage unavailable: defaults below
    }
    let url;
    try {
      url = new URL(String(cfg.apiUrl || "").trim() || "https://gallery.laniameda.com");
      if (LEGACY_HOSTS.has(url.hostname)) {
        url.protocol = "https:";
        url.hostname = "gallery.laniameda.com";
      }
    } catch {
      url = new URL("https://gallery.laniameda.com");
    }
    url.pathname = "/api/extension/mj-queue";
    url.search = "";
    url.hash = "";
    const post = message.method === "POST";
    if (!post && message.query) {
      for (const [key, value] of Object.entries(message.query)) {
        if (value != null && value !== "") url.searchParams.set(key, String(value));
      }
    }
    const headers = { "Content-Type": "application/json" };
    const token = String(cfg.apiToken || "").trim();
    if (token) headers["X-Extension-Token"] = token;
    let response;
    try {
      response = await fetch(url.toString(), { method: post ? "POST" : "GET", headers, body: post ? JSON.stringify(message.body || {}) : undefined });
    } catch (err) {
      return { ok: false, error: `Network error: ${err.message}` };
    }
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) return { ok: false, status: response.status, error: data?.error || `HTTP ${response.status}` };
    return data;
  }

  // A save is retried only when it never reached the worker, so it is never
  // written twice; a read is also retried when the worker dropped the answer.
  async function call(message) {
    const read = message.method !== "POST";
    let res = null;
    for (const wait of [0, 400, 1200]) {
      if (wait) await new Promise((done) => setTimeout(done, wait));
      res = await callWorker(message);
      if (!res.noWorker && !(read && res.lost)) return res;
    }
    return res.noWorker || read ? callDirect(message) : res;
  }

  async function refresh({ quiet = false } = {}) {
    const threadKey = state.batchKey;
    if (quiet && state.head && !state.error && state.headBatch === (threadKey || "")) {
      const headRes = await call({ method: "GET", query: { head: "1", ...(threadKey ? { batch: threadKey } : {}) } });
      if (headRes.ok && typeof headRes.head === "string" && headRes.head === state.head) return;
    }
    const res = await call({ method: "GET", query: { batchesOnly: "1" } });
    if (threadKey !== state.batchKey) return;
    state.loading = false;
    if (!res.ok) {
      if (quiet && state.items.length) return;
      state.error = res.status === 401 || /unauthorized|token/i.test(res.error || "")
        ? "Gallery token missing: set it in the Add to gallery tab, Workspace."
        : `Could not load the queue. ${String(res.error || "").slice(0, 100)}`;
      render();
      return;
    }
    const batches = Array.isArray(res.batches) ? res.batches : [];
    let items = Array.isArray(res.items) ? res.items : [];
    let thread = null;
    // The full list is capped, so a thread's own prompts are loaded on their own:
    // a thread past the cap would otherwise open empty. Pass omitBatches=1 so the
    // backend doesn't re-read all 2,500 owner rows a second time.
    if (threadKey && batches.some((batch) => batch.batchKey === threadKey)) {
      // The thread's moodboards and profiles by name come once per thread opened.
      const wantLook = state.look?.batchKey !== threadKey;
      const own = await call({ method: "GET", query: { batch: threadKey, omitBatches: "1", ...(wantLook ? { look: "1" } : {}) } });
      if (threadKey !== state.batchKey) return;
      if (!own.ok || !Array.isArray(own.items)) {
        // Keep the last complete thread and revision. The next poll retries.
        if (quiet && state.items.length) return;
        state.error = "Could not load this thread. Try refreshing.";
        render();
        return;
      }
      if (own.look?.batchKey === threadKey) state.look = own.look;
      items = items.filter((item) => item.batchKey !== threadKey).concat(own.items);
      if (own.thread?.batchKey === threadKey) thread = own.thread;
      // The server can return the items without chat if threadState failed.
      state.head = thread && typeof own.head === "string" ? own.head : "";
      state.headBatch = threadKey;
    } else if (typeof res.head === "string") {
      state.head = res.head;
      state.headBatch = "";
    }
    // Quiet polls redraw only when something changed, so the list never flickers or jumps.
    const signature = JSON.stringify([batches, items, thread]);
    if (quiet && !state.error && signature === state.signature) return;
    state.signature = signature;
    state.error = "";
    state.batches = batches;
    state.items = items;
    if (thread || state.thread?.batchKey !== threadKey) state.thread = thread;
    if (!state.batches.some((batch) => batch.batchKey === state.batchKey)) {
      state.batchKey = railOrder()[0] || H().threadOrder(state.batches, "all")[0] || "";
      if (state.view === "thread" && !state.batchKey) state.view = "threads";
      if (state.batchKey && state.batchKey !== threadKey && !state.items.some((entry) => entry.batchKey === state.batchKey)) {
        const pickedKey = state.batchKey;
        const picked = await call({ method: "GET", query: { batch: pickedKey, omitBatches: "1", look: "1" } });
        if (pickedKey === state.batchKey && picked.ok && Array.isArray(picked.items)) {
          if (picked.look?.batchKey === pickedKey) state.look = picked.look;
          state.items = state.items.filter((item) => item.batchKey !== pickedKey).concat(picked.items);
          if (picked.thread?.batchKey === pickedKey) state.thread = picked.thread;
          if (picked.thread && typeof picked.head === "string") {
            state.head = picked.head;
            state.headBatch = pickedKey;
          }
        }
      }
    }
    syncQueueWorld(state.batches.find((batch) => batch.batchKey === state.batchKey)?.worldKey);
    if ((state.editingId || state.sliding || state.stylizing || state.applyingParams || state.rerun) && quiet) return;
    render();
  }

  // A burst of saves from the page (sent, injected, job id) reads the queue once.
  let refreshSoonTimer = null;
  function refreshSoon() {
    clearTimeout(refreshSoonTimer);
    refreshSoonTimer = setTimeout(() => void refresh({ quiet: true }), 1200);
  }

  function setSending(on) {
    state.sending = on;
    state.sendingAt = on ? Date.now() : 0;
  }

  async function save(item, patch) {
    const res = await call({ method: "POST", body: { itemId: item.id, ...patch } });
    if (!res.ok) {
      state.error = `Not saved. ${String(res.error || "").slice(0, 120)}`;
      render();
      return null;
    }
    const index = state.items.findIndex((entry) => entry.id === item.id);
    if (index !== -1 && res.item) state.items[index] = res.item;
    state.batches = H().recount(state.batches, state.items);
    state.error = "";
    return res.item || null;
  }

  // Sent prompts queued again: each comes back as a new copy at the end of the
  // thread (same words, codes and seed), so a round can be rerun in one click.
  // The sent original keeps its job and frames.
  async function requeue(items) {
    if (!items.length || state.requeuing) return;
    state.requeuing = true;
    state.message = `Queueing ${items.length} again…`;
    render();
    let added = 0;
    let failed = "";
    const created = [];
    for (let at = 0; at < items.length; at += 50) {
      const res = await call({ method: "POST", body: { action: "requeue", itemIds: items.slice(at, at + 50).map((item) => item.id) } });
      if (!res.ok) { failed = String(res.error || "").slice(0, 120); break; }
      const batch = res.items || [];
      added += batch.length;
      created.push(...batch);
      state.items = state.items.concat(batch);
    }
    state.batches = H().recount(state.batches, state.items);
    state.requeuing = false;
    state.rerun = null;
    if (added) {
      const active = activeItem();
      if (active && active.status !== "queued" && active.status !== "injected") state.activeId = "";
      if (runFilterOf() != null) {
        const runs = new Set(created.map(runOfItem));
        state.runFilter = { ...state.runFilter, [state.batchKey]: runs.size === 1 ? [...runs][0] : null };
      }
    }
    state.filter = "open";
    state.message = failed
      ? `${added} queued again; the rest not saved. ${failed}`
      : `${added} queued again at the end of this thread. Ready for Next · Send.`;
    render();
    void refresh({ quiet: true });
  }

  // ── Test, Random, Extreme: one prompt × the world's profiles (17 Nov 2026) ──

  function readLocal(keys) {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get(keys, (stored) => resolve(stored || {}));
      } catch {
        resolve({});
      }
    });
  }

  function syncQueueWorld(worldKey) {
    const clean = space(worldKey);
    if (!clean) return;
    remember({ [QUEUE_WORLD_KEY]: clean });
    void readLocal([DOCK_WORLD_KEY]).then((stored) => {
      if (!space(stored[DOCK_WORLD_KEY])) remember({ [DOCK_WORLD_KEY]: clean });
    });
  }

  function listMoodboards(world) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ action: "listMoodboards", world }, (res) => resolve(chrome.runtime.lastError ? null : res));
      } catch {
        resolve(null);
      }
    });
  }

  const VARIANT_WORD = { test: "Test", random: "Random", extreme: "Extreme" };

  // kind: test | random | extreme. item: a queued prompt (copied as it is,
  // unless it is in the bar edited); fromBar: the prompt in the bar (or, with
  // an empty bar, the thread's first prompt to send). The new thread opens;
  // from the bar, its first prompt goes in the bar. Nothing is sent.
  async function runVariants(kind, { item = null, fromBar = false, barValue = null } = {}) {
    if (state.varying) return { ok: false, error: "Already making one." };
    let source = item;
    let bar = "";
    if (fromBar) {
      if (barValue == null) await readTab();
      bar = barValue != null ? String(barValue) : state.barValue;
      const inBar = activeItem();
      source = inBar && H().belongsToItem(bar, inBar) ? inBar : null;
      if (!space(bar)) {
        bar = "";
        source = H().nextQueued(threadItems(), null) || threadItems()[0] || null;
      }
    } else if (item && item.id === state.activeId) {
      bar = state.readback;
    }
    const batch = state.batches.find((entry) => entry.batchKey === state.batchKey);
    const storedWorlds = await readLocal([DOCK_WORLD_KEY, QUEUE_WORLD_KEY]);
    const dock = String(storedWorlds[DOCK_WORLD_KEY] || storedWorlds[QUEUE_WORLD_KEY] || "");
    state.varying = kind;
    state.message = `Making the ${VARIANT_WORD[kind].toLowerCase()} thread…`;
    render();
    const res = await H().makeVariantThread({
      kind,
      n: state.variantCount,
      item: source,
      barValue: bar,
      worldKey: (source && source.worldKey) || (batch && batch.worldKey) || dock,
      composeCommand: (entry) => C().composeMjCommand(entry).command,
      io: { listMoodboards, random: state.random, post: (body) => call({ method: "POST", body }) },
    });
    state.varying = "";
    if (!res.ok) {
      state.message = res.error;
      render();
      return res;
    }
    state.batchKey = res.batchKey;
    state.view = "thread";
    state.filter = "open";
    remember({ [KEYS.view]: "thread", [KEYS.batch]: res.batchKey });
    await refresh({ quiet: false });
    const first = threadItems()[0];
    let inBar = false;
    if (fromBar && first && state.tab.reachable) inBar = await inject(first, { quietRender: true });
    state.message = `${VARIANT_WORD[kind]}: ${res.count} prompts, nothing sent.${inBar ? " The first is in the bar: Enter on Midjourney sends it." : " ⌥⇧N puts the first in the bar."}`;
    render();
    return { ok: true, count: res.count, batchKey: res.batchKey };
  }

  // ── Delete a thread: it goes to the Archive with its history ──

  async function deleteThread(batchKey) {
    if (state.deleting) return;
    state.deleting = true;
    render();
    const res = await call({ method: "POST", body: { action: "deleteThread", batch: batchKey } });
    state.deleting = false;
    state.confirmDelete = "";
    if (!res.ok) {
      state.message = `Not deleted. ${String(res.error || "").slice(0, 120)}`;
      render();
      return;
    }
    const gone = (entry) => entry.batchKey === batchKey;
    if (state.items.some((entry) => gone(entry) && entry.id === state.activeId)) state.activeId = null;
    state.items = state.items.filter((entry) => !gone(entry));
    state.batches = state.batches.filter((entry) => !gone(entry));
    if (isPinnedThread(batchKey)) togglePin("threads", batchKey);
    state.batchKey = railOrder()[0] || "";
    state.view = state.wide && state.batchKey ? "thread" : "threads";
    remember({ [KEYS.view]: state.view, [KEYS.batch]: state.batchKey });
    state.signature = "";
    state.message = "";
    state.error = "";
    state.archive.batches = [];
    flash("Deleted. It is in the Archive: Restore brings it back.");
    void refresh({ quiet: true });
  }

  // ── Duplicate a thread; clear its profiles, with Undo (4 Dec 2026) ──

  // A new thread "<name> · copy" with every prompt of this one, queued. Nothing is sent.
  async function duplicateThread(batchKey) {
    if (state.duplicating) return;
    state.duplicating = true;
    render();
    const res = await call({ method: "POST", body: { action: "duplicateThread", batch: batchKey } });
    state.duplicating = false;
    if (!res.ok) {
      state.message = `Not copied. ${String(res.error || "").slice(0, 120)}`;
      render();
      return;
    }
    state.batchKey = res.batchKey;
    state.signature = "";
    await refresh({ quiet: true });
    openThread(res.batchKey);
    flash(`Copied ${res.count} prompt${res.count === 1 ? "" : "s"} into “${res.batch}”. Nothing sent.`);
  }

  const withProfiles = (items) => items.filter((item) => (item.status === "queued" || item.status === "injected") && (item.profileCodes || []).length);

  // Every --profile code off the prompts still to send (all of the thread, or the ones named).
  async function clearProfiles(itemIds) {
    if (state.clearing || state.applyingParams) return;
    const batchKey = state.batchKey;
    state.clearing = true;
    state.confirmClear = "";
    render();
    const body = { action: "clearProfiles", batch: batchKey };
    if (itemIds) body.items = itemIds;
    const res = await call({ method: "POST", body });
    state.clearing = false;
    if (!res.ok) {
      state.message = `Profiles not cleared. ${String(res.error || "").slice(0, 120)}`;
      render();
      return;
    }
    if (!res.changed) {
      flash("No prompt left to send has a profile.");
      return;
    }
    const kept = res.leftAlone ? ` Sent ones keep theirs.` : "";
    offerUndo(`Profiles off ${res.changed} prompt${res.changed === 1 ? "" : "s"}.${kept}`, res.before || [], batchKey, "profiles");
    state.signature = "";
    void refresh({ quiet: true });
  }

  // Drop one specific profile/moodboard code off every open prompt in this thread.
  async function dropProfileCode(code) {
    if (state.clearing || state.applyingParams) return;
    const batchKey = state.batchKey;
    const affected = withProfiles(threadItems()).filter((item) => (item.profileCodes || []).includes(code));
    if (!affected.length) return;
    const before = affected.map((item) => ({
      itemId: item.id,
      profileCodes: [...(item.profileCodes || [])],
      ...(item.styleId ? { styleId: item.styleId } : {}),
      ...(item.styleLabel ? { styleLabel: item.styleLabel } : {}),
      ...(item.presetId ? { presetId: item.presetId } : {}),
      ...(item.presetLabel ? { presetLabel: item.presetLabel } : {}),
      ...(item.runId ? { runId: item.runId } : {}),
    }));
    state.clearing = true;
    state.message = `Dropping ${nameOfCode(code)} from ${affected.length} prompt${affected.length === 1 ? "" : "s"}…`;
    render();
    const res = await call({ method: "POST", body: { action: "editThread", batch: batchKey, recipe: { removeProfileCodes: [code] } } });
    state.clearing = false;
    if (!res.ok) {
      state.message = `Profile not dropped. ${String(res.error || "").slice(0, 120)}`;
      render();
      return;
    }
    for (const item of affected) {
      item.profileCodes = (item.profileCodes || []).filter((other) => other !== code);
      item.command = C().composeMjCommand(item).command;
    }
    const barNote = state.activeId && affected.some((item) => item.id === state.activeId) ? " Put the one in the bar in again for the new version." : "";
    state.message = "";
    offerUndo(`Dropped ${nameOfCode(code)} from ${res.changed || affected.length} prompt${(res.changed || affected.length) === 1 ? "" : "s"}.${barNote}`, before, batchKey, "profiles");
    state.signature = "";
    void refresh({ quiet: true });
  }

  let undoTimer = null;
  function offerUndo(text, before, batchKey, kind = "profiles") {
    state.undo = { text, before, batchKey, kind };
    render();
    clearTimeout(undoTimer);
    undoTimer = setTimeout(() => {
      state.undo = null;
      render();
    }, 25000);
  }

  async function undoClear() {
    const undo = state.undo;
    if (!undo || !undo.before.length) return;
    state.undo = null;
    clearTimeout(undoTimer);
    render();
    if (undo.kind === "params") {
      state.applyingParams = true;
      state.message = `Putting params back on ${undo.before.length} prompts…`;
      render();
      const { done, failed } = await saveParams(undo.before);
      state.applyingParams = false;
      state.message = failed ? `Params back on ${done} prompts; ${failed} failed.` : "";
      if (!failed) flash(`Params back on ${done} prompt${done === 1 ? "" : "s"}.`);
      else render();
      void refresh({ quiet: true });
      return;
    }
    if (undo.kind === "styleRefs") {
      state.applyingParams = true;
      state.message = `Putting style refs back on ${undo.before.length} prompts…`;
      render();
      const { done, failed } = await saveStyleRefs(undo.before);
      state.applyingParams = false;
      state.message = failed ? `Style refs back on ${done} prompts; ${failed} failed.` : "";
      if (!failed) flash(`Style refs back on ${done} prompt${done === 1 ? "" : "s"}.`);
      else render();
      void refresh({ quiet: true });
      return;
    }
    const res = await call({ method: "POST", body: { action: "restoreProfiles", items: undo.before } });
    if (!res.ok) {
      state.message = `Not put back. ${String(res.error || "").slice(0, 120)}`;
      render();
      return;
    }
    state.signature = "";
    flash(`Profiles back on ${res.restored} prompt${res.restored === 1 ? "" : "s"}.`);
    void refresh({ quiet: true });
  }

  function undoBar() {
    const bar = el("div", "mjq-undo");
    const what = state.undo.kind === "params" ? "params" : state.undo.kind === "styleRefs" ? "style refs" : "profiles";
    bar.append(el("span", "mjq-grow", state.undo.text), button("Undo", "mjq-btn--small", undoClear, `Put the ${what} back on these prompts`));
    return bar;
  }

  async function loadArchive() {
    state.archive.loading = true;
    state.archive.error = "";
    render();
    const res = await call({ method: "GET", query: { archived: "true", includeDone: "false" } });
    state.archive.loading = false;
    if (!res.ok) state.archive.error = `Could not load the Archive. ${String(res.error || "").slice(0, 100)}`;
    else state.archive.batches = (Array.isArray(res.batches) ? res.batches : []).sort((a, b) => (b.archivedAt || 0) - (a.archivedAt || 0));
    render();
  }

  function toggleArchive() {
    state.archive.open = !state.archive.open;
    if (state.archive.open && !state.wide) state.view = "threads";
    if (state.archive.open) void loadArchive();
    else render();
  }

  async function restoreThread(batch) {
    if (state.archive.restoring) return;
    state.archive.restoring = batch.batchKey;
    render();
    const res = await call({ method: "POST", body: { action: "restoreThread", batch: batch.batchKey } });
    state.archive.restoring = "";
    if (!res.ok) {
      state.archive.error = `Not restored. ${String(res.error || "").slice(0, 120)}`;
      render();
      return;
    }
    state.archive.batches = state.archive.batches.filter((entry) => entry.batchKey !== batch.batchKey);
    state.signature = "";
    await refresh({ quiet: true });
    state.archive.open = false;
    openThread(batch.batchKey);
    flash("Restored.");
  }

  function renderArchive(box) {
    const head = el("div", "mjq-row mjq-head");
    head.append(
      button("← Threads", "mjq-btn--ghost", toggleArchive, "Back to the queue"),
      el("span", "mjq-label mjq-grow", "Archive"),
    );
    box.appendChild(head);
    box.appendChild(el("p", "mjq-archive-note", "Deleted threads, kept with every prompt and job. Restore puts one back in the queue."));
    if (state.archive.error) box.appendChild(el("p", "mjq-error", state.archive.error));
    if (state.archive.loading) {
      box.appendChild(el("p", "mjq-empty", "Loading the Archive…"));
      return;
    }
    if (!state.archive.batches.length) {
      box.appendChild(el("p", "mjq-empty", "Nothing archived."));
      return;
    }
    for (const batch of state.archive.batches) {
      const row = el("div", "mjq-thread mjq-thread--archived");
      const top = el("div", "mjq-row");
      const restoring = state.archive.restoring === batch.batchKey;
      const restore = button(restoring ? "Restoring…" : "Restore", "mjq-btn--small", () => restoreThread(batch), "Put this thread back in the queue");
      restore.disabled = Boolean(state.archive.restoring);
      top.append(el("span", "mjq-tname mjq-grow", capital(H().threadName(batch))), restore);
      const meta = el("div", "mjq-row mjq-tmeta");
      const world = H().threadGroups([batch], "all")[0]?.label;
      if (world) meta.appendChild(el("span", "mjq-wtag", world));
      meta.append(
        idChip(batch),
        el("span", "mjq-mono", `${batch.sent}/${batch.total} sent · deleted ${ago(batch.archivedAt || batch.updatedAt)} ago`),
      );
      row.append(top, meta);
      box.appendChild(row);
    }
  }

  // A short line on top that goes by itself (after a delete the thread is gone).
  let flashTimer = null;
  function flash(text) {
    state.flash = text;
    render();
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => {
      state.flash = "";
      render();
    }, 3500);
  }

  // ── Params for the whole thread (prompts still to send) ──

  // Saves new params on many prompts in one call (falls back to one call per
  // prompt when the gallery is older than the bulk call).
  async function saveParams(entries) {
    let done = 0;
    let failed = 0;
    let bulk = true;
    for (let at = 0; at < entries.length && bulk; at += 200) {
      const chunk = entries.slice(at, at + 200);
      const res = await call({ method: "POST", body: { action: "params", items: chunk.map((entry) => ({ itemId: entry.item.id, params: entry.params })) } });
      if (!res.ok) {
        if (at === 0 && /itemId|expected|required/i.test(String(res.error || ""))) {
          bulk = false;
          break;
        }
        failed += chunk.length;
        continue;
      }
      for (const saved of res.items || []) {
        const index = state.items.findIndex((entry) => entry.id === saved.id);
        if (index !== -1) state.items[index] = saved;
      }
      done += (res.items || []).length;
    }
    if (!bulk) {
      const queue = [...entries];
      const worker = async () => {
        while (queue.length) {
          const entry = queue.shift();
          if (await save(entry.item, { params: entry.params })) done += 1;
          else failed += 1;
        }
      };
      await Promise.all([worker(), worker(), worker()]);
    }
    state.batches = H().recount(state.batches, state.items);
    return { done, failed };
  }

  // Saves styleRefs on many prompts. Uses a single editThread call when clearing
  // all style refs across the whole open set; otherwise updates each affected
  // item in parallel so per-prompt refs and gallery asset ids stay intact.
  async function saveStyleRefs(entries, { allowBulkClear = false } = {}) {
    if (!entries.length) return { done: 0, failed: 0 };
    const allClearing = allowBulkClear && entries.every((entry) => !entry.styleRefs.length);
    if (allClearing && state.batchKey) {
      const openWithSrefs = threadItems().filter((item) => (item.status === "queued" || item.status === "injected") && (item.styleRefs || []).length);
      const entryIds = new Set(entries.map((entry) => entry.item.id));
      if (openWithSrefs.length && openWithSrefs.every((item) => entryIds.has(item.id))) {
        const res = await call({ method: "POST", body: { action: "editThread", batch: state.batchKey, recipe: { srefs: [] } } });
        if (res.ok) {
          for (const entry of entries) {
            const target = state.items.find((item) => item.id === entry.item.id);
            if (target) {
              target.styleRefs = [];
              target.command = C().composeMjCommand(target).command;
            }
          }
          state.batches = H().recount(state.batches, state.items);
          return { done: entries.length, failed: 0 };
        }
      }
    }
    let done = 0;
    let failed = 0;
    const queue = [...entries];
    const worker = async () => {
      while (queue.length) {
        const entry = queue.shift();
        if (await save(entry.item, { styleRefs: entry.styleRefs })) done += 1;
        else failed += 1;
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    state.batches = H().recount(state.batches, state.items);
    return { done, failed };
  }

  // changes as in applyThreadParams; label says what changed, for the message.
  async function applyParams(changes, label) {
    const entries = H().applyThreadParams(threadItems(), changes);
    if (!entries.length) {
      state.message = `Every prompt to send already has ${label}.`;
      render();
      return;
    }
    const batchKey = state.batchKey;
    state.applyingParams = true;
    state.message = `Setting ${label} on ${entries.length} prompts…`;
    render();
    const { done, failed } = await saveParams(entries);
    state.applyingParams = false;
    const barNote = state.activeId && entries.some((entry) => entry.item.id === state.activeId) ? " Put the one in the bar in again for the new version." : "";
    if (failed) {
      state.message = `${capital(label)} on ${done} prompts; ${failed} not saved, try again.${barNote}`;
      render();
    } else {
      state.message = "";
      offerUndo(`${capital(label)} on ${done} prompt${done === 1 ? "" : "s"}. Sent ones keep theirs.${barNote}`, entries.map((entry) => ({ item: entry.item, params: entry.before })), batchKey, "params");
    }
  }

  // Mass-drop one param flag (e.g. "hd", "ar", "stylize", "v") or "*" for every param.
  async function dropParam(key, label) {
    if (state.applyingParams || state.clearing) return;
    const entries = H().dropThreadParam(threadItems(), key);
    if (!entries.length) {
      flash(`No open prompt has ${label}.`);
      return;
    }
    const batchKey = state.batchKey;
    state.applyingParams = true;
    state.message = `Dropping ${label} from ${entries.length} prompt${entries.length === 1 ? "" : "s"}…`;
    render();
    const { done, failed } = await saveParams(entries);
    state.applyingParams = false;
    const barNote = state.activeId && entries.some((entry) => entry.item.id === state.activeId) ? " Put the one in the bar in again for the new version." : "";
    if (failed) {
      state.message = `Dropped ${label} from ${done} prompts; ${failed} failed.${barNote}`;
      render();
    } else {
      state.message = "";
      offerUndo(`Dropped ${label} from ${done} prompt${done === 1 ? "" : "s"}. Sent ones keep theirs.${barNote}`, entries.map((entry) => ({ item: entry.item, params: entry.before })), batchKey, "params");
    }
  }

  // Mass-drop one specific style ref (by key) or "*" for all style refs on open prompts.
  async function dropStyleRef(key, label) {
    if (state.applyingParams || state.clearing) return;
    const items = threadItems();
    const entries = H().dropThreadStyleRef(items, key);
    const paramSrefs = key === "*" ? H().dropThreadParam(items, "sref") : [];
    if (!entries.length && !paramSrefs.length) {
      flash(`No open prompt has ${label}.`);
      return;
    }
    const batchKey = state.batchKey;
    const total = Math.max(entries.length, paramSrefs.length);
    state.applyingParams = true;
    state.message = `Dropping ${label} from ${total} prompt${total === 1 ? "" : "s"}…`;
    render();
    const { done, failed } = entries.length ? await saveStyleRefs(entries, { allowBulkClear: key === "*" }) : { done: 0, failed: 0 };
    if (paramSrefs.length) await saveParams(paramSrefs);
    state.applyingParams = false;
    const barNote = state.activeId && entries.some((entry) => entry.item.id === state.activeId) ? " Put the one in the bar in again for the new version." : "";
    if (failed) {
      state.message = `Dropped ${label} from ${done} prompts; ${failed} failed.${barNote}`;
      render();
    } else if (entries.length) {
      state.message = "";
      offerUndo(`Dropped ${label} from ${done} prompt${done === 1 ? "" : "s"}. Sent ones keep theirs.${barNote}`, entries.map((entry) => ({ item: entry.item, styleRefs: entry.before })), batchKey, "styleRefs");
    } else {
      state.message = "";
      offerUndo(`Dropped ${label} from ${paramSrefs.length} prompt${paramSrefs.length === 1 ? "" : "s"}.${barNote}`, paramSrefs.map((entry) => ({ item: entry.item, params: entry.before })), batchKey, "params");
    }
    state.signature = "";
    void refresh({ quiet: true });
  }

  // ── The Midjourney tab ──

  // ?mjqTab=<tab id> pins the panel to one tab (testing the panel as a page).
  const pinnedTab = Number(new URLSearchParams(location.search).get("mjqTab")) || null;

  async function readTab() {
    let tab = null;
    try {
      tab = pinnedTab ? await chrome.tabs.get(pinnedTab) : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    } catch {
      tab = null;
    }
    const url = String(tab?.url || "");
    const title = String(tab?.title || "");
    const onMidjourney = Boolean(tab && /^https?:\/\/([a-z]+\.)?midjourney\.com(\.localhost(:\d+)?)?\//.test(url));
    const folderId = onMidjourney ? H().extractMjFolderIdFromUrl(url) : "";
    const next = { id: tab?.id ?? null, url, title, folderId, onMidjourney, bar: false, reachable: false };
    if (onMidjourney && tab?.id != null) {
      const res = await toTab({ action: "mjQueuePing", queue: pillQueue() }, tab.id);
      next.reachable = Boolean(res && res.ok);
      next.bar = Boolean(res && res.bar);
      state.barValue = res && res.ok ? String(res.value || "") : "";
      if (res && res.ok && res.activeId && res.activeId === state.activeId) state.readback = res.value;
    }
    const changed = JSON.stringify(next) !== JSON.stringify(state.tab);
    state.tab = next;
    if (next.reachable && Date.now() - state.rateAt > RATE_MS) void readRate();
    if (changed) render();
    return next;
  }

  // Target Midjourney folder for a thread (resolved thread → style → world on the server).
  function targetFolderOf(batchKey = state.batchKey) {
    if (!batchKey) return null;
    const batch = (state.batches || []).find((entry) => entry.batchKey === batchKey);
    const id = H().parseMjFolderId(batch?.mjFolderId)
      || H().parseMjFolderId((state.thread?.batchKey === batchKey ? state.thread.mjFolderId : ""))
      || H().parseMjFolderId((state.items || []).find((item) => item.batchKey === batchKey && item.mjFolderId)?.mjFolderId);
    if (!id) return null;
    const name = space(
      batch?.mjFolderName
      || (state.thread?.batchKey === batchKey ? state.thread.mjFolderName : "")
      || (state.items || []).find((item) => item.batchKey === batchKey && item.mjFolderName)?.mjFolderName
      || "",
    );
    const source = batch?.mjFolderSource || (state.thread?.batchKey === batchKey ? state.thread.mjFolderSource : "") || "thread";
    return { id, name: name || `Folder ${id.slice(0, 8)}`, url: H().mjFolderUrl(id), source };
  }

  function currentFolderLabelFromTitle() {
    const clean = space(String(state.tab.title || "").replace(/\s*[-|–—]\s*Midjourney.*$/i, ""));
    if (!clean || /^midjourney$/i.test(clean)) return "";
    return clean.slice(0, 80);
  }

  async function navigateToFolder(folder, { waitForBar = false, allowNonMidjourney = false } = {}) {
    if (!folder || !folder.url || !folder.id) return { ok: false, error: "No target Midjourney folder set." };
    const tab = await readTab();
    if (!tab.onMidjourney && !allowNonMidjourney) {
      return { ok: false, error: "Open Midjourney in this tab first." };
    }
    if (tab.onMidjourney && tab.folderId === folder.id && (!waitForBar || (tab.reachable && tab.bar))) {
      return { ok: true, navigated: false };
    }
    if (state.navigatingFolder === folder.id && !waitForBar) return { ok: true, navigated: false };
    state.navigatingFolder = folder.id;
    state.message = `Opening ${folder.name} in Midjourney…`;
    render();
    try {
      if (tab.id != null) await chrome.tabs.update(tab.id, { url: folder.url });
      else await chrome.tabs.create({ url: folder.url });
    } catch (err) {
      state.navigatingFolder = "";
      return { ok: false, error: `Could not open ${folder.name}: ${String(err?.message || err).slice(0, 80)}` };
    }
    if (!waitForBar) {
      setTimeout(() => {
        if (state.navigatingFolder === folder.id) state.navigatingFolder = "";
        void readTab();
      }, 1800);
      return { ok: true, navigated: true };
    }
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      await sleep(350);
      const now = await readTab();
      if (now.onMidjourney && now.folderId === folder.id && now.reachable && now.bar) {
        state.navigatingFolder = "";
        state.message = "";
        return { ok: true, navigated: true };
      }
    }
    state.navigatingFolder = "";
    const last = await readTab();
    if (last.onMidjourney && last.folderId === folder.id && last.reachable && last.bar) {
      state.message = "";
      return { ok: true, navigated: true };
    }
    return { ok: false, error: `Opened ${folder.name}, waiting for the Imagine bar. Press Next once the folder finishes loading.` };
  }

  async function saveTargetFolder({ batch, world, styleId, mjFolderId, mjFolderName }) {
    if (state.savingFolder) return false;
    state.savingFolder = true;
    render();
    const body = {
      action: "setFolder",
      ...(batch ? { batch } : {}),
      ...(world ? { world } : {}),
      ...(styleId ? { styleId } : {}),
      mjFolderId,
      mjFolderName: mjFolderName ? space(mjFolderName) : null,
    };
    const res = await call({ method: "POST", body });
    state.savingFolder = false;
    if (!res.ok) {
      state.message = `Folder not saved. ${String(res.error || "").slice(0, 120)}`;
      render();
      return false;
    }
    state.folderEditor = null;
    state.head = "";
    state.signature = "";
    state.message = res.mjFolderId
      ? `Target MJ folder set to ${res.mjFolderName || res.mjFolderId.slice(0, 8)}.`
      : "Target MJ folder cleared.";
    await refresh({ quiet: false });
    render();
    return true;
  }

  // What the page's "Next prompt" pill shows: prompts left in the open thread.
  function pillQueue() {
    if (state.view !== "thread" || !state.batchKey) return { open: 0 };
    const batch = (state.batches || []).find((entry) => entry.batchKey === state.batchKey);
    return { open: H().filterCounts(threadItems()).open, thread: batch ? H().threadName(batch) : "" };
  }

  function toTab(message, tabId = state.tab.id) {
    return new Promise((resolve) => {
      if (tabId == null) {
        resolve({ ok: false, error: "No tab." });
        return;
      }
      try {
        chrome.tabs.sendMessage(tabId, message, (res) => {
          const error = chrome.runtime.lastError && chrome.runtime.lastError.message;
          resolve(error ? { ok: false, error, unreachable: true } : res || { ok: false, error: "No answer." });
        });
      } catch (err) {
        resolve({ ok: false, error: String(err?.message || err), unreachable: true });
      }
    });
  }

  // ── Pace (Midjourney pacing rule) ──

  async function readRate(force = false) {
    if (!state.tab.reachable) return state.rate;
    state.rateAt = Date.now();
    const res = await toTab({ action: "mjQueueRate", force });
    if (res && res.ok) {
      state.rate = { lastHour: res.lastHour, inFlight: res.inFlight, newestJobAt: res.newestJobAt };
      state.rateError = "";
    } else {
      state.rateError = (res && res.error) || "Could not read the pace.";
      // A miss (the tab still loading, an old copy of the page script) tries again soon.
      state.rateAt = Date.now() - RATE_MS + 5000;
    }
    paintPace();
    return state.rate;
  }

  const gate = () => H().pacing({ rate: state.rate, lastSendAt: state.lastSendAt });

  // Repaints only the pace bits (button countdown, counter) once a second.
  let ticker = null;
  function paintPace() {
    const now = gate();
    for (const node of root.querySelectorAll("[data-pace-count]")) {
      node.textContent = state.rate ? `${state.rate.lastHour}` : state.rateError ? "?" : "…";
      node.classList.toggle("mjq-pace--hot", Boolean(state.rate && state.rate.lastHour >= H().PACING.hourNote));
      node.title = state.rateError || "Jobs on this Midjourney account in the last hour (finished and running), from its own history.";
    }
    for (const node of root.querySelectorAll("[data-next-send]")) {
      const left = Math.ceil(now.waitMs / 1000);
      const open = H().filterCounts(threadItems()).open > 0;
      node.disabled = state.sending || !open || !now.ok || !state.tab.bar;
      node.textContent = state.sending ? "Sending…" : left > 0 ? `${left}s` : "Next";
      node.classList.toggle("mjq-btn--waiting", left > 0);
      node.title = !state.tab.bar ? "Open Midjourney Create in this tab." : now.reason || "Put the next prompt in the bar (⌥⇧N). Enter or Midjourney's send button sends it.";
    }
    for (const node of root.querySelectorAll("[data-skip-next]")) {
      const item = activeItem();
      node.disabled = state.sending || !state.tab.bar || !(item && item.batchKey === state.batchKey);
    }
    for (const node of root.querySelectorAll("[data-pace-reason]")) {
      node.textContent = now.reason || "";
      node.hidden = !now.reason;
    }
    clearTimeout(ticker);
    if (state.visible && now.waitMs > 0) ticker = setTimeout(paintPace, Math.min(1000, now.waitMs));
  }

  // ── Actions ──

  function threadItems() {
    return state.items
      .filter((item) => item.batchKey === state.batchKey)
      .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
  }

  // Prompts opened to full length, kept across redraws.
  const expanded = new Set();
  const activeItem = () => state.items.find((item) => item.id === state.activeId) || null;

  async function inject(item, { quietRender = false, allowAutoFolder = true } = {}) {
    await readTab();
    if (!state.tab.onMidjourney) {
      const folder = targetFolderOf(item.batchKey || state.batchKey);
      state.message = folder ? `Open ${folder.name} in Midjourney first.` : "Open Midjourney Create in this tab first.";
      render();
      return false;
    }
    const target = targetFolderOf(item.batchKey || state.batchKey);
    if (allowAutoFolder && target && H().shouldAutoNavigateFolder({
      autoFolder: state.autoFolder,
      onMidjourney: state.tab.onMidjourney,
      currentFolderId: state.tab.folderId,
      targetFolderId: target.id,
      force: true,
    })) {
      const nav = await navigateToFolder(target, { waitForBar: true });
      if (!nav.ok) {
        state.message = nav.error;
        render();
        return false;
      }
    }
    const res = await toTab({ action: "mjQueueInject", item });
    if (!res.ok) {
      state.message = res.unreachable ? "Reload the Midjourney tab once so the extension can reach it." : res.error;
      render();
      return false;
    }
    state.activeId = item.id;
    state.readback = res.readback || "";
    state.sending = false;
    state.message = "";
    state.editingId = null;
    if (item.status !== "injected" && item.status !== "sent") {
      item.status = "injected";
      await save(item, { status: "injected" });
    }
    if (!quietRender) render();
    return true;
  }

  // The next prompt to send in a thread (the open one unless named), skipping
  // the one just sent. Answers with the thread's count for the page's note.
  async function injectNext({ batchKey = "", sentId = "", skippedId = "", exclude = [], fromAutoNext = false } = {}) {
    const key = batchKey || state.batchKey;
    if (!key) return { ok: false, error: "Open a thread in the MJ Queue panel first." };
    for (const [id, status] of [[sentId, "sent"], [skippedId, "skipped"]]) {
      if (!id) continue;
      const done = state.items.find((entry) => entry.id === id);
      if (done) done.status = status;
      if (state.activeId === id) state.activeId = null;
    }
    if (!state.items.some((entry) => entry.batchKey === key)) {
      state.batchKey = key;
      await refresh({ quiet: true });
    }
    const skip = new Set([sentId, skippedId, ...exclude].filter(Boolean));
    const items = state.items.filter((entry) => entry.batchKey === key).sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
    const counts = H().filterCounts(items);
    const next = H().nextQueued(items, sentId || skippedId || state.activeId, [...skip]);
    if (!next) {
      state.message = sentId ? "Sent. That was the last one in this thread." : "Nothing left to send in this thread.";
      render();
      return { ok: true, done: true, sent: counts.sent, total: counts.all };
    }
    const ok = await inject(next, { allowAutoFolder: !fromAutoNext });
    return ok ? { ok: true, sent: counts.sent, total: counts.all } : { ok: false, error: state.message || "Not put in the bar." };
  }

  // After the gate: readies the bar for his Enter (the page never presses it).
  async function doSend(item) {
    setSending(true);
    render();
    const res = await toTab({ action: "mjQueueSend", itemId: item.id });
    setSending(false);
    if (res.ok && res.waitingForEnter) {
      // The page never presses Enter for him (Midjourney flags it as a bot).
      state.message = "In the bar. Press Enter on Midjourney or click its send button to send it.";
      render();
      return false;
    }
    if (res.ok && res.sent) {
      state.lastSendAt = Date.now();
      remember({ [KEYS.lastSend]: state.lastSendAt });
      state.activeId = null;
      state.readback = "";
      const left = threadItems().filter((entry) => (entry.status === "queued" || entry.status === "injected") && entry.id !== item.id).length;
      state.message = left ? `Sent. ${left} left in this thread.` : "Sent. That was the last one in this thread.";
      item.status = "sent";
      state.batches = H().recount(state.batches, state.items);
      void refresh({ quiet: true });
      setTimeout(() => void readRate(true), 4000);
    } else {
      state.message = res.error || "Not sent.";
    }
    render();
    return Boolean(res.ok && res.sent);
  }

  // Next: the prompt in the bar if one is waiting there, else the next queued
  // one; put in the bar with the cursor at its end. Only from his own click;
  // his own Enter on Midjourney sends it.
  async function nextSend(event) {
    if (!event.isTrusted || state.sending || !state.batchKey) return;
    // The pace from the last 20 s is enough; a fresh history read on every
    // click made Next slow (14 Nov 2026).
    await readRate();
    const now = gate();
    if (!now.ok) {
      state.message = now.reason || `Midjourney pacing: wait ${Math.ceil(now.waitMs / 1000)} s.`;
      render();
      return;
    }
    const waiting = activeItem();
    const item = waiting && waiting.batchKey === state.batchKey && waiting.status === "injected"
      ? waiting
      : H().nextQueued(threadItems(), state.activeId);
    if (!item) {
      state.message = "Nothing left to send in this thread.";
      render();
      return;
    }
    setSending(true);
    paintPace();
    if (state.activeId !== item.id) {
      const ok = await inject(item, { quietRender: true });
      if (!ok) { setSending(false); render(); return; }
      // Midjourney can rewrite the bar a moment after it is filled.
      await sleep(450);
    }
    setSending(false);
    await doSend(item);
  }

  // Skip (⌥⇧S): the prompt in the bar is skipped (Restore brings it back)
  // and the next one goes in. Sends nothing.
  async function skipNext(event) {
    if (event && event.isTrusted === false) return;
    if (state.sending) return;
    await readTab();
    if (!state.tab.reachable) {
      state.message = state.tab.onMidjourney ? "Reload the Midjourney tab once so the extension can reach it." : "Open Midjourney Create in this tab first.";
      render();
      return;
    }
    const res = await toTab({ action: "mjQueueSkipNext" });
    if (res && !res.ok && !res.ignored && res.error) {
      state.message = res.error;
      render();
    }
  }

  function setAutoNext(on) {
    state.autoNext = on;
    remember({ [KEYS.autoNext]: on });
    render();
  }

  function setAutoFolder(on) {
    state.autoFolder = on;
    remember({ [KEYS.autoFolder]: on });
    render();
  }

  function openThread(batchKey) {
    // Protect any non-empty prompt sitting in the Imagine bar (whether from another
    // thread across multiple switches or typed manually) unless it belongs to the
    // thread being opened. Clicking Put in bar / Next still navigates cleanly.
    const barText = space(state.barValue);
    const barBelongsToTarget = Boolean(
      barText && state.items.some((item) => item.batchKey === batchKey && H().belongsToItem(barText, item)),
    );
    const hasUnsentOtherBar = Boolean(state.tab.bar && barText && !barBelongsToTarget);
    state.batchKey = batchKey;
    state.view = "thread";
    state.filter = "open";
    state.activeId = state.items.some((item) => item.id === state.activeId && item.batchKey === batchKey) ? state.activeId : null;
    state.editingId = null;
    state.editDraft = null;
    state.folderEditor = null;
    state.message = "";
    if (state.batchKey !== state.thread?.batchKey) state.thread = null;
    state.rerun = null;
    if (state.chat.errorFor !== batchKey) state.chat.error = "";
    remember({ [KEYS.view]: "thread", [KEYS.batch]: batchKey });
    syncQueueWorld(state.batches.find((batch) => batch.batchKey === batchKey)?.worldKey);
    const target = targetFolderOf(batchKey);
    if (target && H().shouldAutoNavigateFolder({
      autoFolder: state.autoFolder,
      onMidjourney: state.tab.onMidjourney,
      currentFolderId: state.tab.folderId,
      targetFolderId: target.id,
      hasUnsentOtherBar,
    })) {
      void navigateToFolder(target, { waitForBar: false });
    }
    render();
    root.querySelector(".mjq-main")?.scrollTo(0, 0);
    if (!state.wide) globalScope.scrollTo(0, 0);
    // Load this thread's own prompts (the full list is capped).
    void refresh({ quiet: true });
  }

  function showThreads() {
    state.view = "threads";
    state.editingId = null;
    state.message = "";
    remember({ [KEYS.view]: "threads" });
    render();
  }

  function stepThread(delta) {
    const order = railOrder();
    if (!order.length) return;
    const at = order.indexOf(state.batchKey);
    openThread(order[(at + delta + order.length) % order.length]);
  }

  async function copyId(chip, id) {
    try {
      await navigator.clipboard.writeText(id);
    } catch {
      const area = el("textarea");
      area.value = id;
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    chip.textContent = "Copied";
    chip.classList.add("mjq-id--done");
    setTimeout(() => {
      chip.textContent = id;
      chip.classList.remove("mjq-id--done");
    }, 1200);
  }

  function idChip(batch) {
    const id = C().threadIdOf(batch.batchKey);
    const chip = button(id, "mjq-id", (event) => {
      event.stopPropagation();
      void copyId(chip, id);
    }, `Copy this thread's id to hand it to an agent (${batch.batch})`);
    return chip;
  }

  // ── Pins and groups ──

  const isPinnedWorld = (key) => state.pins.worlds.includes(key);
  const isPinnedThread = (key) => state.pins.threads.includes(key);

  function togglePin(kind, key) {
    const list = state.pins[kind];
    const next = list.includes(key) ? list.filter((entry) => entry !== key) : [key, ...list].slice(0, 60);
    state.pins = { ...state.pins, [kind]: next };
    try {
      void chrome.storage.sync.set({ [KEYS.pins]: state.pins });
    } catch {
      // storage unavailable
    }
    render();
  }

  // The rail: pinned threads on top, then worlds (pinned worlds first).
  function railGroups() {
    const groups = H().threadGroups(state.batches, state.scope);
    const pinned = [];
    for (const group of groups) {
      group.threads = group.threads.filter((thread) => {
        if (!isPinnedThread(thread.batchKey)) return true;
        pinned.push({ ...thread, worldLabel: group.label });
        return false;
      });
    }
    const worlds = groups
      .filter((group) => group.threads.length)
      .sort((a, b) => Number(isPinnedWorld(b.key || b.worldKey)) - Number(isPinnedWorld(a.key || a.worldKey)));
    return { pinned, worlds };
  }

  function railOrder() {
    const { pinned, worlds } = railGroups();
    return [...pinned, ...worlds.flatMap((group) => group.threads)].map((thread) => thread.batchKey);
  }

  // ── Render ──

  function progressBar(batch) {
    const bar = el("span", "mjq-pbar");
    const total = Math.max(1, batch.total || 0);
    for (const key of ["sent", "injected", "skipped"]) {
      if (!batch[key]) continue;
      const part = el("span", `mjq-pbar-${key}`);
      part.style.width = `${(100 * batch[key]) / total}%`;
      bar.appendChild(part);
    }
    return bar;
  }

  function tabStrip() {
    const strip = el("div", "mjq-tabstate");
    const dot = el("span", "mjq-dot");
    const target = targetFolderOf(state.batchKey);
    const inTargetFolder = Boolean(target && state.tab.onMidjourney && state.tab.folderId === target.id);
    let text;
    if (!state.tab.onMidjourney) {
      dot.classList.add("mjq-dot--off");
      text = "This tab is not Midjourney";
    } else if (!state.tab.reachable) {
      dot.classList.add("mjq-dot--warn");
      text = "Midjourney · reload the tab once";
    } else if (!state.tab.bar) {
      dot.classList.add("mjq-dot--warn");
      text = "Midjourney · open Create for the bar";
    } else if (inTargetFolder) {
      text = `Midjourney · ${target.name}, ready`;
    } else if (target) {
      text = `Midjourney · ready (target: ${target.name})`;
    } else {
      text = "Midjourney · Create, ready";
    }
    strip.append(dot, el("span", "mjq-tabtext", text));
    if (!state.tab.onMidjourney) {
      const openUrl = target ? target.url : CREATE_URL;
      const openLabel = target ? `Open ${target.name}` : "Open Create";
      strip.appendChild(button(openLabel, "mjq-btn--small", async () => {
        if (state.tab.id != null) await chrome.tabs.update(state.tab.id, { url: openUrl });
        else await chrome.tabs.create({ url: openUrl });
      }, target ? `Open Midjourney directly inside ${target.name}` : "Open Midjourney Create"));
    } else if (!state.tab.reachable) {
      strip.appendChild(button("Reload", "mjq-btn--small", async () => {
        if (state.tab.id != null) await chrome.tabs.reload(state.tab.id);
        setTimeout(readTab, 2500);
      }));
    }
    const pace = el("span", "mjq-pace");
    const paceCount = el("b", "mjq-pace-count");
    paceCount.dataset.paceCount = "1";
    pace.append(el("span", "mjq-pace-label", "last hour"), paceCount);
    strip.appendChild(pace);
    const left = state.batches.some((batch) => typeof batch.queued === "number")
      ? state.batches.reduce((sum, batch) => sum + (batch.queued || 0) + (batch.injected || 0), 0)
      : state.items.filter((item) => item.status === "queued" || item.status === "injected").length;
    strip.appendChild(el("span", "mjq-total", `${left} to send`));
    strip.appendChild(button("↻", "mjq-btn--icon", () => { void refresh(); void readRate(true); }, "Refresh"));
    return strip;
  }

  function pinButton(kind, key, label) {
    const on = kind === "worlds" ? isPinnedWorld(key) : isPinnedThread(key);
    const pin = button(on ? "Pinned" : "Pin", `mjq-pin${on ? " mjq-pin--on" : ""}`, (event) => {
      event.stopPropagation();
      togglePin(kind, key);
    }, on ? `Unpin ${label}` : `Pin ${label} to the top (follows you across your Chromes)`);
    return pin;
  }

  function threadRow(thread, worldLabel) {
    const selected = thread.batchKey === state.batchKey && (state.wide || state.view === "thread");
    const row = el("div", `mjq-thread${thread.done ? " mjq-thread--done" : ""}${selected ? " mjq-thread--on" : ""}`);
    row.tabIndex = 0;
    row.addEventListener("click", () => openThread(thread.batchKey));
    row.addEventListener("keydown", (event) => {
      if (event.key === "Enter") openThread(thread.batchKey);
    });
    const top = el("div", "mjq-row");
    top.append(
      el("span", "mjq-tname", capital(thread.name)),
      pinButton("threads", thread.batchKey, "this thread"),
      el("span", `mjq-count${thread.left ? "" : " mjq-count--done"}`, thread.left ? String(thread.left) : "✓"),
    );
    const meta = el("div", "mjq-row mjq-tmeta");
    if (worldLabel) meta.appendChild(el("span", "mjq-wtag", worldLabel));
    meta.append(
      idChip(thread),
      el("span", "mjq-mono", `${thread.sent}/${thread.total} sent${thread.skipped ? ` · ${thread.skipped} skipped` : ""} · ${ago(thread.updatedAt)}`),
    );
    row.append(top, progressBar(thread), meta);
    return row;
  }

  function groupHead(key, label, counts, { pinKind = null, collapsible = true } = {}) {
    const collapsed = collapsible && Boolean(state.collapsed[key]);
    const head = el("div", `mjq-ghead${collapsed ? " mjq-ghead--closed" : ""}`);
    const toggle = el("button", "mjq-gtoggle");
    toggle.type = "button";
    toggle.setAttribute("aria-expanded", String(!collapsed));
    toggle.append(el("span", "mjq-caret", collapsible ? (collapsed ? "▸" : "▾") : "◆"), el("span", "mjq-glabel", label), el("span", "mjq-gcount", counts));
    if (collapsible) {
      toggle.addEventListener("click", () => {
        state.collapsed = { ...state.collapsed, [key]: !collapsed };
        remember({ [KEYS.collapsed]: state.collapsed });
        render();
      });
    }
    head.appendChild(toggle);
    if (pinKind) head.appendChild(pinButton(pinKind, key, label));
    return { head, collapsed };
  }

  function setScope(next) {
    state.scope = next === "open" ? "open" : "all";
    remember({ [KEYS.scope]: state.scope });
    if (state.scope === "open" && state.wide) {
      const visible = railOrder();
      if (visible.length && !visible.includes(state.batchKey)) {
        state.batchKey = visible[0];
        remember({ [KEYS.batch]: state.batchKey });
        void refresh({ quiet: true });
      }
    }
    render();
  }

  function renderRail(box) {
    if (state.archive.open) {
      renderArchive(box);
      return;
    }
    const counts = H().threadCounts(state.batches);
    const hidingDone = state.scope === "open";
    const head = el("div", "mjq-row mjq-head");
    head.appendChild(el("span", "mjq-label mjq-grow", "Threads"));
    if (counts.done > 0 || hidingDone) {
      const label = hidingDone
        ? (counts.done ? `Done hidden · ${counts.done}` : "Hide done")
        : `Hide done · ${counts.done}`;
      const toggle = button(
        label,
        `mjq-btn--small mjq-scope${hidingDone ? " mjq-scope--on" : ""}`,
        () => setScope(hidingDone ? "all" : "open"),
        hidingDone
          ? `${counts.done} finished thread${counts.done === 1 ? "" : "s"} hidden. Click to show them again.`
          : `Hide ${counts.done} thread${counts.done === 1 ? "" : "s"} where every prompt is already run.`,
      );
      toggle.setAttribute("aria-pressed", String(hidingDone));
      head.appendChild(toggle);
    }
    head.appendChild(button("Archive", "mjq-btn--ghost mjq-btn--small", toggleArchive, "Deleted threads, kept with their history. Restore one from there."));
    box.appendChild(head);
    const { pinned, worlds } = railGroups();
    if (state.loading) {
      box.appendChild(el("p", "mjq-empty", "Loading the queue…"));
    } else if (!pinned.length && !worlds.length) {
      if (hidingDone && counts.done > 0) {
        const empty = el("div", "mjq-empty-box");
        empty.append(
          el("p", "mjq-empty", `All ${counts.done} thread${counts.done === 1 ? "" : "s"} already run.`),
          button(`Show done (${counts.done})`, "mjq-btn--small", () => setScope("all"), "Show finished threads again"),
        );
        box.appendChild(empty);
      } else {
        box.appendChild(el("p", "mjq-empty", "No threads yet. Agents add them in the gallery."));
      }
    }
    if (pinned.length) {
      const left = pinned.reduce((sum, thread) => sum + thread.left, 0);
      const { head: ph, collapsed } = groupHead("__pinned", "Pinned", `${pinned.length} · ${left} to send`);
      ph.classList.add("mjq-ghead--pinned");
      box.appendChild(ph);
      if (!collapsed) for (const thread of pinned) box.appendChild(threadRow(thread, thread.worldLabel));
    }
    for (const group of worlds) {
      const counts = `${group.threads.length} thread${group.threads.length === 1 ? "" : "s"} · ${group.left} to send`;
      const { head: gh, collapsed } = groupHead(group.key || group.worldKey || "__other", group.label, counts, { pinKind: "worlds" });
      if (isPinnedWorld(group.key || group.worldKey)) gh.classList.add("mjq-ghead--pinned");
      box.appendChild(gh);
      if (!collapsed) for (const thread of group.threads) box.appendChild(threadRow(thread));
    }
    if (hidingDone && counts.done > 0 && (pinned.length || worlds.length)) {
      box.appendChild(button(
        `${counts.done} done thread${counts.done === 1 ? "" : "s"} hidden · Show`,
        "mjq-btn--ghost mjq-hidden-done",
        () => setScope("all"),
        "Show finished threads in the list again",
      ));
    }
  }

  // One piece of a queued prompt into the Imagine bar, next to what is there.
  async function addToBar(part, label) {
    await readTab();
    if (!state.tab.onMidjourney) {
      flash("Open Midjourney Create in this tab first.");
      return;
    }
    const res = await toTab({ action: "mjQueueAddPart", part });
    if (!res.ok) {
      flash(res.unreachable ? "Reload the Midjourney tab once so the extension can reach it." : res.error);
      return;
    }
    state.barValue = String(res.value || "");
    if (state.activeId) state.readback = state.barValue;
    flash(!res.changed ? `${label} is already in the bar.` : res.added ? `${label} added to the bar.` : `${label} taken out of the bar.`);
  }

  const inBar = (kind, ref) => {
    const bar = H().parseBarCommand(state.barValue || "");
    const id = space(ref.url || ref.code).toLowerCase();
    const list = kind === "image" ? bar.imagePrompts : bar.styleRefs;
    return Boolean(id) && list.some((entry) => space(entry.url || entry.code).toLowerCase() === id);
  };

  // A click puts the picture in the bar in its own role (style refs as --sref,
  // every other picture as an image prompt); Shift-click uses the other role.
  function thumb(ref, kind) {
    const usable = Boolean(space(ref.url) || (kind === "SREF" && space(ref.code)));
    const box = el(usable ? "button" : "span", "mjq-thumb");
    const own = kind === "SREF" ? "sref" : "image";
    const other = own === "sref" ? "image" : "sref";
    const roleName = (role) => (role === "sref" ? "style ref" : "image prompt");
    box.title = [kind, ref.label, ref.url || ref.code, usable ? `Click: ${roleName(own)} into the bar (again to take it out)` : "", usable && ref.url ? `Shift-click: as ${roleName(other)}` : ""].filter(Boolean).join("\n");
    const src = ref.thumbUrl || ref.url;
    if (src) {
      const img = el("img");
      img.alt = "";
      img.loading = "lazy";
      img.referrerPolicy = "no-referrer";
      img.src = src;
      box.appendChild(img);
    } else {
      box.appendChild(el("span", "mjq-mono", ref.code || "?"));
    }
    box.appendChild(el("span", "mjq-kind", kind));
    if (usable) {
      box.type = "button";
      box.classList.add("mjq-thumb--pick");
      if (inBar(own, ref) || inBar(other, ref)) box.classList.add("mjq-thumb--in");
      box.addEventListener("click", (event) => {
        const role = event.shiftKey && ref.url ? other : own;
        const part = { kind: role, ref: ref.url ? { url: ref.url, weight: role === own ? ref.weight : undefined } : { code: ref.code, weight: ref.weight } };
        void addToBar(part, role === "sref" ? "Style ref" : "Image prompt");
      });
    }
    return box;
  }

  function refsRow(item) {
    const row = el("div", "mjq-refs");
    for (const ref of item.imagePrompts || []) row.appendChild(thumb(ref, "IMG"));
    for (const ref of item.styleRefs || []) row.appendChild(thumb(ref, "SREF"));
    if (item.omniRef) row.appendChild(thumb(item.omniRef, "OREF"));
    if (item.characterRef) row.appendChild(thumb(item.characterRef, "CREF"));
    for (const ref of item.editRefs || []) row.appendChild(thumb(ref, "FRAME"));
    if (item.describe?.sourceUrl) row.appendChild(thumb({ url: item.describe.sourceUrl, label: "Described from" }, "SOURCE"));
    const barCodes = H().parseBarCommand(state.barValue || "").profileCodes.map((code) => code.toLowerCase());
    for (const code of item.profileCodes || []) {
      const chip = el("button", `mjq-pcode mjq-pcode--pick${barCodes.includes(String(code).toLowerCase()) ? " mjq-pcode--in" : ""}`, `-p ${code}`);
      chip.type = "button";
      chip.title = "Click: this profile into the bar (again to take it out)";
      chip.addEventListener("click", () => void addToBar({ kind: "profile", code }, `Profile ${code}`));
      row.appendChild(chip);
    }
    return row.childNodes.length ? row : null;
  }

  // The words and the settings as their own pieces.
  function partsRow(item) {
    const row = el("div", "mjq-parts");
    row.appendChild(el("span", "mjq-parts-label", "Into the bar"));
    if (space(item.prompt)) {
      row.appendChild(button("Prompt", "mjq-btn--small mjq-btn--ghostline", () => void addToBar({ kind: "prompt", text: item.prompt }, "Prompt"),
        "Only the words go in the bar. Pictures, codes and settings already there stay."));
    }
    if (space(item.params)) {
      row.appendChild(button("Settings", "mjq-btn--small mjq-btn--ghostline", () => void addToBar({ kind: "params", text: item.params }, "Settings"),
        `${space(item.params)}\nThese flags go in the bar; a flag already there takes the new value.`));
    }
    const refs = [...(item.imagePrompts || []), ...(item.styleRefs || [])].length + (item.profileCodes || []).length;
    if (refs) row.appendChild(el("span", "mjq-parts-hint", "or click a picture or a code"));
    return row.childNodes.length > 1 ? row : null;
  }

  function editForm(item) {
    const form = el("div", "mjq-edit");
    const kept = state.editDraft && state.editDraft.id === item.id ? state.editDraft.values : null;
    const initial = kept || {
      title: item.title,
      prompt: item.prompt,
      images: H().refLines(item.imagePrompts),
      srefs: H().refLines(item.styleRefs),
      codes: (item.profileCodes || []).join(" "),
      params: item.params,
      note: item.note,
    };
    const field = (label, node) => {
      const wrap = el("label", "mjq-field");
      wrap.append(el("span", "mjq-label", label), node);
      form.appendChild(wrap);
      return node;
    };
    const input = (value) => Object.assign(el("input", "mjq-input"), { value: value || "" });
    const area = (value, rows) => Object.assign(el("textarea", "mjq-input"), { value: value || "", rows });
    const title = field("Title", input(initial.title));
    const prompt = field("Prompt", area(initial.prompt, 7));
    const images = field("Image prompts · one URL a line, ::weight", area(initial.images, 2));
    const srefs = field("Style refs · URL or code a line, ::weight", area(initial.srefs, 3));
    const codes = field("Profile codes", input(initial.codes));
    const params = field("Params", input(initial.params));
    const note = field("Note", area(initial.note, 2));
    const values = () => ({
      title: title.value, prompt: prompt.value, images: images.value, srefs: srefs.value,
      codes: codes.value, params: params.value, note: note.value,
    });
    const draft = () => ({
      ...item,
      prompt: prompt.value,
      imagePrompts: H().parseRefLines(images.value, item.imagePrompts),
      styleRefs: H().parseRefLines(srefs.value, item.styleRefs),
      profileCodes: codes.value.split(/\s+/).filter(Boolean),
      params: params.value,
    });
    const preview = el("div", "mjq-cmd");
    const update = () => {
      preview.textContent = C().composeMjCommand(draft()).command;
    };
    form.addEventListener("input", () => {
      state.editDraft = { id: item.id, values: values() };
      update();
    });
    update();
    form.append(el("span", "mjq-label", "Command"), preview);
    const actions = el("div", "mjq-actions");
    actions.append(
      button("Save", "mjq-btn--primary", async () => {
        const saved = await save(item, {
          title: title.value.trim() || null,
          prompt: prompt.value,
          imagePrompts: H().parseRefLines(images.value, item.imagePrompts),
          styleRefs: H().parseRefLines(srefs.value, item.styleRefs),
          profileCodes: codes.value.split(/\s+/).filter(Boolean),
          params: params.value.trim() || null,
          note: note.value.trim() || null,
        });
        if (saved) {
          state.editingId = null;
          state.editDraft = null;
          state.message = state.activeId === item.id ? "Saved. Put it in the bar again for the new version." : "Saved.";
        }
        render();
      }),
      button("Cancel", "", () => {
        state.editingId = null;
        state.editDraft = null;
        render();
      }),
    );
    form.appendChild(actions);
    return form;
  }

  function readbackBox(item) {
    const box = el("div", "mjq-readback");
    const { command } = C().composeMjCommand(item);
    const same = C().sameCommand(state.readback, command);
    box.append(
      el("span", `mjq-rb ${same ? "mjq-rb--ok" : "mjq-rb--diff"}`, same ? "IN THE BAR · AS QUEUED" : "IN THE BAR · EDITED"),
      el("div", "mjq-rbtext", state.readback || "(empty)"),
    );
    return box;
  }

  function itemCard(item, index) {
    const active = state.activeId === item.id;
    const card = el("article", `mjq-item mjq-item--${item.status}${active ? " mjq-item--active" : ""}`);
    const head = el("div", "mjq-row mjq-ihead");
    head.append(
      el("span", "mjq-num", String(index + 1).padStart(2, "0")),
      el("span", "mjq-title", item.title || space(item.prompt).split(" ").slice(0, 7).join(" ")),
      el("span", `mjq-status mjq-status--${item.status}`, STATUS_LABEL[item.status] || item.status),
    );
    const runs = threadState()?.latestRun || 1;
    if (runs > 1 || runOfItem(item) > 1) {
      const badge = el("span", "mjq-again mjq-runbadge", `R${runOfItem(item)}`);
      badge.title = `Run ${runOfItem(item)} of this thread`;
      head.insertBefore(badge, head.lastChild);
    } else if (item.requeuedFrom) {
      const again = el("span", "mjq-again", "Again");
      again.title = "Queued again from a sent prompt";
      head.insertBefore(again, head.lastChild);
    }
    if (state.rerun && state.rerun.picking) {
      const tick = el("input", "mjq-pick");
      tick.type = "checkbox";
      tick.checked = state.rerun.pick.has(item.id);
      tick.setAttribute("aria-label", "Rerun this prompt");
      tick.addEventListener("change", () => {
        if (tick.checked) state.rerun.pick.add(item.id); else state.rerun.pick.delete(item.id);
        render();
      });
      head.insertBefore(tick, head.firstChild);
    }
    card.appendChild(head);
    // A restyle of a locked location prompt: which place, in which style, how.
    if (item.lockedPromptId) {
      const tags = el("div", "mjq-locked");
      tags.append(el("span", "", item.placeLabel || "Locked location"));
      if (item.runId) {
        if (item.presetLabel) tags.append(el("span", "", item.presetLabel));
        tags.append(el("span", "", `${item.variantLabel || item.variantKey || "wording"} · seed ${item.seed}`));
        if (item.screen) tags.append(el("span", "", "Screening"));
      } else {
        if (item.styleLabel) tags.append(el("span", "", `in ${item.styleLabel}`));
        tags.append(el("span", "", item.restyleMode === "frame" ? "Same layout · locked frame" : "Same prompt + seed"));
      }
      card.appendChild(tags);
    }
    const refs = refsRow(item);
    if (refs) card.appendChild(refs);
    for (const warning of item.warnings || []) card.appendChild(el("p", "mjq-warn", warning));
    if (state.editingId === item.id) {
      card.appendChild(editForm(item));
      return card;
    }
    if (active) card.appendChild(readbackBox(item));
    else {
      // Two lines; a click opens the whole prompt (he reads it in Midjourney anyway).
      const cmd = el("div", `mjq-cmd${expanded.has(item.id) ? "" : " mjq-cmd--clamp"}`);
      cmd.appendChild(el("span", "mjq-cmd-text", item.command));
      cmd.title = expanded.has(item.id) ? "Click to fold" : "Click to show the whole prompt";
      cmd.addEventListener("click", () => {
        if (getSelection()?.toString()) return;
        if (expanded.has(item.id)) expanded.delete(item.id); else expanded.add(item.id);
        cmd.classList.toggle("mjq-cmd--clamp", !expanded.has(item.id));
        cmd.title = expanded.has(item.id) ? "Click to fold" : "Click to show the whole prompt";
      });
      card.appendChild(cmd);
    }
    if (item.status !== "skipped") {
      const parts = partsRow(item);
      if (parts) card.appendChild(parts);
    }
    if (item.status === "sent") {
      const meta = [item.sentAt ? `Sent ${new Date(item.sentAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "Sent"];
      if (item.jobId) meta.push(`job ${item.jobId.slice(0, 8)}`);
      card.appendChild(el("p", "mjq-mono mjq-meta", meta.join(" · ")));
    }
    const actions = el("div", "mjq-actions");
    if (active) {
      const now = gate();
      actions.appendChild(el("span", "mjq-mono mjq-meta", state.sending ? "Sending…" : now.ok ? "In the bar · press Enter on Midjourney" : now.reason || "In the bar"));
    }
    if (item.status !== "skipped") {
      actions.appendChild(button(active || item.status === "sent" ? "Again" : "Put in bar", "", () => inject(item), "Put the full command in the Imagine bar, to edit it there first"));
    }
    actions.appendChild(button("Edit", "", () => {
      state.editingId = item.id;
      state.editDraft = null;
      render();
    }));
    if (item.status === "sent") {
      const again = button("Queue again", "", () => requeue([item]), "Queue a copy of this prompt at the end of the thread, to send it again (e.g. at another stylize). This one stays sent.");
      again.disabled = state.requeuing;
      actions.appendChild(again);
    }
    if (item.status === "skipped") {
      actions.appendChild(button("Restore", "", async () => {
        await save(item, { status: "queued" });
        render();
      }));
    } else if (item.status !== "sent") {
      actions.appendChild(button("Skip", "", async () => {
        if (state.activeId === item.id) state.activeId = null;
        await save(item, { status: "skipped" });
        render();
      }));
    }
    if (withProfiles([item]).length) {
      const off = button("No profiles", "", () => clearProfiles([item.id]), `Take ${item.profileCodes.join(" ")} off this prompt (Undo puts them back)`);
      off.disabled = state.clearing;
      actions.appendChild(off);
    }
    if (item.status !== "skipped") {
      const mixes = el("span", "mjq-mixes");
      const busy = Boolean(state.varying);
      for (const kind of ["test", "random", "extreme"]) {
        const label = kind === "test" ? "Test" : `${capital(kind)} ×${state.variantCount}`;
        const node = button(label, "mjq-btn--small mjq-btn--ghostline", () => runVariants(kind, { item }),
          kind === "test" ? "This prompt once per profile of its world, plus once with no profile, as a new thread. Nothing is sent."
            : kind === "random" ? "Make a new thread using your current random level, locks and parameter mode."
              : "This prompt with wilder mixes (up to 3 profiles, 2 moodboards), as a new thread.");
        node.disabled = busy;
        mixes.appendChild(node);
      }
      actions.appendChild(mixes);
    }
    const up = button("↑", "mjq-btn--icon", async () => {
      await save(item, { position: Math.max(0, index - 1) });
      await refresh({ quiet: true });
    }, "Move up");
    up.disabled = index === 0;
    actions.appendChild(up);
    card.appendChild(actions);
    return card;
  }

  // One stylize for the whole thread: drag, let go, and every prompt still to
  // send (queued or left in the bar) gets that --stylize. Sent prompts keep
  // what they went out with; "Queue again" brings them back to rerun.
  function stylizeBar(items) {
    const info = H().threadStylize(items);
    const bar = el("div", "mjq-stylize");
    const label = el("span", "mjq-stylize-label", "Stylize");
    const start = info.value == null ? 100 : info.value;
    const slider = el("input", "mjq-stylize-range");
    slider.type = "range";
    slider.min = "0";
    slider.max = "1000";
    slider.step = "25";
    slider.value = String(start);
    slider.disabled = !info.count || state.stylizing || state.applyingParams;
    slider.setAttribute("aria-label", "Stylize for every prompt in this thread");
    const readout = el("b", "mjq-stylize-value", info.value == null ? "—" : String(start));
    const hasStylize = info.items.some((item) => H().stylizeOf(item.params) != null);
    const meta = el("span", "mjq-stylize-meta", !info.count
      ? "nothing left to send"
      : `${info.mixed ? "mixed · " : ""}${info.count} to send`);
    slider.addEventListener("pointerdown", () => { state.sliding = true; });
    slider.addEventListener("input", () => { readout.textContent = slider.value; });
    slider.addEventListener("change", () => {
      state.sliding = false;
      void applyStylize(Number(slider.value));
    });
    // A click that changes nothing must not leave the panel frozen (render waits while sliding).
    const release = () => {
      if (!state.sliding) return;
      state.sliding = false;
      if (Number(slider.value) === start) render();
    };
    slider.addEventListener("pointerup", () => setTimeout(release, 0));
    slider.addEventListener("pointercancel", release);
    slider.addEventListener("blur", release);
    bar.append(label, slider, readout);
    if (hasStylize) {
      const clear = button("×", "mjq-chip-x mjq-stylize-clear", () => dropParam("stylize", "--stylize"), "Drop --stylize from every open prompt (Undo puts it back)");
      clear.disabled = state.stylizing || state.applyingParams;
      bar.appendChild(clear);
    }
    bar.appendChild(meta);
    return bar;
  }

  async function applyStylize(value) {
    state.stylizing = true;
    try {
      await applyParams({ stylize: value }, `stylize ${value}`);
    } finally {
      state.stylizing = false;
    }
  }

  // Raw / Standard, other params, and one-click mass-drop chips for every
  // active parameter, style ref (--sref) and profile on prompts still to send.
  const PARAM_FIELDS = [
    { key: "ar", label: "Aspect", placeholder: "16:9", width: 64 },
    { key: "chaos", label: "Chaos", placeholder: "0", width: 48 },
    { key: "weird", label: "Weird", placeholder: "0", width: 56 },
    { key: "exp", label: "Exp", placeholder: "0", width: 44 },
  ];

  function paramsBar(items) {
    const info = H().threadParams(items);
    const box = el("div", "mjq-params");
    const disabled = !info.count || state.applyingParams || state.clearing;
    const raw = el("div", "mjq-seg");
    raw.setAttribute("role", "group");
    raw.setAttribute("aria-label", "Raw or Standard for every prompt to send");
    const rawOn = !info.raw.mixed && info.raw.value === true;
    const stdOn = !info.raw.mixed && info.raw.value === false;
    const standard = button("Standard", `mjq-seg-btn${stdOn ? " mjq-seg-btn--on" : ""}`, () => applyParams({ raw: false }, "Standard"), "Leave --raw out of every prompt still to send");
    const rawBtn = button("Raw", `mjq-seg-btn${rawOn ? " mjq-seg-btn--on" : ""}`, () => applyParams({ raw: true }, "--raw"), "Add --raw to every prompt still to send");
    standard.disabled = disabled;
    rawBtn.disabled = disabled;
    raw.append(standard, rawBtn);
    const head = el("div", "mjq-params-head");
    head.append(raw, el("span", "mjq-stylize-meta", !info.count ? "nothing left to send" : `${info.raw.mixed ? "mixed · " : ""}${info.count} to send`));
    box.appendChild(head);

    const draft = state.paramsDraft && state.paramsDraft.batchKey === state.batchKey ? state.paramsDraft.values : {};
    const fields = el("div", "mjq-pfields");
    const inputs = {};
    const apply = button("Apply", "mjq-btn--small mjq-btn--primary", () => submit(), "Set these on every prompt still to send");
    // Keep the caret in the field: a click on Apply must not blur it (a blur redraws).
    apply.addEventListener("mousedown", (event) => event.preventDefault());
    const dirty = () => Object.keys(draft).length > 0;
    apply.disabled = disabled || !dirty();
    const error = el("span", "mjq-perror");
    for (const field of PARAM_FIELDS) {
      const wrap = el("label", "mjq-pfield");
      const current = info[field.key];
      const input = el("input", "mjq-pinput");
      input.type = "text";
      input.inputMode = field.key === "ar" ? "text" : "numeric";
      input.style.width = `${field.width}px`;
      input.value = field.key in draft ? draft[field.key] : current.mixed ? "" : current.value || "";
      input.placeholder = current.mixed ? "mixed" : "—";
      input.disabled = disabled;
      input.dataset.paramKey = field.key;
      input.addEventListener("input", () => {
        const next = { ...draft, [field.key]: input.value };
        Object.assign(draft, next);
        state.paramsDraft = { batchKey: state.batchKey, values: draft };
        apply.disabled = disabled || !dirty();
        error.textContent = "";
      });
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          submit();
        } else if (event.key === "Escape") {
          state.paramsDraft = null;
          input.blur();
          render();
        }
      });
      inputs[field.key] = input;
      wrap.append(el("span", "mjq-plabel", field.label), input);
      fields.appendChild(wrap);
    }
    fields.append(apply, error);
    box.appendChild(fields);

    // Removable chips for active params, specific style refs, and profiles on open prompts.
    if (info.count) {
      const paramInfo = H().threadParamFlags(items);
      const srefInfo = H().threadStyleRefs(items);
      const profileInfo = H().threadProfileCodes(items);
      if (paramInfo.flags.length || srefInfo.refs.length || profileInfo.codes.length) {
        const dropBox = el("div", "mjq-dropstrip");
        if (paramInfo.flags.length) {
          const row = el("div", "mjq-droprow");
          row.appendChild(el("span", "mjq-droplabel", "Params"));
          const chips = el("div", "mjq-dropchips");
          for (const flag of paramInfo.flags) {
            const chip = el("span", "mjq-chip mjq-chip--mono");
            chip.title = `Drop --${flag.key} from ${flag.count} open prompt${flag.count === 1 ? "" : "s"} (Undo puts it back)`;
            chip.appendChild(el("span", "", flag.label));
            if (flag.count < flag.total) chip.appendChild(el("span", "mjq-chip-count", `${flag.count}/${flag.total}`));
            const x = button("×", "mjq-chip-x", () => dropParam(flag.key, `--${flag.key}`), chip.title);
            x.disabled = disabled;
            chip.appendChild(x);
            chips.appendChild(chip);
          }
          const allBtn = button("Drop all params", "mjq-btn--small mjq-btn--ghost mjq-dropall", () => dropParam("*", "all params"),
            `Remove every parameter from all ${paramInfo.withParams} open prompt${paramInfo.withParams === 1 ? "" : "s"} (Undo puts them back)`);
          allBtn.disabled = disabled;
          chips.appendChild(allBtn);
          row.appendChild(chips);
          dropBox.appendChild(row);
        }
        if (srefInfo.refs.length) {
          const row = el("div", "mjq-droprow");
          row.appendChild(el("span", "mjq-droplabel", "Style refs"));
          const chips = el("div", "mjq-dropchips");
          for (const entry of srefInfo.refs) {
            const chip = el("span", "mjq-chip");
            chip.title = [entry.ref.label, entry.ref.url || entry.ref.code, `Drop this style ref from ${entry.count} open prompt${entry.count === 1 ? "" : "s"} (Undo puts it back)`].filter(Boolean).join("\n");
            if (entry.thumbUrl) {
              const img = el("img", "mjq-chip-thumb");
              img.src = entry.thumbUrl;
              img.alt = "";
              img.loading = "lazy";
              img.referrerPolicy = "no-referrer";
              chip.appendChild(img);
            }
            chip.appendChild(el("span", "", entry.label));
            if (entry.count < entry.total) chip.appendChild(el("span", "mjq-chip-count", `${entry.count}/${entry.total}`));
            const x = button("×", "mjq-chip-x", () => dropStyleRef(entry.key, `style ref ${entry.label}`), `Drop style ref ${entry.label} from ${entry.count} open prompts`);
            x.disabled = disabled;
            chip.appendChild(x);
            chips.appendChild(chip);
          }
          const allBtn = button("Drop all srefs", "mjq-btn--small mjq-btn--ghost mjq-dropall", () => dropStyleRef("*", "all style refs"),
            `Remove every --sref from all ${srefInfo.withSrefs} open prompt${srefInfo.withSrefs === 1 ? "" : "s"} (Undo puts them back)`);
          allBtn.disabled = disabled;
          chips.appendChild(allBtn);
          row.appendChild(chips);
          dropBox.appendChild(row);
        }
        if (profileInfo.codes.length) {
          const row = el("div", "mjq-droprow");
          row.appendChild(el("span", "mjq-droplabel", "Profiles"));
          const chips = el("div", "mjq-dropchips");
          for (const entry of profileInfo.codes) {
            const meta = lookOf().find((item) => item.code === entry.code);
            const chip = el("span", "mjq-chip");
            chip.title = `Drop ${nameOfCode(entry.code)} (${entry.code}) from ${entry.count} open prompt${entry.count === 1 ? "" : "s"} (Undo puts it back)`;
            if (meta?.thumbUrl) {
              const img = el("img", "mjq-chip-thumb");
              img.src = meta.thumbUrl;
              img.alt = "";
              img.loading = "lazy";
              chip.appendChild(img);
            }
            chip.appendChild(el("span", "", nameOfCode(entry.code)));
            if (entry.count < entry.total) chip.appendChild(el("span", "mjq-chip-count", `${entry.count}/${entry.total}`));
            const x = button("×", "mjq-chip-x", () => dropProfileCode(entry.code), chip.title);
            x.disabled = disabled;
            chip.appendChild(x);
            chips.appendChild(chip);
          }
          const allBtn = button("Drop all profiles", "mjq-btn--small mjq-btn--ghost mjq-dropall", () => clearProfiles(),
            `Remove every profile and moodboard from all ${profileInfo.withProfiles} open prompt${profileInfo.withProfiles === 1 ? "" : "s"} (Undo puts them back)`);
          allBtn.disabled = disabled;
          chips.appendChild(allBtn);
          row.appendChild(chips);
          dropBox.appendChild(row);
        }
        box.appendChild(dropBox);
      }
    }

    function submit() {
      if (apply.disabled) return;
      const changes = {};
      const words = [];
      for (const key of Object.keys(draft)) {
        const clean = H().cleanParamValue(key, draft[key]);
        if (!clean.ok) {
          error.textContent = clean.error;
          inputs[key]?.focus();
          return;
        }
        changes[key] = clean.value;
        words.push(clean.value == null ? `no --${key}` : `--${key} ${clean.value}`);
      }
      state.paramsDraft = null;
      document.activeElement?.blur?.();
      void applyParams(changes, words.join(" "));
    }
    return box;
  }

  // Test / Random / Extreme on the bar prompt, and Delete thread.
  function toolsBar(items, batch) {
    const bar = el("div", "mjq-tools");
    if (state.confirmDelete === batch.batchKey) {
      const total = Math.max(batch.total || 0, items.length);
      bar.classList.add("mjq-tools--confirm");
      const yes = button(state.deleting ? "Deleting…" : "Delete", "mjq-btn--small mjq-btn--danger", () => deleteThread(batch.batchKey));
      yes.disabled = state.deleting;
      const no = button("Cancel", "mjq-btn--small", () => {
        state.confirmDelete = "";
        render();
      });
      no.disabled = state.deleting;
      bar.append(el("span", "mjq-confirm-text", `Delete this thread (${total} prompt${total === 1 ? "" : "s"})? It goes to the Archive, where Restore brings it back.`), yes, no);
      setTimeout(() => no.isConnected && !state.deleting && no.focus(), 0);
      return bar;
    }
    const profiled = withProfiles(items);
    if (state.confirmClear === batch.batchKey) {
      bar.classList.add("mjq-tools--confirm");
      const yes = button(state.clearing ? "Clearing…" : "Clear profiles", "mjq-btn--small mjq-btn--danger", () => clearProfiles());
      yes.disabled = state.clearing || !profiled.length;
      const no = button("Cancel", "mjq-btn--small", () => {
        state.confirmClear = "";
        render();
      });
      bar.append(el("span", "mjq-confirm-text", `Take every profile and moodboard off the ${profiled.length} prompt${profiled.length === 1 ? "" : "s"} not sent yet? Sent ones keep theirs. Undo puts them back.`), yes, no);
      setTimeout(() => yes.isConnected && !state.clearing && yes.focus(), 0);
      return bar;
    }
    const inBar = activeItem();
    const sourceText = space(state.barValue)
      ? (inBar && H().belongsToItem(state.barValue, inBar) ? inBar.title || state.barValue : state.barValue)
      : (H().nextQueued(items, null) || items[0] || {}).prompt || "";
    const busy = Boolean(state.varying);
    const test = button(state.varying === "test" ? "Making…" : "Test", "mjq-btn--small", () => runVariants("test", { fromBar: true }),
      "The prompt in the bar (or this thread's next one) once per profile of its world, plus once with no profile, as a new thread. Nothing is sent (⌥⇧T on Midjourney).");
    const random = button(state.varying === "random" ? "Making…" : `Random ×${state.variantCount}`, "mjq-btn--small", () => runVariants("random", { fromBar: true }),
      "Make up to this many different drafts at the selected level. Nothing is sent.");
    const extreme = button(state.varying === "extreme" ? "Making…" : `Extreme ×${state.variantCount}`, "mjq-btn--small", () => runVariants("extreme", { fromBar: true }),
      "Wilder mixes: up to 3 profiles and 2 moodboards, as a new thread. Nothing is sent.");
    for (const node of [test, random, extreme]) node.disabled = busy || (!items.length && !space(state.barValue));
    const count = el("select", "mjq-count-select");
    count.setAttribute("aria-label", "How many random prompts");
    for (let n = 1; n <= 12; n += 1) {
      const option = el("option", "", `×${n}`);
      option.value = String(n);
      if (n === state.variantCount) option.selected = true;
      count.appendChild(option);
    }
    count.disabled = busy;
    count.addEventListener("change", () => {
      state.variantCount = H().clampCount(count.value);
      remember({ [KEYS.variantCount]: state.variantCount });
      render();
    });
    const on = el("span", "mjq-tools-on", sourceText ? `on: ${space(sourceText).split(" ").slice(0, 6).join(" ")}` : "");
    const del = button("Delete thread", "mjq-btn--small mjq-btn--ghost mjq-del", () => {
      state.confirmDelete = batch.batchKey;
      render();
    }, "Delete this thread: it leaves the queue and goes to the Archive with its history (Restore brings it back)");
    const dup = button(state.duplicating ? "Copying…" : "Duplicate", "mjq-btn--small mjq-btn--ghost", () => duplicateThread(batch.batchKey),
      "Copy every prompt of this thread into a new thread, ready to send. This one stays as it is. Nothing is sent.");
    dup.disabled = state.duplicating || !items.length;
    const clear = button(state.clearing ? "Clearing…" : "Clear profiles", "mjq-btn--small mjq-btn--ghost", () => {
      state.confirmClear = batch.batchKey;
      render();
    }, profiled.length ? `Take every profile and moodboard off the ${profiled.length} prompts not sent yet` : "No prompt left to send has a profile");
    clear.disabled = state.clearing || !profiled.length;
    const R = globalScope.SaveToGalleryRandomize;
    const changeRandom = (changes) => {
      state.random = R.randomSettings({ ...state.random, ...changes });
      remember({ stgRandom: state.random });
      render();
    };
    const info = R.LEVELS.find((entry) => entry.key === state.random.level);
    const level = button(info.label, "mjq-btn--small", () => changeRandom({ level: R.nextLevel(info.key) }), info.hint);
    const params = button(R.paramLabel(state.random.params), "mjq-btn--small", () => changeRandom({ params: R.nextParams(state.random.params) }), R.PARAM_HINT);
    bar.append(test, random, extreme, count, level, params, on, dup, clear, del);
    return bar;
  }

  // ── Runs and chat of a thread (23 Nov 2026) ──
  // Every prompt belongs to a run. Rerun copies chosen prompts into the next
  // run with a new recipe (profiles and moodboards, sref, stylize, chaos,
  // aspect, raw, hd, the keyword opening); the earlier runs keep their sent
  // commands, jobs and frames. The chat under the title is the thread's own
  // conversation with the agent: the writer (This Mac / Cloud · fal / Cloud ·
  // Pika, the same picker as Grow) answers and changes the thread; agents on
  // MCP read and answer the same chat. Nothing here sends anything.

  const threadState = () => (state.thread && state.thread.batchKey === state.batchKey ? state.thread : null);
  const runOfItem = (item) => item.run || 1;
  const runFilterOf = () => state.runFilter[state.batchKey] ?? null;

  // "pkdjfdf syleg2x · stylize 400" reads "STYLE · Chiseled Painted Cinematic + ANDROMEDA · stylize 400".
  function namedSettings(settings) {
    return String(settings || "").split(" · ").map((part) => {
      const tokens = part.split(" ");
      return tokens.every((token) => /^[A-Za-z0-9]{5,40}$/.test(token)) ? tokens.map(nameOfCode).join(" + ") : part;
    }).join(" · ");
  }

  function runsStrip(items) {
    const thread = threadState();
    const runs = thread?.runs?.length ? thread.runs : [{ run: 1, count: items.length, settings: "", sent: 0, queued: 0 }];
    const strip = el("div", "mjq-runs");
    const line = el("div", "mjq-runs-line");
    const current = runFilterOf();
    const allBtn = button(`All ${items.length}`, `mjq-run${current == null ? " mjq-run--on" : ""}`, () => setRunFilter(null), "Every run of this thread");
    line.appendChild(allBtn);
    for (const run of runs) {
      const node = button("", `mjq-run${current === run.run ? " mjq-run--on" : ""}`, () => setRunFilter(run.run));
      node.append(el("i", "mjq-run-dot"), el("b", "", `Run ${run.run}`), el("span", "mjq-run-count", String(run.count)));
      node.title = [
        `Run ${run.run}: ${run.count} prompts${run.sent ? ` · ${run.sent} sent` : ""}${run.queued ? ` · ${run.queued} to send` : ""}`,
        run.settings ? `Look: ${namedSettings(run.settings)}` : "",
        run.label ? `Changed: ${run.label}` : "",
        run.note ? `Why: ${run.note}` : "",
      ].filter(Boolean).join("\n");
      line.appendChild(node);
    }
    const openRerunBtn = button(state.rerun ? "Close" : "Requeue / Adjust…", "mjq-btn--small mjq-btn--primary mjq-run-go", () => {
      state.rerun = state.rerun ? null : rerunDraft(items);
      render();
    }, "Requeue the sent prompts or the whole thread with adjusted params, style refs, profiles or moodboards. Earlier runs keep their jobs and frames.");
    openRerunBtn.disabled = !items.length || state.rerunning;
    line.appendChild(openRerunBtn);
    strip.appendChild(line);
    const shown = current != null ? runs.find((run) => run.run === current) : runs[runs.length - 1];
    if (shown && (shown.settings || shown.label)) {
      const meta = el("p", "mjq-run-meta");
      const named = namedSettings(shown.settings);
      meta.append(el("b", "", `Run ${shown.run}`), el("span", "", named));
      if (shown.label) meta.append(el("span", "mjq-run-changed", `changed: ${shown.label}`));
      strip.appendChild(meta);
    }
    return strip;
  }

  function setRunFilter(run) {
    state.runFilter = { ...state.runFilter, [state.batchKey]: run };
    render();
  }

  // ── The Requeue & Adjust card ──
  // Lets Michael requeue either the prompts already sent ("Sent"), the whole
  // thread deduplicated ("Whole thread"), one specific run, or hand-picked
  // prompts — with any adjustments or mass-drops to profiles, specific style
  // refs, all style refs, specific parameters, or all parameters.

  const lookOf = () => (state.look && state.look.batchKey === state.batchKey ? state.look.codes || [] : []);
  const nameOfCode = (code) => lookOf().find((entry) => entry.code === code)?.name || code;
  const ASPECTS = ["16:9", "3:2", "4:3", "1:1", "2:3", "9:16", "7:3"];

  function rerunTargetItems(items, draft) {
    if (draft.scope === "pick") return items.filter((item) => draft.pick.has(item.id));
    if (draft.scope === "sent") return H().threadPromptTargets(items, "sent");
    if (draft.scope === "run") return H().threadPromptTargets(items, "run", draft.fromRun);
    return H().threadPromptTargets(items, "all");
  }

  function rerunBaseFromTargets(targets, fromRun) {
    const list = targets.length ? targets : [];
    const run = threadState()?.runs?.find((entry) => entry.run === fromRun);
    const paramSummary = H().threadParamFlags(list, { all: true });
    const srefSummary = H().threadStyleRefs(list, { all: true });
    const profileSummary = H().threadProfileCodes(list, { all: true });
    const flagByKey = new Map(paramSummary.flags.map((flag) => [flag.key, flag]));
    const stylizeFlag = flagByKey.get("stylize");
    const stylizeVal = stylizeFlag && !stylizeFlag.mixed && /^\d+$/.test(stylizeFlag.value)
      ? Number(stylizeFlag.value)
      : stylizeFlag && /^\d+$/.test(stylizeFlag.value)
        ? Number(stylizeFlag.value)
        : null;
    const arFlag = flagByKey.get("ar");
    const chaosFlag = flagByKey.get("chaos");
    const weirdFlag = flagByKey.get("weird");
    const expFlag = flagByKey.get("exp");
    const rawFlag = flagByKey.get("raw");
    const hdFlag = flagByKey.get("hd");
    return {
      codes: profileSummary.codes,
      srefs: srefSummary.refs,
      paramFlags: paramSummary.flags,
      stylize: stylizeVal,
      hasStylize: Boolean(stylizeFlag),
      ar: arFlag && !arFlag.mixed ? arFlag.value : (arFlag ? arFlag.value : ""),
      hasAr: Boolean(arFlag),
      chaos: chaosFlag && !chaosFlag.mixed ? chaosFlag.value : "",
      hasChaos: Boolean(chaosFlag),
      weird: weirdFlag && !weirdFlag.mixed ? weirdFlag.value : "",
      hasWeird: Boolean(weirdFlag),
      exp: expFlag && !expFlag.mixed ? expFlag.value : "",
      hasExp: Boolean(expFlag),
      raw: Boolean(rawFlag && rawFlag.count >= Math.ceil(list.length / 2)),
      hasRaw: Boolean(rawFlag),
      hd: Boolean(hdFlag && hdFlag.count >= Math.ceil(list.length / 2)),
      hasHd: Boolean(hdFlag),
      opening: run?.opening || "",
    };
  }

  function freshRerunValues(base, note = "") {
    return {
      clearProfiles: false,
      droppedCodes: new Set(),
      addedCodes: [],
      clearSrefs: false,
      droppedSrefs: new Set(),
      addedSrefs: [],
      srefInput: "",
      dropAllParams: false,
      droppedFlags: new Set(),
      stylize: base.stylize,
      stylizeTouched: false,
      ar: base.ar,
      arTouched: false,
      chaos: base.chaos,
      chaosTouched: false,
      weird: base.weird,
      weirdTouched: false,
      exp: base.exp,
      expTouched: false,
      raw: base.raw,
      rawTouched: false,
      hd: base.hd,
      hdTouched: false,
      extraParams: "",
      opening: base.opening,
      note,
    };
  }

  function rerunDraft(items, { scope = null, fromRun = null } = {}) {
    const thread = threadState();
    const latest = thread?.latestRun || Math.max(1, ...items.map(runOfItem));
    const activeRun = runFilterOf();
    const chosenRun = fromRun ?? activeRun ?? latest;
    const sentCount = H().threadPromptTargets(items, "sent").length;
    const chosenScope = scope || (activeRun != null ? "run" : sentCount > 0 ? "sent" : "all");
    const draft = {
      scope: chosenScope,
      fromRun: chosenRun,
      picking: chosenScope === "pick",
      pick: new Set(),
      base: null,
      values: null,
      more: false,
      error: "",
    };
    const targets = rerunTargetItems(items, draft);
    draft.base = rerunBaseFromTargets(targets.length ? targets : items, chosenRun);
    draft.values = freshRerunValues(draft.base);
    return draft;
  }

  function refreshRerunBase(draft, items) {
    const targets = rerunTargetItems(items, draft);
    const note = draft.values?.note || "";
    draft.base = rerunBaseFromTargets(targets.length ? targets : items, draft.fromRun);
    draft.values = freshRerunValues(draft.base, note);
    draft.error = "";
  }

  const formatSrefForRecipe = (ref) => {
    if (ref.url) return ref.url;
    if (ref.code) return typeof ref.weight === "number" ? `${ref.code}::${ref.weight}` : ref.code;
    return "";
  };

  // Builds { recipe, postParams, postSrefs } from the current draft.
  // `recipe` uses only fields accepted by the live server's mjRecipeSchema;
  // `postParams` and `postSrefs` handle surgical per-sref drops and extra
  // param drops/edits (e.g. --v, --exp, --draft, --sw) on the returned items.
  function buildRerunPlan(draft, targets) {
    const v = draft.values;
    const b = draft.base;
    const recipe = {};
    const postParams = { dropFlags: [], exp: undefined, extraParams: "" };
    let postSrefs = null;

    // Profiles
    if (v.clearProfiles) {
      recipe.profileCodes = [...v.addedCodes];
    } else {
      const removed = [...v.droppedCodes];
      const added = [...v.addedCodes];
      if (removed.length) recipe.removeProfileCodes = removed;
      if (added.length) recipe.addProfileCodes = added;
    }

    // Style refs (--sref)
    if (v.clearSrefs) {
      const canUseRecipe = v.addedSrefs.every((ref) => !ref.url || typeof ref.weight !== "number");
      if (canUseRecipe) {
        recipe.srefs = v.addedSrefs.map(formatSrefForRecipe).filter(Boolean);
      } else {
        recipe.srefs = [];
        postSrefs = { clear: true, droppedKeys: [], addedRefs: v.addedSrefs };
      }
    } else if (v.droppedSrefs.size || v.addedSrefs.length) {
      const allEmptyAfterDrop = !v.addedSrefs.length && targets.length > 0 && targets.every((item) => {
        const kept = (item.styleRefs || []).filter((ref) => !v.droppedSrefs.has(H().styleRefKey(ref)));
        return kept.length === 0;
      });
      if (allEmptyAfterDrop) {
        recipe.srefs = [];
      } else {
        postSrefs = { clear: false, droppedKeys: [...v.droppedSrefs], addedRefs: v.addedSrefs };
      }
    }

    // Params
    if (v.dropAllParams) {
      recipe.params = "";
    } else if (v.droppedFlags.size) {
      postParams.dropFlags = [...v.droppedFlags];
    }

    if (v.stylizeTouched || (!v.dropAllParams && v.stylize !== b.stylize)) {
      if (v.stylize === null) {
        if (!v.dropAllParams && b.hasStylize) recipe.stylize = null;
      } else if (v.stylize != null) {
        recipe.stylize = v.stylize;
      }
    }

    const ar = String(v.ar || "").trim();
    if (v.arTouched || (!v.dropAllParams && ar !== String(b.ar || "").trim())) {
      if (ar) {
        if (!/^\d{1,3}:\d{1,3}$/.test(ar)) throw new Error("Aspect is two numbers like 16:9.");
        recipe.ar = ar;
      } else if (!v.dropAllParams && b.hasAr) {
        recipe.ar = null;
      }
    }

    const chaos = String(v.chaos || "").trim();
    if (v.chaosTouched || (!v.dropAllParams && chaos !== String(b.chaos || "").trim())) {
      const clean = H().cleanParamValue("chaos", chaos);
      if (!clean.ok) throw new Error(clean.error);
      if (clean.value != null) recipe.chaos = Number(clean.value);
      else if (!v.dropAllParams && b.hasChaos) recipe.chaos = null;
    }

    const weird = String(v.weird || "").trim();
    if (v.weirdTouched || (!v.dropAllParams && weird !== String(b.weird || "").trim())) {
      const clean = H().cleanParamValue("weird", weird);
      if (!clean.ok) throw new Error(clean.error);
      if (clean.value != null) recipe.weird = Number(clean.value);
      else if (!v.dropAllParams && b.hasWeird) recipe.weird = null;
    }

    const exp = String(v.exp || "").trim();
    if (v.expTouched || (!v.dropAllParams && exp !== String(b.exp || "").trim())) {
      const clean = H().cleanParamValue("exp", exp);
      if (!clean.ok) throw new Error(clean.error);
      if (clean.value != null) postParams.exp = clean.value;
      else if (!v.dropAllParams && b.hasExp) postParams.exp = null;
    }

    if (v.rawTouched || (!v.dropAllParams && v.raw !== b.raw)) {
      if (v.raw) recipe.raw = true;
      else if (!v.dropAllParams && b.hasRaw) recipe.raw = false;
    }

    if (v.hdTouched || (!v.dropAllParams && v.hd !== b.hd)) {
      if (v.hd) recipe.hd = true;
      else if (!v.dropAllParams && b.hasHd) recipe.hd = false;
    }

    const extra = space(v.extraParams);
    if (extra) postParams.extraParams = extra;

    if (String(v.opening || "").trim() !== String(b.opening || "").trim()) {
      recipe.opening = String(v.opening || "").trim();
    }

    const hasPostParams = postParams.dropFlags.length > 0 || postParams.exp !== undefined || Boolean(postParams.extraParams);
    const hasChanges = Object.keys(recipe).length > 0 || hasPostParams || Boolean(postSrefs);
    return { recipe, postParams: hasPostParams ? postParams : null, postSrefs, hasChanges };
  }

  function rerunChanges(draft) {
    const v = draft.values;
    const b = draft.base;
    const out = [];
    if (v.clearProfiles && b.codes.length) out.push("Drops all profiles");
    else for (const code of v.droppedCodes) out.push(`Drops ${nameOfCode(code)}`);
    for (const code of v.addedCodes) out.push(`Adds ${nameOfCode(code)}`);

    if (v.clearSrefs && b.srefs.length) out.push("Drops all style refs");
    else {
      for (const key of v.droppedSrefs) {
        const entry = b.srefs.find((ref) => ref.key === key);
        out.push(`Drops sref ${entry ? entry.label : key}`);
      }
    }
    for (const ref of v.addedSrefs) out.push(`Adds sref ${H().styleRefLabel(ref)}`);

    if (v.dropAllParams && b.paramFlags.length) out.push("Drops all params");
    else for (const key of v.droppedFlags) out.push(`Drops --${key}`);

    if (v.stylizeTouched || (!v.dropAllParams && v.stylize !== b.stylize)) {
      if (v.stylize === null && !v.dropAllParams && b.hasStylize) out.push("Drops --stylize");
      else if (v.stylize != null) out.push(`Stylize ${v.dropAllParams ? v.stylize : `${b.stylize ?? "default"} → ${v.stylize}`}`);
    }
    const ar = String(v.ar || "").trim();
    if (v.arTouched || (!v.dropAllParams && ar !== String(b.ar || "").trim())) {
      if (!ar && !v.dropAllParams && b.hasAr) out.push("Drops --ar");
      else if (ar) out.push(`Aspect ${v.dropAllParams ? ar : `${b.ar || "default"} → ${ar}`}`);
    }
    if (v.rawTouched || (!v.dropAllParams && v.raw !== b.raw)) {
      if (v.raw) out.push("Raw on");
      else if (!v.dropAllParams && b.hasRaw) out.push("Raw off");
    }
    if (v.hdTouched || (!v.dropAllParams && v.hd !== b.hd)) {
      if (v.hd) out.push("HD on");
      else if (!v.dropAllParams && b.hasHd) out.push("HD off");
    }
    const chaos = String(v.chaos || "").trim();
    if (v.chaosTouched || (!v.dropAllParams && chaos !== String(b.chaos || "").trim())) {
      if (!chaos && !v.dropAllParams && b.hasChaos) out.push("Drops --chaos");
      else if (chaos) out.push(`Chaos ${chaos}`);
    }
    const weird = String(v.weird || "").trim();
    if (v.weirdTouched || (!v.dropAllParams && weird !== String(b.weird || "").trim())) {
      if (!weird && !v.dropAllParams && b.hasWeird) out.push("Drops --weird");
      else if (weird) out.push(`Weird ${weird}`);
    }
    const exp = String(v.exp || "").trim();
    if (v.expTouched || (!v.dropAllParams && exp !== String(b.exp || "").trim())) {
      if (!exp && !v.dropAllParams && b.hasExp) out.push("Drops --exp");
      else if (exp) out.push(`Exp ${exp}`);
    }
    if (space(v.extraParams)) out.push(`Adds ${space(v.extraParams)}`);
    if (String(v.opening || "").trim() !== String(b.opening || "").trim()) {
      out.push(String(v.opening || "").trim() ? "New opening words" : "Drops opening words");
    }
    return out;
  }

  function rerunForm(items) {
    const draft = state.rerun;
    const v = draft.values;
    const b = draft.base;
    const thread = threadState();
    const runs = thread?.runs?.length ? thread.runs.map((run) => run.run) : [1];
    const next = Math.max(thread?.latestRun || 1, ...runs) + 1;
    const sentTargets = H().threadPromptTargets(items, "sent");
    const allTargets = H().threadPromptTargets(items, "all");
    const runTargets = H().threadPromptTargets(items, "run", draft.fromRun);
    const activeTargets = rerunTargetItems(items, draft);
    const count = activeTargets.length;
    const changes = rerunChanges(draft);
    const box = el("section", "mjq-rr");

    const head = el("div", "mjq-rr-head");
    head.append(el("h3", "mjq-rr-title", `Requeue · Run ${next}`), el("span", "mjq-grow"));
    if (changes.length) {
      head.appendChild(button("Reset", "mjq-btn--small mjq-btn--ghost", () => {
        draft.values = freshRerunValues(draft.base, v.note);
        draft.error = "";
        render();
      }, "Reset every change back to the original settings"));
    }
    head.appendChild(button("Cancel", "mjq-btn--small mjq-btn--ghost", () => { state.rerun = null; render(); }));
    box.appendChild(head);

    // Target prompts selector: Sent (the ones we ran) / Whole thread / Run N / Pick some.
    const which = el("div", "mjq-rr-row");
    which.appendChild(el("span", "mjq-rr-label", "Prompts"));
    const scopeSeg = el("div", "mjq-seg");
    const setScope = (nextScope) => {
      draft.scope = nextScope;
      draft.picking = nextScope === "pick";
      refreshRerunBase(draft, items);
      render();
    };
    if (sentTargets.length) {
      scopeSeg.appendChild(button(`Sent ${sentTargets.length}`, `mjq-seg-btn${draft.scope === "sent" ? " mjq-seg-btn--on" : ""}`, () => setScope("sent"),
        "Requeue the prompts that were already sent (deduplicated per prompt)"));
    }
    scopeSeg.appendChild(button(`Whole thread ${allTargets.length}`, `mjq-seg-btn${draft.scope === "all" ? " mjq-seg-btn--on" : ""}`, () => setScope("all"),
      "Requeue every non-skipped prompt in this thread (deduplicated across runs)"));
    if (runs.length > 1) {
      scopeSeg.appendChild(button(`Run ${draft.fromRun} (${runTargets.length})`, `mjq-seg-btn${draft.scope === "run" ? " mjq-seg-btn--on" : ""}`, () => setScope("run"),
        "Copy every non-skipped prompt from a specific run"));
    }
    scopeSeg.appendChild(button(draft.scope === "pick" ? `${draft.pick.size} ticked` : "Pick some", `mjq-seg-btn${draft.scope === "pick" ? " mjq-seg-btn--on" : ""}`, () => setScope("pick"),
      "Tick the exact prompts to requeue on their cards below"));
    which.appendChild(scopeSeg);
    if (draft.scope === "run" && runs.length > 1) {
      const from = el("select", "mjq-rr-from");
      from.setAttribute("aria-label", "Copy from which run");
      for (const n of runs) {
        const option = el("option", "", `Run ${n}`);
        option.value = String(n);
        if (n === draft.fromRun) option.selected = true;
        from.appendChild(option);
      }
      from.addEventListener("change", () => {
        draft.fromRun = Number(from.value);
        refreshRerunBase(draft, items);
        render();
      });
      which.appendChild(from);
    }
    if (draft.scope === "pick") which.appendChild(el("span", "mjq-rr-hint", "Tick prompts on the cards below."));
    box.appendChild(which);

    // Style refs (--sref): visual chips with per-sref × drop, Clear all, and + Add!
    const srefRow = el("div", "mjq-rr-row");
    srefRow.appendChild(el("span", "mjq-rr-label", "Style refs"));
    const srefChips = el("div", "mjq-rr-chips");
    const keptBaseSrefs = v.clearSrefs ? [] : b.srefs.filter((entry) => !v.droppedSrefs.has(entry.key));
    for (const entry of keptBaseSrefs) {
      const chip = el("span", "mjq-rr-chip");
      chip.title = [entry.ref.label, entry.ref.url || entry.ref.code, `Take this style ref out of the new run`].filter(Boolean).join("\n");
      if (entry.thumbUrl) {
        const img = el("img", "mjq-rr-thumb");
        img.src = entry.thumbUrl;
        img.alt = "";
        img.loading = "lazy";
        img.referrerPolicy = "no-referrer";
        chip.appendChild(img);
      }
      chip.append(el("span", "", entry.label));
      if (entry.count < entry.total) chip.appendChild(el("span", "mjq-chip-count", `${entry.count}/${entry.total}`));
      chip.appendChild(button("×", "mjq-rr-x", () => {
        v.droppedSrefs.add(entry.key);
        render();
      }, `Drop style ref ${entry.label}`));
      srefChips.appendChild(chip);
    }
    for (const [idx, ref] of v.addedSrefs.entries()) {
      const chip = el("span", "mjq-rr-chip mjq-rr-chip--new");
      chip.title = ref.url || ref.code || "";
      if (ref.url) {
        const img = el("img", "mjq-rr-thumb");
        img.src = ref.url;
        img.alt = "";
        img.loading = "lazy";
        img.referrerPolicy = "no-referrer";
        chip.appendChild(img);
      }
      chip.append(el("span", "", H().styleRefLabel(ref)));
      chip.appendChild(button("×", "mjq-rr-x", () => {
        v.addedSrefs = v.addedSrefs.filter((_, i) => i !== idx);
        render();
      }, "Remove added style ref"));
      srefChips.appendChild(chip);
    }
    if (!keptBaseSrefs.length && !v.addedSrefs.length) {
      srefChips.appendChild(el("span", "mjq-rr-none", v.clearSrefs || v.droppedSrefs.size ? "All style refs dropped" : "No style refs"));
    } else {
      srefChips.appendChild(button("Drop all srefs", "mjq-btn--small mjq-btn--ghost mjq-rr-clear", () => {
        v.clearSrefs = true;
        v.droppedSrefs = new Set();
        v.addedSrefs = [];
        render();
      }, "Remove every --sref from all prompts in this run"));
    }
    const addSrefWrap = el("span", "mjq-rr-srefadd");
    const srefInput = el("input", "mjq-pinput mjq-rr-srefinput");
    srefInput.type = "text";
    srefInput.value = v.srefInput || "";
    srefInput.placeholder = "+ sref code or URL";
    srefInput.setAttribute("aria-label", "Add a style ref code or image URL");
    const addSref = () => {
      const parsed = H().parseRefLines(srefInput.value.replace(/\s+/g, "\n"));
      if (!parsed.length) return;
      for (const ref of parsed) {
        const key = H().styleRefKey(ref);
        if (!key) continue;
        if (v.droppedSrefs.has(key)) {
          v.droppedSrefs.delete(key);
        } else if (!keptBaseSrefs.some((entry) => entry.key === key) && !v.addedSrefs.some((entry) => H().styleRefKey(entry) === key)) {
          v.addedSrefs = [...v.addedSrefs, ref];
        }
      }
      v.srefInput = "";
      srefInput.blur();
      render();
    };
    srefInput.addEventListener("input", () => { v.srefInput = srefInput.value; draft.error = ""; });
    srefInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") { event.preventDefault(); addSref(); }
    });
    const addSrefBtn = button("Add", "mjq-btn--small", addSref, "Add this style ref");
    addSrefBtn.addEventListener("mousedown", (event) => event.preventDefault());
    addSrefWrap.append(srefInput, addSrefBtn);
    srefChips.appendChild(addSrefWrap);
    srefRow.appendChild(srefChips);
    box.appendChild(srefRow);

    // Look: moodboards and profiles, by name.
    const look = el("div", "mjq-rr-row");
    look.appendChild(el("span", "mjq-rr-label", "Profiles"));
    const chips = el("div", "mjq-rr-chips");
    const keptBaseCodes = v.clearProfiles ? [] : b.codes.filter((entry) => !v.droppedCodes.has(entry.code));
    const activeCodes = [...keptBaseCodes.map((entry) => entry.code), ...v.addedCodes];
    for (const entry of keptBaseCodes) {
      const meta = lookOf().find((item) => item.code === entry.code);
      const chip = el("span", "mjq-rr-chip");
      chip.title = `${meta?.kind === "profile" ? "Profile" : meta?.kind === "moodboard" ? "Moodboard" : "Code"} ${entry.code}`;
      if (meta?.thumbUrl) {
        const img = el("img", "mjq-rr-thumb");
        img.src = meta.thumbUrl;
        img.alt = "";
        img.loading = "lazy";
        chip.appendChild(img);
      }
      chip.append(el("span", "", nameOfCode(entry.code)));
      if (entry.count < entry.total) chip.appendChild(el("span", "mjq-chip-count", `${entry.count}/${entry.total}`));
      chip.appendChild(button("×", "mjq-rr-x", () => { v.droppedCodes.add(entry.code); render(); }, `Take ${nameOfCode(entry.code)} out`));
      chips.appendChild(chip);
    }
    for (const code of v.addedCodes) {
      const meta = lookOf().find((item) => item.code === code);
      const chip = el("span", "mjq-rr-chip mjq-rr-chip--new");
      chip.title = `${meta?.kind === "profile" ? "Profile" : meta?.kind === "moodboard" ? "Moodboard" : "Code"} ${code}`;
      if (meta?.thumbUrl) {
        const img = el("img", "mjq-rr-thumb");
        img.src = meta.thumbUrl;
        img.alt = "";
        img.loading = "lazy";
        chip.appendChild(img);
      }
      chip.append(el("span", "", nameOfCode(code)));
      chip.appendChild(button("×", "mjq-rr-x", () => { v.addedCodes = v.addedCodes.filter((other) => other !== code); render(); }, `Take ${nameOfCode(code)} out`));
      chips.appendChild(chip);
    }
    if (!activeCodes.length) chips.appendChild(el("span", "mjq-rr-none", v.clearProfiles || v.droppedCodes.size ? "All profiles dropped" : "No moodboard or profile"));
    else {
      chips.appendChild(button("Clear all", "mjq-btn--small mjq-btn--ghost mjq-rr-clear", () => {
        v.clearProfiles = true;
        v.droppedCodes = new Set();
        v.addedCodes = [];
        render();
      }, "Take every moodboard and profile out"));
    }
    const options = lookOf().filter((entry) => !activeCodes.includes(entry.code) && entry.kind !== "code");
    const addSelect = el("select", "mjq-rr-add");
    addSelect.setAttribute("aria-label", "Add a moodboard or profile");
    const placeholder = el("option", "", options.length ? "+ Add" : lookOf().length ? "All added" : "+ Add (loading…)");
    placeholder.value = "";
    addSelect.appendChild(placeholder);
    for (const kind of ["moodboard", "profile"]) {
      const group = el("optgroup");
      group.label = kind === "moodboard" ? "Moodboards" : "Profiles";
      for (const entry of options.filter((item) => item.kind === kind)) {
        const option = el("option", "", entry.name);
        option.value = entry.code;
        group.appendChild(option);
      }
      if (group.children.length) addSelect.appendChild(group);
    }
    addSelect.disabled = !options.length;
    addSelect.addEventListener("change", () => {
      const code = addSelect.value;
      if (code && activeCodes.length < 10) {
        if (v.droppedCodes.has(code)) v.droppedCodes.delete(code);
        else v.addedCodes = [...v.addedCodes, code];
      }
      render();
    });
    chips.appendChild(addSelect);
    const R = globalScope.SaveToGalleryRandomize;
    const poolLook = lookOf().filter((entry) => entry.kind === "moodboard" || entry.kind === "profile");
    if (R) {
      const randBtn = button("Random mix", "mjq-btn--small mjq-btn--ghostline", async () => {
        const pool = {
          profiles: poolLook.filter((entry) => entry.kind === "profile").map((entry) => entry.code),
          boards: poolLook.filter((entry) => entry.kind === "moodboard").map((entry) => entry.code),
          names: Object.fromEntries(poolLook.map((entry) => [entry.code, entry.name])),
        };
        const batchKey = state.batchKey;
        const world = state.batches.find((batch) => batch.batchKey === batchKey)?.worldKey || "";
        const level = R.levelOf(state.random.level);
        // In all-random mode (or when the thread has no world/boards), pull all
        // active profiles and synced moodboards across worlds.
        if (level === "random" || (!world && (!pool.boards.length || !pool.profiles.length))) {
          randBtn.disabled = true;
          const allWorlds = await listMoodboards("");
          const worlds = Array.isArray(allWorlds?.worlds) ? allWorlds.worlds : [];
          const fetched = await Promise.all(worlds.map((w) => listMoodboards(w.key)));
          randBtn.disabled = false;
          if (batchKey !== state.batchKey || !randBtn.isConnected) return;
          for (const listed of fetched) {
            if (!listed?.ok) continue;
            const part = H().poolFromMoodboards(listed, { includeOtherProfiles: true });
            for (const code of part.profiles) if (!pool.profiles.includes(code)) { pool.profiles.push(code); pool.names[code] = part.names[code] || code; }
            for (const code of part.boards) if (!pool.boards.includes(code) && !pool.profiles.includes(code)) { pool.boards.push(code); pool.names[code] = part.names[code] || code; }
          }
        } else if (world && !pool.boards.length && state.random.level !== "p") {
          randBtn.disabled = true;
          const listed = await listMoodboards(world);
          randBtn.disabled = false;
          if (batchKey !== state.batchKey || !randBtn.isConnected) return;
          if (listed?.ok) pool.boards = H().poolFromMoodboards(listed).boards;
        }
        const mix = R.mixAt(pool, {
          level,
          locks: R.locksOf(state.random, world),
          current: activeCodes,
          avoid: R.signature(activeCodes),
        });
        if (!mix?.codes?.length) {
          draft.error = "No different moodboard/profile mix available at this level.";
          render();
          return;
        }
        v.clearProfiles = true;
        v.droppedCodes = new Set();
        v.addedCodes = [...mix.codes];
        draft.error = "";
        render();
      }, `Roll a random moodboard/profile mix from this world (${R.LEVELS.find((entry) => entry.key === R.levelOf(state.random.level))?.label || "MB+P"} level)`);
      chips.appendChild(randBtn);
    }
    look.appendChild(chips);
    box.appendChild(look);

    // Active params chips with one-click per-flag × and "Drop all params"!
    const visibleBaseFlags = v.dropAllParams ? [] : b.paramFlags.filter((flag) => {
      if (v.droppedFlags.has(flag.key)) return false;
      if (flag.key === "stylize" && v.stylizeTouched && v.stylize === null) return false;
      if (flag.key === "ar" && v.arTouched && !String(v.ar || "").trim()) return false;
      if (flag.key === "chaos" && v.chaosTouched && !String(v.chaos || "").trim()) return false;
      if (flag.key === "weird" && v.weirdTouched && !String(v.weird || "").trim()) return false;
      if (flag.key === "exp" && v.expTouched && !String(v.exp || "").trim()) return false;
      if (flag.key === "raw" && v.rawTouched && !v.raw) return false;
      if (flag.key === "hd" && v.hdTouched && !v.hd) return false;
      return true;
    });
    if (b.paramFlags.length) {
      const prow = el("div", "mjq-rr-row");
      prow.appendChild(el("span", "mjq-rr-label", "Params"));
      const pchips = el("div", "mjq-rr-chips");
      for (const flag of visibleBaseFlags) {
        const chip = el("span", "mjq-chip mjq-chip--mono");
        chip.title = `Drop --${flag.key} from the new run`;
        chip.appendChild(el("span", "", flag.label));
        if (flag.count < flag.total) chip.appendChild(el("span", "mjq-chip-count", `${flag.count}/${flag.total}`));
        chip.appendChild(button("×", "mjq-chip-x", () => {
          if (flag.key === "stylize") { v.stylize = null; v.stylizeTouched = true; }
          else if (flag.key === "ar") { v.ar = ""; v.arTouched = true; }
          else if (flag.key === "chaos") { v.chaos = ""; v.chaosTouched = true; }
          else if (flag.key === "weird") { v.weird = ""; v.weirdTouched = true; }
          else if (flag.key === "exp") { v.exp = ""; v.expTouched = true; }
          else if (flag.key === "raw") { v.raw = false; v.rawTouched = true; }
          else if (flag.key === "hd") { v.hd = false; v.hdTouched = true; }
          else v.droppedFlags.add(flag.key);
          render();
        }, `Drop --${flag.key}`));
        pchips.appendChild(chip);
      }
      if (v.dropAllParams) {
        pchips.appendChild(el("span", "mjq-rr-none", "All existing params dropped (set any new ones below)"));
      } else if (!visibleBaseFlags.length) {
        pchips.appendChild(el("span", "mjq-rr-none", "All params dropped"));
      } else {
        pchips.appendChild(button("Drop all params", "mjq-btn--small mjq-btn--ghost mjq-dropall", () => {
          v.dropAllParams = true;
          v.droppedFlags = new Set();
          v.stylize = null; v.stylizeTouched = false;
          v.ar = ""; v.arTouched = false;
          v.chaos = ""; v.chaosTouched = false;
          v.weird = ""; v.weirdTouched = false;
          v.exp = ""; v.expTouched = false;
          v.raw = false; v.rawTouched = false;
          v.hd = false; v.hdTouched = false;
          render();
        }, "Strip every parameter from all prompts in this run"));
      }
      prow.appendChild(pchips);
      box.appendChild(prow);
    }

    // Stylize: slider + clear ×.
    const sty = el("div", "mjq-rr-row");
    sty.appendChild(el("span", "mjq-rr-label", "Stylize"));
    const range = el("input", "mjq-stylize-range");
    range.type = "range";
    range.min = "0";
    range.max = "1000";
    range.step = "25";
    range.value = String(v.stylize ?? 100);
    range.setAttribute("aria-label", "Stylize of the new run");
    const readout = el("b", `mjq-stylize-value${v.stylizeTouched ? " mjq-rr-changed" : ""}`, v.stylize == null ? "—" : String(v.stylize));
    range.addEventListener("pointerdown", () => { state.sliding = true; });
    range.addEventListener("input", () => { readout.textContent = range.value; });
    range.addEventListener("change", () => {
      state.sliding = false;
      v.stylize = Number(range.value);
      v.stylizeTouched = true;
      render();
    });
    range.addEventListener("pointerup", () => setTimeout(() => { if (state.sliding) { state.sliding = false; render(); } }, 0));
    sty.append(range, readout);
    if (v.stylize != null || (!v.dropAllParams && b.hasStylize && !v.stylizeTouched)) {
      sty.appendChild(button("×", "mjq-chip-x", () => {
        v.stylize = null;
        v.stylizeTouched = true;
        render();
      }, "Drop --stylize"));
    }
    box.appendChild(sty);

    // Aspect presets (click active again to clear) + custom input + Raw & HD.
    const shape = el("div", "mjq-rr-row");
    shape.appendChild(el("span", "mjq-rr-label", "Aspect"));
    const seg = el("div", "mjq-seg");
    const presets = ASPECTS.includes(v.ar) || !v.ar ? ASPECTS : [v.ar, ...ASPECTS];
    for (const ratio of presets) {
      seg.appendChild(button(ratio, `mjq-seg-btn${v.ar === ratio ? " mjq-seg-btn--on" : ""}`, () => {
        v.ar = v.ar === ratio ? "" : ratio;
        v.arTouched = true;
        render();
      }, v.ar === ratio ? "Click again to drop --ar" : `Set --ar ${ratio}`));
    }
    shape.appendChild(seg);
    const customAr = el("input", "mjq-pinput mjq-rr-arinput");
    customAr.type = "text";
    customAr.value = v.ar || "";
    customAr.placeholder = "ar";
    customAr.setAttribute("aria-label", "Custom aspect ratio");
    customAr.addEventListener("input", () => { v.ar = customAr.value; v.arTouched = true; draft.error = ""; });
    customAr.addEventListener("change", () => render());
    shape.appendChild(customAr);
    const toggles = el("div", "mjq-seg");
    toggles.appendChild(button("Raw", `mjq-seg-btn${v.raw ? " mjq-seg-btn--on" : ""}`, () => { v.raw = !v.raw; v.rawTouched = true; render(); }, "--raw on or off"));
    toggles.appendChild(button("HD", `mjq-seg-btn${v.hd ? " mjq-seg-btn--on" : ""}`, () => { v.hd = !v.hd; v.hdTouched = true; render(); }, "--hd on or off"));
    shape.appendChild(toggles);
    box.appendChild(shape);

    // Numeric tuning right in view: Chaos, Weird, Exp.
    const nums = el("div", "mjq-rr-row");
    nums.appendChild(el("span", "mjq-rr-label", "Tuning"));
    const numFields = el("div", "mjq-pfields");
    for (const [key, touchedKey, label, placeholder, width] of [
      ["chaos", "chaosTouched", "Chaos", "0–100", 56],
      ["weird", "weirdTouched", "Weird", "0–3000", 64],
      ["exp", "expTouched", "Exp", "0–100", 52],
    ]) {
      const wrap = el("label", "mjq-pfield");
      const input = el("input", "mjq-pinput");
      input.type = "text";
      input.inputMode = "numeric";
      input.style.width = `${width}px`;
      input.value = v[key] ?? "";
      input.placeholder = placeholder;
      input.addEventListener("input", () => { v[key] = input.value; v[touchedKey] = true; draft.error = ""; });
      input.addEventListener("change", () => render());
      wrap.append(el("span", "mjq-plabel", label), input);
      numFields.appendChild(wrap);
    }
    nums.appendChild(numFields);
    box.appendChild(nums);

    // More: opening words, extra flags (--v 9, --draft, --sw 100), note.
    const more = button(draft.more ? "Less" : "More: extra flags, opening words, note", "mjq-btn--small mjq-btn--ghost mjq-rr-more", () => { draft.more = !draft.more; render(); });
    box.appendChild(more);
    if (draft.more) {
      const fields = el("div", "mjq-pfields mjq-rr-more-fields");
      const field = (key, label, placeholder, wide) => {
        const wrap = el("label", `mjq-pfield${wide ? " mjq-pfield--wide" : ""}`);
        const input = el("input", "mjq-pinput");
        input.type = "text";
        input.value = v[key] ?? "";
        input.placeholder = placeholder;
        input.addEventListener("input", () => { v[key] = input.value; draft.error = ""; });
        input.addEventListener("change", () => render());
        wrap.append(el("span", "mjq-plabel", label), input);
        return wrap;
      };
      fields.append(
        field("extraParams", "Extra flags to add/override", "--v 9 --draft --sw 100", true),
        field("opening", "Opening words", "Painted storybook animation frame.", true),
        field("note", "Note (why this run)", "optional", true),
      );
      box.appendChild(fields);
    }

    // What will happen, in one plain sentence.
    const scopeWord = draft.scope === "sent" ? "sent " : draft.scope === "pick" ? "picked " : "";
    const sum = el("p", "mjq-rr-sum");
    if (!changes.length) {
      sum.append(el("b", "", `Run ${next}: ${count} ${scopeWord}prompt${count === 1 ? "" : "s"}.`), " Same settings as before; sent jobs stay as they are.");
    } else {
      sum.append(el("b", "", `Run ${next}: ${count} ${scopeWord}prompt${count === 1 ? "" : "s"}.`), ` ${changes.join(". ")}.`);
    }
    box.appendChild(sum);

    const actions = el("div", "mjq-rr-row");
    const go = button(state.rerunning ? "Queueing…" : `Queue Run ${next} · ${count} prompt${count === 1 ? "" : "s"}`, "mjq-btn--primary", () => submitRerun(),
      "Puts fresh copies in the queue with these adjustments. Earlier jobs stay untouched; nothing is sent by itself.");
    go.disabled = state.rerunning || !count;
    actions.appendChild(go);
    box.appendChild(actions);

    const open = items.filter((item) => item.status === "queued" || item.status === "injected");
    if (open.length && changes.length) {
      const alt = el("p", "mjq-rr-alt");
      alt.append(`${open.length} prompt${open.length === 1 ? " in this thread is" : "s in this thread are"} not sent yet. `);
      const edit = button("Put these changes on them instead", "mjq-rr-link", () => submitThreadEdit());
      edit.disabled = state.rerunning;
      alt.appendChild(edit);
      box.appendChild(alt);
    }
    if (draft.error) box.appendChild(el("p", "mjq-warn", draft.error));
    return box;
  }

  // Applies postParams (dropped non-recipe flags, --exp, extra flags) and
  // postSrefs (surgical per-sref drop/add) to a list of newly created or open items.
  async function applyPostRerunChanges(targets, plan) {
    let paramFailed = 0;
    let srefFailed = 0;
    if (plan.postParams) {
      const entries = [];
      for (const item of targets) {
        const before = space(item.params);
        let next = before;
        if (plan.postParams.dropFlags.length) next = H().withoutParamFlags(next, plan.postParams.dropFlags);
        if (plan.postParams.exp !== undefined) next = H().withParam(next, "exp", plan.postParams.exp);
        if (plan.postParams.extraParams) next = H().mergeParams(next, plan.postParams.extraParams);
        if (next !== before) entries.push({ item, params: next });
      }
      if (entries.length) {
        const res = await saveParams(entries);
        paramFailed = res.failed;
      }
    }
    if (plan.postSrefs) {
      const dropped = new Set(plan.postSrefs.droppedKeys || []);
      const added = (plan.postSrefs.addedRefs || []).map(H().cleanRefForSave).filter(Boolean);
      const entries = [];
      for (const item of targets) {
        const current = (item.styleRefs || []).map(H().cleanRefForSave).filter(Boolean);
        let next = plan.postSrefs.clear ? [] : current.filter((ref) => !dropped.has(H().styleRefKey(ref)));
        for (const ref of added) {
          const key = H().styleRefKey(ref);
          if (key && !next.some((existing) => H().styleRefKey(existing) === key)) next = [...next, ref];
        }
        const same = next.length === current.length && next.every((ref, i) => H().styleRefKey(ref) === H().styleRefKey(current[i]));
        if (!same) entries.push({ item, styleRefs: next });
      }
      if (entries.length) {
        const res = await saveStyleRefs(entries);
        srefFailed = res.failed;
      }
    }
    return { paramFailed, srefFailed };
  }

  async function submitRerun() {
    const draft = state.rerun;
    if (!draft || state.rerunning) return;
    const items = threadItems();
    const targets = rerunTargetItems(items, draft);
    if (!targets.length) {
      draft.error = draft.scope === "pick" ? "Tick the prompts to requeue first." : "No prompts in this selection.";
      render();
      return;
    }
    let plan;
    try {
      plan = buildRerunPlan(draft, targets);
    } catch (err) {
      draft.error = err.message;
      render();
      return;
    }
    const body = { action: "rerun", batch: state.batchKey, recipe: plan.recipe };
    if (draft.scope === "run") body.fromRun = draft.fromRun;
    else body.items = targets.map((item) => item.id);
    if (String(draft.values.note || "").trim()) body.note = String(draft.values.note).trim();
    state.rerunning = true;
    document.activeElement?.blur?.();
    render();
    const res = await call({ method: "POST", body });
    if (!res.ok) {
      state.rerunning = false;
      draft.error = `Not queued. ${String(res.error || "").slice(0, 140)}`;
      render();
      return;
    }
    const created = res.items || [];
    state.items = state.items.concat(created);
    let postNote = "";
    if (created.length && (plan.postParams || plan.postSrefs)) {
      const { paramFailed, srefFailed } = await applyPostRerunChanges(created, plan);
      if (paramFailed || srefFailed) postNote = ` (${paramFailed + srefFailed} follow-up edits failed.)`;
    }
    state.rerunning = false;
    state.batches = H().recount(state.batches, state.items);
    state.rerun = null;
    state.runFilter = { ...state.runFilter, [state.batchKey]: res.run };
    state.filter = "open";
    const active = activeItem();
    if (active && active.status !== "queued" && active.status !== "injected") state.activeId = "";
    state.message = `Run ${res.run} is in the queue: ${created.length} prompts ready.${postNote} Earlier runs stay as they were.`;
    render();
    void refresh({ quiet: true });
  }

  async function submitThreadEdit() {
    const draft = state.rerun;
    if (!draft || state.rerunning) return;
    const items = threadItems();
    const open = (draft.scope === "pick" && draft.pick.size
      ? items.filter((item) => draft.pick.has(item.id))
      : items
    ).filter((item) => item.status === "queued" || item.status === "injected");
    if (!open.length) {
      draft.error = "No unsent prompts to change.";
      render();
      return;
    }
    let plan;
    try {
      plan = buildRerunPlan(draft, open);
    } catch (err) {
      draft.error = err.message;
      render();
      return;
    }
    if (!plan.hasChanges) { draft.error = "Change something first."; render(); return; }
    state.rerunning = true;
    render();
    let targets = open;
    let changedCount = open.length;
    if (Object.keys(plan.recipe).length) {
      const body = { action: "editThread", batch: state.batchKey, recipe: plan.recipe };
      if (draft.scope === "pick" && draft.pick.size) body.items = open.map((item) => item.id);
      const res = await call({ method: "POST", body });
      if (!res.ok) {
        state.rerunning = false;
        draft.error = `Not saved. ${String(res.error || "").slice(0, 140)}`;
        render();
        return;
      }
      changedCount = res.changed ?? changedCount;
      if (plan.postParams || plan.postSrefs) {
        // editThread returns counts. A full params patch built from the
        // pre-edit cards would undo the recipe we just saved.
        const current = await call({ method: "GET", query: { batch: body.batch, omitBatches: "1", itemsOnly: "1" } });
        const ids = new Set(open.map((item) => item.id));
        targets = current.ok && Array.isArray(current.items)
          ? current.items.filter((item) => ids.has(item.id) && (item.status === "queued" || item.status === "injected"))
          : [];
      }
    }
    let failed = open.length - targets.length;
    if (targets.length && (plan.postParams || plan.postSrefs)) {
      const result = await applyPostRerunChanges(targets, plan);
      failed += result.paramFailed + result.srefFailed;
    }
    state.rerunning = false;
    const changed = rerunChanges(draft).join(". ");
    state.rerun = null;
    state.message = failed
      ? "Some edits could not be applied. Check the refreshed prompts before sending."
      : `Changed ${changedCount} prompts not sent yet: ${changed}. No new run.`;
    state.head = "";
    state.signature = "";
    void refresh({ quiet: true });
    render();
  }

  // ── The chat ──

  const CHAT_SHOWN = 4;

  function chatBox() {
    const thread = threadState();
    const messages = thread?.messages || [];
    const box = el("section", "mjq-chat");
    const head = el("div", "mjq-chat-head");
    head.append(el("span", "mjq-chat-title", "Chat"), el("span", "mjq-chat-count", messages.length ? String(messages.length) : ""));
    if (thread?.waiting) head.appendChild(el("span", "mjq-chat-waiting", `${thread.waiting} waiting`));
    head.appendChild(el("span", "mjq-grow"));
    const writerChoice = globalScope.SaveToGalleryWriterChoice;
    if (writerChoice) {
      const picker = el("select", "mjq-chat-writer-select");
      picker.setAttribute("aria-label", "Writer: where it runs and on which model");
      const status = state.chat.writerStatus || { mode: "local", model: "haiku" };
      writerChoice.fill(picker, status);
      const down = status.mode === "local" && status.up === false;
      picker.classList.toggle("mjq-chat-writer-select--down", down);
      picker.title = down
        ? "The local writer on this Mac is not running: pick Cloud · fal or Cloud · Pika, or start the bridge (extension-writer/install.sh)."
        : `Writer: ${state.chat.writer || writerChoice.label(status.mode, status.model)}. Choose This Mac (local agent), Cloud · fal, or Cloud · Pika.`;
      picker.disabled = state.chat.busy === state.batchKey;
      picker.addEventListener("change", () => {
        const picked = writerChoice.parse(picker.value);
        void setWriterChoice(picked);
      });
      head.appendChild(picker);
    } else {
      head.appendChild(el("span", "mjq-chat-writer", state.chat.writer || ""));
    }
    box.appendChild(head);

    const all = state.chat.showAll[state.batchKey];
    const shown = all ? messages : messages.slice(-CHAT_SHOWN);
    if (messages.length > shown.length) {
      box.appendChild(button(`Show ${messages.length - shown.length} earlier`, "mjq-btn--small mjq-btn--ghost mjq-chat-more", () => {
        state.chat.showAll = { ...state.chat.showAll, [state.batchKey]: true };
        render();
      }));
    }
    const list = el("div", "mjq-chat-list");
    for (const message of shown) list.appendChild(chatMessage(message));
    if (state.chat.busy === state.batchKey) {
      const typing = el("div", "mjq-msg mjq-msg--agent mjq-msg--typing");
      typing.append(el("span", "mjq-msg-who", state.chat.writer || "writer"), el("p", "mjq-msg-text", "Writing…"));
      list.appendChild(typing);
    }
    if (!messages.length && state.chat.busy !== state.batchKey) {
      list.appendChild(el("p", "mjq-chat-empty", "Ask for a change: “make the next ten darker”, “add a reverse shot of the patio”, “swap the profile to CAS Main 1”, “rerun all at stylize 750”."));
    }
    box.appendChild(list);

    const form = el("div", "mjq-chat-form");
    const input = el("textarea", "mjq-chat-input");
    input.rows = 1;
    input.placeholder = "Write to the agent…";
    input.value = state.chat.drafts[state.batchKey] || "";
    input.disabled = state.chat.busy === state.batchKey;
    const grow = () => { input.style.height = "auto"; input.style.height = `${Math.min(140, input.scrollHeight)}px`; };
    input.addEventListener("input", () => {
      state.chat.drafts = { ...state.chat.drafts, [state.batchKey]: input.value };
      grow();
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        void sendChat({ text: input.value });
      }
      if (event.key === "Escape") input.blur();
    });
    const send = button(state.chat.busy === state.batchKey ? "…" : "Send", "mjq-btn--primary mjq-chat-send", () => sendChat({ text: input.value }));
    send.addEventListener("mousedown", (event) => event.preventDefault());
    send.disabled = state.chat.busy === state.batchKey;
    form.append(input, send);
    box.appendChild(form);
    setTimeout(grow, 0);
    if (state.chat.error && state.chat.errorFor === state.batchKey) {
      const err = el("div", "mjq-chat-error");
      err.appendChild(el("span", "", state.chat.error));
      const offers = state.chat.offers?.length ? state.chat.offers : (state.chat.offer ? [state.chat.offer] : []);
      for (const offer of offers) {
        err.appendChild(button(offer.label, "mjq-btn--small mjq-chat-offer", () => sendChat({ messageId: state.chat.retryId, mode: offer.mode, model: offer.model })));
      }
      if (state.chat.retryId) err.appendChild(button("Retry", "mjq-btn--small mjq-btn--ghost", () => sendChat({ messageId: state.chat.retryId })));
      box.appendChild(err);
    }
    return box;
  }

  function chatMessage(message) {
    const mine = message.role === "michael";
    const node = el("div", `mjq-msg mjq-msg--${mine ? "michael" : "agent"}`);
    const who = el("div", "mjq-msg-head");
    who.append(el("span", "mjq-msg-who", mine ? "Michael" : message.author || "agent"), el("span", "mjq-msg-when", ago(message.createdAt)));
    if (message.run) who.appendChild(el("span", "mjq-msg-run", `Run ${message.run}`));
    node.appendChild(who);
    node.appendChild(el("p", "mjq-msg-text", message.text));
    if (message.changes?.length) {
      const list = el("ul", "mjq-msg-changes");
      for (const change of message.changes) list.appendChild(el("li", /^Not done/.test(change) ? "mjq-msg-miss" : "", change));
      node.appendChild(list);
    }
    if (mine && message.status === "waiting" && state.chat.busy !== state.batchKey) {
      const wait = el("p", "mjq-msg-wait", message.error ? `No answer yet: ${message.error}` : "Waiting for an answer (the writer or an agent).");
      node.appendChild(wait);
      const again = button("Ask the writer", "mjq-btn--small mjq-btn--ghostline", () => sendChat({ messageId: message.id }));
      node.appendChild(again);
    }
    return node;
  }

  async function sendChat({ text = "", messageId = "", mode, model } = {}) {
    const batchKey = state.batchKey;
    if (!batchKey || state.chat.busy) return;
    const body = String(text || "").trim();
    if (!messageId && !body) return;
    state.chat.busy = batchKey;
    state.chat.error = "";
    state.chat.offer = null;
    state.chat.offers = [];
    if (!messageId) {
      // Shown at once; the reread brings the stored one.
      const thread = threadState();
      if (thread) thread.messages = [...(thread.messages || []), { id: `local-${Date.now()}`, role: "michael", author: "Michael", text: body, createdAt: Date.now() }];
      state.chat.drafts = { ...state.chat.drafts, [batchKey]: "" };
    }
    document.activeElement?.blur?.();
    render();
    const res = await new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ action: "mjThreadChat", batch: batchKey, text: body, messageId: messageId || undefined, mode, model }, (answer) => {
          const error = chrome.runtime.lastError && chrome.runtime.lastError.message;
          resolve(error ? { ok: false, error } : answer || { ok: false, error: "No answer." });
        });
      } catch (err) {
        resolve({ ok: false, error: String(err?.message || err) });
      }
    });
    state.chat.busy = "";
    if (!res.ok) {
      state.chat.error = String(res.error || "The writer failed.").slice(0, 220);
      state.chat.errorFor = batchKey;
      state.chat.offer = res.offer || null;
      state.chat.offers = Array.isArray(res.offers) && res.offers.length ? res.offers : (res.offer ? [res.offer] : []);
      state.chat.retryId = res.messageId || messageId || "";
      if (res.stage === "post" && body) state.chat.drafts = { ...state.chat.drafts, [batchKey]: body };
    } else {
      state.chat.retryId = "";
      if (res.run) state.runFilter = { ...state.runFilter, [batchKey]: res.run };
    }
    void readWriter();
    await refresh({ quiet: true });
    render();
  }

  async function setWriterChoice(picked) {
    const res = await new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ action: "writer", do: "set", mode: picked.mode, model: picked.model, fresh: true }, (answer) => resolve(chrome.runtime.lastError ? null : answer));
      } catch {
        resolve(null);
      }
    });
    if (res?.ok) {
      state.chat.writerStatus = res;
      state.chat.writer = String(res.label || "");
      render();
    }
  }

  async function readWriter(fresh = false) {
    const res = await new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ action: "writer", fresh }, (answer) => resolve(chrome.runtime.lastError ? null : answer));
      } catch {
        resolve(null);
      }
    });
    const label = res?.ok ? String(res.label || "") : "";
    const prev = state.chat.writerStatus;
    const changed = label !== state.chat.writer || prev?.mode !== res?.mode || prev?.model !== res?.model || prev?.up !== res?.up;
    if (res?.ok) state.chat.writerStatus = res;
    if (changed) {
      state.chat.writer = label;
      render();
    }
  }

  function folderBar(batch) {
    const target = targetFolderOf(batch.batchKey);
    const inTarget = Boolean(target && state.tab.onMidjourney && state.tab.folderId === target.id);
    const wrap = el("div", "mjq-folderbar");
    const row = el("div", "mjq-folderbar-row");

    if (target) {
      const sourceNote = target.source === "world" ? "world default" : target.source === "style" ? "style default" : "thread folder";
      const pill = button(
        inTarget ? `✓ MJ: ${target.name}` : `↗ MJ: ${target.name}`,
        `mjq-btn--small mjq-folder-pill ${inTarget ? "mjq-folder-pill--ok" : "mjq-folder-pill--away"}`,
        () => void navigateToFolder(target, { waitForBar: false, allowNonMidjourney: true }),
        inTarget
          ? `Midjourney is already in ${target.name} (${sourceNote}). Every prompt you send lands here.`
          : `Jump Midjourney to ${target.name} (${sourceNote}) so generated jobs land in this folder.`,
      );
      row.appendChild(pill);
    } else {
      row.appendChild(el("span", "mjq-folder-none", "No MJ folder linked"));
    }

    if (state.tab.onMidjourney && state.tab.folderId && (!target || state.tab.folderId !== target.id)) {
      const label = currentFolderLabelFromTitle() || `Folder ${state.tab.folderId.slice(0, 8)}`;
      const bindBtn = button(
        state.savingFolder ? "Saving…" : "Use open folder",
        "mjq-btn--small",
        () => void saveTargetFolder({ batch: batch.batch, mjFolderId: state.tab.folderId, mjFolderName: label }),
        `Link this thread to the Midjourney folder open right now (${label})`,
      );
      bindBtn.disabled = state.savingFolder;
      row.appendChild(bindBtn);
    }

    const editing = state.folderEditor && state.folderEditor.batchKey === batch.batchKey;
    row.appendChild(button(
      editing ? "Close" : (target ? "Change" : "Set folder"),
      "mjq-btn--small mjq-btn--ghost",
      () => {
        state.folderEditor = editing ? null : {
          batchKey: batch.batchKey,
          url: target?.url || (state.tab.folderId ? H().mjFolderUrl(state.tab.folderId) : ""),
          name: target?.name || currentFolderLabelFromTitle() || "",
          scope: "thread",
        };
        render();
      },
      "Set or clear the target Midjourney folder for this thread or world",
    ));

    const autoToggle = el("label", "mjq-switch mjq-folder-auto");
    const autoBox = el("input");
    autoBox.type = "checkbox";
    autoBox.checked = state.autoFolder;
    autoBox.addEventListener("change", () => setAutoFolder(autoBox.checked));
    autoToggle.title = "Off by default so Midjourney stays in the folder you are working in. Turn on to auto-jump on Put in bar / Next (never switches away from another open folder on browse or auto-next).";
    autoToggle.append(autoBox, el("span", "", "Auto-open folder"));
    row.appendChild(autoToggle);
    wrap.appendChild(row);

    if (editing) {
      const draft = state.folderEditor;
      const form = el("div", "mjq-folder-form");
      const urlInput = Object.assign(el("input", "mjq-pinput mjq-folder-input"), {
        type: "text",
        value: draft.url,
        placeholder: "https://www.midjourney.com/folders/… or folder UUID",
      });
      urlInput.addEventListener("input", () => { draft.url = urlInput.value; });
      const nameInput = Object.assign(el("input", "mjq-pinput mjq-folder-name"), {
        type: "text",
        value: draft.name,
        placeholder: "Folder name (e.g. DA DECO)",
      });
      nameInput.addEventListener("input", () => { draft.name = nameInput.value; });

      const actions = el("div", "mjq-folder-actions");
      if (batch.worldKey) {
        const scope = el("select", "mjq-count-select");
        scope.setAttribute("aria-label", "Apply folder to");
        for (const [val, txt] of [["thread", "This thread"], ["world", `All ${H().worldLabel(batch.worldKey)} threads`]]) {
          const opt = el("option", "", txt);
          opt.value = val;
          if (draft.scope === val) opt.selected = true;
          scope.appendChild(opt);
        }
        scope.addEventListener("change", () => { draft.scope = scope.value; });
        actions.appendChild(scope);
      }
      const saveBtn = button(state.savingFolder ? "Saving…" : "Save", "mjq-btn--small mjq-btn--primary", () => {
        const id = H().parseMjFolderId(draft.url);
        if (!id) {
          state.message = "Paste a Midjourney folder URL (midjourney.com/folders/…) or UUID.";
          render();
          return;
        }
        void saveTargetFolder({
          batch: draft.scope === "world" ? undefined : batch.batch,
          world: draft.scope === "world" ? batch.worldKey : undefined,
          mjFolderId: id,
          mjFolderName: space(draft.name) || undefined,
        });
      });
      saveBtn.disabled = state.savingFolder;
      actions.appendChild(saveBtn);
      if (target) {
        const clearBtn = button("Clear", "mjq-btn--small mjq-btn--ghost", () => {
          void saveTargetFolder({
            batch: draft.scope === "world" ? undefined : batch.batch,
            world: draft.scope === "world" ? batch.worldKey : undefined,
            mjFolderId: null,
            mjFolderName: null,
          });
        }, "Remove this folder binding");
        clearBtn.disabled = state.savingFolder;
        actions.appendChild(clearBtn);
      }
      form.append(urlInput, nameInput, actions);
      wrap.appendChild(form);
    }
    return wrap;
  }

  function renderThread(box) {
    const batch = state.batches.find((entry) => entry.batchKey === state.batchKey);
    if (!batch) {
      if (state.wide) box.appendChild(el("p", "mjq-empty", state.loading ? "Loading…" : "Pick a thread on the left."));
      else showThreads();
      return;
    }
    const items = threadItems();
    const nav = el("div", "mjq-row mjq-nav");
    if (!state.wide) nav.appendChild(button("← Threads", "mjq-btn--ghost", showThreads, "All threads (Esc)"));
    nav.append(
      el("span", "mjq-label mjq-grow", H().threadGroups([batch], "all")[0]?.label || ""),
      idChip(batch),
      button("‹", "mjq-btn--icon", () => stepThread(-1), "Previous thread (⌥⇧↑)"),
      button("›", "mjq-btn--icon", () => stepThread(1), "Next thread (⌥⇧↓)"),
    );
    box.appendChild(nav);
    box.appendChild(el("h2", "mjq-ttitle", capital(H().threadName(batch))));
    box.appendChild(folderBar(batch));
    box.appendChild(runsStrip(items));
    if (state.rerun) box.appendChild(rerunForm(items));
    box.appendChild(chatBox());
    const runShown = runFilterOf();
    const runItems = runShown == null ? items : items.filter((item) => runOfItem(item) === runShown);
    const counts = H().filterCounts(runItems);

    // The send bar: Next puts the next prompt in the bar; Send sends what the
    // bar holds (his click, one job) and puts the next one in.
    const sendBar = el("div", "mjq-sendbar");
    const next = button("Next", "mjq-btn--next", nextSend);
    next.dataset.nextSend = "1";
    const skipBtn = button("Skip", "mjq-btn--sendnow", skipNext, "Skip the prompt in the bar (Restore brings it back) and put the next one in (⌥⇧S on Midjourney). Sends nothing.");
    skipBtn.dataset.skipNext = "1";
    const auto = el("label", "mjq-switch");
    const autoBox = el("input");
    autoBox.type = "checkbox";
    autoBox.checked = state.autoNext;
    autoBox.addEventListener("change", () => setAutoNext(autoBox.checked));
    auto.title = "After you send with Enter or Midjourney's send button, the next prompt of this thread goes in the bar (not sent).";
    auto.append(autoBox, el("span", "", "Next in bar after send"));
    const keys = el("span", "mjq-keys", "Enter sends · ⌥⇧N next · ⌥⇧S skip");
    const pace = el("div", "mjq-pacebox");
    const count = el("b", "mjq-pace-count");
    count.dataset.paceCount = "1";
    pace.append(count, el("span", "mjq-pace-label", "jobs in the last hour"));
    sendBar.append(next, skipBtn, auto, keys, pace);
    box.appendChild(sendBar);
    box.appendChild(toolsBar(items, batch));
    if (state.undo && state.undo.batchKey === state.batchKey) box.appendChild(undoBar());
    box.appendChild(stylizeBar(items));
    box.appendChild(paramsBar(items));
    const reason = el("p", "mjq-pace-reason");
    reason.dataset.paceReason = "1";
    reason.hidden = true;
    box.appendChild(reason);

    const tabs = el("div", "mjq-tabs");
    for (const key of ["open", "sent", "skipped", "all"]) {
      const tab = button(`${FILTER_LABEL[key]} ${counts[key]}`, `mjq-tab${state.filter === key ? " mjq-tab--on" : ""}`, () => {
        state.filter = key;
        render();
      });
      tab.disabled = !counts[key] && key !== "open";
      tabs.appendChild(tab);
    }
    box.appendChild(tabs);
    const requeueList = H().requeueTargets(runItems);
    const allThreadList = H().threadPromptTargets(items, "all");
    const showQuickRequeue = !state.rerun && (
      (requeueList.length > 0 && (state.filter === "sent" || state.filter === "all" || (state.filter === "open" && counts.open === 0))) ||
      (state.filter === "all" && allThreadList.length > 0)
    );
    if (showQuickRequeue) {
      const bulk = el("div", "mjq-requeue");
      if (requeueList.length > 0) {
        const label = state.requeuing
          ? "Queueing…"
          : state.filter === "open"
            ? `Requeue all ${requeueList.length} sent`
            : `Requeue all ${requeueList.length}`;
        const quick = button(label, "mjq-btn--primary", () => requeue(requeueList),
          "Queue a fresh copy of every sent prompt at the end of this thread in one click (same words, references, codes and params). Sent ones keep their jobs and frames.");
        quick.disabled = state.requeuing || state.rerunning;
        bulk.appendChild(quick);
      }
      const adjustScope = requeueList.length > 0 ? "sent" : "all";
      const customize = button(
        requeueList.length > 0 ? "Requeue with adjusted params…" : "Requeue thread with adjusted params…",
        requeueList.length > 0 ? "" : "mjq-btn--primary",
        () => {
          state.rerun = rerunDraft(items, { scope: adjustScope });
          render();
          setTimeout(() => root.querySelector(".mjq-rr")?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 0);
        },
        "Requeue the sent prompts or the whole thread while dropping/adjusting params, style refs, profiles or aspect.",
      );
      customize.disabled = state.requeuing || state.rerunning;
      bulk.append(customize, el("span", "mjq-requeue-meta", "Sent jobs stay untouched; drop srefs or adjust params before queueing."));
      box.appendChild(bulk);
    }
    if (state.message) box.appendChild(el("p", "mjq-message", state.message));
    const list = el("div", "mjq-list");
    const shown = H().filterItems(runItems, state.filter, state.activeId);
    if (!shown.length) list.appendChild(el("p", "mjq-empty", state.filter === "open" ? "Everything in this thread is sent or skipped." : "Nothing here."));
    for (const item of shown) list.appendChild(itemCard(item, items.indexOf(item)));
    box.appendChild(list);
  }

  // A redraw waits while he types in a field of the panel (it would drop the
  // caret); it runs when the field loses focus.
  let renderPending = false;
  function render() {
    if (!state.visible || state.sliding) return;
    const focused = document.activeElement && root.contains(document.activeElement) && document.activeElement.matches("input:not([type=range]), textarea");
    if (focused) {
      renderPending = true;
      return;
    }
    renderPending = false;
    const railScroll = root.querySelector(".mjq-rail")?.scrollTop || 0;
    const mainScroll = root.querySelector(".mjq-main")?.scrollTop || 0;
    root.textContent = "";
    root.classList.toggle("mjq--wide", state.wide);
    root.appendChild(tabStrip());
    if (state.error) root.appendChild(el("p", "mjq-error", state.error));
    if (state.flash) root.appendChild(el("p", "mjq-message", state.flash));
    if (state.wide) {
      const split = el("div", "mjq-split");
      const rail = el("div", "mjq-rail");
      const main = el("div", "mjq-main");
      renderRail(rail);
      renderThread(main);
      split.append(rail, main);
      root.appendChild(split);
      rail.scrollTop = railScroll;
      main.scrollTop = mainScroll;
    } else {
      const box = el("div", "mjq-body");
      if (state.view === "thread" && state.batchKey) renderThread(box);
      else renderRail(box);
      root.appendChild(box);
    }
    root.appendChild(el("p", "mjq-hint", "On Midjourney: Enter or the send button sends · ⌥⇧N next in bar · ⌥⇧S skip to next · ⌥⇧T test the bar prompt · ⌥⇧↑↓ threads"));
    paintPace();
  }

  // ── Wiring ──

  const countsLine = (left) => (left ? `Sent. ${left} left${state.autoNext ? ": the next goes in the bar, Enter sends it." : ": ⌥⇧N puts the next in the bar."}` : "Sent. That was the last one in this thread.");

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || !state.visible) return false;
    // Only this extension's own Midjourney page script talks to the panel.
    if (sender && sender.id && sender.id !== chrome.runtime.id) return false;
    if (message.action === "mjQueueBar" && message.itemId === state.activeId) {
      state.readback = message.value || "";
      state.barValue = message.value || "";
      const box = root.querySelector(".mjq-item--active .mjq-readback");
      if (box) {
        const item = state.items.find((entry) => entry.id === state.activeId);
        if (item) box.replaceWith(readbackBox(item));
      }
    } else if (message.action === "mjQueueSent") {
      // Midjourney took it (his Enter, his click on its send button, or the feed showed
      // the job); the gallery save follows on its own.
      const item = state.items.find((entry) => entry.id === message.itemId);
      if (!item) return false;
      item.status = "sent";
      if (state.activeId === item.id) {
        state.activeId = null;
        state.readback = "";
      }
      setSending(false);
      state.lastSendAt = Date.now();
      remember({ [KEYS.lastSend]: state.lastSendAt });
      state.batches = H().recount(state.batches, state.items);
      if (item.batchKey === state.batchKey) {
        state.message = countsLine(threadItems().filter((entry) => entry.status === "queued" || entry.status === "injected").length);
      }
      render();
      void readTab();
    } else if (message.action === "mjQueueChanged") {
      refreshSoon();
    } else if (message.action === "mjQueueSending" && message.itemId === state.activeId) {
      setSending(true);
      render();
    } else if (message.action === "mjQueueNotSent" && message.itemId === state.activeId) {
      setSending(false);
      if (message.error) state.message = message.error;
      render();
    } else if (message.action === "mjQueueSkipped") {
      const item = state.items.find((entry) => entry.id === message.itemId);
      if (item) item.status = "skipped";
      if (state.activeId === message.itemId) {
        state.activeId = null;
        state.readback = "";
      }
      state.batches = H().recount(state.batches, state.items);
      render();
    } else if (message.action === "mjQueueReleased" && message.itemId === state.activeId) {
      state.activeId = null;
      state.readback = "";
      setSending(false);
      state.message = "The bar holds another prompt now. This one stays to send.";
      render();
    } else if (message.action === "mjQueueInjected" && message.item) {
      // The page put a prompt in the bar by itself (no panel answered then).
      const index = state.items.findIndex((entry) => entry.id === message.item.id);
      const item = { ...message.item, status: "injected" };
      if (index === -1) state.items.push(item);
      else state.items[index] = item;
      state.activeId = item.id;
      state.readback = message.readback || "";
      state.batches = H().recount(state.batches, state.items);
      render();
    } else if (message.action === "mjQueueOpenThread" && message.batchKey) {
      state.batchKey = message.batchKey;
      state.view = "thread";
      state.filter = "open";
      remember({ [KEYS.view]: "thread", [KEYS.batch]: message.batchKey });
      void refresh({ quiet: false });
    } else if (message.action === "mjQueueNext") {
      // ⌥⇧N / ⌥⇧S / after a send / the pill on the page. With reply, answer once the prompt
      // is in the bar so the page can show the thread's count.
      const run = injectNext({ batchKey: message.batchKey || "", sentId: message.sentId || "", skippedId: message.skippedId || "", exclude: message.exclude || [], fromAutoNext: Boolean(message.fromAutoNext) });
      if (!message.reply) return false;
      run.then((res) => sendResponse({ handled: true, ...res }));
      return true;
    } else if (message.action === "mjQueueTestBar") {
      if (!message.reply) return false;
      runVariants("test", { fromBar: true, barValue: message.value || "" }).then((res) => sendResponse({ handled: true, ...res }));
      return true;
    }
    return false;
  });

  document.addEventListener("keydown", (event) => {
    if (!state.visible) return;
    if (event.key === "Escape" && state.confirmDelete) {
      state.confirmDelete = "";
      render();
      return;
    }
    if (event.key === "Escape" && state.view === "thread" && !state.editingId && !state.wide) {
      showThreads();
      return;
    }
    if (!event.altKey || !event.shiftKey || event.metaKey || event.ctrlKey) return;
    if (event.code === "KeyN") {
      event.preventDefault();
      if (!event.repeat) void injectNext();
    } else if (event.code === "KeyS") {
      event.preventDefault();
      if (!event.repeat) void skipNext(event);
    } else if (event.code === "KeyT") {
      event.preventDefault();
      if (!event.repeat) void runVariants("test", { fromBar: true });
    } else if (event.code === "ArrowDown" || event.code === "ArrowUp") {
      event.preventDefault();
      stepThread(event.code === "ArrowDown" ? 1 : -1);
    }
  });

  // A redraw held while he typed runs once the caret leaves the panel's fields
  // (a click on one of its own buttons redraws by itself).
  root.addEventListener("focusout", (event) => {
    if (!renderPending) return;
    if (event.relatedTarget && root.contains(event.relatedTarget)) return;
    setTimeout(() => {
      if (renderPending) render();
    }, 0);
  });

  chrome.tabs.onActivated.addListener(() => void readTab());
  chrome.tabs.onUpdated.addListener((tabId, info) => {
    if (tabId === state.tab.id && (info.status === "complete" || info.url)) void readTab();
  });

  // Pins follow him across his Chromes.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.stgRandom) {
      state.random = globalScope.SaveToGalleryRandomize.randomSettings(changes.stgRandom.newValue);
      if (state.visible && !state.editingId) render();
    }
    if (area === "sync" && changes[KEYS.pins]) {
      state.pins = normalizePins(changes[KEYS.pins].newValue);
      render();
    }
    if (area === "sync" && (changes.writerMode || changes.writerModel)) {
      void readWriter(true);
    }
  });

  // The layout follows the panel's width.
  new ResizeObserver(() => {
    const wide = root.clientWidth >= WIDE_PX;
    if (wide === state.wide) return;
    state.wide = wide;
    render();
  }).observe(root);

  // Coming back to the window or the panel reads the queue at once.
  const refreshNow = () => {
    if (state.visible && document.visibilityState === "visible" && !state.editingId && !state.sending) void refresh({ quiet: true });
  };
  document.addEventListener("visibilitychange", refreshNow);
  globalScope.addEventListener("focus", refreshNow);

  let timer = null;
  // The side panel calls this when the MJ Queue tab is shown or hidden.
  function setVisible(visible) {
    state.visible = visible;
    root.hidden = !visible;
    clearInterval(timer);
    if (!visible) return;
    state.wide = root.clientWidth >= WIDE_PX;
    render();
    void readTab();
    void readWriter();
    void refresh({ quiet: !state.loading });
    timer = setInterval(() => {
      if (state.sending && Date.now() - state.sendingAt > SENDING_STALE_MS) setSending(false);
      if (document.visibilityState === "visible" && !state.editingId && !state.sending) {
        void refresh({ quiet: true });
        void readTab();
      }
    }, REFRESH_MS);
  }

  function normalizePins(value) {
    const list = (entry) => (Array.isArray(entry) ? entry.filter((key) => typeof key === "string").slice(0, 60) : []);
    return { worlds: list(value?.worlds), threads: list(value?.threads) };
  }

  chrome.storage.local.get([KEYS.view, KEYS.batch, KEYS.scope, KEYS.collapsed, KEYS.lastSend, KEYS.variantCount, KEYS.autoNext, KEYS.autoFolder, "stgRandom"], (stored) => {
    state.random = globalScope.SaveToGalleryRandomize.randomSettings(stored?.stgRandom);
    state.autoNext = stored?.[KEYS.autoNext] !== false;
    state.autoFolder = stored?.[KEYS.autoFolder] === true;
    state.variantCount = H().clampCount(stored?.[KEYS.variantCount] || 4);
    state.view = stored?.[KEYS.view] === "thread" ? "thread" : "threads";
    state.batchKey = String(stored?.[KEYS.batch] || "");
    state.scope = stored?.[KEYS.scope] === "open" ? "open" : "all";
    state.collapsed = stored?.[KEYS.collapsed] && typeof stored[KEYS.collapsed] === "object" ? stored[KEYS.collapsed] : {};
    state.lastSendAt = Number(stored?.[KEYS.lastSend]) || 0;
    if (state.visible) render();
  });
  chrome.storage.sync.get([KEYS.pins], (stored) => {
    state.pins = normalizePins(stored?.[KEYS.pins]);
    if (state.visible) render();
  });

  globalScope.SaveToGalleryMjQueuePanel = { setVisible };
})(typeof globalThis !== "undefined" ? globalThis : self);
