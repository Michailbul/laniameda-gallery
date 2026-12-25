// Daily Style & Collection Spotlight on midjourney.com.
// Pops up once per Prague calendar day with a random style, moodboard, or
// collection from the last 45 days (1.5 months), with a 10% chance to
// resurface an archived or older (>45d) style/collection when available.

(function initMjDailySpotlight(globalScope) {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (!/(^|\.)midjourney\.com$/i.test(window.location.hostname)) return;
  if (window.location.pathname === "/robots.txt") return;

  const core = globalScope.SaveToGalleryDailySpotlightCore;
  if (!core) return;

  const STORE_KEY = "stgMjDailySpotlightState";
  const CACHE_KEY = "stgMjDailySpotlightCatalogCacheV2";
  const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

  function sanitizeGalleryUrl(url) {
    if (!url) return "";
    return String(url).replace(/\/api\/extension\/save(?=\/)/i, "");
  }

  const alive = () => {
    try {
      return Boolean(chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  };

  const readStore = (keys) =>
    new Promise((resolve) => {
      if (!alive()) return resolve({});
      try {
        chrome.storage.local.get(keys, (res) => resolve(res || {}));
      } catch {
        resolve({});
      }
    });

  const writeStore = (obj) =>
    new Promise((resolve) => {
      if (!alive()) return resolve();
      try {
        chrome.storage.local.set(obj, () => resolve());
      } catch {
        resolve();
      }
    });

  const askBackground = (message) =>
    new Promise((resolve) => {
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

  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function findImagineTextarea() {
    const areas = [...document.querySelectorAll("textarea")];
    return (
      areas.find((a) => a.id === "desktop_input_bar") ||
      areas.find((a) => /imagine/i.test(a.getAttribute("placeholder") || "")) ||
      areas.find((a) => /^prompt$/i.test(a.getAttribute("aria-label") || "")) ||
      null
    );
  }

  function appendToImagineBar(snippet) {
    const ta = findImagineTextarea();
    if (!ta) return false;
    const current = String(ta.value || "").trim();
    const next = current ? `${current} ${snippet}` : snippet;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set;
    if (setter) setter.call(ta, next);
    else ta.value = next;
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    ta.focus();
    return true;
  }

  // Pull Midjourney's own folders & moodboards (read-only) so MJ-native collections
  // and older/archived MJ folders & moodboards are always in the pool too.
  async function fetchMidjourneyNativeItems() {
    const out = [];
    const headers = { "Content-Type": "application/json", "X-CSRF-Protection": "1" };

    // 1. Midjourney moodboards (each image carries a numeric `created` ms timestamp)
    try {
      const mbRes = await fetch("https://www.midjourney.com/api/moodboards", {
        credentials: "include",
        headers,
      });
      if (mbRes.ok) {
        const mbJson = await mbRes.json();
        const boards = Array.isArray(mbJson) ? mbJson : mbJson?.data || mbJson?.moodboards || [];
        for (const b of boards) {
          const id = String(b.id || b.moodboard_id || "").trim();
          if (!id) continue;
          const imgs = Array.isArray(b.images) ? b.images : [];
          let latestTs = 0;
          const thumbs = [];
          for (const img of imgs) {
            const rawTs = img.created || img.created_at || 0;
            const ts = typeof rawTs === "number" ? rawTs : Date.parse(String(rawTs || "")) || 0;
            if (ts > latestTs) latestTs = ts;
            if (img.url && thumbs.length < 4) thumbs.push(img.url);
          }
          const title = String(b.title || b.name || `Moodboard ${id.slice(-6)}`).trim();
          out.push({
            id: `mj-mb:${id}`,
            kind: "moodboard",
            source: "midjourney",
            name: title,
            subtitle: "Midjourney Moodboard",
            line: `${imgs.length} images`,
            status: /\barchived?\b/i.test(title) ? "archived" : "active",
            archived: /\barchived?\b/i.test(title),
            updatedAt: latestTs,
            frameCount: imgs.length,
            profileCodes: [`m${id}`],
            thumbs,
            mjUrl: `https://www.midjourney.com/personalize?moodboard=${encodeURIComponent(id)}`,
          });
        }
      }
    } catch {
      // ignore if user not signed in yet
    }

    // 2. Midjourney folders/collections
    try {
      const fRes = await fetch("https://www.midjourney.com/api/folders", {
        credentials: "include",
        headers,
      });
      if (fRes.ok) {
        const fJson = await fRes.json();
        const folders = Array.isArray(fJson) ? fJson : fJson?.data || [];
        for (const f of folders) {
          const id = String(f.id || "").trim();
          const title = String(f.title || f.name || "").trim();
          if (!id || !title || /^to sort$/i.test(title)) continue;
          const rawTs = f.updated_at || f.created_at || 0;
          const ts = typeof rawTs === "number" ? rawTs : Date.parse(String(rawTs || "")) || 0;
          const isArch = /\barchived?\b/i.test(title);
          out.push({
            id: `mj-folder:${id}`,
            kind: "collection",
            source: "midjourney",
            name: title.replace(":/:", " / "),
            subtitle: "Midjourney Folder",
            line: isArch ? "Archived Midjourney folder" : "Midjourney project collection",
            status: isArch ? "archived" : "active",
            archived: isArch,
            updatedAt: ts,
            frameCount: Number(f.count || f.image_count || 0),
            thumbs: [],
            mjUrl: `https://www.midjourney.com/folders/${encodeURIComponent(id)}`,
          });
        }
      }
    } catch {
      // ignore
    }

    return out;
  }

  async function loadCatalog(force = false) {
    const stored = await readStore([CACHE_KEY]);
    const cached = stored[CACHE_KEY];
    if (!force && cached && Array.isArray(cached.items) && cached.items.length > 0 && Date.now() - (cached.fetchedAt || 0) < CACHE_TTL_MS) {
      return cached.items;
    }

    const [galleryRes, mjNative] = await Promise.all([
      askBackground({ action: "dailySpotlight:catalog" }),
      fetchMidjourneyNativeItems(),
    ]);

    const galleryItems = Array.isArray(galleryRes?.items) ? galleryRes.items : [];

    // Deduplicate: prefer gallery items when they carry a matching Midjourney moodboard id
    const galleryMjMbIds = new Set();
    for (const it of galleryItems) {
      for (const code of it.profileCodes || []) {
        if (/^m\d+$/.test(code)) galleryMjMbIds.add(code.slice(1));
      }
    }
    const merged = [...galleryItems];
    for (const it of mjNative) {
      if (it.id.startsWith("mj-mb:") && galleryMjMbIds.has(it.id.slice(6))) continue;
      merged.push(it);
    }

    if (merged.length > 0) {
      await writeStore({ [CACHE_KEY]: { fetchedAt: Date.now(), items: merged } });
    }
    return merged;
  }

  // ── UI mounting ──
  let rootEl = null;
  let pillEl = null;
  let currentPick = null;
  let currentCatalog = [];
  let stateCache = null;

  function ensureElements() {
    if (!rootEl) {
      rootEl = document.createElement("aside");
      rootEl.className = "stg-daily-card";
      rootEl.setAttribute("role", "dialog");
      rootEl.setAttribute("aria-label", "Daily Style or Collection");
      rootEl.hidden = true;
    }
    if (!pillEl) {
      pillEl = document.createElement("button");
      pillEl.type = "button";
      pillEl.className = "stg-daily-pill";
      pillEl.textContent = "Daily style";
      pillEl.title = "Open today's random style or collection";
      pillEl.hidden = true;
      pillEl.addEventListener("click", () => {
        if (currentPick) renderCard(currentPick, true);
        else void openSpotlight(true);
      });
    }
    if (!rootEl.isConnected && document.body) document.body.appendChild(rootEl);
    if (!pillEl.isConnected && document.body) document.body.appendChild(pillEl);
  }

  function showToast(text) {
    const existing = document.querySelector(".stg-daily-toast");
    if (existing) existing.remove();
    const toast = document.createElement("div");
    toast.className = "stg-daily-toast";
    toast.textContent = text;
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 2600);
  }

  function kindLabel(kind) {
    if (kind === "style") return "DAILY STYLE";
    if (kind === "moodboard") return "DAILY MOODBOARD";
    return "DAILY COLLECTION";
  }

  function renderCard(pickState, visible) {
    ensureElements();
    const item = pickState?.item;
    if (!item) {
      rootEl.hidden = true;
      pillEl.hidden = true;
      return;
    }

    currentPick = pickState;
    const isArchive = pickState.pool === "archive";
    const age = core.formatAgeLabel(item.updatedAt);
    const snippet = core.buildPromptSnippet(item);
    const openUrl = sanitizeGalleryUrl(item.galleryUrl) || item.mjUrl || "";
    const thumbs = (Array.isArray(item.thumbs) ? item.thumbs : []).filter(Boolean).slice(0, 4);

    const thumbHtml = thumbs.length
      ? `<div class="stg-daily-thumbs stg-daily-thumbs--${Math.min(4, thumbs.length)}">${thumbs
          .map((u) => `<img src="${esc(u)}" alt="" loading="lazy" referrerpolicy="no-referrer">`)
          .join("")}</div>`
      : "";

    const metaBits = [
      item.subtitle ? esc(item.subtitle) : "",
      item.frameCount ? `${item.frameCount} items` : "",
      age ? esc(age) : "",
    ].filter(Boolean);

    rootEl.innerHTML = `
      <div class="stg-daily-head">
        <div class="stg-daily-badges">
          <span class="stg-daily-tag">${esc(kindLabel(item.kind))}</span>
          ${
            isArchive
              ? `<span class="stg-daily-tag stg-daily-tag--archive">ARCHIVE · 10%</span>`
              : `<span class="stg-daily-tag stg-daily-tag--window">1.5 MO WINDOW</span>`
          }
        </div>
        <button type="button" class="stg-daily-x" title="Hide for today" aria-label="Hide for today">×</button>
      </div>
      ${thumbHtml}
      <div class="stg-daily-body">
        <div class="stg-daily-title">${esc(item.name)}</div>
        ${metaBits.length ? `<div class="stg-daily-meta">${metaBits.join(" · ")}</div>` : ""}
        ${item.line ? `<div class="stg-daily-line">${esc(item.line)}</div>` : ""}
        ${snippet ? `<code class="stg-daily-recipe" title="Click to copy recipe">${esc(snippet)}</code>` : ""}
      </div>
      <div class="stg-daily-actions">
        ${snippet ? `<button type="button" class="stg-daily-btn stg-daily-btn--primary" data-act="bar">Use in bar</button>` : ""}
        ${openUrl ? `<button type="button" class="stg-daily-btn" data-act="open">${item.mjUrl && !item.galleryUrl ? "Open folder" : "Open gallery"}</button>` : ""}
        <button type="button" class="stg-daily-btn" data-act="reroll" title="Roll another style or collection (90% recent / 10% archive)">Another</button>
      </div>
    `;

    rootEl.querySelector(".stg-daily-x")?.addEventListener("click", async () => {
      rootEl.hidden = true;
      pillEl.hidden = false;
      const today = core.pragueDateKey();
      stateCache = { ...(stateCache || {}), dismissedDate: today };
      await writeStore({ [STORE_KEY]: stateCache });
    });

    rootEl.querySelector(".stg-daily-recipe")?.addEventListener("click", async () => {
      if (!snippet) return;
      try {
        await navigator.clipboard.writeText(snippet);
        showToast("Recipe copied");
      } catch {
        showToast("Could not copy recipe");
      }
    });

    rootEl.querySelector('[data-act="bar"]')?.addEventListener("click", () => {
      if (!snippet) return;
      if (appendToImagineBar(snippet)) {
        showToast("Added to Imagine bar (press Enter yourself)");
      } else {
        navigator.clipboard?.writeText(snippet).catch(() => {});
        showToast("Imagine bar not on this view — recipe copied");
      }
    });

    rootEl.querySelector('[data-act="open"]')?.addEventListener("click", () => {
      if (!openUrl) return;
      if (/^https:\/\/(www\.)?midjourney\.com\//i.test(openUrl)) {
        window.location.href = openUrl;
      } else {
        window.open(openUrl, "_blank", "noopener,noreferrer");
      }
    });

    rootEl.querySelector('[data-act="reroll"]')?.addEventListener("click", async () => {
      await rollNewPick(item.id);
    });

    rootEl.hidden = !visible;
    pillEl.hidden = visible;
  }

  async function rollNewPick(excludeId) {
    if (!currentCatalog.length) currentCatalog = await loadCatalog(false);
    const today = core.pragueDateKey();
    const prevHistory = Array.isArray(stateCache?.recentIds) ? stateCache.recentIds : [];
    const pick = core.pickDailySpotlight(currentCatalog, {
      recentIds: prevHistory,
      excludeId,
    });
    if (!pick.item) return;

    const nextHistory = [pick.item.id, ...prevHistory.filter((id) => id !== pick.item.id)].slice(
      0,
      core.RECENT_HISTORY_LIMIT,
    );
    stateCache = {
      date: today,
      dismissedDate: null,
      pick,
      recentIds: nextHistory,
    };
    await writeStore({ [STORE_KEY]: stateCache });
    renderCard(pick, true);
  }

  async function openSpotlight(forceShow = false) {
    const today = core.pragueDateKey();
    const stored = await readStore([STORE_KEY]);
    stateCache = stored[STORE_KEY] || {};

    currentCatalog = await loadCatalog(false);
    if (!currentCatalog.length) return;

    let pick = stateCache.date === today ? stateCache.pick : null;
    if (!pick || !pick.item) {
      const prevHistory = Array.isArray(stateCache.recentIds) ? stateCache.recentIds : [];
      pick = core.pickDailySpotlight(currentCatalog, { recentIds: prevHistory });
      if (!pick.item) return;
      const nextHistory = [pick.item.id, ...prevHistory.filter((id) => id !== pick.item.id)].slice(
        0,
        core.RECENT_HISTORY_LIMIT,
      );
      stateCache = {
        date: today,
        dismissedDate: null,
        pick,
        recentIds: nextHistory,
      };
      await writeStore({ [STORE_KEY]: stateCache });
    }

    const dismissedToday = stateCache.dismissedDate === today;
    renderCard(pick, forceShow || !dismissedToday);
  }

  // Wait briefly for Midjourney's React shell to finish mounting so we never flicker during boot
  setTimeout(() => {
    void openSpotlight(false);
  }, 1800);
})(typeof globalThis !== "undefined" ? globalThis : window);
