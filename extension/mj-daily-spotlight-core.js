// Pure selection logic for the Midjourney Daily Style & Collection Spotlight.
// Window: 45 days (1.5 months) for recent active styles/collections/moodboards,
// with a 10% chance to resurface an archived or older (>45d) item when available.

(function initDailySpotlightCore(globalScope) {
  const WINDOW_DAYS = 45; // 1.5 months
  const WINDOW_MS = WINDOW_DAYS * 24 * 60 * 60 * 1000;
  const ARCHIVE_CHANCE = 0.1; // 10%
  const RECENT_HISTORY_LIMIT = 14;

  function pragueDateKey(nowMs = Date.now()) {
    try {
      const fmt = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/Prague",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      });
      return fmt.format(new Date(nowMs));
    } catch {
      return new Date(nowMs).toISOString().slice(0, 10);
    }
  }

  function isArchivedCandidate(item, nowMs = Date.now()) {
    if (!item || typeof item !== "object") return false;
    if (item.archived === true) return true;
    const status = String(item.status || "").toLowerCase();
    if (status === "archived" || status === "merged") return true;
    const name = String(item.name || "");
    if (/\barchived?\b/i.test(name)) return true;
    const ts = Number(item.updatedAt || item.createdAt || 0);
    if (Number.isFinite(ts) && ts > 0 && nowMs - ts > WINDOW_MS) {
      return true;
    }
    return false;
  }

  function isRecentCandidate(item, nowMs = Date.now()) {
    if (!item || typeof item !== "object") return false;
    if (isArchivedCandidate(item, nowMs)) return false;
    const ts = Number(item.updatedAt || item.createdAt || 0);
    if (Number.isFinite(ts) && ts > 0) {
      return nowMs - ts <= WINDOW_MS;
    }
    // Active items without an explicit timestamp are treated as recent unless marked archived.
    return true;
  }

  function partitionPool(items, nowMs = Date.now()) {
    const deduped = [];
    const seen = new Set();
    for (const raw of Array.isArray(items) ? items : []) {
      if (!raw || !raw.id || !raw.name) continue;
      if (seen.has(raw.id)) continue;
      seen.add(raw.id);
      deduped.push(raw);
    }
    const recent = [];
    const archive = [];
    for (const item of deduped) {
      if (isArchivedCandidate(item, nowMs)) {
        archive.push({ ...item, pool: "archive" });
      } else if (isRecentCandidate(item, nowMs)) {
        recent.push({ ...item, pool: "recent" });
      }
    }
    return { recent, archive };
  }

  function filterOutRecentHistory(pool, recentIds, excludeId) {
    const blocked = new Set(Array.isArray(recentIds) ? recentIds : []);
    if (excludeId) blocked.add(excludeId);
    const fresh = pool.filter((item) => !blocked.has(item.id));
    if (fresh.length > 0) return fresh;
    if (excludeId) {
      const notSame = pool.filter((item) => item.id !== excludeId);
      if (notSame.length > 0) return notSame;
    }
    return pool;
  }

  function pickDailySpotlight(items, options = {}) {
    const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
    const rng = typeof options.rng === "function" ? options.rng : Math.random;
    const archiveChance = Number.isFinite(options.archiveChance) ? options.archiveChance : ARCHIVE_CHANCE;
    const recentIds = Array.isArray(options.recentIds) ? options.recentIds : [];
    const excludeId = options.excludeId || null;

    const { recent, archive } = partitionPool(items, nowMs);
    if (!recent.length && !archive.length) {
      return { item: null, pool: null, recentCount: 0, archiveCount: 0 };
    }

    let chosenPool = "recent";
    let poolItems = recent;

    if (archive.length > 0 && (!recent.length || rng() < archiveChance)) {
      chosenPool = "archive";
      poolItems = archive;
    }

    const candidates = filterOutRecentHistory(poolItems, recentIds, excludeId);
    const idx = Math.min(candidates.length - 1, Math.floor(rng() * candidates.length));
    const item = candidates[idx] || null;
    return {
      item,
      pool: chosenPool,
      recentCount: recent.length,
      archiveCount: archive.length,
    };
  }

  function formatAgeLabel(ts, nowMs = Date.now()) {
    const n = Number(ts || 0);
    if (!Number.isFinite(n) || n <= 0) return "";
    const diffDays = Math.max(0, Math.floor((nowMs - n) / (24 * 60 * 60 * 1000)));
    if (diffDays === 0) return "Today";
    if (diffDays === 1) return "1d ago";
    if (diffDays < 14) return `${diffDays}d ago`;
    const weeks = Math.floor(diffDays / 7);
    if (diffDays < 60) return `${weeks}w ago`;
    const months = Math.max(2, Math.round(diffDays / 30));
    return `${months}mo ago`;
  }

  function buildPromptSnippet(item) {
    if (!item) return "";
    if (item.promptTail && String(item.promptTail).trim()) {
      return String(item.promptTail).trim();
    }
    const parts = [];
    if (Array.isArray(item.srefs) && item.srefs.length) {
      parts.push(`--sref ${item.srefs.join(" ")}`);
    }
    if (Array.isArray(item.profileCodes) && item.profileCodes.length) {
      parts.push(`--profile ${item.profileCodes.join(" ")}`);
    }
    if (item.params && String(item.params).trim()) {
      parts.push(String(item.params).trim());
    } else if (parts.length) {
      parts.push("--v 9");
    }
    return parts.join(" ").trim();
  }

  const api = {
    WINDOW_DAYS,
    WINDOW_MS,
    ARCHIVE_CHANCE,
    RECENT_HISTORY_LIMIT,
    pragueDateKey,
    isArchivedCandidate,
    isRecentCandidate,
    partitionPool,
    pickDailySpotlight,
    formatAgeLabel,
    buildPromptSnippet,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (globalScope) {
    globalScope.SaveToGalleryDailySpotlightCore = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);
