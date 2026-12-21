// Save to Gallery — Universal content script
// Attaches a hover badge on images that are large enough both intrinsically and on screen.
// Includes Midjourney-specific prompt extraction when on midjourney.com and a
// Krea adapter (persistent quick-save widgets + prompt extraction) on krea.ai.

(() => {
  "use strict";

  const BADGE_ATTR = "data-stg-badge";
  const DISABLED_HOSTS_KEY = "disabledHosts";
  const DEFAULT_FOLDER_ID_KEY = "defaultFolderId";
  const LAST_FOLDER_ID_KEY = "lastFolderId";
  // The full picker state the previous save used. Every save surface restores
  // it, so save N+1 opens exactly where save N left off instead of resetting to
  // the popup default. lastFolderId stays written as the single-id compat view.
  const LAST_FOLDER_IDS_KEY = "lastFolderIds";
  const LAST_COLLECTION_PILLAR_KEY = "lastCollectionPillar";
  // Remembered animation / live-action classification, auto-applied as a tag
  // to every save until changed.
  const STYLE_TAG_KEY = "lastStyleTag";
  const STYLE_TAG_OPTIONS = [
    { value: "", label: "None" },
    { value: "animation", label: "Animation" },
    { value: "live-action", label: "Live action" },
  ];
  const COLLECTION_PILLAR_OPTIONS = [
    { value: "characters", label: "Characters" },
    { value: "locations", label: "Locations" },
    { value: "scenes", label: "Scenes" },
    { value: "inspirations", label: "Inspirations" },
  ];
  // Hosts where the extension should NEVER run (our own app — packs/assets
  // aren't saveable via the extension overlay).
  const BUILTIN_DISABLED_HOSTS = [
    "gallery.laniameda.com",
    "gallery.laniameda.space",
    "laniameda.gallery",
    "laniameda-galery.vercel.app",
    "localhost",
    "127.0.0.1",
  ];
  const SAVE_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>`;
  const CHECK_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
  const LINK_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>`;
  const CHEVRON_ICON = `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 7.5 5 5 5-5"/></svg>`;
  const imageQualification = globalThis.SaveToGalleryImageQualification;
  const midjourneyAdapter = globalThis.SaveToGalleryMidjourney;
  const midjourneyCopyListApi = globalThis.SaveToGalleryMidjourneyCopyList;
  const kreaAdapter = globalThis.SaveToGalleryKrea;
  const higgsfieldAdapter = globalThis.SaveToGalleryHiggsfield;
  const pinterestAdapter = globalThis.SaveToGalleryPinterest;
  const shotdeckAdapter = globalThis.SaveToGalleryShotdeck;
  const currentHost = location.hostname.toLowerCase().replace(/^www\./, "");

  // Every injection stamps itself as the page's active instance. When the
  // extension is reloaded, the background worker re-injects a FRESH copy into
  // open tabs (background.js reinjectContentScripts) — the stamp lets the
  // orphaned copy detect the takeover and retire silently instead of showing
  // the "reload this page" banner.
  const INSTANCE_ID = `stg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  document.documentElement.dataset.stgActiveInstance = INSTANCE_ID;

  // The Midjourney moodboard dock was removed in 0.54.4; retire any copy left
  // running on already-open tabs after an extension update.
  if (location.hostname.includes("midjourney.com")) {
    try {
      document.documentElement.dataset.stgMbInstance = "removed";
      document.dispatchEvent(new Event("stg-mb-dock:retire"));
      document
        .querySelectorAll(".stg-mb-dock, .stg-mb-snap, .stg-mb-wmenu, .stg-pp-bar, #stg-mb-retire")
        .forEach((node) => node.remove());
    } catch {
      // ignore
    }
  }

  let instanceRetired = false;
  // The "saving is paused" pill on Midjourney (syncMidjourneyPausedPill).
  let midjourneyPausedPill = null;

  function isRetiredInstance() {
    // Retirement is sticky — a retired copy must never resurrect itself by
    // re-stamping the marker (it would kill the live successor).
    if (instanceRetired) return true;
    const active = document.documentElement.dataset.stgActiveInstance;
    if (active === INSTANCE_ID) return false;
    if (!active) {
      // The page wiped the <html> attribute (framework attribute
      // reconciliation). Absence never means takeover — re-stamp and stay
      // active. A real successor writes its own id, which we'd see above.
      document.documentElement.dataset.stgActiveInstance = INSTANCE_ID;
      return false;
    }
    return true;
  }
  function retireInstance() {
    if (instanceRetired) return;
    instanceRetired = true;
    extensionEnabled = false;
    configLoaded = true;
    try {
      midjourneyObserver?.disconnect?.();
      midjourneyObserver = null;
    } catch {
      /* observer may not exist yet */
    }
    clearTimeout(midjourneyScanTimer);
    // Only the banner is ours to remove — any other stg- UI in the DOM now
    // belongs to the successor instance and must be left alone.
    removeExtensionReloadBanner();
    midjourneyPausedPill?.remove();
    midjourneyPausedPill = null;
  }

  // After the unpacked extension is reloaded at chrome://extensions, every tab
  // that was already open keeps a DEAD copy of this content script. Its chrome.*
  // calls throw "Extension context invalidated" and there is no way to revive
  // them — the page must be reloaded. `chrome.runtime.id` becomes undefined the
  // moment the context dies, so it is the cheapest reliable liveness probe.
  function isExtensionContextValid() {
    try {
      return Boolean(globalThis.chrome?.runtime?.id);
    } catch {
      return false;
    }
  }

  function isContextInvalidatedError(err) {
    return /context invalidated|Extension context|message port closed|receiving end does not exist/i.test(
      String(err?.message || ""),
    );
  }

  function getExtensionRuntime() {
    if (!isExtensionContextValid()) return null;
    const runtime = globalThis.chrome?.runtime;
    return runtime && typeof runtime.sendMessage === "function" ? runtime : null;
  }

  function getExtensionStorageSync() {
    if (!isExtensionContextValid()) return null;
    const storage = globalThis.chrome?.storage?.sync;
    return storage && typeof storage.get === "function" ? storage : null;
  }

  function getExtensionStorageLocal() {
    if (!isExtensionContextValid()) return null;
    const storage = globalThis.chrome?.storage?.local;
    return storage && typeof storage.get === "function" ? storage : null;
  }

  function createExtensionRuntimeUnavailableError(action) {
    const err = new Error(
      "Extension runtime is unavailable. Reload this page after updating or reloading Save to Gallery, then try again.",
    );
    err.action = action;
    err.extensionRuntimeUnavailable = true;
    return err;
  }

  // Distinct from the orphaned-context case above: the extension is alive, the
  // MV3 service worker just did not answer. Reloading the page fixes nothing
  // here, so do not tell the user to.
  function createBackgroundUnreachableError(action, cause) {
    const err = new Error(
      "Background worker did not respond. Try again in a moment.",
    );
    err.action = action;
    err.backgroundUnreachable = true;
    if (cause) err.cause = cause;
    return err;
  }

  function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function removeExtensionReloadBanner() {
    for (const node of document.querySelectorAll(".stg-reload-banner")) {
      node.remove();
    }
  }

  // The orphaned script can no longer talk to the extension, but it can still
  // touch the DOM. Normally the reloaded extension re-injects a fresh script
  // copy that takes over (so this stays invisible); the banner is the fallback
  // for pages the background worker could not re-inject into — and it is a
  // hint, not a modal: dismissible and auto-hiding. Idempotent; stops the scan
  // so the dead context stops spamming errors on every feed mutation.
  const RELOAD_BANNER_AUTO_HIDE_MS = 12000;
  let extensionReloadBannerShown = false;
  function notifyExtensionReloadNeeded() {
    if (isRetiredInstance()) {
      retireInstance();
      return;
    }
    if (extensionReloadBannerShown) return;
    extensionReloadBannerShown = true;

    try {
      midjourneyObserver?.disconnect?.();
      midjourneyObserver = null;
    } catch {
      /* observer may not exist yet */
    }
    clearTimeout(midjourneyScanTimer);

    if (document.querySelector(".stg-reload-banner")) return;
    const banner = document.createElement("div");
    banner.className = "stg-reload-banner";
    banner.innerHTML =
      `<span>Save&nbsp;to&nbsp;Gallery was updated — reload this page to keep saving.</span>` +
      `<button type="button" class="stg-reload-banner__btn">Reload</button>` +
      `<button type="button" class="stg-reload-banner__dismiss" aria-label="Dismiss">×</button>`;
    banner
      .querySelector(".stg-reload-banner__btn")
      ?.addEventListener("click", () => location.reload());
    banner
      .querySelector(".stg-reload-banner__dismiss")
      ?.addEventListener("click", () => banner.remove());
    (document.body || document.documentElement).appendChild(banner);

    setTimeout(() => {
      if (!banner.isConnected) return;
      banner.classList.add("stg-reload-banner--hide");
      setTimeout(() => banner.remove(), 400);
    }, RELOAD_BANNER_AUTO_HIDE_MS);
  }

  // An MV3 service worker is evicted after ~30s idle. The first sendMessage is
  // supposed to wake it, but while it is booting (or right after a crash) the
  // call rejects with "Could not establish connection. Receiving end does not
  // exist." — transient, and the retry lands on the woken worker. The runtime
  // id is the only reliable liveness check: if it is gone the script is
  // orphaned and no retry will ever succeed.
  const RUNTIME_MESSAGE_RETRIES = 3;
  const RUNTIME_RETRY_BASE_MS = 150;

  async function sendRuntimeMessage(message, { retries = RUNTIME_MESSAGE_RETRIES } = {}) {
    const action = message?.action || "sendMessage";
    for (let attempt = 0; ; attempt += 1) {
      const runtime = getExtensionRuntime();
      if (!runtime) {
        notifyExtensionReloadNeeded();
        throw createExtensionRuntimeUnavailableError(action);
      }
      try {
        return await runtime.sendMessage(message);
      } catch (err) {
        if (!isContextInvalidatedError(err)) throw err;
        if (!isExtensionContextValid()) {
          notifyExtensionReloadNeeded();
          throw createExtensionRuntimeUnavailableError(action);
        }
        if (attempt >= retries) throw createBackgroundUnreachableError(action, err);
        await wait(RUNTIME_RETRY_BASE_MS * 2 ** attempt);
      }
    }
  }

  async function getStorageSync(keys) {
    const storage = getExtensionStorageSync();
    if (!storage) return {};
    return storage.get(keys);
  }

  function setStorageSync(values) {
    const storage = getExtensionStorageSync();
    if (!storage || typeof storage.set !== "function") return;
    try {
      const result = storage.set(values);
      if (result && typeof result.catch === "function") {
        result.catch((err) => {
          console.warn("[Save to Gallery] Could not persist extension storage:", err);
        });
      }
    } catch (err) {
      console.warn("[Save to Gallery] Could not persist extension storage:", err);
    }
  }

  async function getStorageLocal(keys) {
    const storage = getExtensionStorageLocal();
    if (!storage) return {};
    return storage.get(keys);
  }

  function setStorageLocal(values) {
    const storage = getExtensionStorageLocal();
    if (!storage || typeof storage.set !== "function") return;
    try {
      const result = storage.set(values);
      if (result && typeof result.catch === "function") {
        result.catch((err) => {
          console.warn("[Save to Gallery] Could not persist extension storage:", err);
        });
      }
    } catch (err) {
      console.warn("[Save to Gallery] Could not persist extension storage:", err);
    }
  }

  let extensionEnabled = false;
  let configLoaded = false;
  let foldersCache = null;
  let foldersPromise = null;
  let contextToast = null;
  let contextToastTimer = null;

  // ── Midjourney adapter ──

  // The card root has `@container/jobCard group/jobCard` — match the @container token
  // to avoid picking up descendant divs whose class names reference `jobCard` modifiers.
  const MJ_GRID_CARD_SELECTOR = 'div[class*="@container/jobCard"]';
  const MJ_GRID_THUMB_SELECTOR = 'a[href*="/jobs/"]';
  const MJ_GRID_BADGE_ATTR = "data-stg-mj-badge";
  const MJ_MEDIA_BADGE_ATTR = "data-stg-mj-media-badge";
  const MJ_LIKED_FILTER_HIDDEN_ATTR = "data-stg-mj-liked-filter-hidden";
  const MJ_MEDIA_SELECTOR = [
    'img[src*="cdn.midjourney.com"]',
    'img[srcset*="cdn.midjourney.com"]',
    'img[src*="mj.run"]',
    'img[srcset*="mj.run"]',
    'video[poster*="cdn.midjourney.com"]',
    'video[src*="cdn.midjourney.com"]',
    'a[href*="/jobs/"]',
    '[style*="cdn.midjourney.com"]',
    '[style*="mj.run"]',
  ].join(",");
  const EXTENSION_UI_SELECTOR = [
    ".stg-badge",
    ".stg-popover",
    ".stg-context-toast",
    ".stg-mj-liked-nav",
    ".stg-mj-quick-save",
    ".stg-mj-notes",
    ".stg-mj-notes-layer",
    ".stg-mj-copylist",
    ".stg-bulk-toggle",
    ".stg-bulk-bar",
    ".stg-bulk-check",
    ".stg-paused-pill",
  ].join(",");
  const PAGE_CONTROL_SELECTOR = [
    "button",
    "input",
    "select",
    "textarea",
    "summary",
    "[role='button']",
    "[role='menuitem']",
    "[role='option']",
    "[aria-haspopup]",
    "[data-testid*='button' i]",
    "[class*='button' i]",
  ].join(",");
  const SAVE_CONTROL_GAP = 8;
  const PAGE_CONTROL_CLEARANCE = 6;

  function isMidjourneyPage() {
    return location.hostname.includes("midjourney.com");
  }

  function isKreaPage() {
    if (kreaAdapter?.isKreaPage) return kreaAdapter.isKreaPage(location.hostname);
    const host = location.hostname.toLowerCase();
    return host === "krea.ai" || host.endsWith(".krea.ai");
  }

  function isPinterestPage() {
    if (pinterestAdapter?.isPinterestPage) {
      return pinterestAdapter.isPinterestPage(location.hostname);
    }
    return /(^|\.)pinterest\.[a-z]{2,3}(\.[a-z]{2})?$/.test(
      location.hostname.toLowerCase(),
    );
  }

  function isHiggsfieldPage() {
    if (higgsfieldAdapter?.isHiggsfieldPage) {
      return higgsfieldAdapter.isHiggsfieldPage(location.hostname);
    }
    const host = location.hostname.toLowerCase();
    return host === "higgsfield.ai" || host.endsWith(".higgsfield.ai");
  }

  function isShotdeckPage() {
    if (shotdeckAdapter?.isShotdeckPage) {
      return shotdeckAdapter.isShotdeckPage(location.hostname);
    }
    const host = location.hostname.toLowerCase();
    return host === "shotdeck.com" || host.endsWith(".shotdeck.com");
  }

  // Sites that get persistent quick-save widgets (Save + collection menu on
  // every qualified generation) instead of the generic hover badge.
  function isPersistentSaveSite() {
    return (
      isMidjourneyPage() ||
      isKreaPage() ||
      isHiggsfieldPage() ||
      isPinterestPage() ||
      isShotdeckPage()
    );
  }

  // Krea qualification is size-based (see krea-adapter.js), so the scan
  // considers every rendered <img>/<video> (plus background-image containers)
  // and filters at inject time.
  const KREA_MEDIA_SELECTOR = 'img, video, [style*="background-image"]';

  function getSiteMediaSelector() {
    if (isMidjourneyPage()) return MJ_MEDIA_SELECTOR;
    if (isHiggsfieldPage()) return "video";
    return KREA_MEDIA_SELECTOR;
  }

  function extractMidjourneyContext() {
    // Only works when lightbox/detail view is open
    const promptContainer = document.querySelector("#lightboxPrompt");
    if (!promptContainer) return null;

    const fullPrompt = midjourneyAdapter?.readLightboxContext?.(promptContainer)?.command;

    // Extract image URL from lightbox video poster or img
    const lightboxVideo = document.querySelector("video[id^='lightbox-video-']");
    let imageUrl = "";
    if (lightboxVideo) {
      imageUrl = lightboxVideo.poster || lightboxVideo.src || "";
    }

    return {
      promptText: fullPrompt || null,
      imageUrl: imageUrl || null,
      modelName: "Midjourney",
    };
  }

  // Adds the generation metadata to a save bound for the gallery. It only ever
  // adds: when Midjourney's data is out of reach the save goes through as it was.
  // `keepPrompt` holds on to a prompt the user edited in the save popover.
  async function withMidjourneyMetadata(message, { keepPrompt = false } = {}) {
    if (!isMidjourneyPage() || !midjourneyAdapter?.collectSaveMetadata) return message;
    try {
      const collected = await midjourneyAdapter.collectSaveMetadata({
        imageUrl: message.imageUrl,
        pageUrl: location.href,
        lightboxRoot: document.querySelector("#lightboxPrompt"),
        readPageJob: (jobId) =>
          sendRuntimeMessage({ action: "readMidjourneyPageJob", jobId }),
      });
      if (!collected) return message;
      return {
        ...message,
        midjourneyMetadata: collected.metadata,
        promptText: keepPrompt
          ? message.promptText
          : collected.promptText || message.promptText,
      };
    } catch (err) {
      console.warn("[Save to Gallery] Midjourney metadata unavailable:", err?.message);
      return message;
    }
  }

  // ── Midjourney /explore grid adapter ──
  // The explore feed renders no <img> elements — each thumbnail is an
  // <a href="/jobs/{id}?index={N}"> with `style="background-image: image-set(...)"`.
  // The prompt lives on the React fiber of the card root as `memoizedProps.job`.

  function isMidjourneyGridThumb(el) {
    if (!el || !isMidjourneyPage()) return false;
    if (!el.matches || !el.matches(MJ_GRID_THUMB_SELECTOR)) return false;
    const bg = el.style && el.style.backgroundImage;
    return Boolean(bg && bg.indexOf("cdn.midjourney.com") !== -1);
  }

  function getMidjourneyCardRoot(thumb) {
    return thumb.closest(MJ_GRID_CARD_SELECTOR) || thumb.parentElement;
  }

  function readMidjourneyJobFromFiber(el) {
    if (midjourneyAdapter?.findJobObject) {
      const job = midjourneyAdapter.findJobObject(el);
      if (job) return job;
    }

    if (!el) return null;
    const fiberKey = Object.keys(el).find((k) => k.startsWith("__reactFiber"));
    if (!fiberKey) return null;
    let fiber = el[fiberKey];
    for (let depth = 0; depth < 30 && fiber; depth++, fiber = fiber.return) {
      const props = fiber.memoizedProps;
      if (props && props.job && props.job.prompt) return props.job;
    }
    return null;
  }

  function reconstructMidjourneyPrompt(job) {
    if (midjourneyAdapter?.reconstructPrompt) {
      const prompt = midjourneyAdapter.reconstructPrompt(job);
      if (prompt) return prompt;
    }

    if (!job || !job.prompt) return null;
    const p = job.prompt;

    let text = "";
    if (Array.isArray(p.decodedPrompt)) {
      text = p.decodedPrompt
        .map((part) => {
          if (!part || typeof part.content !== "string") return "";
          const w = typeof part.weight === "number" && part.weight !== 1
            ? `::${part.weight}`
            : "";
          return part.content + w;
        })
        .filter(Boolean)
        .join(" ")
        .trim();
    }

    const flags = [];
    if (p.ar && p.ar.w && p.ar.h) flags.push(`--ar ${p.ar.w}:${p.ar.h}`);
    if (p.chaos != null) flags.push(`--chaos ${p.chaos}`);
    if (p.weird != null) flags.push(`--weird ${p.weird}`);
    if (p.stylize != null) flags.push(`--stylize ${p.stylize}`);
    if (p.quality != null) flags.push(`--quality ${p.quality}`);
    if (p.seed != null) flags.push(`--seed ${p.seed}`);
    if (p.imageWeight != null) flags.push(`--iw ${p.imageWeight}`);
    if (p.tile) flags.push(`--tile`);
    if (p.draft) flags.push(`--draft`);
    if (p.hd) flags.push(`--hd`);
    if (p.styleRaw) flags.push(`--style raw`);
    if (Array.isArray(p.no) && p.no.length) flags.push(`--no ${p.no.join(", ")}`);
    if (p.version) flags.push(`--v ${p.version}`);

    const out = [text, flags.join(" ")].filter(Boolean).join(" ").trim();
    return out || null;
  }

  function getMidjourneyThumbImageUrl(thumb) {
    if (midjourneyAdapter?.getMediaUrl) {
      const mediaUrl = midjourneyAdapter.getMediaUrl(thumb);
      if (mediaUrl) return mediaUrl;
    }

    const bg = (thumb.style && thumb.style.backgroundImage) || "";
    const urls = Array.from(bg.matchAll(/url\("?([^")]+)"?\)/g)).map((m) => m[1]);
    if (urls.length === 0) return "";
    // image-set lists 1dppx then 2dppx — the last URL is the highest resolution.
    return urls[urls.length - 1];
  }

  // ── Image-to-base64 (for CDNs behind Cloudflare like Midjourney) ──

  async function imageToBase64(url, preferredContentType) {
    try {
      const response = await fetch(url);
      if (!response.ok) return null;
      const blob = await response.blob();
      // Midjourney serves WebP/JPEG previews but gallery captures should remain
      // PNG. Conversion happens here while the browser still has the decoder.
      const media = await SaveToGalleryImageConvert.convertCapturedBlob(
        blob,
        blob.type || "image/webp",
        preferredContentType,
      );
      const base64 = await SaveToGalleryImageConvert.base64FromBlob(media.blob);
      if (!base64) return null;
      const measured =
        await SaveToGalleryImageConvert.measureBlobDimensions(media.blob);
      return {
        base64,
        contentType: media.contentType,
        width: measured?.width,
        height: measured?.height,
      };
    } catch {
      return null;
    }
  }

  // Capture bytes via the background service worker, which bypasses page CORS
  // through `<all_urls>` host permissions. Used for non-Midjourney sites (Krea,
  // Recraft, etc.) whose CDN images a server-side refetch can't read.
  async function requestImageBytes(url, preferredContentType) {
    try {
      const response = await sendRuntimeMessage({
        action: "fetchImageBytes",
        imageUrl: url,
        preferredContentType,
      });
      // Either inline bytes or, for a capture too large to ride in the save
      // request, the R2 key those bytes were uploaded under.
      if (response?.ok && (response.base64 || response.r2Key)) {
        return {
          base64: response.base64,
          r2Key: response.r2Key,
          mediaContentHash: response.mediaContentHash,
          mediaSize: response.mediaSize,
          mediaFileName: response.mediaFileName,
          posterFile: response.posterFile,
          contentType: response.contentType,
          width: response.width,
          height: response.height,
        };
      }
    } catch (err) {
      console.warn("[Save to Gallery] background image fetch failed:", err);
    }
    return null;
  }

  // Base64 inflates bytes by 4/3 and the save route is a serverless function
  // with a ~4.5MB body limit, so this is roughly where an inline capture stops
  // fitting. The worker applies the same ceiling to its own captures.
  const MAX_INLINE_CAPTURE_BASE64 = 3_000_000;

  // Midjourney captures are re-encoded to PNG, which routinely triples the
  // WebP the CDN served — most full-size saves land over the limit. Hand those
  // bytes to the worker to put in R2 rather than letting the request 413.
  async function offloadOversizedCapture(fileData, url) {
    if (!fileData?.base64 || fileData.base64.length <= MAX_INLINE_CAPTURE_BASE64) {
      return fileData;
    }
    try {
      const response = await sendRuntimeMessage({
        action: "uploadCapturedBytes",
        imageUrl: url,
        base64: fileData.base64,
        contentType: fileData.contentType,
      });
      if (response?.ok && response.r2Key) {
        return {
          r2Key: response.r2Key,
          mediaContentHash: response.mediaContentHash,
          mediaSize: response.mediaSize,
          mediaFileName: response.mediaFileName,
          posterFile: response.posterFile,
          contentType: response.mediaContentType,
          width: response.imageWidth ?? fileData.width,
          height: response.imageHeight ?? fileData.height,
        };
      }
      console.warn(
        "[Save to Gallery] could not offload an oversized capture to R2:",
        response?.error,
      );
    } catch (err) {
      console.warn("[Save to Gallery] oversized capture offload failed:", err);
    }
    // Inline anyway — a 413 names the real problem; dropping the bytes and
    // asking the gallery to refetch a Cloudflare-protected CDN does not.
    return fileData;
  }

  async function captureImageBytesForSave(url) {
    const preferredContentType = midjourneyAdapter?.isMidjourneyMediaUrl?.(url)
      ? "image/png"
      : undefined;
    const captured = await requestImageBytes(url, preferredContentType);
    if (captured) return captured;

    // Last resort: the page's own fetch. Those bytes never passed through the
    // worker, so the size check it does has not happened yet.
    const pageFetched = await imageToBase64(url, preferredContentType);
    if (pageFetched) return offloadOversizedCapture(pageFetched, url);

    return undefined;
  }

  // The gallery API runs as a serverless function with a hard request-body
  // limit (Vercel answers HTTP 413 FUNCTION_PAYLOAD_TOO_LARGE above ~4.5MB), and
  // base64 inflates bytes by 4/3. A big original therefore cannot ride inline.
  // The background worker sees that first and uploads those bytes straight to
  // R2, so the save carries a key instead of a file. Handing the gallery the
  // source URL to refetch was the old answer and it is not a real one: CDNs
  // that reject a server-side read (Pinterest among them) turn it into
  // "Failed to fetch remote media" and the save is lost.
  function buildInlineFilePayload(fileData) {
    if (!fileData?.base64) return undefined;
    return { base64: fileData.base64, contentType: fileData.contentType };
  }

  // Save fields for bytes the background worker already put in R2. Empty for an
  // inline capture, so it always spreads safely.
  function buildUploadedMediaPayload(fileData) {
    if (!fileData?.r2Key) return {};
    return {
      r2Key: fileData.r2Key,
      mediaContentHash: fileData.mediaContentHash,
      mediaContentType: fileData.contentType,
      mediaSize: fileData.mediaSize,
      mediaFileName: fileData.mediaFileName,
      posterFile: fileData.posterFile,
    };
  }

  // ── Helpers ──

  function isQualifiedImage(img) {
    if (!imageQualification) return false;

    return imageQualification.isQualifiedImageElement(img, {
      badgeAttr: BADGE_ATTR,
      getImageUrl,
    });
  }

  function getImageUrl(img) {
    // Try srcset first (highest resolution)
    if (img.srcset) {
      const parts = img.srcset.split(",").map(s => s.trim().split(/\s+/));
      let best = null;
      let bestW = 0;
      for (const [url, descriptor] of parts) {
        const w = parseInt(descriptor) || 0;
        if (w > bestW) { bestW = w; best = url; }
      }
      if (best) return best;
    }
    return img.src || img.currentSrc || "";
  }

  function resolveAbsoluteUrl(url) {
    if (!url) return "";
    try {
      return new URL(url, location.href).href;
    } catch {
      return url;
    }
  }

  function normalizeDisabledHosts(rawHosts) {
    if (!Array.isArray(rawHosts)) return [];
    return rawHosts
      .map((host) => String(host).trim().toLowerCase().replace(/^www\./, ""))
      .filter(Boolean);
  }

  function isHostDisabled(disabledHosts, host) {
    return disabledHosts.some((disabledHost) =>
      host === disabledHost || host.endsWith(`.${disabledHost}`),
    );
  }

  function bindExtensionUiEventShield(root) {
    const stop = (event) => {
      event.stopPropagation();
    };
    for (const eventName of [
      "pointerdown",
      "pointerup",
      "mousedown",
      "mouseup",
      "click",
      "dblclick",
      "contextmenu",
      "touchstart",
      "touchend",
      "keydown",
      "keyup",
    ]) {
      root.addEventListener(eventName, stop);
    }
  }

  function isVisibleElement(element) {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) return false;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const style = getComputedStyle(element);
    return style.display !== "none" &&
      style.visibility !== "hidden" &&
      Number(style.opacity || "1") > 0.01;
  }

  function rectsOverlap(a, b, clearance = 0) {
    return a.left < b.right + clearance &&
      a.right > b.left - clearance &&
      a.top < b.bottom + clearance &&
      a.bottom > b.top - clearance;
  }

  function rectFitsInside(a, b, clearance = 0) {
    return a.left >= b.left + clearance &&
      a.top >= b.top + clearance &&
      a.right <= b.right - clearance &&
      a.bottom <= b.bottom - clearance;
  }

  function toViewportRect(host, left, top, width, height) {
    const hostRect = host.getBoundingClientRect();
    const scrollLeft = host === document.body || host === document.documentElement
      ? 0
      : host.scrollLeft;
    const scrollTop = host === document.body || host === document.documentElement
      ? 0
      : host.scrollTop;
    return {
      left: hostRect.left + left - scrollLeft,
      top: hostRect.top + top - scrollTop,
      right: hostRect.left + left - scrollLeft + width,
      bottom: hostRect.top + top - scrollTop + height,
      width,
      height,
    };
  }

  // Collecting the page's controls means a document-wide query plus a
  // getComputedStyle per hit (400+ nodes on a Midjourney feed). Doing that once
  // per widget per scan tick is what wedged the main thread while scrolling the
  // personalize grid — 20 on-screen widgets turned one pass into ~200ms of
  // forced layout, and the scan fires at least every 600ms during a scroll. The
  // list is identical for every widget in a pass, so collect it once and let
  // each widget filter the cached rects arithmetically.
  let pageControlRectCache = null;

  function beginPageControlRectPass() {
    pageControlRectCache = null;
  }

  function endPageControlRectPass() {
    pageControlRectCache = null;
  }

  function collectPageControlRects() {
    if (pageControlRectCache) return pageControlRectCache;

    const viewport = {
      left: 0,
      top: 0,
      right: window.innerWidth,
      bottom: window.innerHeight,
    };
    const rects = [];
    for (const control of document.querySelectorAll(PAGE_CONTROL_SELECTOR)) {
      if (control.closest?.(EXTENSION_UI_SELECTOR)) continue;
      const rect = control.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      // A control outside the viewport can never collide with a save widget:
      // every placement we consider is inside the viewport. Cheap rect test
      // first keeps getComputedStyle off the hot path.
      if (!rectsOverlap(rect, viewport, 0)) continue;
      if (!isVisibleElement(control)) continue;
      rects.push({ control, rect });
    }

    pageControlRectCache = rects;
    return rects;
  }

  function getNearbyPageControlRects(target) {
    const targetRect = target.getBoundingClientRect();
    const searchRect = {
      left: targetRect.left - 96,
      top: targetRect.top - 96,
      right: targetRect.right + 96,
      bottom: targetRect.bottom + 96,
    };
    return collectPageControlRects()
      .filter(({ control }) => control !== target && !control.contains?.(target))
      .map(({ rect }) => rect)
      .filter((rect) => rectsOverlap(rect, searchRect, 0));
  }

  function clamp(value, min, max) {
    if (max < min) return min;
    return Math.max(min, Math.min(max, value));
  }

  function buildSaveControlCandidates(targetRect, hostRect, width, height, options = {}) {
    const scrollLeft = options.host?.scrollLeft || 0;
    const scrollTop = options.host?.scrollTop || 0;
    const targetLeft = targetRect.left - hostRect.left + scrollLeft;
    const targetTop = targetRect.top - hostRect.top + scrollTop;
    const targetRight = targetRect.right - hostRect.left + scrollLeft;
    const targetBottom = targetRect.bottom - hostRect.top + scrollTop;
    const gap = SAVE_CONTROL_GAP;
    const maxLeft = Math.max(gap, hostRect.width + scrollLeft - width - gap);
    const centeredLeft = targetLeft + (targetRect.width - width) / 2;
    const placements = options.anchor === "bottom-left"
      ? ["inside-bottom-left"]
      : options.centered
      ? ["inside-top-center", "inside-bottom-center", "inside-top-right", "inside-top-left", "outside-above-center", "outside-below-center"]
      : ["inside-top-right", "inside-top-left", "inside-bottom-right", "inside-bottom-left", "outside-above-right", "outside-below-right"];

    const byPlacement = {
      "inside-top-center": {
        left: clamp(centeredLeft, targetLeft + gap, targetRight - width - gap),
        top: targetTop + gap,
      },
      "inside-bottom-center": {
        left: clamp(centeredLeft, targetLeft + gap, targetRight - width - gap),
        top: targetBottom - height - gap,
      },
      "inside-top-right": {
        left: targetRight - width - gap,
        top: targetTop + gap,
      },
      "inside-top-left": {
        left: targetLeft + gap,
        top: targetTop + gap,
      },
      "inside-bottom-right": {
        left: targetRight - width - gap,
        top: targetBottom - height - gap,
      },
      "inside-bottom-left": {
        left: targetLeft + gap,
        top: targetBottom - height - gap,
      },
      "outside-above-center": {
        left: clamp(centeredLeft, gap, maxLeft),
        top: targetTop - height - gap,
      },
      "outside-below-center": {
        left: clamp(centeredLeft, gap, maxLeft),
        top: targetBottom + gap,
      },
      "outside-above-right": {
        left: clamp(targetRight - width, gap, maxLeft),
        top: targetTop - height - gap,
      },
      "outside-below-right": {
        left: clamp(targetRight - width, gap, maxLeft),
        top: targetBottom + gap,
      },
    };

    return placements.map((placement) => ({
      placement,
      ...byPlacement[placement],
    }));
  }

  function fromViewportPoint(host, viewportLeft, viewportTop) {
    const hostRect = host.getBoundingClientRect();
    const scrollLeft = host === document.body || host === document.documentElement
      ? 0
      : host.scrollLeft;
    const scrollTop = host === document.body || host === document.documentElement
      ? 0
      : host.scrollTop;
    return {
      left: viewportLeft - hostRect.left + scrollLeft,
      top: viewportTop - hostRect.top + scrollTop,
    };
  }

  // Last-resort placements for media that only PARTLY fits on screen. The six
  // corner candidates are anchored to the media's own corners, so a tall card
  // straddling the top or bottom edge of the viewport fails every one of them —
  // which is exactly how the Save control used to disappear while scrolling a
  // Midjourney grid of near-viewport-height images. These instead sit in the
  // visible slice of the media, so the control stays reachable for as long as
  // any usable part of the image is on screen.
  function buildClampedSaveControlCandidates(targetRect, host, width, height, anchor) {
    const gap = SAVE_CONTROL_GAP;
    const visible = {
      left: Math.max(targetRect.left, 0),
      top: Math.max(targetRect.top, 0),
      right: Math.min(targetRect.right, window.innerWidth),
      bottom: Math.min(targetRect.bottom, window.innerHeight),
    };
    if (
      visible.right - visible.left < width + gap * 2 ||
      visible.bottom - visible.top < height + gap * 2
    ) {
      return [];
    }

    const alignLeft = anchor === "bottom-left";
    const side = alignLeft ? "left" : "right";
    const left = alignLeft ? visible.left + gap : visible.right - width - gap;
    const topEdge = visible.top + gap;
    const bottomEdge = visible.bottom - height - gap;
    // When the media is cut off at the top, the page's own header/toolbar sits
    // right where the top candidate would go — try the bottom of the visible
    // slice first in that case. A bottom anchor only ever uses the bottom.
    const order = alignLeft
      ? [{ placement: `clamped-bottom-${side}`, viewportTop: bottomEdge }]
      : targetRect.top < 0
      ? [
          { placement: `clamped-bottom-${side}`, viewportTop: bottomEdge },
          { placement: `clamped-top-${side}`, viewportTop: topEdge },
        ]
      : [
          { placement: `clamped-top-${side}`, viewportTop: topEdge },
          { placement: `clamped-bottom-${side}`, viewportTop: bottomEdge },
        ];

    return order.map(({ placement, viewportTop }) => ({
      placement,
      viewportRect: {
        left,
        top: viewportTop,
        right: left + width,
        bottom: viewportTop + height,
        width,
        height,
      },
      ...fromViewportPoint(host, left, viewportTop),
    }));
  }

  function positionSaveControlAvoidingPageUi(control, target, host, options = {}) {
    if (!control || !target || !host) return false;
    const targetRect = target.getBoundingClientRect();
    const hostRect = host.getBoundingClientRect();
    if (targetRect.width <= 0 || targetRect.height <= 0 || hostRect.width <= 0 || hostRect.height <= 0) {
      return false;
    }

    // Style writes are guarded (same-value assignments still queue mutation
    // records, which would feed the media-scan observer) and cheap to skip.
    if (control.style.right !== "auto") control.style.right = "auto";
    if (control.style.bottom !== "auto") control.style.bottom = "auto";
    const display = options.display || control.style.display || "flex";
    if (control.style.display !== display) control.style.display = display;

    const width = control.offsetWidth || options.fallbackWidth || 82;
    const height = control.offsetHeight || options.fallbackHeight || 34;
    const candidates = buildSaveControlCandidates(targetRect, hostRect, width, height, {
      centered: options.centered,
      anchor: options.anchor,
      host,
    });
    // A pinned anchor is a fixed spot the user relies on (Pinterest: bottom-left,
    // away from Pinterest's own Save), so it never hops corners to dodge controls.
    const pageControlRects = options.anchor ? [] : getNearbyPageControlRects(target);
    const viewportBounds = {
      left: 0,
      top: 0,
      right: window.innerWidth,
      bottom: window.innerHeight,
    };

    const clearOfPageControls = (viewportRect) =>
      pageControlRects.every(
        (controlRect) => !rectsOverlap(viewportRect, controlRect, PAGE_CONTROL_CLEARANCE),
      );

    const onScreenCandidates = candidates
      .map((candidate) => ({
        ...candidate,
        viewportRect: toViewportRect(host, candidate.left, candidate.top, width, height),
      }))
      .filter((candidate) => rectFitsInside(candidate.viewportRect, viewportBounds, 1));

    const clamped = buildClampedSaveControlCandidates(targetRect, host, width, height, options.anchor);

    // Preference order: a corner placement that clears the page's own controls,
    // then a corner placement that doesn't, then the visible-slice fallback.
    // Only a target with no usable visible area leaves the control unplaced.
    const safeCandidate =
      onScreenCandidates.find((candidate) => clearOfPageControls(candidate.viewportRect)) ||
      clamped.find((candidate) => clearOfPageControls(candidate.viewportRect)) ||
      onScreenCandidates[0] ||
      clamped[0];

    if (!safeCandidate) return false;

    const nextLeft = `${Math.round(safeCandidate.left)}px`;
    const nextTop = `${Math.round(safeCandidate.top)}px`;
    if (control.style.left !== nextLeft) control.style.left = nextLeft;
    if (control.style.top !== nextTop) control.style.top = nextTop;
    if (control.dataset.stgPlacement !== safeCandidate.placement) {
      control.dataset.stgPlacement = safeCandidate.placement;
    }
    return true;
  }

  // Pin a popover to the viewport (position: fixed) anchored to the badge.
  // Used so the save/collection popover is never clipped by a small thumbnail's
  // container bounds. Prefers opening above the badge with right edges aligned,
  // flips below when there isn't room, and clamps to the viewport on all sides.
  function positionFloatingPopover(popover, anchor) {
    if (!popover) return;
    const margin = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = anchor?.isConnected ? anchor.getBoundingClientRect() : null;
    const width = popover.offsetWidth || 278;
    const height = popover.offsetHeight || 0;

    // Feeds re-render under us, and the badge a popover hangs off can be gone
    // a tick later — its rect then reads 0x0 at the origin, which would fling
    // an open error report into the top-left corner while it is being read.
    // Hold the last good position instead; centre it only if the anchor died
    // before the popover was ever placed.
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      if (popover.dataset.stgPositioned === "1") return;
      popover.style.left = `${Math.round(Math.max(margin, (vw - width) / 2))}px`;
      popover.style.top = `${Math.round(Math.max(margin, (vh - height) / 2))}px`;
      popover.dataset.stgPositioned = "1";
      return;
    }

    // Right-align the popover with the badge (matches the old bottom-right anchor).
    let left = rect.right - width;
    // Prefer above the badge; flip below if it would overflow the top.
    let top = rect.top - height - margin;
    if (top < margin) {
      const below = rect.bottom + margin;
      // Use whichever side leaves the popover most on-screen.
      top = below + height + margin <= vh ? below : margin;
    }

    left = Math.max(margin, Math.min(left, vw - width - margin));
    top = Math.max(margin, Math.min(top, vh - height - margin));

    popover.style.left = `${Math.round(left)}px`;
    popover.style.top = `${Math.round(top)}px`;
    popover.dataset.stgPositioned = "1";
  }

  // Mount a popover as a viewport-fixed layer on <body> (escaping the image
  // container) and keep it anchored to the badge while it's open. Returns a
  // teardown that removes the scroll/resize listeners.
  function mountFloatingPopover(popover, anchor) {
    popover.classList.add("stg-popover--floating");
    document.body.appendChild(popover);

    const reposition = () => positionFloatingPopover(popover, anchor);
    reposition();
    requestAnimationFrame(() => {
      reposition();
      popover.classList.add("stg-popover--visible");
    });

    window.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    popover.__stgCleanupFloating = () => {
      window.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
    };
  }

  function normalizeCollectionPillar(value) {
    const pillar = String(value || "").trim().toLowerCase();
    return COLLECTION_PILLAR_OPTIONS.some((option) => option.value === pillar)
      ? pillar
      : "";
  }

  // The preset is whatever the previous save actually used. An explicit "No
  // collection" save records an empty array, which has to stay distinguishable
  // from "never saved" — otherwise the popup default silently comes back. So the
  // presence of the array, not its length, decides whether a preset exists.
  async function readSavePreset() {
    let cfg = {};
    try {
      cfg = await getStorageSync([
        DEFAULT_FOLDER_ID_KEY,
        LAST_FOLDER_ID_KEY,
        LAST_FOLDER_IDS_KEY,
        LAST_COLLECTION_PILLAR_KEY,
      ]);
    } catch {
      cfg = {};
    }

    const defaultFolderId = String(cfg[DEFAULT_FOLDER_ID_KEY] || "").trim();
    const lastFolderId = String(cfg[LAST_FOLDER_ID_KEY] || "").trim();
    const hasPreset = Array.isArray(cfg[LAST_FOLDER_IDS_KEY]);

    // Before the first save the popup default seeds the picker; a single
    // lastFolderId covers presets written by an older build.
    let folderIds = hasPreset
      ? normalizeFolderIdList(cfg[LAST_FOLDER_IDS_KEY])
      : normalizeFolderIdList([defaultFolderId || lastFolderId]);
    const collectionPillar = normalizeCollectionPillar(cfg[LAST_COLLECTION_PILLAR_KEY]);

    // A remembered collection can be deleted or merged in the gallery. Sending
    // its id makes the save fail with "Folder not found", so drop ids the vault
    // no longer has. Only prune against a successful load: a failed load says
    // nothing about which collections exist.
    if (folderIds.length) {
      const { folders, error } = await loadFoldersCached();
      if (!error) {
        const live = new Set(folders.map((folder) => folder.id));
        const pruned = folderIds.filter((id) => live.has(id));
        if (pruned.length !== folderIds.length) {
          folderIds = pruned;
          rememberSavePreset({ folderIds, collectionPillar });
        }
      }
    }

    return { defaultFolderId, hasPreset, folderIds, collectionPillar };
  }

  function rememberSavePreset({ folderIds, collectionPillar }) {
    const normalizedFolderIds = normalizeFolderIdList(folderIds);
    setStorageSync({
      [LAST_FOLDER_IDS_KEY]: normalizedFolderIds,
      [LAST_FOLDER_ID_KEY]: normalizedFolderIds[0] || "",
      [LAST_COLLECTION_PILLAR_KEY]: normalizeCollectionPillar(collectionPillar),
    });
  }

  // ── Animation / live-action style tag ──

  function normalizeStyleTag(value) {
    const normalized = String(value || "").trim().toLowerCase();
    return normalized === "animation" || normalized === "live-action"
      ? normalized
      : "";
  }

  async function readStyleTag() {
    try {
      const cfg = await getStorageSync([STYLE_TAG_KEY]);
      return normalizeStyleTag(cfg[STYLE_TAG_KEY]);
    } catch {
      return "";
    }
  }

  function rememberStyleTag(value) {
    setStorageSync({ [STYLE_TAG_KEY]: normalizeStyleTag(value) });
  }

  function withStyleTag(tagNames, styleTag) {
    const tags = Array.isArray(tagNames) ? [...tagNames] : [];
    const tag = normalizeStyleTag(styleTag);
    if (tag && !tags.includes(tag)) tags.push(tag);
    return tags;
  }

  async function ensureSiteStateLoaded() {
    if (configLoaded) return extensionEnabled;

    return new Promise((resolve) => {
      syncSiteStateFromStorage((isEnabled) => {
        resolve(Boolean(isEnabled));
      });
    });
  }

  // ── Badge creation ──

  function createBadge(img) {
    const badge = document.createElement("div");
    badge.className = "stg-badge";
    badge.innerHTML = `${SAVE_ICON}<span>Save</span>`;

    badge.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      handleSave(img, badge);
    }, true);
    bindExtensionUiEventShield(badge);

    return badge;
  }

  // ── Popover creation ──

  // Collections are owner-scoped `folders` records. Return [{ id, name }].
  function normalizeFolders(rawFolders) {
    if (!Array.isArray(rawFolders)) return [];
    return rawFolders
      .map((folder) => ({
        id: String(folder?._id || folder?.id || "").trim(),
        name: String(folder?.name || "").trim(),
        parentFolderId: String(folder?.parentFolderId || "").trim(),
      }))
      .filter((folder) => folder.id && folder.name);
  }

  function getRootFolders(folders) {
    return folders.filter((folder) => !folder.parentFolderId);
  }

  function inferCollectionPillar(tagNames) {
    const normalizedTags = new Set(
      (Array.isArray(tagNames) ? tagNames : []).map((tag) =>
        String(tag || "").trim().toLowerCase(),
      ),
    );
    return normalizedTags.has("personalize") ||
      normalizedTags.has("midjourney-teach") ||
      normalizedTags.has("midjourney-profile")
      ? "inspirations"
      : midjourneyPagePillar();
  }

  function normalizeFolderIdList(values) {
    if (!Array.isArray(values)) return [];
    const seen = new Set();
    const ids = [];
    for (const value of values) {
      const id = String(value || "").trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
    return ids;
  }

  // A 401 here means the popup's API token is missing or stale. Reporting that
  // as "no collections" is indistinguishable from an empty vault, so the load
  // result carries the reason and every picker renders it.
  function describeFolderLoadError(rawError) {
    const error = String(rawError || "").trim();
    if (!error) return "Could not load collections.";
    if (/\b401\b|unauthorized/i.test(error)) {
      return "Unauthorized — set the API token in the extension popup.";
    }
    if (/^network error/i.test(error)) return "Gallery unreachable.";
    return error;
  }

  async function loadFolders() {
    try {
      const response = await sendRuntimeMessage({ action: "getFolders" });
      if (response?.ok) {
        return { folders: normalizeFolders(response.folders), error: "" };
      }
      const error = describeFolderLoadError(response?.error);
      console.warn("[Save to Gallery] Could not load collections:", response?.error);
      return { folders: [], error };
    } catch (err) {
      console.warn("[Save to Gallery] Could not load collections:", err);
      return { folders: [], error: describeFolderLoadError(err?.message) };
    }
  }

  async function loadFoldersCached() {
    if (foldersCache) return { folders: foldersCache, error: "" };
    if (!foldersPromise) {
      foldersPromise = loadFolders()
        .then((result) => {
          // Never cache a failure. The token is fixed in the popup mid-session,
          // and a cached [] would keep every picker empty until a full reload.
          if (!result.error) foldersCache = result.folders;
          return result;
        })
        .finally(() => {
          foldersPromise = null;
        });
    }
    return foldersPromise;
  }

  // The popup writes apiToken/apiUrl into chrome.storage.sync. Drop the cached
  // folder list and any menu already built from it so the next open refetches.
  function invalidateFoldersCache() {
    foldersCache = null;
    for (const menu of document.querySelectorAll(".stg-mj-menu")) {
      delete menu.dataset.ready;
    }
  }

  try {
    chrome.storage?.onChanged?.addListener((changes, area) => {
      if (area !== "sync") return;
      if (!changes.apiToken && !changes.apiUrl) return;
      invalidateFoldersCache();
    });
  } catch (err) {
    console.warn("[Save to Gallery] Could not watch extension settings:", err);
  }

  async function createFolderRemote(name) {
    try {
      const response = await sendRuntimeMessage({
        action: "createFolder",
        name,
      });
      if (response?.ok) {
        const folders = normalizeFolders(response.folders);
        foldersCache = folders;
        const id = String(response.result?.folderId || "").trim();
        return { ok: true, folders, id };
      }
      return { ok: false, error: response?.error || "Failed to create collection." };
    } catch (err) {
      return { ok: false, error: err?.message || "Failed to create collection." };
    }
  }

  function createPopover(onSubmit, onClose, options = {}) {
    const {
      title = `${CHECK_ICON} Saved to gallery`,
      buttonLabel = "Add prompt",
      initialPrompt = "",
      allowEmptyPrompt = false,
      initialCollectionPillar = "",
    } = options;
    const pop = document.createElement("div");
    pop.className = "stg-popover";
    pop.innerHTML = `
      <button class="stg-popover__close" title="Close">&times;</button>
      <div class="stg-popover__title">${title}</div>
      <label class="stg-popover__label">Prompt (optional)</label>
      <textarea class="stg-popover__textarea" placeholder="Paste the prompt here…" rows="2"></textarea>
      <span class="stg-popover__label">Type</span>
      <div class="stg-type-row" role="radiogroup" aria-label="Animation or live action">
        ${STYLE_TAG_OPTIONS.map(
          (option) =>
            `<button class="stg-type-pill" type="button" data-style-tag="${option.value}" aria-pressed="false">${option.label}</button>`,
        ).join("")}
      </div>
      <div class="stg-popover__collection-head">
        <span class="stg-popover__label">Collections</span>
        <button class="stg-popover__icon-btn stg-popover__new-collection-toggle" type="button" title="New collection">+</button>
      </div>
      <div class="stg-collection-grid" role="listbox" aria-label="Collections" aria-multiselectable="true"></div>
      <span class="stg-popover__label">Pillar</span>
      <div class="stg-pillar-grid" role="radiogroup" aria-label="Collection pillar">
        ${COLLECTION_PILLAR_OPTIONS.map(
          (option) =>
            `<button class="stg-pillar-card" type="button" data-collection-pillar="${option.value}" aria-pressed="false">${option.label}</button>`,
        ).join("")}
      </div>
      <div class="stg-popover__row stg-popover__new-collection-row" hidden>
        <input class="stg-popover__input stg-popover__new-collection-input" type="text" placeholder="New collection name" />
        <button class="stg-popover__btn stg-popover__new-collection-create" type="button">Add</button>
      </div>
      <div class="stg-popover__row stg-popover__actions">
        <button class="stg-popover__btn stg-popover__submit">${buttonLabel}</button>
      </div>
    `;

    const close = pop.querySelector(".stg-popover__close");
    const textarea = pop.querySelector(".stg-popover__textarea");
    const collectionGrid = pop.querySelector(".stg-collection-grid");
    const pillarGrid = pop.querySelector(".stg-pillar-grid");
    const newCollToggle = pop.querySelector(".stg-popover__new-collection-toggle");
    const newCollRow = pop.querySelector(".stg-popover__new-collection-row");
    const newCollInput = pop.querySelector(".stg-popover__new-collection-input");
    const newCollCreate = pop.querySelector(".stg-popover__new-collection-create");
    const btn = pop.querySelector(".stg-popover__submit");

    textarea.value = initialPrompt;
    if (initialPrompt) {
      textarea.select();
    }

    // ── Animation / live-action pills ──
    const typeRow = pop.querySelector(".stg-type-row");
    let selectedStyleTag = "";

    const setSelectedStyleTag = (value) => {
      selectedStyleTag = normalizeStyleTag(value);
      for (const pill of typeRow.querySelectorAll(".stg-type-pill")) {
        const active = (pill.dataset.styleTag || "") === selectedStyleTag;
        pill.classList.toggle("stg-type-pill--active", active);
        pill.setAttribute("aria-pressed", active ? "true" : "false");
      }
    };

    setSelectedStyleTag("");
    void readStyleTag().then(setSelectedStyleTag);

    typeRow.addEventListener("click", (event) => {
      const pill = event.target?.closest?.(".stg-type-pill");
      if (!pill) return;
      event.preventDefault();
      event.stopPropagation();
      setSelectedStyleTag(pill.dataset.styleTag || "");
      // Remember immediately — the choice auto-applies to quick saves too.
      rememberStyleTag(selectedStyleTag);
    });

    // ── Collection (folder) cards ──
    let loadedFolders = [];
    let foldersReady = false;
    let defaultFolderId = "";
    let presetFolderIds = [];
    let presetReady = false;
    let selectedFolderIds = [];
    let selectedCollectionPillar = normalizeCollectionPillar(initialCollectionPillar);

    const setSelectedCollectionPillar = (value) => {
      selectedCollectionPillar = normalizeCollectionPillar(value);
      for (const card of pillarGrid.querySelectorAll(".stg-pillar-card")) {
        const selected =
          card.dataset.collectionPillar === selectedCollectionPillar;
        card.classList.toggle("stg-pillar-card--selected", selected);
        card.setAttribute("aria-pressed", selected ? "true" : "false");
      }
    };
    setSelectedCollectionPillar(initialCollectionPillar);
    pillarGrid.addEventListener("click", (event) => {
      const card = event.target?.closest?.(".stg-pillar-card");
      if (!card) return;
      event.preventDefault();
      event.stopPropagation();
      const next = card.dataset.collectionPillar || "";
      setSelectedCollectionPillar(
        next === selectedCollectionPillar ? "" : next,
      );
    });

    const updateSubmitLabel = () => {
      if (selectedFolderIds.length > 1) {
        btn.textContent = `${buttonLabel} to ${selectedFolderIds.length}`;
        return;
      }
      btn.textContent = buttonLabel;
    };

    const setSelectedFolderIds = (nextIds) => {
      selectedFolderIds = normalizeFolderIdList(nextIds);
      const selectedSet = new Set(selectedFolderIds);
      for (const card of collectionGrid.querySelectorAll(".stg-collection-card")) {
        const folderId = card.dataset.folderId || "";
        const isClearCard = card.dataset.clearSelection === "1";
        const selected = isClearCard
          ? selectedFolderIds.length === 0
          : selectedSet.has(folderId);
        card.classList.toggle("stg-collection-card--selected", selected);
        card.setAttribute("aria-selected", selected ? "true" : "false");
      }
      updateSubmitLabel();
    };

    const submitWithFolders = (remember = true) => {
      const prompt = textarea.value.trim();
      if (!allowEmptyPrompt && !prompt) {
        textarea.focus();
        return;
      }
      const normalizedFolderIds = normalizeFolderIdList(selectedFolderIds);
      const normalizedFolderId = normalizedFolderIds[0] || "";
      if (remember) {
        rememberSavePreset({
          folderIds: normalizedFolderIds,
          collectionPillar: selectedCollectionPillar,
        });
      }
      onSubmit({
        promptText: prompt,
        folderId: normalizedFolderId || undefined,
        folderIds: normalizedFolderIds,
        collectionPillar: selectedCollectionPillar || undefined,
        styleTag: selectedStyleTag,
      });
      onClose();
    };

    const appendCollectionCard = ({ folderId = "", eyebrow, label, variant = "", clear = false }) => {
      const card = document.createElement("button");
      card.className = `stg-collection-card ${variant}`.trim();
      card.type = "button";
      card.setAttribute("role", "option");
      card.setAttribute("aria-selected", "false");
      card.dataset.folderId = folderId;
      if (clear) card.dataset.clearSelection = "1";

      const eyebrowEl = document.createElement("span");
      eyebrowEl.className = "stg-collection-card__eyebrow";
      eyebrowEl.textContent = eyebrow;

      const labelEl = document.createElement("span");
      labelEl.className = "stg-collection-card__label";
      labelEl.textContent = label;

      card.append(eyebrowEl, labelEl);
      card.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (card.dataset.clearSelection === "1") {
          setSelectedFolderIds([]);
          return;
        }
        const folderId = card.dataset.folderId || "";
        const selected = new Set(selectedFolderIds);
        if (selected.has(folderId)) {
          selected.delete(folderId);
        } else {
          selected.add(folderId);
        }
        setSelectedFolderIds([...selected]);
      });
      collectionGrid.appendChild(card);
    };

    const renderCollectionLoading = () => {
      collectionGrid.innerHTML = "";
      const card = document.createElement("button");
      card.className = "stg-collection-card stg-collection-card--loading";
      card.type = "button";
      card.disabled = true;
      card.textContent = "Loading collections";
      collectionGrid.appendChild(card);
    };

    // `selectedIds` are restored as-is; only ids that still exist as root
    // collections survive, so a deleted collection drops out of the preset
    // instead of being submitted as a dead id.
    const renderCollectionCards = (folders, selectedIds) => {
      collectionGrid.innerHTML = "";
      const rootFolders = getRootFolders(folders);
      const rootIds = new Set(rootFolders.map((folder) => folder.id));
      const liveSelectedIds = normalizeFolderIdList(selectedIds).filter((id) =>
        rootIds.has(id),
      );
      appendCollectionCard({
        folderId: "",
        eyebrow: "Loose",
        label: "No collection",
        clear: true,
      });
      for (const folder of rootFolders) {
        const isDefault = Boolean(defaultFolderId) && folder.id === defaultFolderId;
        appendCollectionCard({
          folderId: folder.id,
          eyebrow: isDefault ? "Default" : "Collection",
          label: folder.name,
          variant: isDefault ? "stg-collection-card--default" : "",
        });
      }
      setSelectedFolderIds(liveSelectedIds);
    };

    const renderCollectionError = (message) => {
      collectionGrid.innerHTML = "";
      const card = document.createElement("div");
      card.className = "stg-collection-card stg-collection-card--error";

      const label = document.createElement("span");
      label.className = "stg-collection-card__label";
      label.textContent = message;

      const retry = document.createElement("button");
      retry.className = "stg-collection-card__retry";
      retry.type = "button";
      retry.textContent = "Retry";
      retry.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        invalidateFoldersCache();
        void fetchCollections();
      });

      card.append(label, retry);
      collectionGrid.appendChild(card);
    };

    // The folder list and the stored preset resolve independently, and the grid
    // needs both — rendering on whichever lands first would either drop the
    // restored selection or paint cards with no folders.
    let collectionLoadError = "";
    const renderCollectionsIfReady = () => {
      if (collectionLoadError) return;
      if (!foldersReady || !presetReady) return;
      renderCollectionCards(loadedFolders, presetFolderIds);
    };

    const fetchCollections = async () => {
      collectionLoadError = "";
      renderCollectionLoading();
      const { folders, error } = await loadFolders();
      loadedFolders = folders;
      foldersReady = true;
      if (error) {
        collectionLoadError = error;
        renderCollectionError(error);
        return;
      }
      renderCollectionsIfReady();
    };

    renderCollectionLoading();

    void readSavePreset().then((preset) => {
      defaultFolderId = preset.defaultFolderId;
      presetFolderIds = preset.folderIds;
      presetReady = true;
      // A tag-derived pillar is a content rule (Midjourney personalize / teach
      // saves belong in Inspirations) and outranks the remembered one.
      if (!selectedCollectionPillar) {
        setSelectedCollectionPillar(preset.collectionPillar);
      }
      renderCollectionsIfReady();
    });

    void fetchCollections();

    const handleCreateCollection = async () => {
      const name = newCollInput.value.trim();
      if (!name) return;
      newCollCreate.disabled = true;
      newCollCreate.textContent = "…";
      const res = await createFolderRemote(name);
      newCollCreate.disabled = false;
      newCollCreate.textContent = "Add";
      if (!res.ok) {
        newCollInput.value = "";
        newCollInput.placeholder = (res.error || "Failed").slice(0, 40);
        return;
      }
      loadedFolders = res.folders;
      let newId = res.id;
      if (!newId) {
        const match = res.folders.find(
          (folder) => folder.name.toLowerCase() === name.toLowerCase(),
        );
        newId = match ? match.id : "";
      }
      newCollInput.value = "";
      newCollRow.setAttribute("hidden", "");
      renderCollectionCards(loadedFolders, [...selectedFolderIds, newId]);
    };

    newCollToggle.addEventListener("click", (e) => {
      e.stopPropagation();
      if (newCollRow.hasAttribute("hidden")) {
        newCollRow.removeAttribute("hidden");
        newCollInput.focus();
      } else {
        newCollRow.setAttribute("hidden", "");
      }
    });

    newCollCreate.addEventListener("click", (e) => {
      e.stopPropagation();
      void handleCreateCollection();
    });

    newCollInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        void handleCreateCollection();
      }
    });

    if (!initialPrompt) {
      // Try to pre-fill from clipboard
      navigator.clipboard.readText().then((text) => {
        if (text && text.length > 10 && text.length < 5000) {
          textarea.value = text;
          textarea.select();
        }
      }).catch(() => {});
    }

    close.addEventListener("click", (e) => {
      e.stopPropagation();
      onClose();
    });

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      submitWithFolders();
    });

    // Close on Escape
    const onKey = (e) => {
      if (e.key === "Escape") { onClose(); document.removeEventListener("keydown", onKey); }
    };
    document.addEventListener("keydown", onKey);

    // Prevent clicks inside popover from bubbling
    pop.addEventListener("click", (e) => e.stopPropagation());
    bindExtensionUiEventShield(pop);

    return pop;
  }

  // ── Error popover ──

  function formatSaveError(err, response, ctx) {
    const lines = [];
    const message = err && err.message ? err.message : String(err || "Unknown error");
    lines.push(message);
    if (response && response.apiUrl) lines.push(`API: ${response.apiUrl}`);
    if (ctx?.imageUrl) lines.push(`Image: ${ctx.imageUrl}`);
    if (ctx?.sourceUrl) lines.push(`Source: ${ctx.sourceUrl}`);
    if (ctx?.modelName) lines.push(`Model: ${ctx.modelName}`);
    if (typeof ctx?.promptLen === "number") lines.push(`Prompt length: ${ctx.promptLen}`);
    if (err && err.stack) lines.push("", err.stack);
    return lines.join("\n");
  }

  function createErrorPopover(message, onClose) {
    const pop = document.createElement("div");
    pop.className = "stg-popover stg-popover--error";
    // The only place the failure reason is shown. A UI sweep — a site-state
    // change, a viewer opening, a reloaded extension taking over — must not
    // clear it out from under someone reading or copying it.
    pop.dataset.stgPersistent = "1";
    pop.innerHTML = `
      <button class="stg-popover__close" title="Close">&times;</button>
      <div class="stg-popover__title stg-popover__title--error">⚠ Save failed</div>
      <textarea class="stg-popover__error-msg" readonly rows="6"></textarea>
      <div class="stg-popover__row">
        <button class="stg-popover__copy">Copy error</button>
      </div>
    `;

    const textarea = pop.querySelector(".stg-popover__error-msg");
    textarea.value = message;

    const close = pop.querySelector(".stg-popover__close");
    const copyBtn = pop.querySelector(".stg-popover__copy");

    close.addEventListener("click", (e) => {
      e.stopPropagation();
      onClose();
    });

    copyBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const flash = (label) => {
        copyBtn.textContent = label;
        setTimeout(() => { copyBtn.textContent = "Copy error"; }, 1500);
      };
      try {
        await navigator.clipboard.writeText(message);
        flash("Copied ✓");
      } catch {
        textarea.select();
        try { document.execCommand("copy"); flash("Copied ✓"); }
        catch { flash("Press ⌘C"); }
      }
    });

    const onKey = (e) => {
      if (e.key === "Escape") { onClose(); document.removeEventListener("keydown", onKey); }
    };
    document.addEventListener("keydown", onKey);

    pop.addEventListener("click", (e) => e.stopPropagation());
    bindExtensionUiEventShield(pop);
    return pop;
  }

  function showErrorPopover(badge, message, opts = {}) {
    const { topRight = false } = opts;

    badge.classList.remove("stg-badge--visible");

    // Pin the control the report is anchored to, so the feed's next re-render
    // pass leaves it alone until the report is dismissed.
    const widget = badge.closest?.(".stg-mj-quick-save") || null;
    if (widget) widget.__stgPopoverOpen = true;

    const popover = createErrorPopover(message, () => {
      if (widget) widget.__stgPopoverOpen = false;
      popover.classList.remove("stg-popover--visible");
      popover.__stgCleanupFloating?.();
      setTimeout(() => {
        popover.remove();
        if (badge.classList.contains("stg-mj-save-main")) {
          resetMidjourneySaveButton(badge);
        } else {
          resetBadge(badge);
          if (topRight) badge.classList.add("stg-badge--top-right");
        }
      }, 150);
    });

    mountFloatingPopover(popover, badge);
  }

  // A confirmation is read at a glance; a failure has to be read, and often
  // copied, so it stays up long enough to reach and holds while the pointer is
  // on it.
  const CONTEXT_TOAST_MS = { saved: 2200, error: 9000 };

  function showContextToast(kind, message, detail) {
    if (contextToastTimer) {
      clearTimeout(contextToastTimer);
      contextToastTimer = null;
    }
    if (!contextToast) {
      contextToast = document.createElement("div");
      contextToast.className = "stg-context-toast";
      bindExtensionUiEventShield(contextToast);
      document.body.appendChild(contextToast);
    }

    const toast = contextToast;
    toast.className = `stg-context-toast stg-context-toast--${kind}`;
    toast.textContent = message;
    requestAnimationFrame(() => {
      toast.classList.add("stg-context-toast--visible");
    });

    if (kind === "saving") return;

    const dismiss = () => {
      contextToastTimer = null;
      toast.classList.remove("stg-context-toast--visible");
      setTimeout(() => {
        toast.remove();
        if (contextToast === toast) contextToast = null;
      }, 180);
    };
    const scheduleDismiss = () => {
      clearTimeout(contextToastTimer);
      contextToastTimer = setTimeout(dismiss, CONTEXT_TOAST_MS[kind] ?? 2200);
    };

    if (kind === "error") {
      toast.classList.add("stg-context-toast--copyable");
      toast.title = "Click to copy";
      // The line on screen is trimmed to fit; the copy carries the whole thing.
      const copyText = detail || message;
      toast.addEventListener("pointerenter", () => clearTimeout(contextToastTimer));
      toast.addEventListener("pointerleave", scheduleDismiss);
      toast.addEventListener("click", () => {
        void navigator.clipboard.writeText(copyText).then(
          () => {
            toast.textContent = "Copied ✓";
            scheduleDismiss();
          },
          () => {},
        );
      });
    }

    scheduleDismiss();
  }

  // ── Save logic ──

  async function submitImageSave({
    badge,
    imageUrl,
    promptText,
    folderId,
    folderIds,
    collectionPillar,
    modelName,
    tagNames,
    fileData,
    imageWidth,
    imageHeight,
    sourceUrl,
    mediaType,
    inputImages,
    promptEdited = false,
    topRight = false,
  }) {
    badge.innerHTML = `<span>Saving…</span>`;
    badge.classList.add("stg-badge--saving");
    if (topRight) badge.classList.add("stg-badge--top-right");

    // The captured bytes are the source of truth for size: the element the save
    // started from is often a small CDN variant of a much larger original.
    const measuredWidth = Number(fileData?.width) || 0;
    const measuredHeight = Number(fileData?.height) || 0;
    const effectiveWidth = measuredWidth || imageWidth;
    const effectiveHeight = measuredHeight || imageHeight;

    try {
      let response;
      try {
        response = await sendRuntimeMessage(await withMidjourneyMetadata({
          action: "saveImage",
          imageUrl,
          // Item-specific permalink (e.g. the pin URL) beats the feed URL.
          sourceUrl: sourceUrl || location.href,
          pageTitle: document.title,
          promptText: promptText || undefined,
          modelName: modelName || undefined,
          folderId: folderId || undefined,
          folderIds: normalizeFolderIdList(folderIds),
          collectionPillar: collectionPillar || undefined,
          tagNames: Array.isArray(tagNames) ? tagNames : undefined,
          file: buildInlineFilePayload(fileData),
          ...buildUploadedMediaPayload(fileData),
          imageWidth: effectiveWidth || undefined,
          imageHeight: effectiveHeight || undefined,
          mediaType: mediaType || undefined,
          inputImages: Array.isArray(inputImages) ? inputImages : undefined,
        }, { keepPrompt: promptEdited }));
      } catch (msgErr) {
        msgErr.message = `chrome.runtime.sendMessage failed: ${msgErr.message}`;
        throw msgErr;
      }

      if (!response || !response.ok) {
        const err = new Error(response?.error || "Save failed (no response from background worker)");
        err.responseFromBackground = response;
        throw err;
      }

      badge.innerHTML = promptText
        ? `${CHECK_ICON}<span>Saved + prompt</span>`
        : `${CHECK_ICON}<span>Saved</span>`;
      badge.classList.remove("stg-badge--saving");
      badge.classList.add("stg-badge--saved");
    } catch (err) {
      badge.innerHTML = `<span>Error</span>`;
      badge.classList.remove("stg-badge--saving");
      badge.classList.add("stg-badge--error");
      console.error("[Save to Gallery]", err, { imageUrl, modelName });
      const errorText = formatSaveError(err, err.responseFromBackground, {
        imageUrl,
        sourceUrl: location.href,
        modelName,
        promptLen: promptText?.length,
      });
      showErrorPopover(badge, errorText, { topRight });
    }
  }

  function showSavePopover(badge, saveContext, opts = {}) {
    const { topRight = false } = opts;
    if (!badge.isConnected) return;

    badge.classList.remove("stg-badge--visible");

    const popover = createPopover(
      async ({
        promptText,
        folderId,
        folderIds,
        collectionPillar,
        styleTag,
      }) => {
        let fileData = saveContext.fileData;
        if (!fileData && typeof saveContext.resolveFileData === "function") {
          fileData = await saveContext.resolveFileData();
        }
        await submitImageSave({
          badge,
          imageUrl: saveContext.imageUrl,
          promptText,
          folderId,
          folderIds,
          collectionPillar,
          modelName: saveContext.modelName,
          tagNames: withStyleTag(saveContext.tagNames, styleTag),
          fileData,
          imageWidth: saveContext.imageWidth,
          imageHeight: saveContext.imageHeight,
          sourceUrl: saveContext.sourceUrl,
          mediaType: saveContext.mediaType,
          inputImages: saveContext.inputImages,
          promptEdited:
            (promptText || "").trim() !== (saveContext.promptText || "").trim(),
          topRight,
        });
      },
      () => {
        popover.classList.remove("stg-popover--visible");
        popover.__stgCleanupFloating?.();
        setTimeout(() => {
          popover.remove();
          if (!badge.classList.contains("stg-badge--saved") &&
              !badge.classList.contains("stg-badge--saving") &&
              !badge.classList.contains("stg-badge--error")) {
            resetBadge(badge);
            if (topRight) badge.classList.add("stg-badge--top-right");
          }
        }, 150);
      },
      {
        title: `${SAVE_ICON} Save to gallery`,
        buttonLabel: "Save",
        initialPrompt: saveContext.promptText || "",
        allowEmptyPrompt: true,
        initialCollectionPillar: inferCollectionPillar(saveContext.tagNames),
      },
    );

    mountFloatingPopover(popover, badge);
  }

  // Intrinsic dimensions of a displayed <img>. The browser knows these for
  // every format (incl. webp/avif the server decoder may choke on), and the
  // aspect ratio is identical across resolutions, so this fixes 1:1-cropped
  // masonry slots for extension saves.
  function getNaturalDimensions(el) {
    const w = Number(el?.naturalWidth) || 0;
    const h = Number(el?.naturalHeight) || 0;
    if (w > 0 && h > 0) return { imageWidth: w, imageHeight: h };
    return {};
  }

  async function handleSave(img, badge) {
    let imageUrl = resolveAbsoluteUrl(getImageUrl(img));
    if (!imageUrl) return;
    const { imageWidth, imageHeight } = getNaturalDimensions(img);

    // On Midjourney, try to extract prompt + better image URL from lightbox
    let mjContext = null;
    if (isMidjourneyPage()) {
      mjContext = extractMidjourneyContext();
      if (mjContext && mjContext.imageUrl) {
        imageUrl = resolveAbsoluteUrl(mjContext.imageUrl);
      }
      console.log("[Save to Gallery] Midjourney context:", mjContext);
    }

    showSavePopover(badge, {
      imageUrl,
      promptText: mjContext?.promptText || "",
      modelName: mjContext?.modelName,
      imageWidth,
      imageHeight,
      resolveFileData: async () => {
        if (isMidjourneyPage()) {
          const b64 = await captureImageBytesForSave(imageUrl);
          if (!b64) {
            console.warn("[Save to Gallery] Failed to capture image bytes, falling back to URL");
          }
          return b64 || undefined;
        }
        // Universal path: capture bytes through the background worker so
        // CORS-locked / signed CDN images still save. Falls back to a
        // server-side URL refetch when capture fails.
        const captured = await requestImageBytes(imageUrl);
        if (!captured) {
          console.warn("[Save to Gallery] Background capture failed, falling back to URL");
        }
        return captured || undefined;
      },
    });
  }

  async function handleContextMenuImageSave(message) {
    if (isMidjourneyPage()) {
      return {
        handled: true,
        ok: false,
        skipped: true,
        error: "Use the Midjourney save controls on this page.",
      };
    }

    const isEnabled = await ensureSiteStateLoaded();
    if (!isEnabled) {
      showContextToast("error", "Save disabled on this site");
      return {
        handled: true,
        ok: false,
        error: "Save to laniameda is disabled on this site.",
      };
    }

    const imageUrl = resolveAbsoluteUrl(message?.imageUrl || "");
    if (!imageUrl) {
      showContextToast("error", "Image URL unavailable");
      return { handled: true, ok: false, error: "Image URL unavailable." };
    }

    const messageFolderIds = normalizeFolderIdList(
      Array.isArray(message?.folderIds)
        ? message.folderIds
        : [message?.folderId],
    );
    const preset = messageFolderIds.length ? null : await readSavePreset();
    const folderIds = preset ? preset.folderIds : messageFolderIds;
    const collectionPillar = preset ? preset.collectionPillar : String(message?.collectionPillar || "");
    const sourceUrl =
      typeof message?.sourceUrl === "string" && message.sourceUrl
        ? message.sourceUrl
        : location.href;

    const savedLabel = typeof message?.savedLabel === "string" && message.savedLabel ? message.savedLabel : "";
    showContextToast("saving", savedLabel ? `Saving · ${savedLabel}` : "Saving to laniameda...");
    const fileData = await captureImageBytesForSave(imageUrl);
    const styleTag = await readStyleTag();

    let response;
    try {
      response = await sendRuntimeMessage(await withMidjourneyMetadata({
        action: "saveImage",
        imageUrl,
        sourceUrl,
        pageTitle: document.title,
        folderId: folderIds[0] || undefined,
        folderIds,
        collectionPillar: collectionPillar || undefined,
        tagNames: styleTag ? [styleTag] : undefined,
        file: buildInlineFilePayload(fileData),
        ...buildUploadedMediaPayload(fileData),
        imageWidth: fileData?.width || undefined,
        imageHeight: fileData?.height || undefined,
      }));
    } catch (err) {
      response = { ok: false, error: err?.message || "Save failed." };
    }

    if (!response?.ok) {
      const error = response?.error || "Save failed.";
      console.warn("[Save to Gallery] context menu save failed:", {
        error,
        imageUrl,
        sourceUrl,
      });
      showContextToast("error", error.slice(0, 90), error);
      return { handled: true, ok: false, error };
    }

    showContextToast("saved", savedLabel ? `Saved · ${savedLabel}` : "Saved to laniameda");
    return { handled: true, ok: true, result: response.result };
  }

  // ── ⌘⇧P: save with the last save's settings ──
  //
  // Michael saves runs of images into the same place. The shortcut saves the
  // image under the pointer (on Midjourney, the image open in the viewer) with
  // the collections, piece type and style tag of the previous save, without
  // opening the menu. The toast names where it went.

  let lastHoveredMedia = null;
  document.addEventListener("pointerover", (event) => {
    if (event.target?.closest?.(EXTENSION_UI_SELECTOR)) return;
    const found = findBulkTargetFromEvent(event);
    if (found) lastHoveredMedia = found;
  }, true);

  async function describeSavePreset(preset, styleTag) {
    const parts = [];
    if (preset.folderIds.length) {
      const { folders } = await loadFoldersCached();
      const names = preset.folderIds
        .map((id) => folders.find((folder) => folder.id === id)?.name)
        .filter(Boolean);
      parts.push(names.length ? names.join(" + ") : `${preset.folderIds.length} collection${preset.folderIds.length === 1 ? "" : "s"}`);
    } else {
      parts.push("No collection");
    }
    const pillar = COLLECTION_PILLAR_OPTIONS.find((option) => option.value === preset.collectionPillar);
    if (pillar) parts.push(pillar.label);
    if (styleTag) parts.push(styleTag === "live-action" ? "Live action" : "Animation");
    return parts.join(" · ");
  }

  async function saveWithLastSettings() {
    const isEnabled = await ensureSiteStateLoaded();
    if (!isEnabled) {
      showContextToast("error", "Save disabled on this site");
      return { ok: false, error: "Save to laniameda is disabled on this site." };
    }
    const preset = await readSavePreset();
    const styleTag = await readStyleTag();
    const savedLabel = await describeSavePreset(preset, styleTag);

    if (isMidjourneyPage()) {
      const selection = getActiveMidjourneyPanelSelection();
      if (!selection.available) {
        showContextToast("error", "Open an image, then ⌘⇧P", selection.error);
        return { ok: false, error: selection.error || "No open Midjourney image." };
      }
      showContextToast("saving", `Saving · ${savedLabel}`);
      const response = await saveActiveMidjourneyPanelSelection({
        folderIds: preset.folderIds,
        tagNames: styleTag ? [styleTag] : [],
      });
      showContextToast(
        response?.ok ? "saved" : "error",
        response?.ok ? `Saved · ${savedLabel}` : String(response?.error || "Save failed.").slice(0, 90),
      );
      return response;
    }

    const media = lastHoveredMedia?.isConnected ? lastHoveredMedia : null;
    if (!media) {
      showContextToast("error", "Point at an image, then ⌘⇧P");
      return { ok: false, error: "No image under the pointer." };
    }
    if (media.tagName === "VIDEO") {
      showContextToast("error", "⌘⇧P saves images. Use Save on the video.");
      return { ok: false, error: "Videos save through the Save badge." };
    }
    const imageUrl = resolveAbsoluteUrl(getImageUrl(media));
    if (!imageUrl) {
      showContextToast("error", "Image URL unavailable");
      return { ok: false, error: "Image URL unavailable." };
    }
    return handleContextMenuImageSave({
      imageUrl,
      sourceUrl: location.href,
      folderIds: preset.folderIds,
      collectionPillar: preset.collectionPillar,
      savedLabel,
    });
  }

  // Right-click → "Save to gallery…" opens the collection menu on the media that
  // was under the cursor. Chrome only reports srcUrl when the click landed on the
  // <img> itself, and Pinterest's hover layer usually covers it, so the pointer
  // position from the contextmenu event is the primary lookup.
  let lastContextMenuPoint = null;

  document.addEventListener("contextmenu", (event) => {
    lastContextMenuPoint = {
      target: event.target,
      clientX: event.clientX,
      clientY: event.clientY,
    };
  }, true);

  function findContextMenuMediaTarget(srcUrl) {
    if (lastContextMenuPoint) {
      const fromPoint = findBulkTargetFromEvent(lastContextMenuPoint);
      if (fromPoint) return fromPoint;
    }
    if (!srcUrl) return null;
    for (const media of document.querySelectorAll("img, video")) {
      const urls = [media.currentSrc, media.src, media.poster].filter(Boolean);
      if (!urls.includes(srcUrl) && !String(media.srcset || "").includes(srcUrl)) continue;
      if (isBulkEligibleMedia(media)) return media;
    }
    return null;
  }

  function getMediaWidget(target) {
    for (const widget of document.querySelectorAll(".stg-mj-quick-save")) {
      if (widget.__stgTarget === target) return widget;
    }
    return null;
  }

  // A menu opened from the context menu was never hovered, so the widget's
  // pointerleave close never arms. Close it on the next press outside or Escape.
  function closeMenuOnOutsidePress(widget) {
    const cleanup = () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
    const onPointerDown = (event) => {
      if (widget.contains(event.target)) return;
      cleanup();
      closeMidjourneyCollectionMenu(widget);
    };
    const onKeyDown = (event) => {
      if (event.key !== "Escape") return;
      cleanup();
      closeMidjourneyCollectionMenu(widget);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
  }

  async function openSaveMenuFromContextMenu(message) {
    const isEnabled = await ensureSiteStateLoaded();
    if (!isEnabled) {
      showContextToast("error", "Save disabled on this site");
      return { handled: true, ok: false, error: "Save to laniameda is disabled on this site." };
    }
    if (!isPersistentSaveSite()) {
      showContextToast("error", "Save menu is not available here");
      return { handled: true, ok: false, error: "Save menu is not available here." };
    }
    if (bulkSelectMode) {
      showContextToast("error", "Finish bulk select first");
      return { handled: true, ok: false, error: "Bulk select is active." };
    }

    const target = findContextMenuMediaTarget(message?.srcUrl || "");
    if (!target) {
      showContextToast("error", "No saveable image under the cursor");
      return { handled: true, ok: false, error: "No saveable image under the cursor." };
    }

    let widget = getMediaWidget(target);
    if (!widget) {
      // An orphaned badge attribute would make the inject skip this media.
      target.removeAttribute(MJ_MEDIA_BADGE_ATTR);
      injectMidjourneyMediaBadge(target);
      widget = getMediaWidget(target);
    }
    if (!widget) {
      showContextToast("error", "This image can't be saved");
      return { handled: true, ok: false, error: "No save control for this image." };
    }

    positionMidjourneyWidget(widget, target);
    await openMidjourneyCollectionMenu(widget);
    closeMenuOnOutsidePress(widget);
    return { handled: true, ok: true };
  }

  function resetBadge(badge) {
    badge.innerHTML = `${SAVE_ICON}<span>Save</span>`;
    badge.className = "stg-badge";
  }

  function clearInjectedUi(options = {}) {
    // A retired instance must never clear the DOM — the stg- UI present now
    // belongs to the successor script injected by the reloaded extension.
    if (instanceRetired) return;

    // The viewer save widget survives viewer-mode clears — removing and
    // re-injecting it every scan tick reads as flicker.
    const keep = options.exceptWidget && options.exceptWidget.isConnected
      ? options.exceptWidget
      : null;

    hideBadge();
    hideMjGridBadge();
    clearXPostUi();

    for (const node of document.querySelectorAll(
      ".stg-badge, .stg-popover, .stg-mj-liked-nav, .stg-mj-quick-save, .stg-mj-notes, .stg-mj-notes-layer, .stg-bulk-toggle, .stg-bulk-bar, .stg-bulk-check",
    )) {
      if (keep && (node === keep || keep.contains(node))) continue;
      if (node.dataset?.stgPersistent === "1") continue;
      node.remove();
    }

    for (const img of document.querySelectorAll(`img[${BADGE_ATTR}]`)) {
      img.removeAttribute(BADGE_ATTR);
    }

    for (const card of document.querySelectorAll(`[${MJ_GRID_BADGE_ATTR}]`)) {
      card.removeAttribute(MJ_GRID_BADGE_ATTR);
    }

    for (const target of document.querySelectorAll(`[${MJ_MEDIA_BADGE_ATTR}]`)) {
      if (keep && keep.__stgTarget === target) continue;
      target.removeAttribute(MJ_MEDIA_BADGE_ATTR);
    }

    for (const host of document.querySelectorAll("[data-stg-mj-host-prepared]")) {
      if (keep && host.contains(keep)) continue;
      if (host.dataset.stgMjHostPositioned === "1") {
        host.style.position = "";
      }
      delete host.dataset.stgMjHostPrepared;
      delete host.dataset.stgMjHostPositioned;
    }

    clearMidjourneyLikedNavigation();
    clearMidjourneyNotes();
  }

  function setExtensionEnabled(nextEnabled) {
    extensionEnabled = Boolean(nextEnabled);
    if (!extensionEnabled) {
      clearInjectedUi();
      removeCopyListDock();
    } else if (isPersistentSaveSite()) {
      scheduleMidjourneyMediaScan();
    }
    if (extensionEnabled && isXPage()) {
      startXPostObserver();
      scheduleXPostScan();
    }
    syncMidjourneyPausedPill();
  }

  // A pause set in the side panel ("Pause on this site") hides every save
  // control. On Midjourney that looked like a broken extension (18 Nov 2026),
  // so the page says so and turns saving back on in one click.
  function syncMidjourneyPausedPill() {
    const show = !extensionEnabled &&
      isMidjourneyPage() &&
      !isHostDisabled(BUILTIN_DISABLED_HOSTS, currentHost) &&
      !isRetiredInstance();
    if (!show) {
      midjourneyPausedPill?.remove();
      midjourneyPausedPill = null;
      return;
    }
    if (midjourneyPausedPill?.isConnected) return;
    const pill = document.createElement("div");
    pill.className = "stg-paused-pill";
    pill.setAttribute("role", "status");
    pill.innerHTML = `<span class="stg-paused-pill__text">Gallery saving is paused here</span><button type="button" class="stg-paused-pill__on">Turn on</button>`;
    pill.querySelector("button").addEventListener("click", async () => {
      try {
        const cfg = await getStorageSync([DISABLED_HOSTS_KEY]);
        const hosts = normalizeDisabledHosts(cfg[DISABLED_HOSTS_KEY]);
        await chrome.storage.sync.set({
          [DISABLED_HOSTS_KEY]: hosts.filter((host) => !isHostDisabled([host], currentHost)),
        });
      } catch (err) {
        showContextToast("error", `Could not turn saving on: ${err?.message || err}`.slice(0, 90));
      }
    });
    (document.body || document.documentElement).appendChild(pill);
    midjourneyPausedPill = pill;
  }

  function syncSiteStateFromStorage(onComplete) {
    // Every hover/scan path funnels through here — a retired copy goes inert.
    if (isRetiredInstance()) {
      retireInstance();
      onComplete?.(false);
      return;
    }
    // Built-in exclusions win — the extension never runs on our own app.
    if (isHostDisabled(BUILTIN_DISABLED_HOSTS, currentHost)) {
      setExtensionEnabled(false);
      configLoaded = true;
      onComplete?.(false);
      return;
    }
    void getStorageSync([DISABLED_HOSTS_KEY]).then((cfg) => {
      const disabledHosts = normalizeDisabledHosts(cfg[DISABLED_HOSTS_KEY]);
      const enabled = !isHostDisabled(disabledHosts, currentHost);
      setExtensionEnabled(enabled);
      configLoaded = true;
      onComplete?.(enabled);
    }).catch((err) => {
      console.warn("[Save to Gallery] Could not read site state:", err);
      setExtensionEnabled(false);
      configLoaded = true;
      onComplete?.(false);
    });
  }

  // ── Hover-based lazy badge injection ──

  let currentBadge = null;
  let currentImg = null;

  function showBadgeOn(img) {
    if (currentImg === img) return;
    hideBadge();

    const parent = img.parentElement;
    if (!parent) return;

    // Ensure parent can position absolutely
    const pos = getComputedStyle(parent).position;
    if (pos === "static") parent.style.position = "relative";

    const badge = createBadge(img);
    parent.appendChild(badge);
    img.setAttribute(BADGE_ATTR, "1");
    if (!positionSaveControlAvoidingPageUi(badge, img, parent, {
      fallbackWidth: 82,
      fallbackHeight: 32,
    })) {
      badge.remove();
      img.removeAttribute(BADGE_ATTR);
      return;
    }

    // Fade in
    requestAnimationFrame(() => badge.classList.add("stg-badge--visible"));

    currentBadge = badge;
    currentImg = img;
  }

  function hideBadge() {
    if (currentBadge && !currentBadge.classList.contains("stg-badge--saved") &&
        !currentBadge.closest(".stg-popover")) {
      currentBadge.remove();
      if (currentImg) currentImg.removeAttribute(BADGE_ATTR);
    }
    currentBadge = null;
    currentImg = null;
  }

  // ── Midjourney grid badge (parallel state, top-right corner) ──

  let currentMjBadge = null;
  let currentMjThumb = null;

  function createMjGridBadge(thumb) {
    const badge = document.createElement("div");
    badge.className = "stg-badge stg-badge--top-right";
    badge.innerHTML = `${SAVE_ICON}<span>Save</span>`;

    badge.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      handleSaveMidjourneyGrid(thumb, badge);
    }, true);
    bindExtensionUiEventShield(badge);

    return badge;
  }

  function showMjGridBadgeOn(thumb) {
    if (currentMjThumb === thumb) return;
    hideMjGridBadge();

    const card = getMidjourneyCardRoot(thumb);
    if (!card) return;
    if (card.hasAttribute(MJ_GRID_BADGE_ATTR)) return;

    const pos = getComputedStyle(card).position;
    if (pos === "static") card.style.position = "relative";

    const badge = createMjGridBadge(thumb);
    card.appendChild(badge);
    card.setAttribute(MJ_GRID_BADGE_ATTR, "1");
    if (!positionSaveControlAvoidingPageUi(badge, thumb, card, {
      fallbackWidth: 82,
      fallbackHeight: 32,
    })) {
      badge.remove();
      card.removeAttribute(MJ_GRID_BADGE_ATTR);
      return;
    }

    requestAnimationFrame(() => badge.classList.add("stg-badge--visible"));

    currentMjBadge = badge;
    currentMjThumb = thumb;
  }

  function hideMjGridBadge() {
    if (currentMjBadge && !currentMjBadge.classList.contains("stg-badge--saved") &&
        !currentMjBadge.closest(".stg-popover")) {
      currentMjBadge.remove();
      const card = currentMjThumb ? getMidjourneyCardRoot(currentMjThumb) : null;
      if (card) card.removeAttribute(MJ_GRID_BADGE_ATTR);
    }
    currentMjBadge = null;
    currentMjThumb = null;
  }

  async function handleSaveMidjourneyGrid(thumb, badge) {
    // Inline the extraction so we can log the intermediate state at click time.
    const card = getMidjourneyCardRoot(thumb);
    const job = readMidjourneyJobFromFiber(card);
    const promptText = reconstructMidjourneyPrompt(job);
    const rawImageUrl = getMidjourneyThumbImageUrl(thumb);

    console.log("[Save to Gallery] MJ grid click — extracted at click time:", {
      imageUrl: rawImageUrl,
      jobId: job?.id || null,
      hasJob: !!job,
      hasPromptObj: !!job?.prompt,
      promptKeys: job?.prompt ? Object.keys(job.prompt) : null,
      decodedPromptLength: Array.isArray(job?.prompt?.decodedPrompt) ? job.prompt.decodedPrompt.length : null,
      decodedFirstSample: job?.prompt?.decodedPrompt?.[0] || null,
      reconstructedPromptLen: promptText?.length || 0,
      reconstructedPromptStart: promptText?.slice(0, 200) || null,
      otherPromptFields: {
        full_command: typeof job?.full_command === "string" ? job.full_command.slice(0, 200) : null,
        text_prompt: typeof job?.text_prompt === "string" ? job.text_prompt.slice(0, 200) : null,
        raw_prompt: typeof job?.raw_prompt === "string" ? job.raw_prompt.slice(0, 200) : null,
      },
    });

    if (!rawImageUrl) return;
    const imageUrl = resolveAbsoluteUrl(rawImageUrl);
    const { imageWidth, imageHeight } = getNaturalDimensions(thumb);

    showSavePopover(badge, {
      imageUrl,
      promptText: promptText || "",
      modelName: "Midjourney",
      tagNames: getMidjourneyTagNames(),
      imageWidth,
      imageHeight,
      resolveFileData: async () => {
        const fileData = await captureImageBytesForSave(imageUrl);
        if (!fileData) {
          console.warn("[Save to Gallery] MJ grid: failed to capture image bytes, falling back to URL");
        }
        return fileData || undefined;
      },
    }, { topRight: true });
  }

  // ── Midjourney persistent media buttons ──

  let midjourneyObserver = null;
  let midjourneyScanTimer = null;
  let midjourneyScanDeadline = 0;
  let midjourneyLikedNavControl = null;
  let midjourneyLikedOnlyEnabled = false;
  let midjourneyViewerSaveWidget = null;
  let midjourneyViewerEnsureAt = 0;
  let midjourneyViewerMediaRetries = 0;

  function isMidjourneyTeachPage() {
    return location.pathname.includes("/personalize/") &&
      location.pathname.includes("/teach");
  }

  function isMidjourneyProfilePage() {
    return /(^|\/)(profile|profiles)(\/|$)/i.test(location.pathname);
  }

  function isMidjourneyImaginePage() {
    return location.pathname.includes("/imagine") || location.pathname.includes("/create");
  }

  function isMidjourneyJobPage() {
    return /^\/jobs\//.test(location.pathname);
  }

  function isMidjourneyCreateExperiencePage() {
    return isMidjourneyImaginePage() || isMidjourneyJobPage();
  }

  function isMidjourneyLikedNavEligiblePage() {
    return isMidjourneyPage() && isMidjourneyImaginePage();
  }

  function isLikelyCloseControl(element) {
    if (!element || element.closest?.(EXTENSION_UI_SELECTOR)) return false;
    const label = [
      element.getAttribute?.("aria-label"),
      element.getAttribute?.("title"),
      element.textContent,
    ]
      .filter(Boolean)
      .join(" ")
      .trim()
      .toLowerCase();
    return label === "×" ||
      label === "x" ||
      label.includes("close") ||
      label.includes("dismiss");
  }

  function hasVisibleMidjourneyViewerCloseControl() {
    return Array.from(document.querySelectorAll("button, [role='button']"))
      .some((control) => isLikelyCloseControl(control) && isVisibleElement(control));
  }

  function getMidjourneyViewerMedia() {
    let best = null;
    let bestArea = 0;
    let bestNaturalArea = 0;
    for (const target of document.querySelectorAll(MJ_MEDIA_SELECTOR)) {
      if (target.closest?.(EXTENSION_UI_SELECTOR)) continue;
      if (!isVisibleElement(target)) continue;
      const rect = target.getBoundingClientRect();
      // The viewer media can be portrait (tall + narrow) or landscape (wide +
      // short), so neither edge alone is a reliable signal — a viewport-area
      // share catches both, with the strict edge rule kept as a fallback.
      const areaShare = (rect.width * rect.height) /
        Math.max(1, window.innerWidth * window.innerHeight);
      const isLarge = rect.width >= 200 &&
        rect.height >= 200 &&
        rect.bottom > 80 &&
        rect.top < window.innerHeight - 80 &&
        (areaShare >= 0.1 ||
          (rect.width >= window.innerWidth * 0.34 &&
            rect.height >= window.innerHeight * 0.24));
      if (!isLarge) continue;
      const mediaUrl = getMidjourneyMediaUrl(target);
      if (!/cdn\.midjourney\.com|mj\.run/i.test(mediaUrl)) continue;
      const area = rect.width * rect.height;
      // MJ stacks a low-res preview under the full-res image at the same
      // rendered size — tie-break on natural resolution to save the full-res.
      const naturalArea = (target.naturalWidth || 0) * (target.naturalHeight || 0);
      if (area > bestArea + 1 ||
          (area > bestArea - 1 && naturalArea > bestNaturalArea)) {
        best = target;
        bestArea = Math.max(area, bestArea);
        bestNaturalArea = naturalArea;
      }
    }
    return best;
  }

  function hasLargeVisibleMidjourneyMedia() {
    return Boolean(getMidjourneyViewerMedia());
  }

  function hasVisibleMidjourneyCreateDetailPanel() {
    const bodyText = document.body?.innerText || "";
    if (!bodyText.includes("Creation Actions")) return false;

    return bodyText.includes("Help us improve") ||
      (bodyText.includes("Vary") && bodyText.includes("Remix") && bodyText.includes("Use"));
  }

  function hasNonExtensionDialogOpen() {
    // The notes panel is our own role="dialog" — treating it as the MJ
    // lightbox makes the scan suppress (and wipe) the UI it just injected,
    // which oscillates into flicker on /imagine.
    return Array.from(
      document.querySelectorAll('[aria-modal="true"], [role="dialog"]'),
    ).some((node) => !isExtensionUiNode(node));
  }

  function isMidjourneyFullSizeViewerOpen() {
    if (!isMidjourneyPage() || !isMidjourneyCreateExperiencePage()) return false;
    if (isMidjourneyJobPage()) return true;
    if (hasNonExtensionDialogOpen()) return true;
    if (hasVisibleMidjourneyCreateDetailPanel()) return true;
    if (!hasVisibleMidjourneyViewerCloseControl()) return false;
    return hasLargeVisibleMidjourneyMedia();
  }

  // When the full-size viewer is open (job pages, /imagine lightbox), the grid
  // quick-save widgets are cleared — but the viewer's own media gets a single
  // save widget so generations can be saved from /jobs/<id> directly.
  function suppressMidjourneySaveUiForViewer() {
    // Retired copies must not touch the DOM — the successor owns it now.
    // Returning true stops every caller (scan, hover, position updates).
    if (isRetiredInstance()) {
      retireInstance();
      return true;
    }
    if (!isMidjourneyFullSizeViewerOpen()) {
      removeMidjourneyViewerSaveWidget();
      return false;
    }
    clearInjectedUi({ exceptWidget: midjourneyViewerSaveWidget });
    // Suppress runs from mouseover handlers too — throttle the DOM-wide
    // viewer-media scan so mouse movement doesn't thrash layout.
    const now = Date.now();
    if (now - midjourneyViewerEnsureAt >= 150) {
      midjourneyViewerEnsureAt = now;
      ensureMidjourneyViewerSaveWidget();
    }
    return true;
  }

  function isMidjourneyWidgetInteracting(widget) {
    if (!widget) return false;
    return widget.classList.contains("stg-mj-quick-save--menu-open") ||
      (widget.isConnected && widget.matches(":hover"));
  }

  // ── "Already in gallery" status (viewer widget) ──

  // url → Promise<boolean>. Confirmed lookups (saved or not) stay cached for
  // the page lifetime. A failed lookup is kept for a minute before a later
  // tick may retry it, and no lookup starts while the tab is hidden: a
  // background Midjourney tab keeps rendering, but nobody is looking at it.
  const gallerySavedStatusCache = new Map();
  const GALLERY_STATUS_RETRY_MS = 60 * 1000;

  function whenTabVisible() {
    if (document.visibilityState === "visible") return Promise.resolve();
    return new Promise((resolve) => {
      const onChange = () => {
        if (document.visibilityState !== "visible") return;
        document.removeEventListener("visibilitychange", onChange);
        resolve();
      };
      document.addEventListener("visibilitychange", onChange);
    });
  }

  function checkImageSavedInGallery(imageUrl) {
    const url = String(imageUrl || "").trim();
    if (!url) return Promise.resolve(false);

    const cached = gallerySavedStatusCache.get(url);
    if (cached) return cached;

    const forgetLater = () => {
      setTimeout(() => {
        if (gallerySavedStatusCache.get(url) === pending) gallerySavedStatusCache.delete(url);
      }, GALLERY_STATUS_RETRY_MS);
    };
    const pending = whenTabVisible()
      .then(() => sendRuntimeMessage({ action: "checkAssetStatus", imageUrls: [url] }))
      .then((response) => {
        if (!response?.ok) {
          forgetLater();
          return false;
        }
        const status = Array.isArray(response.statuses)
          ? response.statuses.find((entry) => entry?.url === url)
          : null;
        return Boolean(status?.saved);
      })
      .catch(() => {
        forgetLater();
        return false;
      });
    gallerySavedStatusCache.set(url, pending);
    return pending;
  }

  function markImageSavedInGallery(imageUrl) {
    const url = String(imageUrl || "").trim();
    if (!url) return;
    gallerySavedStatusCache.set(url, Promise.resolve(true));
  }

  function syncGallerySavedVisual(widget) {
    if (widget.dataset.stgInGallery !== "1") return;
    const button = widget.querySelector(".stg-mj-save-main");
    if (!button) return;
    if (
      button.classList.contains("stg-badge--saving") ||
      button.classList.contains("stg-badge--saved") ||
      button.classList.contains("stg-badge--error")
    ) {
      return;
    }
    button.innerHTML = `${CHECK_ICON}<span>In gallery</span>`;
    button.classList.add("stg-badge--saved");
    button.title = "Already in your gallery — click to save again";
  }

  async function applyGallerySavedState(widget, target, imageUrl) {
    const saved = await checkImageSavedInGallery(imageUrl);
    if (!saved) return;
    // The viewer media may have swapped while the lookup was in flight.
    if (!widget.isConnected || widget.__stgTarget !== target) return;
    if (widget.dataset.stgGalleryUrl !== imageUrl) return;
    widget.dataset.stgInGallery = "1";
    syncGallerySavedVisual(widget);
  }

  function refreshViewerGallerySavedState(widget, target) {
    const imageUrl = resolveAbsoluteUrl(getMidjourneyMediaUrl(target));
    if (!imageUrl) return;

    if (widget.dataset.stgGalleryUrl !== imageUrl) {
      // Index navigation swaps the media URL on the same node — clear the
      // stale state and re-check for the image now on screen.
      widget.dataset.stgGalleryUrl = imageUrl;
      delete widget.dataset.stgInGallery;
      const button = widget.querySelector(".stg-mj-save-main");
      if (
        button &&
        button.classList.contains("stg-badge--saved") &&
        !button.classList.contains("stg-badge--saving")
      ) {
        resetMidjourneySaveButton(button);
      }
      void applyGallerySavedState(widget, target, imageUrl);
      return;
    }

    syncGallerySavedVisual(widget);
  }

  function removeMidjourneyViewerSaveWidget() {
    midjourneyViewerMediaRetries = 0;
    const widget = midjourneyViewerSaveWidget;
    if (!widget) return;
    midjourneyViewerSaveWidget = null;
    widget.__stgTarget?.removeAttribute?.(MJ_MEDIA_BADGE_ATTR);
    widget.remove();
  }

  function ensureMidjourneyViewerSaveWidget() {
    if (!configLoaded || !extensionEnabled) return;

    const media = getMidjourneyViewerMedia();
    const widget = midjourneyViewerSaveWidget;

    if (!media) {
      // MJ transitions blink the media (opacity 0 / bare src mid-swap) with
      // no follow-up mutation once the transition settles — removing the
      // widget here would leave the page permanently widget-less. Keep a
      // widget whose target is still attached, drop a truly orphaned one,
      // and retry the scan a few times until the media re-qualifies.
      if (
        widget &&
        !widget.__stgTarget?.isConnected &&
        !isMidjourneyWidgetInteracting(widget)
      ) {
        removeMidjourneyViewerSaveWidget();
      }
      if (midjourneyViewerMediaRetries < 8) {
        midjourneyViewerMediaRetries += 1;
        scheduleMidjourneyMediaScan(400);
      }
      return;
    }
    midjourneyViewerMediaRetries = 0;

    if (widget && widget.__stgTarget !== media) {
      // MJ swaps the viewer media node during index navigation — never yank
      // the widget out from under the cursor or an open menu.
      if (isMidjourneyWidgetInteracting(widget)) return;
      removeMidjourneyViewerSaveWidget();
    }

    if (midjourneyViewerSaveWidget) {
      positionMidjourneyWidget(midjourneyViewerSaveWidget, media);
      refreshViewerGallerySavedState(midjourneyViewerSaveWidget, media);
      syncCopyListButton(midjourneyViewerSaveWidget);
      return;
    }

    const next = createMidjourneyMediaWidget(media);
    next.classList.add("stg-mj-quick-save--viewer");
    midjourneyViewerSaveWidget = next;
    media.setAttribute(MJ_MEDIA_BADGE_ATTR, "1");
    document.body.appendChild(next);
    positionMidjourneyWidget(next, media);
    refreshViewerGallerySavedState(next, media);
  }

  // Midjourney saves carry no source tags (midjourney, personalize, …): the
  // model field records Midjourney. Teach and profile pages still file the
  // piece under Inspirations.
  function getMidjourneyTagNames() {
    return [];
  }

  function midjourneyPagePillar() {
    if (!isMidjourneyPage()) return "";
    return isMidjourneyTeachPage() || isMidjourneyProfilePage() ? "inspirations" : "";
  }

  function getMidjourneyMediaUrl(target) {
    if (midjourneyAdapter?.getMediaUrl) {
      return midjourneyAdapter.getMediaUrl(target);
    }

    if (target?.tagName?.toLowerCase() === "img") {
      return getImageUrl(target);
    }

    if (target?.tagName?.toLowerCase() === "video") {
      return target.poster || target.src || "";
    }

    return getMidjourneyThumbImageUrl(target);
  }

  function targetHasMidjourneyBackgroundImage(target) {
    const inlineBackground = target?.style?.backgroundImage || "";
    const styleAttr = target?.getAttribute?.("style") || "";
    return /(?:cdn\.midjourney\.com|mj\.run)/i.test(
      `${inlineBackground} ${styleAttr}`,
    );
  }

  function isQualifiedMidjourneyMediaTarget(target) {
    if (!target || target.closest?.(".stg-badge, .stg-popover, .stg-mj-copylist")) return false;
    if (target.hasAttribute?.(MJ_MEDIA_BADGE_ATTR)) return false;

    const tagName = target.tagName?.toLowerCase();
    if (tagName !== "img" && tagName !== "video" && !targetHasMidjourneyBackgroundImage(target)) {
      return false;
    }

    if (midjourneyAdapter?.isQualifiedMediaElement) {
      return midjourneyAdapter.isQualifiedMediaElement(target, {
        badgeAttr: MJ_MEDIA_BADGE_ATTR,
      });
    }

    const imageUrl = getMidjourneyMediaUrl(target);
    return Boolean(imageUrl && imageUrl.includes("midjourney"));
  }

  function findMidjourneyPromptNear(target) {
    const lightboxContext = extractMidjourneyContext();
    if (lightboxContext?.promptText) return lightboxContext.promptText;

    const card = getMidjourneyCardRoot(target);
    const job =
      readMidjourneyJobFromFiber(target) ||
      readMidjourneyJobFromFiber(card) ||
      readMidjourneyJobFromFiber(target?.parentElement);
    const promptText = reconstructMidjourneyPrompt(job);
    if (promptText) return promptText;

    if (!isMidjourneyTeachPage()) {
      console.debug("[Save to Gallery] Midjourney prompt unavailable for media target.");
    }
    return "";
  }

  function getMidjourneySaveContext(target) {
    const rawImageUrl = getMidjourneyMediaUrl(target);
    if (!rawImageUrl) return null;

    return {
      imageUrl: resolveAbsoluteUrl(rawImageUrl),
      promptText: findMidjourneyPromptNear(target),
      modelName: "Midjourney",
      tagNames: getMidjourneyTagNames(),
    };
  }

  function getActiveMidjourneyPanelSelection() {
    if (!isMidjourneyPage() || !isMidjourneyJobPage()) {
      return { available: false };
    }

    const target = getMidjourneyViewerMedia();
    const saveContext = target ? getMidjourneySaveContext(target) : null;
    if (!target || !saveContext) {
      return {
        available: false,
        isMidjourneyJob: true,
        error: "The selected Midjourney image is still loading.",
      };
    }

    const originalImageUrl = midjourneyAdapter?.getOriginalImageUrl?.(
      saveContext.imageUrl,
      location.href,
    );
    if (!originalImageUrl) {
      return {
        available: false,
        isMidjourneyJob: true,
        error: "Could not resolve this job to its original image.",
      };
    }

    const selectedJob = midjourneyAdapter?.getJobPageSelection?.(location.href);
    return {
      available: true,
      isMidjourneyJob: true,
      previewUrl: saveContext.imageUrl,
      originalImageUrl,
      selectedIndex: selectedJob ? selectedJob.index + 1 : undefined,
    };
  }

  function mergeTagNames(...groups) {
    const seen = new Set();
    const tags = [];
    for (const group of groups) {
      for (const value of Array.isArray(group) ? group : []) {
        const tag = String(value || "").trim();
        const key = tag.toLowerCase();
        if (!tag || seen.has(key)) continue;
        seen.add(key);
        tags.push(tag);
      }
    }
    return tags;
  }

  function gallerySavedToast(message, queuedLabel, response) {
    const place = message?.savedLabel || queuedLabel;
    if (!message?.comment) return `Added to ${place}`;
    return response?.commentSaved
      ? `Added to ${place} with the comment`
      : `Added to ${place}. Comment failed.`;
  }

  let galleryComment = null;
  let galleryCommentTarget = null;

  function closeGalleryComment() {
    if (galleryComment) galleryComment.hidden = true;
    galleryCommentTarget = null;
  }

  function ensureGalleryComment() {
    if (galleryComment) return galleryComment;
    const card = document.createElement("form");
    card.className = "stg-comment";
    card.hidden = true;
    card.innerHTML =
      '<p class="stg-comment__label">Add to Dear Annete</p>' +
      '<textarea class="stg-comment__input" rows="3" placeholder="Comment" maxlength="4000"></textarea>' +
      '<p class="stg-comment__hint">Enter adds it. Esc cancels.</p>';
    const input = card.querySelector("textarea");
    card.addEventListener("submit", (event) => {
      event.preventDefault();
      submitGalleryComment();
    });
    input.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Escape") {
        event.preventDefault();
        closeGalleryComment();
        return;
      }
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        submitGalleryComment();
      }
    });
    card.addEventListener("keydown", (event) => event.stopPropagation());
    document.body.appendChild(card);
    galleryComment = card;
    return card;
  }

  function openGalleryComment(message) {
    const card = ensureGalleryComment();
    galleryCommentTarget = {
      folderId: message?.folderId,
      folderIds: message?.folderIds,
      tagNames: message?.tagNames,
      savedLabel: message?.savedLabel || "Dear Annete",
    };
    const input = card.querySelector("textarea");
    input.value = "";
    card.hidden = false;
    document.body.appendChild(card);
    input.focus();
  }

  function submitGalleryComment() {
    const card = galleryComment;
    const target = galleryCommentTarget;
    if (!card || !target) return;
    const comment = card.querySelector("textarea").value.trim();
    if (!comment) return;
    closeGalleryComment();
    const queuedSelection = getActiveMidjourneyPanelSelection();
    const queuedLabel = queuedSelection.selectedIndex
      ? `Image ${queuedSelection.selectedIndex}`
      : "Image";
    showContextToast("saving", "Adding with the comment…");
    saveActiveMidjourneyPanelSelection({
      ...target,
      comment,
      triggeredByShortcut: true,
    }).then((response) => {
      showContextToast(
        response?.ok ? "saved" : "error",
        response?.ok
          ? gallerySavedToast({ ...target, comment }, queuedLabel, response)
          : `Failed: ${response?.error || "Save failed."}`.slice(0, 90),
      );
    }).catch((err) => {
      showContextToast("error", `Failed: ${err?.message || "Save failed."}`.slice(0, 90));
    });
  }

  async function saveActiveMidjourneyPanelSelection(message) {
    const selection = getActiveMidjourneyPanelSelection();
    if (!selection.available) {
      return {
        ok: false,
        error: selection.error || "No selected Midjourney image is available.",
      };
    }

    const target = getMidjourneyViewerMedia();
    const saveContext = target ? getMidjourneySaveContext(target) : null;
    if (!target || !saveContext) {
      return { ok: false, error: "The selected Midjourney image changed. Try Add again." };
    }

    const folderIds = normalizeFolderIdList(message.folderIds);
    const response = await sendRuntimeMessage(await withMidjourneyMetadata({
      action: "saveOriginalMidjourneyAsset",
      imageUrl: selection.originalImageUrl,
      sourceUrl: location.href,
      pageTitle: document.title,
      promptText: saveContext.promptText || undefined,
      modelName: saveContext.modelName,
      folderId: folderIds[0] || undefined,
      folderIds,
      tagNames: mergeTagNames(saveContext.tagNames, message.tagNames),
      comment: typeof message.comment === "string" ? message.comment : undefined,
    }));

    if (!response?.ok) {
      return { ok: false, error: response?.error || "Gallery save failed." };
    }

    markImageSavedInGallery(selection.originalImageUrl);
    markImageSavedInGallery(saveContext.imageUrl);
    return {
      ok: true,
      result: response.result,
      contentType: response.contentType,
      originalImageUrl: selection.originalImageUrl,
    };
  }

  // ── Krea adapter glue ──

  function isQualifiedKreaMediaTarget(target) {
    if (!target || target.closest?.(EXTENSION_UI_SELECTOR)) return false;
    if (!kreaAdapter?.isQualifiedMediaElement) return false;
    return kreaAdapter.isQualifiedMediaElement(target, {
      badgeAttr: MJ_MEDIA_BADGE_ATTR,
    });
  }

  function getKreaSaveContext(target) {
    const rawImageUrl = kreaAdapter?.getMediaUrl ? kreaAdapter.getMediaUrl(target) : "";
    if (!rawImageUrl) return null;

    return {
      imageUrl: resolveAbsoluteUrl(rawImageUrl),
      promptText: kreaAdapter?.extractPrompt
        ? kreaAdapter.extractPrompt(target, document)
        : "",
      modelName: "Krea",
      tagNames: kreaAdapter?.getTagNames
        ? kreaAdapter.getTagNames(location.pathname)
        : ["krea"],
      ...getNaturalDimensions(target),
    };
  }

  // ── Higgsfield adapter glue ──

  function isQualifiedHiggsfieldMediaTarget(target) {
    if (!target || target.closest?.(EXTENSION_UI_SELECTOR)) return false;
    if (!higgsfieldAdapter?.isQualifiedMediaElement) return false;
    return higgsfieldAdapter.isQualifiedMediaElement(target, {
      badgeAttr: MJ_MEDIA_BADGE_ATTR,
    });
  }

  function getHiggsfieldSaveContext(target) {
    if (!higgsfieldAdapter?.getSaveContext) return null;
    const context = higgsfieldAdapter.getSaveContext(target, document);
    if (!context?.imageUrl) return null;
    return {
      ...context,
      imageUrl: resolveAbsoluteUrl(context.imageUrl),
      inputImages: Array.isArray(context.inputImages)
        ? context.inputImages.map((input) => ({
            ...input,
            url: resolveAbsoluteUrl(input.url),
          }))
        : [],
    };
  }

  // ── Pinterest adapter glue ──

  function isQualifiedPinterestMediaTarget(target) {
    if (!target || target.closest?.(EXTENSION_UI_SELECTOR)) return false;
    if (!pinterestAdapter?.isQualifiedMediaElement) return false;
    return pinterestAdapter.isQualifiedMediaElement(target, {
      badgeAttr: MJ_MEDIA_BADGE_ATTR,
    });
  }

  function getPinterestSaveContext(target) {
    const rawImageUrl = pinterestAdapter?.getMediaUrl
      ? pinterestAdapter.getMediaUrl(target)
      : "";
    if (!rawImageUrl) return null;

    return {
      imageUrl: resolveAbsoluteUrl(rawImageUrl),
      promptText: pinterestAdapter?.extractDescription
        ? pinterestAdapter.extractDescription(target, document)
        : "",
      // Pins are references, not generations — no model name.
      modelName: undefined,
      tagNames: pinterestAdapter?.getTagNames
        ? pinterestAdapter.getTagNames()
        : ["pinterest"],
      sourceUrl: pinterestAdapter?.getPinUrl
        ? pinterestAdapter.getPinUrl(target) || undefined
        : undefined,
      ...getNaturalDimensions(target),
    };
  }

  // ── ShotDeck adapter glue ──

  function isQualifiedShotdeckMediaTarget(target) {
    if (!target || target.closest?.(EXTENSION_UI_SELECTOR)) return false;
    if (!shotdeckAdapter?.isQualifiedMediaElement) return false;
    return shotdeckAdapter.isQualifiedMediaElement(target, {
      badgeAttr: MJ_MEDIA_BADGE_ATTR,
    });
  }

  function getShotdeckSaveContext(target) {
    const rawImageUrl = shotdeckAdapter?.getMediaUrl
      ? shotdeckAdapter.getMediaUrl(target)
      : "";
    if (!rawImageUrl) return null;

    return {
      imageUrl: resolveAbsoluteUrl(rawImageUrl),
      promptText: shotdeckAdapter?.extractDescription
        ? shotdeckAdapter.extractDescription(target, document)
        : "",
      // Film stills are references, not generations — no model name.
      modelName: undefined,
      tagNames: shotdeckAdapter?.getTagNames
        ? shotdeckAdapter.getTagNames()
        : ["shotdeck"],
      ...getNaturalDimensions(target),
    };
  }

  function isQualifiedSiteMediaTarget(target) {
    if (isMidjourneyPage()) return isQualifiedMidjourneyMediaTarget(target);
    if (isHiggsfieldPage()) return isQualifiedHiggsfieldMediaTarget(target);
    if (isPinterestPage()) return isQualifiedPinterestMediaTarget(target);
    if (isShotdeckPage()) return isQualifiedShotdeckMediaTarget(target);
    return isQualifiedKreaMediaTarget(target);
  }

  function getSiteSaveContext(target) {
    if (isMidjourneyPage()) return getMidjourneySaveContext(target);
    if (isHiggsfieldPage()) return getHiggsfieldSaveContext(target);
    if (isPinterestPage()) return getPinterestSaveContext(target);
    if (isShotdeckPage()) return getShotdeckSaveContext(target);
    return getKreaSaveContext(target);
  }

  function getMidjourneyWidgetHost(target) {
    if (!target) return null;

    if (isPinterestPage() && pinterestAdapter?.getWidgetHost) {
      const pinterestHost = pinterestAdapter.getWidgetHost(target);
      if (pinterestHost) return pinterestHost;
    }

    const tagName = target.tagName?.toLowerCase();
    if (tagName === "a" && target.parentElement) {
      return target.parentElement;
    }

    const linkParent = target.closest?.('a[href*="/jobs/"]');
    if (linkParent?.parentElement) {
      return linkParent.parentElement;
    }

    if ((tagName === "img" || tagName === "video") && target.parentElement) {
      return target.parentElement;
    }

    return target;
  }

  function getMidjourneyGenerationCard(target) {
    if (!target || target.closest?.(EXTENSION_UI_SELECTOR)) return null;

    const link = target.matches?.(MJ_GRID_THUMB_SELECTOR)
      ? target
      : target.closest?.(MJ_GRID_THUMB_SELECTOR);
    if (link?.parentElement) return link.parentElement;

    const host = getMidjourneyWidgetHost(target);
    if (!host || host.closest?.(EXTENSION_UI_SELECTOR)) return null;
    return host;
  }

  function getMidjourneyGenerationRowRoot(target, card) {
    if (!target || !card) return card;

    let virtualRow = card.parentElement;
    for (let depth = 0; depth < 8 && virtualRow && virtualRow !== document.body; depth++, virtualRow = virtualRow.parentElement) {
      const styleTop = virtualRow.style?.top || "";
      const styleHeight = virtualRow.style?.height || "";
      const className = String(virtualRow.className || "");
      if (
        className.includes("absolute") &&
        className.includes("grid") &&
        /\d+px/.test(styleTop) &&
        /\d+px/.test(styleHeight)
      ) {
        return virtualRow;
      }
    }

    const cardRect = typeof card.getBoundingClientRect === "function"
      ? card.getBoundingClientRect()
      : null;
    const minRowWidth = Math.max(320, (cardRect?.width || 0) * 1.25);
    const maxReasonableHeight = Math.max(360, (cardRect?.height || 0) * 2.8);

    let node = card.parentElement;
    for (let depth = 0; depth < 8 && node && node !== document.body; depth++, node = node.parentElement) {
      if (node.closest?.(EXTENSION_UI_SELECTOR)) break;
      if (!node.contains(card)) continue;

      const text = (node.innerText || node.textContent || "").trim();
      if (!text) continue;

      const hasMidjourneyHistoryText =
        /\b(variation|upscale|rerun|remix|vary|chaos|stylize|profile|preview|draft)\b/i.test(text) ||
        /\bar\s*\d+\s*:\s*\d+/i.test(text);
      if (!hasMidjourneyHistoryText) continue;

      const rect = typeof node.getBoundingClientRect === "function"
        ? node.getBoundingClientRect()
        : null;
      if (!rect || rect.width < minRowWidth) continue;
      if (rect.height > maxReasonableHeight && rect.height > window.innerHeight * 0.65) continue;

      return node;
    }

    return card;
  }

  function getMidjourneyGenerationItems() {
    const seenCards = new Set();
    const items = [];
    for (const target of document.querySelectorAll(MJ_MEDIA_SELECTOR)) {
      const card = getMidjourneyGenerationCard(target);
      if (!card || card.closest?.(EXTENSION_UI_SELECTOR) || seenCards.has(card)) continue;
      seenCards.add(card);
      items.push({
        card,
        row: getMidjourneyGenerationRowRoot(target, card),
      });
    }
    return items;
  }

  function isMidjourneyGenerationLiked(card) {
    if (midjourneyAdapter?.isLikedGenerationElement) {
      return midjourneyAdapter.isLikedGenerationElement(card);
    }

    return Array.from(card.querySelectorAll('button, [role="button"], [title], [aria-label]'))
      .some((control) => {
        const label = [
          control.getAttribute?.("title"),
          control.getAttribute?.("aria-label"),
          control.textContent,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return /\bunlike(?:\s+image)?\b/.test(label);
      });
  }

  function clearMidjourneyLikedNavigation() {
    clearMidjourneyLikedHiddenCards();
    if (midjourneyLikedNavControl) {
      midjourneyLikedNavControl.remove();
      midjourneyLikedNavControl = null;
    }
  }

  function updateMidjourneyLikedNavControl(totalCount, likedCount, statusText) {
    if (!midjourneyLikedNavControl) return;
    const status = midjourneyLikedNavControl.querySelector(".stg-mj-liked-nav__count");
    if (status) status.textContent = statusText || `${likedCount}/${totalCount} visible`;
    midjourneyLikedNavControl.classList.toggle("stg-mj-liked-nav--active", midjourneyLikedOnlyEnabled);
    midjourneyLikedNavControl.setAttribute("aria-pressed", midjourneyLikedOnlyEnabled ? "true" : "false");
    midjourneyLikedNavControl.title = midjourneyLikedOnlyEnabled
      ? "Show all visible Midjourney generations"
      : "Hide unliked visible Midjourney generations";
  }

  function clearMidjourneyLikedHiddenCards() {
    for (const node of document.querySelectorAll(`[${MJ_LIKED_FILTER_HIDDEN_ATTR}]`)) {
      node.removeAttribute(MJ_LIKED_FILTER_HIDDEN_ATTR);
    }
  }

  function applyMidjourneyLikedOnlyFilter(items) {
    if (!midjourneyLikedOnlyEnabled) {
      clearMidjourneyLikedHiddenCards();
      return;
    }

    const visibleItems = items || getMidjourneyGenerationItems();
    for (const { card } of visibleItems) {
      if (isMidjourneyGenerationLiked(card)) {
        card.removeAttribute(MJ_LIKED_FILTER_HIDDEN_ATTR);
      } else {
        card.setAttribute(MJ_LIKED_FILTER_HIDDEN_ATTR, "1");
      }
    }
  }

  function ensureMidjourneyLikedNavControl() {
    if (!isMidjourneyLikedNavEligiblePage() || !extensionEnabled) {
      clearMidjourneyLikedNavigation();
      return null;
    }
    if (midjourneyLikedNavControl && document.contains(midjourneyLikedNavControl)) {
      return midjourneyLikedNavControl;
    }

    const control = document.createElement("button");
    control.className = "stg-mj-liked-nav";
    control.type = "button";
    control.setAttribute("aria-label", "Show only liked Midjourney generations");
    control.setAttribute("aria-pressed", "false");
    control.innerHTML = `
      <span class="stg-mj-liked-nav__icon">&hearts;</span>
      <span class="stg-mj-liked-nav__label">Liked only</span>
      <span class="stg-mj-liked-nav__count">0 visible</span>
    `;
    control.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      midjourneyLikedOnlyEnabled = !midjourneyLikedOnlyEnabled;
      updateMidjourneyLikedNavigation();
    }, true);
    bindExtensionUiEventShield(control);
    document.body.appendChild(control);
    midjourneyLikedNavControl = control;
    return control;
  }

  function updateMidjourneyLikedNavigation(statusText) {
    if (!isMidjourneyLikedNavEligiblePage() || !extensionEnabled) {
      clearMidjourneyLikedNavigation();
      return;
    }

    ensureMidjourneyLikedNavControl();
    const items = getMidjourneyGenerationItems();
    const likedCount = items.filter(({ card }) => isMidjourneyGenerationLiked(card)).length;
    applyMidjourneyLikedOnlyFilter(items);
    updateMidjourneyLikedNavControl(items.length, likedCount, statusText);
  }

  // ── Midjourney notes / scroll bookmarks ──
  //
  // Drop a labeled note anywhere in the create feed. Each note renders as a
  // flag on the right edge that tracks its position as you scroll (so you see
  // it while scrolling past), and lists in a floating panel that jumps you back
  // to that spot. Notes persist per-host in chrome.storage.local.

  const MJ_NOTES_STORAGE_PREFIX = "mjNotes:";
  let midjourneyNotes = [];
  let midjourneyNotesLoaded = false;
  let midjourneyNotesLoading = false;
  let midjourneyNotesPanel = null;
  let midjourneyNotesLayer = null;
  let midjourneyNotesOpen = false; // revealed by hover
  let midjourneyNotesPinned = false; // kept open by click
  let midjourneyNotesHoverTimer = null;
  let midjourneyNotesScrollBound = false;
  let midjourneyNotesRafPending = false;

  function isMidjourneyNotesEligiblePage() {
    return (
      isMidjourneyPage() &&
      isMidjourneyImaginePage() &&
      !isMidjourneyFullSizeViewerOpen()
    );
  }

  function getMidjourneyNotesStorageKey() {
    return `${MJ_NOTES_STORAGE_PREFIX}${location.hostname}`;
  }

  function makeMidjourneyNoteId() {
    return `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  }

  function normalizeStoredNotes(value) {
    if (!Array.isArray(value)) return [];
    return value
      .map((raw) => {
        if (!raw || typeof raw !== "object") return null;
        const text = String(raw.text || "").trim();
        if (!text) return null;
        return {
          id: String(raw.id || makeMidjourneyNoteId()),
          text: text.slice(0, 400),
          scrollTop: Number.isFinite(raw.scrollTop) ? raw.scrollTop : 0,
          anchorHref: typeof raw.anchorHref === "string" ? raw.anchorHref : "",
          createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : 0,
        };
      })
      .filter(Boolean);
  }

  function loadMidjourneyNotes() {
    if (midjourneyNotesLoaded || midjourneyNotesLoading) return;
    midjourneyNotesLoading = true;
    const key = getMidjourneyNotesStorageKey();
    void getStorageLocal([key])
      .then((cfg) => {
        midjourneyNotes = normalizeStoredNotes(cfg[key]);
        midjourneyNotesLoaded = true;
        midjourneyNotesLoading = false;
        if (isMidjourneyNotesEligiblePage() && extensionEnabled) {
          updateMidjourneyNotes();
        }
      })
      .catch((err) => {
        console.warn("[Save to Gallery] Could not load Midjourney notes:", err);
        midjourneyNotesLoaded = true;
        midjourneyNotesLoading = false;
      });
  }

  function persistMidjourneyNotes() {
    setStorageLocal({ [getMidjourneyNotesStorageKey()]: midjourneyNotes });
  }

  let midjourneyScrollContainerCache = null;

  // Prefer the nearest scrollable ancestor of the feed's media; fall back to
  // the document scroller. MJ's create feed scrolls an inner container, but
  // some layouts scroll the window — handle both uniformly. Cached because the
  // rAF scroll handler calls this every frame.
  function getMidjourneyScrollContainer() {
    if (
      midjourneyScrollContainerCache &&
      (isWindowScroller(midjourneyScrollContainerCache) ||
        document.contains(midjourneyScrollContainerCache))
    ) {
      return midjourneyScrollContainerCache;
    }

    const sample =
      document.querySelector(MJ_GRID_THUMB_SELECTOR) ||
      document.querySelector('img[src*="cdn.midjourney.com"]');
    let node = sample;
    for (let depth = 0; depth < 12 && node; depth++, node = node.parentElement) {
      if (node === document.body || node === document.documentElement) break;
      const canScroll = node.scrollHeight - node.clientHeight > 40;
      if (!canScroll) continue;
      const overflowY = getComputedStyle(node).overflowY;
      if (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") {
        midjourneyScrollContainerCache = node;
        return node;
      }
    }
    midjourneyScrollContainerCache = document.scrollingElement || document.documentElement;
    return midjourneyScrollContainerCache;
  }

  function isWindowScroller(container) {
    return (
      !container ||
      container === document.scrollingElement ||
      container === document.documentElement ||
      container === document.body
    );
  }

  function getMidjourneyScrollMetrics(container) {
    if (isWindowScroller(container)) {
      return {
        scrollTop: window.scrollY || document.documentElement.scrollTop || 0,
        top: 0,
        bottom: window.innerHeight,
        right: window.innerWidth,
      };
    }
    const rect = container.getBoundingClientRect();
    return {
      scrollTop: container.scrollTop || 0,
      top: rect.top,
      bottom: rect.bottom,
      right: rect.right,
    };
  }

  function findMidjourneyAnchorHrefNearCenter() {
    const centerY = window.innerHeight / 2;
    let best = "";
    let bestDist = Infinity;
    for (const link of document.querySelectorAll(MJ_GRID_THUMB_SELECTOR)) {
      const rect = link.getBoundingClientRect();
      if (rect.width < 40 || rect.height < 40) continue;
      if (rect.bottom < 0 || rect.top > window.innerHeight) continue;
      const mid = (rect.top + rect.bottom) / 2;
      const dist = Math.abs(mid - centerY);
      if (dist < bestDist) {
        bestDist = dist;
        const href = link.getAttribute("href") || "";
        const match = href.match(/\/jobs\/[A-Za-z0-9_-]+/);
        best = match ? match[0] : "";
      }
    }
    return best;
  }

  // Resolve a note's live content offset. If its anchored generation is
  // currently in the DOM, use that element's real position (survives feed
  // drift as new generations prepend); otherwise fall back to the raw offset.
  function resolveMidjourneyNoteOffset(note, metrics) {
    if (note.anchorHref) {
      const el = document.querySelector(
        `${MJ_GRID_THUMB_SELECTOR}[href*="${note.anchorHref}"]`,
      );
      if (el) {
        const rect = el.getBoundingClientRect();
        if (rect.height > 0) {
          return metrics.scrollTop + (rect.top - metrics.top);
        }
      }
    }
    return note.scrollTop;
  }

  function scrollMidjourneyContainerTo(container, top) {
    const target = Math.max(0, top);
    if (isWindowScroller(container)) {
      window.scrollTo({ top: target, behavior: "smooth" });
    } else if (typeof container.scrollTo === "function") {
      container.scrollTo({ top: target, behavior: "smooth" });
    } else {
      container.scrollTop = target;
    }
  }

  function jumpToMidjourneyNote(note) {
    try {
      // Primary path: scroll the note's anchored generation into view. The
      // browser resolves whatever ancestor actually scrolls, so this is robust
      // to MJ's changing scroll-container structure and to feed drift (new
      // generations prepending). Manual scrollTop math was the failure mode —
      // it targeted a detected container that isn't always the real scroller.
      if (note.anchorHref) {
        const el = document.querySelector(
          `${MJ_GRID_THUMB_SELECTOR}[href*="${note.anchorHref}"]`,
        );
        if (el && el.getBoundingClientRect().height > 0) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          return;
        }
      }
      // Fallback: the anchored generation is no longer in the DOM (virtualized
      // away). Best-effort scroll of the detected container to the raw offset.
      const container = getMidjourneyScrollContainer();
      const metrics = getMidjourneyScrollMetrics(container);
      const offset = resolveMidjourneyNoteOffset(note, metrics);
      scrollMidjourneyContainerTo(container, offset - 16);
    } catch (err) {
      console.warn("[Save to Gallery] Jump to note failed:", err);
    }
  }

  function addMidjourneyNote(text) {
    const clean = String(text || "").trim().slice(0, 400);
    if (!clean) return;
    const container = getMidjourneyScrollContainer();
    const metrics = getMidjourneyScrollMetrics(container);
    midjourneyNotes.push({
      id: makeMidjourneyNoteId(),
      text: clean,
      scrollTop: metrics.scrollTop,
      anchorHref: findMidjourneyAnchorHrefNearCenter(),
      createdAt: Date.now(),
    });
    persistMidjourneyNotes();
    updateMidjourneyNotes();
  }

  function removeMidjourneyNote(id) {
    const before = midjourneyNotes.length;
    midjourneyNotes = midjourneyNotes.filter((note) => note.id !== id);
    if (midjourneyNotes.length !== before) {
      persistMidjourneyNotes();
      updateMidjourneyNotes();
    }
  }

  function clearMidjourneyNotesUi() {
    if (midjourneyNotesPanel) {
      midjourneyNotesPanel.remove();
      midjourneyNotesPanel = null;
    }
    if (midjourneyNotesLayer) {
      midjourneyNotesLayer.remove();
      midjourneyNotesLayer = null;
    }
  }

  function cancelMidjourneyNotesHoverClose() {
    if (midjourneyNotesHoverTimer !== null) {
      clearTimeout(midjourneyNotesHoverTimer);
      midjourneyNotesHoverTimer = null;
    }
  }

  function openMidjourneyNotesHover() {
    cancelMidjourneyNotesHoverClose();
    if (midjourneyNotesOpen) return;
    midjourneyNotesOpen = true;
    applyMidjourneyNotesOpenState();
  }

  function scheduleMidjourneyNotesHoverClose() {
    cancelMidjourneyNotesHoverClose();
    midjourneyNotesHoverTimer = setTimeout(() => {
      midjourneyNotesHoverTimer = null;
      // Never hover-close while pinned or while the composer is focused.
      if (midjourneyNotesPinned) return;
      const active = midjourneyNotesPanel?.contains(document.activeElement);
      if (active) return;
      midjourneyNotesOpen = false;
      applyMidjourneyNotesOpenState();
    }, 320);
  }

  function buildMidjourneyNotesPanel() {
    const root = document.createElement("div");
    root.className = "stg-mj-notes";
    root.innerHTML = `
      <div class="stg-mj-notes__hotzone" aria-hidden="true"></div>
      <button type="button" class="stg-mj-notes__handle" aria-expanded="false"
        aria-label="Feed notes" title="Feed notes — hover to open, click to pin">
        <span class="stg-mj-notes__handle-icon">✎</span>
        <span class="stg-mj-notes__count">0</span>
      </button>
      <div class="stg-mj-notes__panel" role="dialog" aria-label="Feed notes">
        <div class="stg-mj-notes__head">
          <span class="stg-mj-notes__head-title">Notes</span>
          <span class="stg-mj-notes__count">0</span>
        </div>
        <div class="stg-mj-notes__list"></div>
        <div class="stg-mj-notes__compose">
          <textarea class="stg-mj-notes__input" rows="2" maxlength="400"
            placeholder="Note this spot…"></textarea>
          <div class="stg-mj-notes__compose-actions">
            <button type="button" class="stg-mj-notes__save">Add note here</button>
          </div>
        </div>
      </div>
    `;

    const hotzone = root.querySelector(".stg-mj-notes__hotzone");
    const handle = root.querySelector(".stg-mj-notes__handle");
    const panel = root.querySelector(".stg-mj-notes__panel");
    const input = root.querySelector(".stg-mj-notes__input");
    const saveBtn = root.querySelector(".stg-mj-notes__save");
    const list = root.querySelector(".stg-mj-notes__list");

    // Reveal on right-edge hover; keep open while the pointer is over the
    // handle or panel; a grace timer bridges the gap between them.
    hotzone.addEventListener("pointerenter", openMidjourneyNotesHover);
    handle.addEventListener("pointerenter", openMidjourneyNotesHover);
    panel.addEventListener("pointerenter", cancelMidjourneyNotesHoverClose);
    for (const el of [hotzone, handle, panel]) {
      el.addEventListener("pointerleave", scheduleMidjourneyNotesHoverClose);
    }

    // Click the handle to PIN the panel open (so you can add/manage notes
    // without holding the hover); click again to unpin.
    handle.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      midjourneyNotesPinned = !midjourneyNotesPinned;
      midjourneyNotesOpen = midjourneyNotesPinned || midjourneyNotesOpen;
      applyMidjourneyNotesOpenState();
      if (midjourneyNotesPinned) setTimeout(() => input?.focus(), 0);
    }, true);

    const commit = () => {
      const value = input.value;
      addMidjourneyNote(value);
      input.value = "";
      setTimeout(() => input?.focus(), 0);
    };

    saveBtn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      commit();
    }, true);

    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        commit();
      } else if (event.key === "Escape") {
        input.value = "";
        input.blur();
      }
    });

    list.addEventListener("click", (event) => {
      const row = event.target.closest?.("[data-note-id]");
      if (!row) return;
      event.preventDefault();
      event.stopPropagation();
      const id = row.dataset.noteId;
      if (event.target.closest(".stg-mj-notes__delete")) {
        removeMidjourneyNote(id);
        return;
      }
      const note = midjourneyNotes.find((n) => n.id === id);
      if (note) jumpToMidjourneyNote(note);
    }, true);

    bindExtensionUiEventShield(root);
    return root;
  }

  function applyMidjourneyNotesOpenState() {
    if (!midjourneyNotesPanel) return;
    const handle = midjourneyNotesPanel.querySelector(".stg-mj-notes__handle");
    const open = midjourneyNotesOpen || midjourneyNotesPinned;
    if (handle) handle.setAttribute("aria-expanded", open ? "true" : "false");
    midjourneyNotesPanel.classList.toggle("stg-mj-notes--open", open);
    midjourneyNotesPanel.classList.toggle("stg-mj-notes--pinned", midjourneyNotesPinned);
    // Hide the scroll-position markers while the panel is open (the list
    // covers the same right edge).
    if (midjourneyNotesLayer) {
      midjourneyNotesLayer.classList.toggle("stg-mj-notes-layer--dimmed", open);
    }
  }

  function ensureMidjourneyNotesUi() {
    if (!midjourneyNotesLayer || !document.contains(midjourneyNotesLayer)) {
      const layer = document.createElement("div");
      layer.className = "stg-mj-notes-layer";
      document.body.appendChild(layer);
      midjourneyNotesLayer = layer;
    }
    if (!midjourneyNotesPanel || !document.contains(midjourneyNotesPanel)) {
      midjourneyNotesPanel = buildMidjourneyNotesPanel();
      document.body.appendChild(midjourneyNotesPanel);
      applyMidjourneyNotesOpenState();
    }
  }

  function escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderMidjourneyNotesList() {
    if (!midjourneyNotesPanel) return;
    for (const count of midjourneyNotesPanel.querySelectorAll(".stg-mj-notes__count")) {
      count.textContent = String(midjourneyNotes.length);
      count.classList.toggle("stg-mj-notes__count--empty", midjourneyNotes.length === 0);
    }
    const list = midjourneyNotesPanel.querySelector(".stg-mj-notes__list");
    if (!list) return;

    if (midjourneyNotes.length === 0) {
      list.innerHTML = `<div class="stg-mj-notes__empty">No notes yet. Scroll to a spot and add one.</div>`;
      return;
    }

    list.innerHTML = midjourneyNotes
      .map(
        (note) => `
        <div class="stg-mj-notes__row" data-note-id="${escapeHtml(note.id)}" role="button" tabindex="0" title="Jump to this note">
          <span class="stg-mj-notes__row-text">${escapeHtml(note.text)}</span>
          <button type="button" class="stg-mj-notes__delete" aria-label="Delete note">×</button>
        </div>
      `,
      )
      .join("");
  }

  function renderMidjourneyNoteMarkers() {
    if (!midjourneyNotesLayer) return;
    midjourneyNotesLayer.innerHTML = midjourneyNotes
      .map(
        (note) => `
        <button type="button" class="stg-mj-note-marker" data-note-id="${escapeHtml(note.id)}" title="${escapeHtml(note.text)}">
          <span class="stg-mj-note-marker__dot"></span>
          <span class="stg-mj-note-marker__text">${escapeHtml(note.text)}</span>
        </button>
      `,
      )
      .join("");

    for (const marker of midjourneyNotesLayer.querySelectorAll(".stg-mj-note-marker")) {
      marker.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const note = midjourneyNotes.find((n) => n.id === marker.dataset.noteId);
        if (note) jumpToMidjourneyNote(note);
      }, true);
      bindExtensionUiEventShield(marker);
    }

    positionMidjourneyNoteMarkers();
  }

  function positionMidjourneyNoteMarkers() {
    if (!midjourneyNotesLayer) return;
    const container = getMidjourneyScrollContainer();
    const metrics = getMidjourneyScrollMetrics(container);
    const topBound = metrics.top + 8;
    const bottomBound = metrics.bottom - 8;

    for (const marker of midjourneyNotesLayer.querySelectorAll(".stg-mj-note-marker")) {
      const note = midjourneyNotes.find((n) => n.id === marker.dataset.noteId);
      if (!note) {
        marker.style.display = "none";
        continue;
      }
      const offset = resolveMidjourneyNoteOffset(note, metrics);
      const y = metrics.top + (offset - metrics.scrollTop);
      if (y < topBound || y > bottomBound) {
        marker.style.display = "none";
        continue;
      }
      marker.style.display = "flex";
      marker.style.top = `${Math.round(y)}px`;
    }
  }

  function scheduleMidjourneyNoteMarkerReposition() {
    if (midjourneyNotesRafPending) return;
    midjourneyNotesRafPending = true;
    requestAnimationFrame(() => {
      midjourneyNotesRafPending = false;
      if (midjourneyNotesLayer) positionMidjourneyNoteMarkers();
    });
  }

  function bindMidjourneyNotesScrollListeners() {
    if (midjourneyNotesScrollBound) return;
    midjourneyNotesScrollBound = true;
    // Capture=true catches scroll from any inner container, not just window.
    window.addEventListener("scroll", scheduleMidjourneyNoteMarkerReposition, true);
    window.addEventListener("resize", scheduleMidjourneyNoteMarkerReposition, { passive: true });
  }

  // Full render — rebuilds the notes list + marker DOM. Only call on an actual
  // notes DATA change (add / remove / initial load), never from the media scan.
  function updateMidjourneyNotes() {
    if (!isMidjourneyNotesEligiblePage() || !extensionEnabled) {
      clearMidjourneyNotesUi();
      return;
    }
    if (!midjourneyNotesLoaded) {
      loadMidjourneyNotes();
      return;
    }
    ensureMidjourneyNotesUi();
    bindMidjourneyNotesScrollListeners();
    renderMidjourneyNotesList();
    renderMidjourneyNoteMarkers();
  }

  // Cheap, idempotent path for the high-frequency media scan. The scan fires on
  // every MJ feed mutation (~12x/s), so it must NOT rebuild the notes DOM —
  // doing so recreated the markers and list on every tick and made them
  // flicker. Instead: make sure the UI is mounted, and only (re)render note DOM
  // when it was actually just (re)created; otherwise just reposition the markers
  // (style-only, no DOM churn).
  function syncMidjourneyNotesPresence() {
    if (!isMidjourneyNotesEligiblePage() || !extensionEnabled) {
      clearMidjourneyNotesUi();
      return;
    }
    if (!midjourneyNotesLoaded) {
      loadMidjourneyNotes();
      return;
    }
    const panelExisted =
      Boolean(midjourneyNotesPanel) && document.contains(midjourneyNotesPanel);
    const layerExisted =
      Boolean(midjourneyNotesLayer) && document.contains(midjourneyNotesLayer);
    ensureMidjourneyNotesUi();
    bindMidjourneyNotesScrollListeners();
    if (!panelExisted) renderMidjourneyNotesList();
    if (!layerExisted) {
      renderMidjourneyNoteMarkers();
    } else {
      scheduleMidjourneyNoteMarkerReposition();
    }
  }

  function clearMidjourneyNotes() {
    clearMidjourneyNotesUi();
  }

  function prepareMidjourneyWidgetHost(host) {
    if (!host || host.nodeType !== Node.ELEMENT_NODE) return;
    if (host.dataset.stgMjHostPrepared === "1") return;

    const position = getComputedStyle(host).position;
    if (position === "static") {
      host.style.position = "relative";
      host.dataset.stgMjHostPositioned = "1";
    }
    host.dataset.stgMjHostPrepared = "1";
  }

  // The viewer widget NEVER lives inside MJ's React-managed DOM — any
  // re-render there can silently remove it, and recovery then depends on
  // another mutation firing. Fixed-position on document.body is untouchable.
  function positionMidjourneyViewerWidget(widget, target) {
    if (!widget || !target || !document.contains(target)) return;

    const interacting =
      widget.classList.contains("stg-mj-quick-save--menu-open") ||
      (widget.isConnected && widget.matches(":hover"));
    if (interacting) return;

    if (widget.parentElement !== document.body) {
      document.body.appendChild(widget);
    }

    const rect = target.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return; // keep last placement

    const width = widget.offsetWidth || 110;
    const height = widget.offsetHeight || 36;
    const gap = 12;
    const candidates = [
      { left: rect.right - width - gap, top: rect.top + gap },
      { left: rect.left + gap, top: rect.top + gap },
      { left: rect.right - width - gap, top: rect.bottom - height - gap },
      { left: rect.right - width, top: rect.top - height - SAVE_CONTROL_GAP },
    ];
    const pageControlRects = getNearbyPageControlRects(target);
    const inViewport = (c) =>
      c.left >= 4 && c.top >= 4 &&
      c.left + width <= window.innerWidth - 4 &&
      c.top + height <= window.innerHeight - 4;
    const clearOfControls = (c) =>
      pageControlRects.every((controlRect) => !rectsOverlap(
        { left: c.left, top: c.top, right: c.left + width, bottom: c.top + height },
        controlRect,
        PAGE_CONTROL_CLEARANCE,
      ));

    const chosen =
      candidates.find((c) => inViewport(c) && clearOfControls(c)) ||
      candidates.find(inViewport);
    if (!chosen) {
      // Nothing fits THIS tick (media mid-transition) — keep the previous
      // placement rather than blinking; hide only if never placed.
      if (!widget.dataset.stgPlacement && widget.style.display !== "none") {
        widget.style.display = "none";
      }
      return;
    }

    if (widget.style.display !== "flex") widget.style.display = "flex";
    const nextLeft = `${Math.round(chosen.left)}px`;
    const nextTop = `${Math.round(chosen.top)}px`;
    if (widget.style.left !== nextLeft) widget.style.left = nextLeft;
    if (widget.style.top !== nextTop) widget.style.top = nextTop;
    if (widget.dataset.stgPlacement !== "viewer-fixed") {
      widget.dataset.stgPlacement = "viewer-fixed";
    }
  }

  // The badge attribute on the media is what stops the scan re-injecting a
  // second widget, so a widget must never be dropped without clearing it —
  // otherwise that media is marked "already has a Save control" forever and the
  // only way back is toggling the extension off and on for the site.
  function discardMidjourneyWidget(widget) {
    if (!widget) return;
    // An open error report hangs off this control. Removing it while the feed
    // re-renders is what made the report look like it vanished on its own.
    if (widget.__stgPopoverOpen) return;
    widget.__stgTarget?.removeAttribute?.(MJ_MEDIA_BADGE_ATTR);
    widget.__stgTarget = null;
    widget.remove();
  }

  function positionMidjourneyWidget(widget, target, options = {}) {
    if (widget.classList.contains("stg-mj-quick-save--viewer")) {
      positionMidjourneyViewerWidget(widget, target);
      return;
    }

    if (!target || !document.contains(target)) {
      discardMidjourneyWidget(widget);
      return;
    }

    // Freeze the widget while the user is on it (or its host, or its open
    // menu). MJ mutates the feed constantly, so the scan keeps firing during
    // hover — repositioning/reparenting mid-approach resets the CSS hover
    // reveal and yanks the widget away from the cursor.
    // `force` is the return trip from a floated menu: the cursor is usually still
    // on the widget, and skipping would strand it on <body>.
    const interacting =
      !options.force &&
      (widget.classList.contains("stg-mj-quick-save--menu-open") ||
        (widget.isConnected && widget.matches(":hover")) ||
        Boolean(widget.parentElement?.matches?.(":hover")));
    if (interacting) return;

    const host = getMidjourneyWidgetHost(target);
    if (!host || !document.contains(host)) {
      discardMidjourneyWidget(widget);
      return;
    }

    prepareMidjourneyWidgetHost(host);
    if (widget.parentElement !== host) {
      host.appendChild(widget);
    }

    const rect = target.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || rect.bottom < 0 ||
        rect.right < 0 || rect.top > window.innerHeight || rect.left > window.innerWidth) {
      if (widget.style.display !== "none") widget.style.display = "none";
      return;
    }

    if (widget.style.display !== "flex") widget.style.display = "flex";
    const isCentered = isMidjourneyImaginePage();
    // Hover-reveal keeps dense grids and workspaces uncluttered — the widget
    // only shows while its host media is hovered.
    const hoverReveal =
      isCentered ||
      isKreaPage() ||
      isHiggsfieldPage() ||
      isPinterestPage() ||
      isShotdeckPage();
    widget.classList.toggle("stg-mj-quick-save--centered", isCentered);
    widget.classList.toggle("stg-mj-quick-save--hover-reveal", hoverReveal);
    // Pinterest reveals its own red Save top-right on hover — ours sits bottom-left.
    const anchor = isPinterestPage() ? "bottom-left" : undefined;
    widget.classList.toggle("stg-mj-quick-save--bottom-left", anchor === "bottom-left");
    const placed = positionSaveControlAvoidingPageUi(widget, target, host, {
      centered: isCentered,
      anchor,
      display: "flex",
      fallbackWidth: 98,
      fallbackHeight: 36,
    });
    if (!placed) {
      // No safe spot THIS tick. If the widget was placed before, keep that
      // placement — MJ's own controls appear/disappear during feed re-renders,
      // and hiding for one tick then re-showing reads as flicker.
      if (!widget.dataset.stgPlacement) {
        if (widget.style.display !== "none") widget.style.display = "none";
      }
    }
  }

  // A corner placement is host-relative and travels with the card, so scroll
  // only changes whether the card is on-screen — those widgets just need the
  // visibility gate (one rect each). Two cases do need a real solve: a widget
  // that was never placed (injected below the fold), and a widget sitting in the
  // visible-slice fallback, whose position is tied to the viewport edge and goes
  // stale the moment you scroll.
  function needsPlacementSolve(widget) {
    const placement = widget.dataset.stgPlacement;
    return !placement || placement.startsWith("clamped");
  }

  function refreshMidjourneyWidgetVisibility() {
    if (suppressMidjourneySaveUiForViewer()) return;
    // Scrolling is often the only thing happening — a settled feed queues no
    // mutations, so the scan (and with it the orphan sweep) would never run and
    // media that lost its widget would stay Save-less until the next re-render.
    if (dropOrphanedMidjourneyBadgeAttrs() > 0) scheduleMidjourneyMediaScan(0);
    beginPageControlRectPass();
    try {
      for (const widget of document.querySelectorAll(".stg-mj-quick-save")) {
        if (widget.classList.contains("stg-mj-quick-save--viewer")) continue;
        if (widget.classList.contains("stg-mj-quick-save--menu-open")) continue;
        const target = widget.__stgTarget;
        if (!target || !document.contains(target)) continue;

        const rect = target.getBoundingClientRect();
        const onScreen =
          rect.width > 0 &&
          rect.height > 0 &&
          rect.bottom > 0 &&
          rect.right > 0 &&
          rect.top < window.innerHeight &&
          rect.left < window.innerWidth;

        if (!onScreen) {
          if (widget.style.display !== "none") widget.style.display = "none";
          continue;
        }
        if (needsPlacementSolve(widget)) {
          positionMidjourneyWidget(widget, target);
          continue;
        }
        if (widget.style.display !== "flex") widget.style.display = "flex";
      }
    } finally {
      endPageControlRectPass();
    }
  }

  function updateMidjourneyWidgetPositions() {
    if (suppressMidjourneySaveUiForViewer()) return;
    beginPageControlRectPass();
    try {
      for (const widget of document.querySelectorAll(".stg-mj-quick-save")) {
        const target = widget.__stgTarget;
        if (!target || !document.contains(target)) {
          // MJ often swaps a media node out and back within a tick — never
          // yank the widget out from under the cursor mid-click.
          if (widget.matches(":hover")) continue;
          discardMidjourneyWidget(widget);
          continue;
        }
        positionMidjourneyWidget(widget, target);
      }
    } finally {
      endPageControlRectPass();
    }
  }

  function resetMidjourneySaveButton(button) {
    button.innerHTML = `${SAVE_ICON}<span>Save</span>`;
    button.title = "Save with the last used settings";
    button.classList.remove("stg-badge--saving", "stg-badge--saved", "stg-badge--error");
  }

  async function handleSaveMidjourneyMedia(
    target,
    button,
    folderIds,
    collectionPillar,
  ) {
    if (button.classList.contains("stg-badge--saving")) return;

    const saveContext = getSiteSaveContext(target);
    if (!saveContext) {
      console.debug("[Save to Gallery] Image URL unavailable for media target.");
      return;
    }

    // One-click Save (no menu) repeats the previous save verbatim — the whole
    // collection set and the pillar, not just the first collection.
    let effectiveFolderIds = normalizeFolderIdList(folderIds);
    let presetCollectionPillar = "";
    if (arguments.length < 3) {
      const preset = await readSavePreset();
      effectiveFolderIds = preset.folderIds;
      presetCollectionPillar = preset.collectionPillar;
    }
    const effectiveCollectionPillar =
      collectionPillar ||
      inferCollectionPillar(saveContext.tagNames) ||
      presetCollectionPillar;

    // Higgsfield output videos are commonly many megabytes. Prefer the public
    // CDN URL so the extension does not base64-expand the whole clip into one
    // runtime/API message. blob:/data: media still requires an in-page capture.
    const shouldCaptureOutputBytes =
      saveContext.mediaType !== "video" ||
      /^(blob:|data:)/i.test(saveContext.imageUrl);
    const fileData = shouldCaptureOutputBytes
      ? await captureImageBytesForSave(saveContext.imageUrl)
      : undefined;
    if (shouldCaptureOutputBytes && !fileData) {
      console.warn("[Save to Gallery] Midjourney media: failed to capture image bytes, falling back to URL");
    }

    const inputImages = await Promise.all(
      (saveContext.inputImages || []).slice(0, 6).map(async (input) => ({
        url: input.url,
        role: input.role,
        // Upstream references ride inline only — the ingest contract has no R2
        // key for them, so an oversized one is dropped rather than mis-sent.
        file: buildInlineFilePayload(await captureImageBytesForSave(input.url)),
      })),
    );

    const styleTag = await readStyleTag();
    await submitImageSave({
      badge: button,
      imageUrl: saveContext.imageUrl,
      promptText: saveContext.promptText,
      folderId: effectiveFolderIds[0] || undefined,
      folderIds: effectiveFolderIds,
      collectionPillar: effectiveCollectionPillar || undefined,
      modelName: saveContext.modelName,
      tagNames: withStyleTag(saveContext.tagNames, styleTag),
      fileData,
      imageWidth: saveContext.imageWidth,
      imageHeight: saveContext.imageHeight,
      sourceUrl: saveContext.sourceUrl,
      mediaType: saveContext.mediaType,
      inputImages,
      topRight: true,
    });

    if (button.classList.contains("stg-badge--saved")) {
      markImageSavedInGallery(saveContext.imageUrl);
      const widget = button.closest(".stg-mj-quick-save");
      if (widget && widget.dataset.stgGalleryUrl === saveContext.imageUrl) {
        widget.dataset.stgInGallery = "1";
      }
    }
  }

  function updateMidjourneyMenuSelection(menu, folderIds) {
    // Restored presets can name a collection that has since been deleted. Keep
    // only ids the menu actually offers so a dead id is never submitted.
    const offeredIds = new Set(
      [...menu.querySelectorAll(".stg-mj-menu__item")]
        .map((item) => item.dataset.folderId || "")
        .filter(Boolean),
    );
    const selectedFolderIds = normalizeFolderIdList(folderIds).filter((id) =>
      offeredIds.has(id),
    );
    const selectedSet = new Set(selectedFolderIds);
    menu.dataset.selectedFolderIds = JSON.stringify(selectedFolderIds);

    for (const item of menu.querySelectorAll(".stg-mj-menu__item")) {
      const folderId = item.dataset.folderId || "";
      const isClearCard = item.dataset.clearSelection === "1";
      const selected = isClearCard
        ? selectedFolderIds.length === 0
        : selectedSet.has(folderId);
      item.classList.toggle("stg-mj-menu__item--selected", selected);
      item.setAttribute("aria-selected", selected ? "true" : "false");
    }

    const saveButton = menu.querySelector(".stg-mj-menu__save");
    if (saveButton) {
      saveButton.textContent = selectedFolderIds.length > 1
        ? `Save to ${selectedFolderIds.length}`
        : "Save";
    }
  }

  function getMidjourneyMenuSelection(menu) {
    try {
      return normalizeFolderIdList(JSON.parse(menu.dataset.selectedFolderIds || "[]"));
    } catch {
      return [];
    }
  }

  function findFolderIdByName(folders, name) {
    const normalizedName = String(name || "").trim().toLowerCase();
    if (!normalizedName) return "";
    const match = folders.find(
      (folder) => folder.name.toLowerCase() === normalizedName,
    );
    return match ? match.id : "";
  }

  function setMidjourneyNewCollectionError(menu, message) {
    const input = menu.querySelector(".stg-mj-menu__new-input");
    if (!input) return;
    input.value = "";
    input.placeholder = (message || "Failed").slice(0, 40);
  }

  async function createMidjourneyCollectionFromMenu(menu) {
    const input = menu.querySelector(".stg-mj-menu__new-input");
    const createButton = menu.querySelector(".stg-mj-menu__new-create");
    if (!input || !createButton) return;

    const name = input.value.trim();
    if (!name) {
      input.focus();
      return;
    }

    createButton.disabled = true;
    createButton.textContent = "…";
    const previousSelectedFolderIds = getMidjourneyMenuSelection(menu);
    const previousCollectionPillar = menu.dataset.collectionPillar || "";
    const previousDefaultFolderId = menu.dataset.defaultFolderId || "";
    const res = await createFolderRemote(name);
    createButton.disabled = false;
    createButton.textContent = "Add";

    if (!res.ok) {
      setMidjourneyNewCollectionError(menu, res.error);
      return;
    }

    const newId = res.id || findFolderIdByName(res.folders, name);
    renderMidjourneyCollectionMenu(menu, res.folders, {
      defaultFolderId: previousDefaultFolderId,
      selectedFolderIds: [...previousSelectedFolderIds, newId],
      collectionPillar: previousCollectionPillar,
    });
    updateMidjourneyMenuPillar(menu, previousCollectionPillar);
    const nextInput = menu.querySelector(".stg-mj-menu__new-input");
    if (nextInput) nextInput.value = "";
  }

  function toggleMidjourneyNewCollectionRow(menu) {
    const row = menu.querySelector(".stg-mj-menu__new");
    const input = menu.querySelector(".stg-mj-menu__new-input");
    if (!row || !input) return;
    if (row.hasAttribute("hidden")) {
      row.removeAttribute("hidden");
      input.focus();
      return;
    }
    row.setAttribute("hidden", "");
  }

  function updateMidjourneyMenuStyleTag(menu, styleTag) {
    const normalized = normalizeStyleTag(styleTag);
    menu.dataset.styleTag = normalized;
    for (const pill of menu.querySelectorAll(".stg-mj-menu__type")) {
      const active = (pill.dataset.styleTag || "") === normalized;
      pill.classList.toggle("stg-mj-menu__type--active", active);
      pill.setAttribute("aria-pressed", active ? "true" : "false");
    }
  }

  function updateMidjourneyMenuPillar(menu, pillar) {
    const normalized = normalizeCollectionPillar(pillar);
    menu.dataset.collectionPillar = normalized;
    for (const button of menu.querySelectorAll(".stg-mj-menu__pillar")) {
      const active = button.dataset.collectionPillar === normalized;
      button.classList.toggle("stg-mj-menu__pillar--active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    }
  }

  function renderMidjourneyCollectionMenu(menu, folders, options = {}) {
    const {
      defaultFolderId = "",
      selectedFolderIds = [],
      collectionPillar = "",
      loadError = "",
    } = options;
    const rootFolders = getRootFolders(folders);
    const activeDefaultFolderId = rootFolders.some(
      (folder) => folder.id === defaultFolderId,
    )
      ? defaultFolderId
      : "";
    const rows = [
      {
        id: "__none",
        folderId: "",
        eyebrow: "Loose",
        label: "No collection",
        clear: true,
      },
      ...rootFolders.map((folder) => ({
        id: folder.id,
        folderId: folder.id,
        eyebrow: folder.id === activeDefaultFolderId ? "Default" : "Collection",
        label: folder.name,
      })),
    ];

    menu.innerHTML = "";
    menu.dataset.defaultFolderId = activeDefaultFolderId;

    // Animation / live-action pills — the choice persists and auto-applies
    // to every save (quick save included) until changed.
    const typeSection = document.createElement("div");
    typeSection.className = "stg-mj-menu__types";
    typeSection.setAttribute("role", "radiogroup");
    typeSection.setAttribute("aria-label", "Animation or live action");
    for (const option of STYLE_TAG_OPTIONS) {
      const pill = document.createElement("button");
      pill.type = "button";
      pill.className = "stg-mj-menu__type";
      pill.dataset.styleTag = option.value;
      pill.setAttribute("aria-pressed", "false");
      pill.textContent = option.label;
      typeSection.appendChild(pill);
    }
    menu.appendChild(typeSection);

    const pillarSection = document.createElement("div");
    pillarSection.className = "stg-mj-menu__pillars";
    pillarSection.setAttribute("role", "radiogroup");
    pillarSection.setAttribute("aria-label", "Collection pillar");
    for (const option of COLLECTION_PILLAR_OPTIONS) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "stg-mj-menu__pillar";
      button.dataset.collectionPillar = option.value;
      button.setAttribute("aria-pressed", "false");
      button.textContent = option.label;
      pillarSection.appendChild(button);
    }
    menu.appendChild(pillarSection);

    if (loadError) {
      // Without this the menu is indistinguishable from an empty vault — the
      // usual cause is a missing/stale API token, which is fixable in the popup.
      const errorRow = document.createElement("div");
      errorRow.className = "stg-mj-menu__error";

      const errorLabel = document.createElement("span");
      errorLabel.className = "stg-mj-menu__error-label";
      errorLabel.textContent = loadError;

      const retry = document.createElement("button");
      retry.className = "stg-mj-menu__error-retry";
      retry.type = "button";
      retry.dataset.retryCollections = "1";
      retry.textContent = "Retry";

      errorRow.append(errorLabel, retry);
      menu.appendChild(errorRow);
    }

    for (const row of rows) {
      const item = document.createElement("button");
      item.className = "stg-mj-menu__item";
      item.type = "button";
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", "false");
      item.dataset.folderId = row.folderId;
      item.dataset.menuId = row.id;
      if (row.clear) item.dataset.clearSelection = "1";

      const eyebrow = document.createElement("span");
      eyebrow.className = "stg-mj-menu__eyebrow";
      eyebrow.textContent = row.eyebrow;

      const label = document.createElement("span");
      label.className = "stg-mj-menu__label";
      label.textContent = row.label;

      item.append(eyebrow, label);
      menu.appendChild(item);
    }

    const createItem = document.createElement("button");
    createItem.className = "stg-mj-menu__item stg-mj-menu__item--create";
    createItem.type = "button";
    createItem.dataset.createCollection = "1";

    const createEyebrow = document.createElement("span");
    createEyebrow.className = "stg-mj-menu__eyebrow";
    createEyebrow.textContent = "Create";

    const createLabel = document.createElement("span");
    createLabel.className = "stg-mj-menu__label";
    createLabel.textContent = "New collection";

    createItem.append(createEyebrow, createLabel);
    menu.appendChild(createItem);

    const newRow = document.createElement("div");
    newRow.className = "stg-mj-menu__new";
    newRow.hidden = true;

    const input = document.createElement("input");
    input.className = "stg-mj-menu__new-input";
    input.type = "text";
    input.placeholder = "Collection name";

    const add = document.createElement("button");
    add.className = "stg-mj-menu__new-create";
    add.type = "button";
    add.textContent = "Add";

    newRow.append(input, add);
    menu.appendChild(newRow);

    const footer = document.createElement("div");
    footer.className = "stg-mj-menu__footer";

    const save = document.createElement("button");
    save.className = "stg-mj-menu__save";
    save.type = "button";
    save.textContent = "Save";
    footer.appendChild(save);
    menu.appendChild(footer);

    updateMidjourneyMenuSelection(menu, selectedFolderIds);
    // The tag-derived pillar is a content rule (personalize / teach saves belong
    // in Inspirations) and outranks the remembered one.
    updateMidjourneyMenuPillar(
      menu,
      midjourneyPagePillar() || collectionPillar,
    );
  }

  // Every Pinterest grid cell is its own stacking context, so a menu inside one
  // card is painted under the next card no matter its z-index. While the menu is
  // open the whole widget moves to <body> as position: fixed, at the exact spot
  // it occupied, and goes back to its card when the menu closes. Scrolling the
  // page closes it, since a fixed widget would drift off its pin.
  function floatMidjourneyWidget(widget) {
    if (widget.classList.contains("stg-mj-quick-save--floating")) return;
    const rect = widget.getBoundingClientRect();
    widget.classList.add("stg-mj-quick-save--floating");
    if (widget.parentElement !== document.body) document.body.appendChild(widget);
    widget.style.left = `${Math.round(rect.left)}px`;
    widget.style.top = `${Math.round(rect.top)}px`;

    const onScroll = (event) => {
      if (widget.contains(event.target)) return; // scrolling the menu itself
      closeMidjourneyCollectionMenu(widget);
    };
    window.addEventListener("scroll", onScroll, true);
    widget.__stgUnfloat = () => {
      window.removeEventListener("scroll", onScroll, true);
      widget.__stgUnfloat = null;
      widget.classList.remove("stg-mj-quick-save--floating");
      positionMidjourneyWidget(widget, widget.__stgTarget, { force: true });
    };
  }

  // A bottom-anchored control opens its menu upward. A pin near the top of the
  // viewport has no room for that (Pinterest's sticky header eats ~80px), so
  // flip it below when there is more space there.
  function liftMidjourneyMenu(widget) {
    if (!widget.classList.contains("stg-mj-quick-save--bottom-left")) return;
    floatMidjourneyWidget(widget);
    const rect = widget.getBoundingClientRect();
    const roomAbove = rect.top - 80;
    const roomBelow = window.innerHeight - rect.bottom;
    widget.classList.toggle(
      "stg-mj-quick-save--menu-below",
      roomAbove < 350 && roomBelow > roomAbove,
    );
  }

  async function openMidjourneyCollectionMenu(widget) {
    const menu = widget.querySelector(".stg-mj-menu");
    if (!menu) return;
    if (menu.dataset.ready === "1") {
      menu.hidden = false;
      widget.classList.add("stg-mj-quick-save--menu-open");
      liftMidjourneyMenu(widget);
      // Re-sync against storage — another widget or the popover may have saved
      // (and so moved the preset) since this menu was built.
      void Promise.all([readStyleTag(), readSavePreset()]).then(
        ([tag, preset]) => {
          updateMidjourneyMenuStyleTag(menu, tag);
          updateMidjourneyMenuSelection(menu, preset.folderIds);
          updateMidjourneyMenuPillar(
            menu,
            midjourneyPagePillar() || preset.collectionPillar,
          );
        },
      );
      return;
    }

    menu.hidden = false;
    widget.classList.add("stg-mj-quick-save--menu-open");
    liftMidjourneyMenu(widget);
    menu.innerHTML = `<div class="stg-mj-menu__loading">Loading collections…</div>`;
    const [preset, { folders, error }, styleTag] = await Promise.all([
      readSavePreset(),
      loadFoldersCached(),
      readStyleTag(),
    ]);
    renderMidjourneyCollectionMenu(menu, folders, {
      defaultFolderId: preset.defaultFolderId,
      selectedFolderIds: preset.folderIds,
      collectionPillar: preset.collectionPillar,
      loadError: error,
    });
    updateMidjourneyMenuStyleTag(menu, styleTag);
    // A failed load must stay un-ready so reopening refetches instead of
    // serving the error menu for the rest of the page's life.
    if (error) delete menu.dataset.ready;
    else menu.dataset.ready = "1";
  }

  function closeMidjourneyCollectionMenu(widget) {
    const menu = widget.querySelector(".stg-mj-menu");
    if (menu) menu.hidden = true;
    widget.classList.remove("stg-mj-quick-save--menu-open");
    widget.__stgUnfloat?.();
  }

  // ── Midjourney copy list ──
  //
  // A list of job links Michael hands to an agent. Separate from the gallery: no
  // path here saves anything, and no save touches the list. The worker owns the
  // writes (see midjourney-copy-list.js); this copy of the list follows storage.

  const COPY_LIST_DOUBLE_CLICK_MS = 400;
  const COPY_LIST_COPY_WAIT_MS = 1500;
  const COPY_LIST_CLEAR_CONFIRM_MS = 3000;

  let copyList = [];
  let copyListKeys = new Set();
  let copyListLoaded = false;
  let copyListDock = null;
  let copyListOpen = false;
  // Prompt and code reads still running, so Copy all can wait for them briefly.
  const copyListPendingDetails = new Set();

  function setCopyList(list) {
    copyList = list;
    copyListKeys = new Set(list.map((entry) => entry.key));
    copyListLoaded = true;
    if (isRetiredInstance()) return;
    syncCopyListDock({ rebuild: true });
    if (midjourneyViewerSaveWidget) syncCopyListButton(midjourneyViewerSaveWidget);
    syncAllCopyListButtons();
  }

  function startCopyListSync() {
    if (!isMidjourneyPage() || !midjourneyCopyListApi) return;
    const key = midjourneyCopyListApi.STORAGE_KEY;
    try {
      chrome.storage?.onChanged?.addListener((changes, area) => {
        if (area !== "local" || !changes[key]) return;
        setCopyList(midjourneyCopyListApi.readList({ [key]: changes[key].newValue }));
      });
    } catch (err) {
      console.warn("[Save to Gallery] Could not watch the copy list:", err);
    }
    void getStorageLocal([key])
      .then((stored) => setCopyList(midjourneyCopyListApi.readList(stored)))
      .catch((err) => console.warn("[Save to Gallery] Could not read the copy list:", err));
  }

  // Read when asked, never when the widget was made: Midjourney swaps the image
  // on the same node as you move between tiles, and a recycled feed card can
  // come back holding a different job.
  function getCopyListSelection(target) {
    const link = target?.closest?.(MJ_GRID_THUMB_SELECTOR);
    return midjourneyAdapter?.getSaveSelection?.(
      getMidjourneyMediaUrl(target),
      link?.href || location.href,
    ) || null;
  }

  function syncCopyListButton(widget) {
    const button = widget.querySelector(".stg-mj-copy-add");
    if (!button) return;
    const selection = getCopyListSelection(widget.__stgTarget);
    const hidden = !selection;
    if (button.hidden !== hidden) button.hidden = hidden;
    if (hidden) return;
    const inList = copyListKeys.has(
      midjourneyCopyListApi.entryKey(selection.jobId, selection.index),
    );
    if (button.classList.contains("stg-mj-copy-add--in-list") === inList &&
        button.dataset.stgReady === "1") {
      return;
    }
    button.dataset.stgReady = "1";
    button.classList.toggle("stg-mj-copy-add--in-list", inList);
    button.innerHTML = inList ? CHECK_ICON : LINK_ICON;
    button.title = inList ? "In the copy list. Click to take it out" : "Add link to the copy list";
    button.setAttribute("aria-label", button.title);
    button.setAttribute("aria-pressed", String(inList));
  }

  function syncAllCopyListButtons() {
    if (!isMidjourneyPage()) return;
    for (const widget of document.querySelectorAll(".stg-mj-quick-save")) {
      syncCopyListButton(widget);
    }
  }

  async function writeCopyList(message) {
    const response = await sendRuntimeMessage(message);
    if (!response?.ok) throw new Error(response?.error || "Could not update the copy list.");
  }

  function reportCopyListError(err) {
    showContextToast(
      "error",
      `Copy list: ${err?.message || "Could not update it."}`.slice(0, 90),
      err?.message,
    );
  }

  // The prompt and codes follow the link. The link is already safe in the list
  // by the time this runs, so a failed read only leaves the link on its own.
  function addCopyListDetails(entry) {
    const pending = midjourneyAdapter
      .collectSaveMetadata({
        imageUrl: midjourneyAdapter.getOriginalImageUrl("", entry.url),
        pageUrl: location.href,
        lightboxRoot: document.querySelector("#lightboxPrompt"),
        readPageJob: (jobId) =>
          sendRuntimeMessage({ action: "readMidjourneyPageJob", jobId }),
      })
      .then((collected) => {
        const details = midjourneyCopyListApi.detailsFromMetadata(collected);
        if (Object.keys(details).length === 0) return undefined;
        return writeCopyList({ action: "copyListAddDetails", key: entry.key, details });
      })
      .catch((err) => {
        console.warn("[Save to Gallery] Copy list details unavailable:", err?.message);
      })
      .finally(() => copyListPendingDetails.delete(pending));
    copyListPendingDetails.add(pending);
  }

  async function toggleCopyListEntry(target, selection) {
    const key = midjourneyCopyListApi.entryKey(selection.jobId, selection.index);
    if (copyListKeys.has(key)) {
      await writeCopyList({ action: "copyListRemove", key });
      return;
    }
    const entry = midjourneyCopyListApi.buildEntry(selection, {
      previewUrl: resolveAbsoluteUrl(getMidjourneyMediaUrl(target)),
    });
    await writeCopyList({ action: "copyListAdd", entry });
    addCopyListDetails(entry);
  }

  function addCopyListButton(widget, target) {
    if (!midjourneyCopyListApi) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "stg-mj-copy-add";
    widget.classList.add("stg-mj-quick-save--with-copy");
    widget.querySelector(".stg-mj-save-arrow").after(button);
    syncCopyListButton(widget);

    // The second half of a double-click must not undo the first. Only on the same
    // tile: in the viewer, the next tile can be one arrow key and one click away.
    let lastClick = { key: "", at: 0 };
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      const selection = getCopyListSelection(target);
      if (!selection) return;
      const key = midjourneyCopyListApi.entryKey(selection.jobId, selection.index);
      const now = Date.now();
      if (key === lastClick.key && now - lastClick.at < COPY_LIST_DOUBLE_CLICK_MS) return;
      lastClick = { key, at: now };
      void toggleCopyListEntry(target, selection).catch(reportCopyListError);
    }, true);
  }

  async function writeToClipboard(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // A page's permissions policy can refuse the async clipboard.
      const field = document.createElement("textarea");
      field.className = "stg-mj-copylist__clipboard";
      field.value = text;
      document.body.appendChild(field);
      field.select();
      try {
        return document.execCommand("copy");
      } catch {
        return false;
      } finally {
        field.remove();
      }
    }
  }

  async function copyWholeList(button) {
    // Whatever was added a moment ago should carry its prompt, if it is close.
    if (copyListPendingDetails.size > 0) {
      await Promise.race([
        Promise.allSettled([...copyListPendingDetails]),
        wait(COPY_LIST_COPY_WAIT_MS),
      ]);
    }
    const key = midjourneyCopyListApi.STORAGE_KEY;
    // A tab left open across an extension reload can no longer read storage, but
    // the list it already holds is still worth copying.
    const list = isExtensionContextValid()
      ? midjourneyCopyListApi.readList(await getStorageLocal([key]))
      : copyList;
    if (list.length === 0) return;
    const copied = await writeToClipboard(midjourneyCopyListApi.formatList(list));
    if (!copied) {
      showContextToast("error", "Copy failed. Chrome refused the clipboard. Click again.");
      return;
    }
    button.textContent = `Copied ${list.length}`;
    button.classList.add("stg-mj-copylist__copy--done");
    clearTimeout(button.__stgResetTimer);
    button.__stgResetTimer = setTimeout(() => {
      button.textContent = "Copy all";
      button.classList.remove("stg-mj-copylist__copy--done");
    }, 1800);
  }

  function buildCopyListDock() {
    const dock = document.createElement("div");
    dock.className = "stg-mj-copylist";
    dock.innerHTML = `
      <div class="stg-mj-copylist__panel" hidden>
        <div class="stg-mj-copylist__rows"></div>
        <div class="stg-mj-copylist__foot">
          <button type="button" class="stg-mj-copylist__clear">Clear list</button>
        </div>
      </div>
      <div class="stg-mj-copylist__bar">
        <button type="button" class="stg-mj-copylist__toggle" aria-expanded="false">
          ${LINK_ICON}<span class="stg-mj-copylist__count"></span>${CHEVRON_ICON}
        </button>
        <button type="button" class="stg-mj-copylist__copy">Copy all</button>
      </div>
    `;
    bindExtensionUiEventShield(dock);

    const panel = dock.querySelector(".stg-mj-copylist__panel");
    const toggle = dock.querySelector(".stg-mj-copylist__toggle");
    const copyButton = dock.querySelector(".stg-mj-copylist__copy");
    const clearButton = dock.querySelector(".stg-mj-copylist__clear");

    toggle.addEventListener("click", () => {
      copyListOpen = !copyListOpen;
      panel.hidden = !copyListOpen;
      toggle.setAttribute("aria-expanded", String(copyListOpen));
      dock.classList.toggle("stg-mj-copylist--open", copyListOpen);
    });
    copyButton.addEventListener("click", () => {
      void copyWholeList(copyButton).catch(reportCopyListError);
    });

    // Clearing is the one way to lose the whole list, so it takes two clicks.
    let clearTimer = null;
    const disarmClear = () => {
      clearTimeout(clearTimer);
      clearTimer = null;
      clearButton.textContent = "Clear list";
      clearButton.classList.remove("stg-mj-copylist__clear--armed");
    };
    clearButton.addEventListener("click", () => {
      if (!clearTimer) {
        clearButton.textContent = `Clear all ${copyList.length}?`;
        clearButton.classList.add("stg-mj-copylist__clear--armed");
        clearTimer = setTimeout(disarmClear, COPY_LIST_CLEAR_CONFIRM_MS);
        return;
      }
      disarmClear();
      void writeCopyList({ action: "copyListClear" }).catch(reportCopyListError);
    });

    dock.querySelector(".stg-mj-copylist__rows").addEventListener("click", (event) => {
      const link = event.target?.closest?.(".stg-mj-copylist__link");
      if (link) {
        window.open(link.dataset.url, "_blank", "noopener");
        return;
      }
      const remove = event.target?.closest?.(".stg-mj-copylist__remove");
      if (!remove) return;
      void writeCopyList({ action: "copyListRemove", key: remove.dataset.key })
        .catch(reportCopyListError);
    });
    return dock;
  }

  function buildCopyListRow(entry, position) {
    const row = document.createElement("div");
    row.className = "stg-mj-copylist__row";

    const thumb = document.createElement("img");
    thumb.className = "stg-mj-copylist__thumb";
    thumb.alt = "";
    thumb.loading = "lazy";
    if (entry.previewUrl) thumb.src = entry.previewUrl;

    const body = document.createElement("div");
    body.className = "stg-mj-copylist__body";

    // A button, not a link: an <a href="/jobs/…"> here would match the selector
    // the rest of this file uses to find Midjourney's own tiles.
    const link = document.createElement("button");
    link.type = "button";
    link.className = "stg-mj-copylist__link";
    link.dataset.url = entry.url;
    link.title = entry.url;
    link.textContent = `${position}. ${entry.jobId.slice(0, 8)} · tile ${entry.index + 1}`;
    body.append(link);

    if (entry.prompt) {
      const prompt = document.createElement("p");
      prompt.className = "stg-mj-copylist__prompt";
      prompt.textContent = entry.prompt;
      body.append(prompt);
    }
    if (entry.personalization?.length) {
      const codes = document.createElement("div");
      codes.className = "stg-mj-copylist__codes";
      for (const { code, name } of entry.personalization) {
        const chip = document.createElement("span");
        chip.className = "stg-mj-copylist__code";
        chip.textContent = code;
        chip.title = name || code;
        codes.append(chip);
      }
      body.append(codes);
    }

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "stg-mj-copylist__remove";
    remove.dataset.key = entry.key;
    remove.title = "Take out of the list";
    remove.setAttribute("aria-label", remove.title);
    remove.textContent = "×";

    row.append(thumb, body, remove);
    return row;
  }

  function removeCopyListDock() {
    copyListDock?.remove();
    copyListDock = null;
  }

  // Called from every scan so the dock comes back if the page removes it. Rows
  // are rebuilt only when the list changed: the scan runs many times a second.
  function syncCopyListDock({ rebuild = false } = {}) {
    if (!isMidjourneyPage() || !copyListLoaded || !configLoaded || !extensionEnabled ||
        copyList.length === 0) {
      removeCopyListDock();
      return;
    }
    const mounted = copyListDock?.isConnected;
    if (!copyListDock) copyListDock = buildCopyListDock();
    if (!mounted) document.body.appendChild(copyListDock);
    if (mounted && !rebuild) return;

    const panel = copyListDock.querySelector(".stg-mj-copylist__panel");
    panel.hidden = !copyListOpen;
    copyListDock.classList.toggle("stg-mj-copylist--open", copyListOpen);
    copyListDock.querySelector(".stg-mj-copylist__toggle")
      .setAttribute("aria-expanded", String(copyListOpen));
    copyListDock.querySelector(".stg-mj-copylist__count").textContent =
      copyList.length === 1 ? "1 link" : `${copyList.length} links`;
    copyListDock.querySelector(".stg-mj-copylist__rows")
      .replaceChildren(...copyList.map((entry, index) => buildCopyListRow(entry, index + 1)));
  }

  function createMidjourneyMediaWidget(target) {
    const widget = document.createElement("div");
    widget.className = "stg-mj-quick-save";
    widget.__stgTarget = target;
    widget.innerHTML = `
      <button class="stg-mj-save-main" type="button" title="Save with the last used settings">
        ${SAVE_ICON}<span>Save</span>
      </button>
      <button class="stg-mj-save-arrow" type="button" title="Choose collection">${CHEVRON_ICON}</button>
      <div class="stg-mj-menu" role="listbox" aria-label="Collections" aria-multiselectable="true" hidden></div>
    `;
    bindExtensionUiEventShield(widget);
    if (isMidjourneyPage()) addCopyListButton(widget, target);

    const mainButton = widget.querySelector(".stg-mj-save-main");
    const arrowButton = widget.querySelector(".stg-mj-save-arrow");
    const menu = widget.querySelector(".stg-mj-menu");
    let closeTimer = null;

    const cancelClose = () => {
      if (closeTimer) clearTimeout(closeTimer);
      closeTimer = null;
    };
    const scheduleClose = () => {
      cancelClose();
      closeTimer = setTimeout(() => closeMidjourneyCollectionMenu(widget), 180);
    };

    mainButton.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      void handleSaveMidjourneyMedia(target, mainButton).finally(() => {
        if (!mainButton.classList.contains("stg-badge--error")) {
          setTimeout(() => resetMidjourneySaveButton(mainButton), 1800);
        }
      });
    }, true);

    arrowButton.addEventListener("pointerenter", () => {
      cancelClose();
      void openMidjourneyCollectionMenu(widget);
    });
    arrowButton.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (menu.hidden) void openMidjourneyCollectionMenu(widget);
      else closeMidjourneyCollectionMenu(widget);
    }, true);

    widget.addEventListener("pointerenter", cancelClose);
    widget.addEventListener("pointerleave", scheduleClose);
    menu.addEventListener("pointerenter", cancelClose);
    menu.addEventListener("pointerleave", scheduleClose);
    menu.addEventListener("click", (event) => {
      const typePill = event.target?.closest?.(".stg-mj-menu__type");
      const pillarButton = event.target?.closest?.(".stg-mj-menu__pillar");
      const item = event.target?.closest?.(".stg-mj-menu__item");
      const createItem = event.target?.closest?.(".stg-mj-menu__item--create");
      const createButton = event.target?.closest?.(".stg-mj-menu__new-create");
      const retryButton = event.target?.closest?.(".stg-mj-menu__error-retry");
      const saveItem = event.target?.closest?.(".stg-mj-menu__save");
      if (!item && !saveItem && !createButton && !retryButton && !typePill && !pillarButton) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();

      if (retryButton) {
        invalidateFoldersCache();
        void openMidjourneyCollectionMenu(widget);
        return;
      }

      if (typePill) {
        const nextStyleTag = typePill.dataset.styleTag || "";
        updateMidjourneyMenuStyleTag(menu, nextStyleTag);
        rememberStyleTag(nextStyleTag);
        return;
      }

      if (pillarButton) {
        const nextPillar = pillarButton.dataset.collectionPillar || "";
        updateMidjourneyMenuPillar(
          menu,
          menu.dataset.collectionPillar === nextPillar ? "" : nextPillar,
        );
        return;
      }

      if (createButton) {
        void createMidjourneyCollectionFromMenu(menu);
        return;
      }

      if (createItem) {
        toggleMidjourneyNewCollectionRow(menu);
        return;
      }

      if (item) {
        if (item.dataset.clearSelection === "1") {
          updateMidjourneyMenuSelection(menu, []);
          return;
        }
        const folderId = item.dataset.folderId || "";
        const selected = new Set(getMidjourneyMenuSelection(menu));
        if (selected.has(folderId)) {
          selected.delete(folderId);
        } else {
          selected.add(folderId);
        }
        updateMidjourneyMenuSelection(menu, [...selected]);
        return;
      }

      const selectedFolderIds = getMidjourneyMenuSelection(menu);
      const collectionPillar = menu.dataset.collectionPillar || "";
      rememberSavePreset({ folderIds: selectedFolderIds, collectionPillar });
      closeMidjourneyCollectionMenu(widget);
      void handleSaveMidjourneyMedia(
        target,
        mainButton,
        selectedFolderIds,
        collectionPillar,
      )
        .finally(() => {
          if (!mainButton.classList.contains("stg-badge--error")) {
            setTimeout(() => resetMidjourneySaveButton(mainButton), 1800);
          }
        });
    }, true);

    menu.addEventListener("keydown", (event) => {
      const input = event.target?.closest?.(".stg-mj-menu__new-input");
      if (!input || event.key !== "Enter") return;
      event.preventDefault();
      event.stopPropagation();
      void createMidjourneyCollectionFromMenu(menu);
    }, true);

    return widget;
  }

  function injectMidjourneyMediaBadge(target) {
    if (suppressMidjourneySaveUiForViewer()) return;
    if (!isQualifiedSiteMediaTarget(target)) return;

    const widget = createMidjourneyMediaWidget(target);
    document.body.appendChild(widget);
    target.setAttribute(MJ_MEDIA_BADGE_ATTR, "1");
    positionMidjourneyWidget(widget, target);
  }

  function scanMidjourneyMediaTargets() {
    if (isRetiredInstance()) {
      retireInstance();
      return;
    }
    if (!isExtensionContextValid()) {
      notifyExtensionReloadNeeded();
      return;
    }
    if (!configLoaded || !extensionEnabled || !isPersistentSaveSite()) return;
    syncCopyListDock();
    if (suppressMidjourneySaveUiForViewer()) return;

    dropOrphanedMidjourneyBadgeAttrs();

    beginPageControlRectPass();
    try {
      const candidates = document.querySelectorAll(getSiteMediaSelector());
      for (const candidate of candidates) {
        if (candidate.tagName?.toLowerCase() === "img" && !candidate.complete) {
          candidate.addEventListener("load", () => {
            if (extensionEnabled) injectMidjourneyMediaBadge(candidate);
          }, { once: true });
          continue;
        }
        injectMidjourneyMediaBadge(candidate);
      }
    } finally {
      endPageControlRectPass();
    }
    updateMidjourneyWidgetPositions();
    syncAllCopyListButtons();
    updateMidjourneyLikedNavigation();
    syncMidjourneyNotesPresence();
    ensureBulkSelectUi();
  }

  // The site's own framework can remove our widget along with the card subtree
  // it was mounted into, and nothing tells us it happened. The media keeps the
  // badge attribute, so the scan would skip it forever. Reconcile first: any
  // badge attribute with no live widget behind it is cleared, which lets this
  // same pass inject a fresh control.
  function dropOrphanedMidjourneyBadgeAttrs() {
    const claimed = new Set();
    for (const widget of document.querySelectorAll(".stg-mj-quick-save")) {
      if (widget.__stgTarget) claimed.add(widget.__stgTarget);
    }
    let cleared = 0;
    for (const target of document.querySelectorAll(`[${MJ_MEDIA_BADGE_ATTR}]`)) {
      if (claimed.has(target)) continue;
      target.removeAttribute(MJ_MEDIA_BADGE_ATTR);
      cleared += 1;
    }
    return cleared;
  }

  // The debounce is reset by every mutation, and an infinite feed mutates
  // continuously while you scroll — a pure debounce would starve the scan for
  // as long as the scrolling lasts, so newly loaded cards get no Save control
  // until the page goes quiet. The deadline forces a pass through.
  const MIDJOURNEY_SCAN_MAX_WAIT = 600;

  function runMidjourneyMediaScan() {
    midjourneyScanTimer = null;
    midjourneyScanDeadline = 0;
    if (!configLoaded) {
      syncSiteStateFromStorage((isEnabled) => {
        if (isEnabled) scanMidjourneyMediaTargets();
      });
      return;
    }
    scanMidjourneyMediaTargets();
  }

  function scheduleMidjourneyMediaScan(delay = 80) {
    if (!isPersistentSaveSite()) return;
    const now = Date.now();
    if (!midjourneyScanDeadline) {
      midjourneyScanDeadline = now + MIDJOURNEY_SCAN_MAX_WAIT;
    }
    const wait = Math.max(0, Math.min(delay, midjourneyScanDeadline - now));
    clearTimeout(midjourneyScanTimer);
    midjourneyScanTimer = setTimeout(runMidjourneyMediaScan, wait);
  }

  // All extension UI carries an "stg-" class prefix. Mutations inside our own
  // UI (widget repositioning, badge text, marker styles) must NOT re-trigger
  // the media scan — otherwise the observer feeds itself and the scan loops
  // forever (~12x/s) even on an idle page, repositioning widgets into a
  // visible flicker.
  function isExtensionUiNode(node) {
    if (!node) return false;
    const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    if (!el) return false;
    if (typeof el.className === "string" && el.className.includes("stg-")) {
      return true;
    }
    return Boolean(el.closest?.('[class*="stg-"]'));
  }

  function isExtensionOnlyMutation(record) {
    if (isExtensionUiNode(record.target)) return true;
    if (record.type === "childList") {
      const nodes = [...record.addedNodes, ...record.removedNodes];
      return nodes.length > 0 && nodes.every(isExtensionUiNode);
    }
    return false;
  }

  function startMidjourneyMediaObserver() {
    if (!isPersistentSaveSite() || midjourneyObserver) return;

    midjourneyObserver = new MutationObserver((records) => {
      if (records.every(isExtensionOnlyMutation)) return;
      scheduleMidjourneyMediaScan();
    });
    midjourneyObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-label", "aria-pressed", "class", "poster", "src", "srcset", "style", "title"],
    });
    window.addEventListener("resize", updateMidjourneyWidgetPositions, {
      passive: true,
    });
    // Scroll doesn't bubble, but the capture phase sees inner-container
    // scrolls too — the fixed-position viewer widget must track its media.
    let scrollFrame = 0;
    window.addEventListener("scroll", () => {
      const widget = midjourneyViewerSaveWidget;
      if (widget?.isConnected && widget.__stgTarget?.isConnected) {
        positionMidjourneyViewerWidget(widget, widget.__stgTarget);
      }
      // Grid widgets are hidden whenever their card is outside the viewport.
      // Nothing else re-runs placement on a settled feed, so without this pass
      // they stay hidden after the card scrolls back into view — the Save
      // controls just vanish the further you scroll.
      if (scrollFrame) return;
      scrollFrame = requestAnimationFrame(() => {
        // The frame id must be cleared even if the pass throws, or one bad
        // frame silently ends widget tracking for the rest of the session.
        scrollFrame = 0;
        try {
          refreshMidjourneyWidgetVisibility();
        } catch (err) {
          console.debug("[Save to Gallery] Widget visibility pass failed:", err);
        }
      });
    }, { passive: true, capture: true });
    // Watchdog: mutations are the normal scan trigger, but a page can settle
    // AFTER whatever removed or starved the widget. Cheap ticks guarantee the
    // viewer save control returns within ~1.5s no matter what killed it.
    setInterval(() => {
      if (!configLoaded || !extensionEnabled || instanceRetired) return;
      if (!isMidjourneyPage() || !isMidjourneyFullSizeViewerOpen()) return;
      const widget = midjourneyViewerSaveWidget;
      if (!widget || !widget.isConnected || !widget.__stgTarget?.isConnected) {
        midjourneyViewerMediaRetries = 0;
        scheduleMidjourneyMediaScan(0);
      } else {
        positionMidjourneyViewerWidget(widget, widget.__stgTarget);
      }
    }, 1500);
    scheduleMidjourneyMediaScan(0);
  }

  // ── Event listeners ──

  document.addEventListener("mouseover", (e) => {
    // Persistent-widget sites (Midjourney, Krea) get their own save controls.
    if (isPersistentSaveSite()) return;

    const img = e.target.closest("img");
    if (!img) return;

    syncSiteStateFromStorage((isEnabled) => {
      if (!configLoaded || !isEnabled) return;

      // Check if already has a saved badge or popover open
      if (img.hasAttribute(BADGE_ATTR)) return;

      // Wait for natural dimensions on lazy-loaded images
      if (img.complete) {
        if (isQualifiedImage(img)) showBadgeOn(img);
      } else {
        img.addEventListener("load", () => {
          if (extensionEnabled && isQualifiedImage(img)) showBadgeOn(img);
        }, { once: true });
      }
    });
  }, { passive: true });

  // Midjourney /explore grid — anchors with bg-image (no <img>)
  document.addEventListener("mouseover", (e) => {
    if (!isMidjourneyPage()) return;
    if (suppressMidjourneySaveUiForViewer()) return;
    const thumb = e.target.closest(MJ_GRID_THUMB_SELECTOR);
    if (!thumb || !isMidjourneyGridThumb(thumb)) return;
    if (thumb.hasAttribute(MJ_MEDIA_BADGE_ATTR)) return;

    syncSiteStateFromStorage((isEnabled) => {
      if (!configLoaded || !isEnabled) return;
      const card = getMidjourneyCardRoot(thumb);
      if (!card || card.hasAttribute(MJ_GRID_BADGE_ATTR)) return;
      showMjGridBadgeOn(thumb);
    });
  }, { passive: true });

  document.addEventListener("mouseout", (e) => {
    if (!configLoaded || !extensionEnabled || !isMidjourneyPage()) return;

    const thumb = e.target.closest(MJ_GRID_THUMB_SELECTOR);
    if (!thumb || thumb !== currentMjThumb) return;

    const related = e.relatedTarget;
    if (related && (related.closest(".stg-badge") || related.closest(".stg-popover"))) return;

    setTimeout(() => {
      if (currentMjThumb !== thumb) return;
      const hovered = document.querySelectorAll(":hover");
      for (const el of hovered) {
        if (el === thumb || el.closest(".stg-badge") || el.closest(".stg-popover")) return;
        if (currentMjThumb && el === getMidjourneyCardRoot(currentMjThumb)) return;
      }
      hideMjGridBadge();
    }, 200);
  }, { passive: true });

  document.addEventListener("mouseout", (e) => {
    if (!configLoaded || !extensionEnabled || !isMidjourneyPage()) return;
    if (!e.target.closest(".stg-badge")) return;

    const related = e.relatedTarget;
    if (related && (
      related === currentMjThumb ||
      related.closest(".stg-badge") ||
      related.closest(".stg-popover") ||
      (currentMjThumb && related === getMidjourneyCardRoot(currentMjThumb))
    )) return;

    setTimeout(() => {
      const hovered = document.querySelectorAll(":hover");
      for (const el of hovered) {
        if (el === currentMjThumb || el.closest(".stg-badge") || el.closest(".stg-popover")) return;
        if (currentMjThumb && el === getMidjourneyCardRoot(currentMjThumb)) return;
      }
      hideMjGridBadge();
    }, 200);
  }, { passive: true });

  document.addEventListener("mouseout", (e) => {
    if (!configLoaded || !extensionEnabled) return;

    const img = e.target.closest("img");
    if (!img || img !== currentImg) return;

    // Don't hide if mouse moved to the badge itself
    const related = e.relatedTarget;
    if (related && (related.closest(".stg-badge") || related.closest(".stg-popover"))) return;

    // Delay hide to allow moving to badge
    setTimeout(() => {
      if (currentImg !== img) return;
      const hovered = document.querySelectorAll(":hover");
      for (const el of hovered) {
        if (el === img || el.closest(".stg-badge") || el.closest(".stg-popover")) return;
      }
      hideBadge();
    }, 200);
  }, { passive: true });

  // Also hide badge when mouse leaves the badge itself
  document.addEventListener("mouseout", (e) => {
    if (!configLoaded || !extensionEnabled) return;

    if (!e.target.closest(".stg-badge")) return;
    const related = e.relatedTarget;
    if (related && (related === currentImg || related.closest(".stg-badge") || related.closest(".stg-popover"))) return;
    setTimeout(() => {
      const hovered = document.querySelectorAll(":hover");
      for (const el of hovered) {
        if (el === currentImg || el.closest(".stg-badge") || el.closest(".stg-popover")) return;
      }
      hideBadge();
    }, 200);
  }, { passive: true });

  // Pinterest opens a pin on press (see bulk select). A root- or document-level
  // listener sees that press before the widget's bubble-phase shield does, so
  // stop presses on the widget at window capture. Clicks are left alone — the
  // widget's buttons act on click and stop it themselves.
  for (const eventName of ["pointerdown", "mousedown", "pointerup", "mouseup", "touchstart", "touchend"]) {
    window.addEventListener(eventName, (event) => {
      if (!isPinterestPage()) return;
      if (!event.target?.closest?.(".stg-mj-quick-save")) return;
      event.stopImmediatePropagation();
    }, true);
  }

  const runtimeMessageApi = globalThis.chrome?.runtime?.onMessage;
  if (runtimeMessageApi && typeof runtimeMessageApi.addListener === "function") {
    runtimeMessageApi.addListener((message, _sender, sendResponse) => {
      if (message?.action === "setSiteEnabled") {
        setExtensionEnabled(Boolean(message.enabled));
        configLoaded = true;
        sendResponse({ ok: true });
        return false;
      }

      if (message?.action === "openSaveMenuFromContextMenu") {
        openSaveMenuFromContextMenu(message)
          .then(sendResponse)
          .catch((err) => {
            sendResponse({
              handled: true,
              ok: false,
              error: err?.message || "Could not open the save menu.",
            });
          });
        return true;
      }

      if (message?.action === "saveWithLastSettings") {
        saveWithLastSettings()
          .then(sendResponse)
          .catch((err) => {
            showContextToast("error", String(err?.message || "Save failed.").slice(0, 90));
            sendResponse({ ok: false, error: err?.message || "Save failed." });
          });
        return true;
      }

      if (message?.action === "saveImageFromContextMenu") {
        handleContextMenuImageSave(message)
          .then(sendResponse)
          .catch((err) => {
            sendResponse({
              handled: true,
              ok: false,
              error: err?.message || "Save failed.",
            });
          });
        return true;
      }

      // Bulk select is driven from the extension popup: the popup is the menu
      // the user already reaches for, and on a grid site the floating toggle
      // competes with the site's own hover controls.
      if (message?.action === "getBulkSelectState") {
        sendResponse({
          ok: true,
          supported: isBulkSelectSupportedSite(),
          active: bulkSelectMode,
          selected: bulkSelection.size,
        });
        return false;
      }

      if (message?.action === "setBulkSelectMode") {
        if (!isBulkSelectSupportedSite()) {
          sendResponse({ ok: false, error: "Bulk select is not available here." });
          return false;
        }
        ensureBulkSelectUi();
        setBulkSelectMode(Boolean(message.enabled));
        sendResponse({
          ok: true,
          active: bulkSelectMode,
          selected: bulkSelection.size,
        });
        return false;
      }

      if (message?.action === "getActiveMidjourneyAsset") {
        sendResponse(getActiveMidjourneyPanelSelection());
        return false;
      }

      if (message?.action === "openGalleryComment") {
        openGalleryComment(message);
        sendResponse({ ok: true });
        return false;
      }

      if (message?.action === "saveActiveMidjourneyAsset") {
        const showAsyncProgress = message.triggeredByShortcut || message.continueImmediately;
        const queuedSelection = getActiveMidjourneyPanelSelection();
        const queuedLabel = queuedSelection.selectedIndex
          ? `Image ${queuedSelection.selectedIndex}`
          : "Image";
        if (showAsyncProgress) {
          showContextToast(
            "saving",
            message.continueImmediately
              ? `${queuedLabel} queued — move to the next`
              : `Adding ${queuedLabel.toLowerCase()}…`,
          );
        }
        saveActiveMidjourneyPanelSelection(message)
          .then((response) => {
            if (showAsyncProgress) {
              showContextToast(
                response?.ok ? "saved" : "error",
                response?.ok
                  ? gallerySavedToast(message, queuedLabel, response)
                  : `${queuedLabel} failed: ${response?.error || "Save failed."}`.slice(0, 90),
              );
            }
            sendResponse(response);
          })
          .catch((err) => {
            if (showAsyncProgress) {
              showContextToast(
                "error",
                `${queuedLabel} failed: ${err?.message || "Save failed."}`.slice(0, 90),
              );
            }
            sendResponse({ ok: false, error: err?.message || "Save failed." });
          });
        return true;
      }
    });
  }

  const storageChangeApi = globalThis.chrome?.storage?.onChanged;
  if (storageChangeApi && typeof storageChangeApi.addListener === "function") {
    storageChangeApi.addListener((changes, areaName) => {
      if (areaName !== "sync" || !changes[DISABLED_HOSTS_KEY]) {
        return;
      }

      const disabledHosts = normalizeDisabledHosts(
        changes[DISABLED_HOSTS_KEY].newValue,
      );
      setExtensionEnabled(!isHostDisabled(disabledHosts, currentHost));
      configLoaded = true;
    });
  }

  // ── Bulk selection (grid sites) ──
  //
  // Saving a board one pin at a time is the slow path. In select mode a click
  // picks a pin instead of opening it, and one Save writes the whole set to the
  // chosen collections. Selection is keyed by the media element itself, so a
  // feed re-render that swaps DOM nodes drops stale entries on the next sync
  // rather than saving something the user can no longer see.

  const BULK_SELECTED_ATTR = "data-stg-bulk-selected";
  const BULK_SAVE_CONCURRENCY = 2;
  const bulkSelection = new Set();
  let bulkSelectMode = false;
  let bulkBar = null;
  let bulkToggle = null;
  let bulkFolderIds = [];
  let bulkSaving = false;
  let bulkListenersBound = false;
  let bulkStatusText = "";

  function isBulkSelectSupportedSite() {
    return isPinterestPage();
  }

  // Already-injected media carries the badge attribute, which makes the plain
  // qualification check reject it — so presence of that attribute is itself the
  // positive signal here.
  function isBulkEligibleMedia(el) {
    if (!el) return false;
    if (el.hasAttribute?.(MJ_MEDIA_BADGE_ATTR)) return true;
    return isQualifiedSiteMediaTarget(el);
  }

  function findBulkTargetFromNode(node) {
    if (!node || typeof node.closest !== "function") return null;
    const host = node.closest("[data-stg-mj-host-prepared]");
    if (host) {
      const widget = host.querySelector(".stg-mj-quick-save");
      if (widget?.__stgTarget && isBulkEligibleMedia(widget.__stgTarget)) {
        return widget.__stgTarget;
      }
      const media = host.querySelector("img, video");
      if (isBulkEligibleMedia(media)) return media;
    }
    const media = node.closest("img, video");
    return isBulkEligibleMedia(media) ? media : null;
  }

  // Grid sites layer a transparent anchor or overlay above the thumbnail to
  // capture the click, and that node is not always inside the container our
  // widget was mounted on — an ancestor walk from event.target then finds
  // nothing and the click falls through to the site's navigation. Hit-testing
  // the pointer position sees every layer stacked under the cursor, including
  // the image beneath the overlay.
  function findBulkTargetFromEvent(event) {
    const direct = findBulkTargetFromNode(event.target);
    if (direct) return direct;
    if (typeof document.elementsFromPoint !== "function") return null;
    if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) {
      return null;
    }
    for (const node of document.elementsFromPoint(event.clientX, event.clientY)) {
      if (node.closest?.(EXTENSION_UI_SELECTOR)) continue;
      const found = findBulkTargetFromNode(node);
      if (found) return found;
    }
    return null;
  }

  function setBulkSelectMode(enabled) {
    if (bulkSelectMode === enabled) return;
    bulkSelectMode = enabled;
    document.body?.classList.toggle("stg-bulk-mode", enabled);
    if (!enabled) clearBulkSelection();
    bulkStatusText = "";
    updateBulkToggle();
    refreshBulkBar();
  }

  function clearBulkSelection() {
    for (const target of bulkSelection) markBulkTarget(target, false);
    bulkSelection.clear();
  }

  function markBulkTarget(target, selected) {
    if (!target?.isConnected) return;
    if (selected) target.setAttribute(BULK_SELECTED_ATTR, "1");
    else target.removeAttribute(BULK_SELECTED_ATTR);

    const host =
      target.closest?.("[data-stg-mj-host-prepared]") || target.parentElement;
    if (!host) return;
    let check = host.querySelector(":scope > .stg-bulk-check");
    if (selected && !check) {
      check = document.createElement("div");
      check.className = "stg-bulk-check";
      check.innerHTML = CHECK_ICON;
      bindExtensionUiEventShield(check);
      host.appendChild(check);
    } else if (!selected && check) {
      check.remove();
    }
  }

  function toggleBulkSelection(target) {
    if (bulkSelection.has(target)) {
      bulkSelection.delete(target);
      markBulkTarget(target, false);
    } else {
      bulkSelection.add(target);
      markBulkTarget(target, true);
    }
    bulkStatusText = "";
    refreshBulkBar();
  }

  // Nodes the feed has recycled are no longer savable — drop them and re-apply
  // the marker to the ones that survived a re-render.
  function syncBulkSelectionMarkers() {
    if (!bulkSelectMode) return;
    for (const target of [...bulkSelection]) {
      if (!target.isConnected) {
        bulkSelection.delete(target);
        continue;
      }
      markBulkTarget(target, true);
    }
  }

  function onBulkPointerCapture(event) {
    if (!bulkSelectMode || bulkSaving) return;
    if (event.target?.closest?.(EXTENSION_UI_SELECTOR)) return;
    if (!findBulkTargetFromEvent(event)) return;
    // Pinterest opens a pin on mousedown as well as click, so both are stopped.
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  }

  function onBulkClickCapture(event) {
    if (!bulkSelectMode || bulkSaving) return;
    if (event.target?.closest?.(EXTENSION_UI_SELECTOR)) return;
    const target = findBulkTargetFromEvent(event);
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    toggleBulkSelection(target);
  }

  function bindBulkListeners() {
    if (bulkListenersBound) return;
    bulkListenersBound = true;
    document.addEventListener("mousedown", onBulkPointerCapture, true);
    document.addEventListener("click", onBulkClickCapture, true);
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && bulkSelectMode && !bulkSaving) {
        setBulkSelectMode(false);
      }
    }, true);
  }

  function ensureBulkSelectUi() {
    if (!isBulkSelectSupportedSite() || !extensionEnabled) {
      bulkToggle?.remove();
      bulkToggle = null;
      bulkBar?.remove();
      bulkBar = null;
      if (bulkSelectMode) setBulkSelectMode(false);
      return;
    }
    bindBulkListeners();

    if (!bulkToggle || !bulkToggle.isConnected) {
      bulkToggle = document.createElement("button");
      bulkToggle.type = "button";
      bulkToggle.className = "stg-bulk-toggle";
      bindExtensionUiEventShield(bulkToggle);
      bulkToggle.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        setBulkSelectMode(!bulkSelectMode);
      }, true);
      document.body.appendChild(bulkToggle);
    }
    updateBulkToggle();
    refreshBulkBar();
    syncBulkSelectionMarkers();
  }

  // The media scan re-runs several times a second on an infinite feed, and it
  // calls straight through to here. Rewriting innerHTML on every tick swaps the
  // nodes under the pointer, and a mousedown/mouseup that land on different
  // nodes never become a click — the control looks dead. So every write below
  // is conditional on the rendered value actually changing.
  function setTextIfChanged(el, value) {
    if (el && el.textContent !== value) el.textContent = value;
  }

  function setHtmlIfChanged(el, value) {
    if (el && el.innerHTML !== value) el.innerHTML = value;
  }

  function updateBulkToggle() {
    if (!bulkToggle) return;
    bulkToggle.classList.toggle("stg-bulk-toggle--active", bulkSelectMode);
    setHtmlIfChanged(
      bulkToggle,
      bulkSelectMode
        ? `${CHECK_ICON}<span>Done</span>`
        : `${SAVE_ICON}<span>Select</span>`,
    );
    const title = bulkSelectMode
      ? "Leave select mode (Esc)"
      : "Select several pins and save them at once";
    if (bulkToggle.title !== title) bulkToggle.title = title;
  }

  function ensureBulkBar() {
    if (bulkBar && bulkBar.isConnected) return bulkBar;
    bulkBar = document.createElement("div");
    bulkBar.className = "stg-bulk-bar";
    bulkBar.innerHTML = `
      <span class="stg-bulk-count"></span>
      <button class="stg-bulk-clear" type="button">Clear</button>
      <div class="stg-bulk-collections">
        <button class="stg-bulk-pick" type="button">Collections${CHEVRON_ICON}</button>
        <div class="stg-mj-menu stg-bulk-menu" role="listbox" aria-multiselectable="true" hidden></div>
      </div>
      <button class="stg-bulk-save" type="button">Save</button>
      <span class="stg-bulk-status"></span>
    `;
    bindExtensionUiEventShield(bulkBar);

    bulkBar.querySelector(".stg-bulk-clear").addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (bulkSaving) return;
      clearBulkSelection();
      bulkStatusText = "";
      refreshBulkBar();
    }, true);

    const menu = bulkBar.querySelector(".stg-bulk-menu");
    bulkBar.querySelector(".stg-bulk-pick").addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (menu.hidden) {
        // Open first, populate second. The collection fetch can take seconds on
        // a cold gallery route, and a button that looks inert until it returns
        // reads as broken.
        menu.innerHTML =
          '<div class="stg-mj-menu__error"><span class="stg-mj-menu__error-label">Loading collections…</span></div>';
        menu.hidden = false;
        await renderBulkMenu(menu);
      } else {
        menu.hidden = true;
      }
    }, true);

    menu.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      if (!e.target.closest?.(".stg-mj-menu__new-input")) return;
      e.preventDefault();
      e.stopPropagation();
      void submitBulkNewCollection(menu);
    }, true);

    menu.addEventListener("click", (e) => {
      if (e.target.closest?.("[data-bulk-create-submit]")) {
        e.preventDefault();
        e.stopPropagation();
        void submitBulkNewCollection(menu);
        return;
      }

      const item = e.target.closest?.(".stg-mj-menu__item");
      if (!item) return;
      e.preventDefault();
      e.stopPropagation();

      if (item.dataset.createCollection === "1") {
        const row = menu.querySelector(".stg-mj-menu__new");
        const input = menu.querySelector(".stg-mj-menu__new-input");
        if (row) row.hidden = !row.hidden;
        if (row && !row.hidden && input) input.focus();
        return;
      }

      const folderId = item.dataset.folderId || "";
      if (!folderId) return;
      bulkFolderIds = bulkFolderIds.includes(folderId)
        ? bulkFolderIds.filter((id) => id !== folderId)
        : [...bulkFolderIds, folderId];
      updateBulkMenuSelection(menu);
      refreshBulkBar();
    }, true);

    bulkBar.querySelector(".stg-bulk-save").addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      void runBulkSave();
    }, true);

    document.body.appendChild(bulkBar);
    return bulkBar;
  }

  async function renderBulkMenu(menu) {
    menu.innerHTML = "";
    const { folders, error } = await loadFoldersCached();

    if (error) {
      const errorRow = document.createElement("div");
      errorRow.className = "stg-mj-menu__error";
      const label = document.createElement("span");
      label.className = "stg-mj-menu__error-label";
      label.textContent = error;
      errorRow.appendChild(label);
      menu.appendChild(errorRow);
    }

    const byId = new Map(folders.map((folder) => [folder.id, folder]));
    for (const folder of folders) {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "stg-mj-menu__item";
      item.setAttribute("role", "option");
      item.dataset.folderId = folder.id;

      const eyebrow = document.createElement("span");
      eyebrow.className = "stg-mj-menu__eyebrow";
      const parent = folder.parentFolderId ? byId.get(folder.parentFolderId) : null;
      eyebrow.textContent = parent ? parent.name : "Collection";

      const label = document.createElement("span");
      label.className = "stg-mj-menu__label";
      label.textContent = folder.name;

      item.append(eyebrow, label);
      menu.appendChild(item);
    }

    // Same create affordance as the per-pin menu, so a collection can be made
    // without leaving the board mid-selection.
    const createItem = document.createElement("button");
    createItem.className = "stg-mj-menu__item stg-mj-menu__item--create";
    createItem.type = "button";
    createItem.dataset.createCollection = "1";

    const createEyebrow = document.createElement("span");
    createEyebrow.className = "stg-mj-menu__eyebrow";
    createEyebrow.textContent = "Create";

    const createLabel = document.createElement("span");
    createLabel.className = "stg-mj-menu__label";
    createLabel.textContent = "New collection";

    createItem.append(createEyebrow, createLabel);
    menu.appendChild(createItem);

    const newRow = document.createElement("div");
    newRow.className = "stg-mj-menu__new";
    newRow.hidden = true;

    const input = document.createElement("input");
    input.className = "stg-mj-menu__new-input";
    input.type = "text";
    input.placeholder = "Collection name";

    const add = document.createElement("button");
    add.className = "stg-mj-menu__new-create";
    add.type = "button";
    add.dataset.bulkCreateSubmit = "1";
    add.textContent = "Add";

    newRow.append(input, add);
    menu.appendChild(newRow);

    const errorRow = document.createElement("div");
    errorRow.className = "stg-mj-menu__error stg-bulk-menu__create-error";
    errorRow.hidden = true;
    menu.appendChild(errorRow);

    updateBulkMenuSelection(menu);
  }

  async function submitBulkNewCollection(menu) {
    const input = menu.querySelector(".stg-mj-menu__new-input");
    const add = menu.querySelector(".stg-mj-menu__new-create");
    const errorRow = menu.querySelector(".stg-bulk-menu__create-error");
    if (!input || !add) return;

    const name = input.value.trim();
    if (!name) {
      input.focus();
      return;
    }

    add.disabled = true;
    add.textContent = "…";
    const result = await createFolderRemote(name);
    add.disabled = false;
    add.textContent = "Add";

    if (!result.ok) {
      if (errorRow) {
        errorRow.textContent = result.error;
        errorRow.hidden = false;
      }
      return;
    }

    // Select the new collection straight away — creating one mid-flow means
    // you intend to save into it.
    const newId = result.id || findFolderIdByName(result.folders, name);
    if (newId && !bulkFolderIds.includes(newId)) bulkFolderIds.push(newId);
    await renderBulkMenu(menu);
    refreshBulkBar();
  }

  function updateBulkMenuSelection(menu) {
    const offered = new Set(
      [...menu.querySelectorAll(".stg-mj-menu__item")]
        .map((item) => item.dataset.folderId || "")
        .filter(Boolean),
    );
    bulkFolderIds = bulkFolderIds.filter((id) => offered.has(id));
    for (const item of menu.querySelectorAll(".stg-mj-menu__item")) {
      const selected = bulkFolderIds.includes(item.dataset.folderId || "");
      item.setAttribute("aria-selected", selected ? "true" : "false");
      item.classList.toggle("stg-mj-menu__item--selected", selected);
    }
  }

  function refreshBulkBar() {
    if (!bulkSelectMode) {
      bulkBar?.remove();
      bulkBar = null;
      return;
    }
    const bar = ensureBulkBar();
    const count = bulkSelection.size;
    setTextIfChanged(
      bar.querySelector(".stg-bulk-count"),
      count === 1 ? "1 selected" : `${count} selected`,
    );

    setHtmlIfChanged(
      bar.querySelector(".stg-bulk-pick"),
      `${
        bulkFolderIds.length
          ? `${bulkFolderIds.length} collection${bulkFolderIds.length > 1 ? "s" : ""}`
          : "Collections"
      }${CHEVRON_ICON}`,
    );

    const save = bar.querySelector(".stg-bulk-save");
    setTextIfChanged(
      save,
      bulkSaving ? "Saving…" : count ? `Save ${count}` : "Save",
    );
    const disabled = bulkSaving || count === 0;
    if (save.disabled !== disabled) save.disabled = disabled;

    setTextIfChanged(bar.querySelector(".stg-bulk-status"), bulkStatusText);
    bar.classList.toggle("stg-bulk-bar--busy", bulkSaving);
  }

  async function bulkSaveOne(target, { folderIds, collectionPillar, styleTag }) {
    const ctx = getSiteSaveContext(target);
    if (!ctx?.imageUrl) return { ok: false, error: "No media URL" };

    const shouldCaptureBytes =
      ctx.mediaType !== "video" || /^(blob:|data:)/i.test(ctx.imageUrl);
    const fileData = shouldCaptureBytes
      ? await captureImageBytesForSave(ctx.imageUrl)
      : undefined;

    try {
      const response = await sendRuntimeMessage(await withMidjourneyMetadata({
        action: "saveImage",
        imageUrl: ctx.imageUrl,
        sourceUrl: ctx.sourceUrl || location.href,
        pageTitle: document.title,
        promptText: ctx.promptText || undefined,
        modelName: ctx.modelName || undefined,
        folderId: folderIds[0] || undefined,
        folderIds: normalizeFolderIdList(folderIds),
        collectionPillar: collectionPillar || undefined,
        tagNames: withStyleTag(ctx.tagNames, styleTag),
        file: buildInlineFilePayload(fileData),
        ...buildUploadedMediaPayload(fileData),
        imageWidth: Number(fileData?.width) || ctx.imageWidth || undefined,
        imageHeight: Number(fileData?.height) || ctx.imageHeight || undefined,
        mediaType: ctx.mediaType || undefined,
      }));
      if (!response?.ok) {
        return { ok: false, error: response?.error || "Save failed" };
      }
      markImageSavedInGallery(ctx.imageUrl);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || "Save failed" };
    }
  }

  async function runBulkSave() {
    if (bulkSaving) return;
    const targets = [...bulkSelection].filter((el) => el.isConnected);
    if (targets.length === 0) return;

    bulkSaving = true;
    bulkStatusText = "";
    refreshBulkBar();

    const preset = await readSavePreset();
    const folderIds = bulkFolderIds.length ? bulkFolderIds : preset.folderIds;
    const styleTag = await readStyleTag();
    const collectionPillar =
      inferCollectionPillar(["pinterest"]) || preset.collectionPillar;

    let done = 0;
    let failed = 0;
    let lastError = "";
    const queue = [...targets];

    const worker = async () => {
      while (queue.length) {
        const target = queue.shift();
        const result = await bulkSaveOne(target, {
          folderIds,
          collectionPillar,
          styleTag,
        });
        done += 1;
        if (result.ok) {
          bulkSelection.delete(target);
          markBulkTarget(target, false);
        } else {
          failed += 1;
          lastError = result.error;
        }
        bulkStatusText = `${done}/${targets.length}`;
        refreshBulkBar();
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(BULK_SAVE_CONCURRENCY, queue.length) }, worker),
    );

    if (folderIds.length) {
      rememberSavePreset({ folderIds, collectionPillar });
    }

    bulkSaving = false;
    const saved = targets.length - failed;
    bulkStatusText = failed
      ? `Saved ${saved}, ${failed} failed — ${lastError}`.slice(0, 90)
      : `Saved ${saved}`;
    refreshBulkBar();
    showContextToast(
      failed ? "error" : "saved",
      failed
        ? `${saved} saved, ${failed} failed`
        : `${saved} saved to laniameda`,
      failed ? `${saved} saved, ${failed} failed — ${lastError}` : undefined,
    );
  }

  // ── X (Twitter) post bookmarks ──
  //
  // On x.com every post gets a "Save" button in its action bar. It opens a
  // small picker (collections, optional note) and saves the POST — author,
  // text, permalink, time, media, counts — as a bookmark. The preview is the
  // post's first photo/poster, or a crop of the post itself for text posts.

  const xAdapter = globalThis.SaveToGalleryX;
  const X_POST_ATTR = "data-stg-x-post";
  // Bookmarks usually go to different collections than images, so the X
  // picker remembers its own last selection.
  const X_LAST_FOLDER_IDS_KEY = "lastXPostFolderIds";
  const X_SCAN_DELAY_MS = 180;
  const BOOKMARK_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4.5L5 21V4a1 1 0 0 1 1-1z"/><path d="M12 7.5v6M9 10.5h6"/></svg>`;
  let xObserver = null;
  let xScanTimer = null;
  let xPopover = null;
  let xPopoverCleanup = null;

  function isXPage() {
    return Boolean(xAdapter?.isXPage?.(currentHost));
  }

  function scheduleXPostScan() {
    if (xScanTimer) return;
    xScanTimer = setTimeout(() => {
      xScanTimer = null;
      scanXPosts();
    }, X_SCAN_DELAY_MS);
  }

  function scanXPosts() {
    if (!extensionEnabled || !isXPage() || isRetiredInstance()) return;
    for (const article of xAdapter.getPostRoots(document)) {
      // X re-renders action bars; re-add the button whenever it went missing.
      if (article.querySelector(".stg-x-save")) continue;
      const bar = xAdapter.getActionBar(article);
      if (!bar) continue;
      article.setAttribute(X_POST_ATTR, "1");
      bar.appendChild(createXSaveButton(article));
    }
  }

  function startXPostObserver() {
    if (xObserver || !isXPage() || !document.body) return;
    xObserver = new MutationObserver(() => scheduleXPostScan());
    xObserver.observe(document.body, { childList: true, subtree: true });
    scheduleXPostScan();
  }

  function clearXPostUi() {
    closeXPostPopover();
    for (const node of document.querySelectorAll(".stg-x-save, .stg-x-popover")) {
      node.remove();
    }
    for (const article of document.querySelectorAll(`[${X_POST_ATTR}]`)) {
      article.removeAttribute(X_POST_ATTR);
    }
  }

  function setXSaveButtonState(button, state, label) {
    button.dataset.state = state;
    button.classList.toggle("stg-x-save--saved", state === "saved");
    button.classList.toggle("stg-x-save--busy", state === "busy");
    button.innerHTML = `${state === "saved" ? CHECK_ICON : BOOKMARK_ICON}<span class="stg-x-save__label">${escapeHtml(label)}</span>`;
  }

  function createXSaveButton(article) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "stg-x-save";
    button.title = "Save this post to laniameda";
    setXSaveButtonState(button, "idle", "Save");
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (button.dataset.state === "busy") return;
      if (xPopover && xPopover.stgButton === button) {
        closeXPostPopover();
        return;
      }
      void openXPostPopover(article, button);
    });
    bindExtensionUiEventShield(button);
    return button;
  }

  function closeXPostPopover() {
    xPopoverCleanup?.();
    xPopoverCleanup = null;
    xPopover?.remove();
    xPopover = null;
  }

  async function readXFolderPreset() {
    try {
      const cfg = await getStorageSync([X_LAST_FOLDER_IDS_KEY]);
      return normalizeFolderIdList(cfg[X_LAST_FOLDER_IDS_KEY]);
    } catch {
      return [];
    }
  }

  function positionXPopover(popover, button) {
    const rect = button.getBoundingClientRect();
    const width = popover.offsetWidth || 300;
    const height = popover.offsetHeight || 360;
    const margin = 12;
    let left = rect.right - width;
    left = Math.max(margin, Math.min(left, window.innerWidth - width - margin));
    let top = rect.bottom + 8;
    if (top + height > window.innerHeight - margin) {
      top = Math.max(margin, rect.top - height - 8);
    }
    popover.style.left = `${Math.round(left)}px`;
    popover.style.top = `${Math.round(top)}px`;
  }

  // Roots first, each followed by its sub-collections.
  function orderFoldersForPicker(folders) {
    const roots = getRootFolders(folders);
    const ordered = [];
    for (const root of roots) {
      ordered.push({ ...root, depth: 0 });
      for (const child of folders.filter((folder) => folder.parentFolderId === root.id)) {
        ordered.push({ ...child, depth: 1 });
      }
    }
    return ordered;
  }

  function renderXFolderList(popover, folders, selected, error) {
    const list = popover.querySelector(".stg-x-popover__folders");
    if (error) {
      list.innerHTML = `<div class="stg-x-popover__empty stg-x-popover__empty--error">${escapeHtml(error)}</div>`;
      return;
    }
    if (!folders.length) {
      list.innerHTML = `<div class="stg-x-popover__empty">No collections yet — create one below.</div>`;
      return;
    }
    list.innerHTML = orderFoldersForPicker(folders)
      .map(
        (folder) => `<button type="button" class="stg-x-popover__folder${
          selected.has(folder.id) ? " stg-x-popover__folder--active" : ""
        }${folder.depth ? " stg-x-popover__folder--child" : ""}" data-folder-id="${escapeHtml(folder.id)}">
          <span class="stg-x-popover__check">${selected.has(folder.id) ? CHECK_ICON : ""}</span>
          <span class="stg-x-popover__folder-name">${escapeHtml(folder.name)}</span>
        </button>`,
      )
      .join("");
  }

  async function openXPostPopover(article, button) {
    closeXPostPopover();
    const post = xAdapter.extractPost(article, location.href);
    if (!post) {
      showContextToast("error", "Could not read this post");
      return;
    }

    const popover = document.createElement("div");
    popover.className = "stg-x-popover";
    popover.stgButton = button;
    const who = post.authorHandle ? `@${post.authorHandle}` : post.authorName || "Post";
    const snippet = (post.text || (post.media.length ? `${post.media.length} media` : "")).slice(0, 140);
    popover.innerHTML = `
      <div class="stg-x-popover__head">
        <span class="stg-x-popover__title">Save post</span>
        <button type="button" class="stg-x-popover__close" aria-label="Close">×</button>
      </div>
      <div class="stg-x-popover__post">
        <span class="stg-x-popover__who">${escapeHtml(who)}</span>
        <span class="stg-x-popover__snippet">${escapeHtml(snippet)}</span>
      </div>
      <div class="stg-x-popover__label">Collections</div>
      <div class="stg-x-popover__folders"><div class="stg-x-popover__empty">Loading…</div></div>
      <form class="stg-x-popover__new">
        <input type="text" class="stg-x-popover__new-input" placeholder="New collection" maxlength="120" />
        <button type="submit" class="stg-x-popover__new-add">Add</button>
      </form>
      <textarea class="stg-x-popover__note" rows="2" maxlength="2000" placeholder="Note (optional)"></textarea>
      <div class="stg-x-popover__actions">
        <span class="stg-x-popover__status"></span>
        <button type="button" class="stg-x-popover__submit">Save bookmark</button>
      </div>`;
    bindExtensionUiEventShield(popover);
    document.body.appendChild(popover);
    xPopover = popover;
    positionXPopover(popover, button);

    const selected = new Set(await readXFolderPreset());
    let folders = [];
    const status = popover.querySelector(".stg-x-popover__status");

    const refreshFolders = async () => {
      const result = await loadFoldersCached();
      if (xPopover !== popover) return;
      folders = result.folders;
      // Forget remembered collections that no longer exist.
      for (const id of [...selected]) {
        if (!folders.some((folder) => folder.id === id)) selected.delete(id);
      }
      renderXFolderList(popover, folders, selected, result.error);
      positionXPopover(popover, button);
    };

    popover.querySelector(".stg-x-popover__folders").addEventListener("click", (event) => {
      const row = event.target.closest?.("[data-folder-id]");
      if (!row) return;
      const id = row.dataset.folderId;
      if (selected.has(id)) selected.delete(id);
      else selected.add(id);
      renderXFolderList(popover, folders, selected, "");
    });

    popover.querySelector(".stg-x-popover__new").addEventListener("submit", async (event) => {
      event.preventDefault();
      const input = popover.querySelector(".stg-x-popover__new-input");
      const name = input.value.trim();
      if (!name) return;
      status.textContent = "Creating…";
      const result = await createFolderRemote(name);
      if (xPopover !== popover) return;
      if (!result.ok) {
        status.textContent = result.error;
        return;
      }
      status.textContent = "";
      input.value = "";
      folders = result.folders;
      if (result.id) selected.add(result.id);
      renderXFolderList(popover, folders, selected, "");
    });

    popover.querySelector(".stg-x-popover__close").addEventListener("click", closeXPostPopover);
    popover.querySelector(".stg-x-popover__submit").addEventListener("click", () => {
      const userNote = popover.querySelector(".stg-x-popover__note").value.trim();
      const folderIds = [...selected];
      closeXPostPopover();
      void saveXPost(article, button, { folderIds, userNote });
    });

    const onKeyDown = (event) => {
      if (event.key === "Escape") closeXPostPopover();
    };
    const onPointerDown = (event) => {
      if (popover.contains(event.target) || button.contains(event.target)) return;
      closeXPostPopover();
    };
    const onScroll = () => {
      if (xPopover === popover) positionXPopover(popover, button);
    };
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("scroll", onScroll, { passive: true });
    xPopoverCleanup = () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("scroll", onScroll);
    };

    await refreshFolders();
  }

  function nextFrame() {
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
  }

  // Viewport rect of the post, for the background to crop a screenshot to.
  function measurePostCrop(article) {
    const rect = article.getBoundingClientRect();
    const left = Math.max(0, rect.left);
    const top = Math.max(0, rect.top);
    const right = Math.min(window.innerWidth, rect.right);
    const bottom = Math.min(window.innerHeight, rect.bottom);
    if (right - left < 40 || bottom - top < 40) return null;
    return {
      x: left,
      y: top,
      width: right - left,
      height: bottom - top,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    };
  }

  async function saveXPost(article, button, { folderIds, userNote }) {
    const post = xAdapter.extractPost(article, location.href);
    if (!post) {
      showContextToast("error", "Could not read this post");
      return;
    }
    setStorageSync({ [X_LAST_FOLDER_IDS_KEY]: normalizeFolderIdList(folderIds) });
    setXSaveButtonState(button, "busy", "Saving…");

    // A text-only post needs a picture of itself as its preview. Bring it
    // into view and hide our own UI for the capture.
    let crop = null;
    if (!post.media.length) {
      const rect = article.getBoundingClientRect();
      if (rect.top < 0 || rect.bottom > window.innerHeight) {
        article.scrollIntoView({ block: "center" });
      }
      document.documentElement.classList.add("stg-x-capturing");
      await nextFrame();
      await nextFrame();
      crop = measurePostCrop(article);
    }

    let response;
    try {
      response = await sendRuntimeMessage({
        action: "saveXPost",
        post,
        folderIds: normalizeFolderIdList(folderIds),
        userNote: userNote || undefined,
        crop: crop || undefined,
      });
    } catch (err) {
      response = { ok: false, error: err?.message || "Save failed" };
    } finally {
      document.documentElement.classList.remove("stg-x-capturing");
    }

    if (!response?.ok) {
      setXSaveButtonState(button, "idle", "Save");
      showContextToast("error", "Post not saved", response?.error || "Save failed");
      return;
    }
    setXSaveButtonState(button, "saved", "Saved");
    const names = folderIds
      .map((id) => foldersCache?.find((folder) => folder.id === id)?.name)
      .filter(Boolean);
    showContextToast(
      "saved",
      response.result?.created === false
        ? "Bookmark updated"
        : names.length
          ? `Saved to ${names.join(", ")}`
          : "Saved to bookmarks",
    );
  }

  // Take over from any previous copy of this script (extension reloaded while
  // the page stayed open): its banner and widgets hold dead runtime references,
  // so sweep them before building fresh UI. No-op on a normal page load.
  removeExtensionReloadBanner();
  clearInjectedUi();
  // The dock survives clearInjectedUi on purpose: viewer pages clear on every
  // scan. A predecessor's dock is dead, though, so it goes here.
  for (const staleDock of document.querySelectorAll(".stg-mj-copylist")) staleDock.remove();
  // A pre-takeover predecessor (≤0.4.8) may raise its banner AFTER our first
  // sweep — it only detects the dead context on its next scan tick. Sweep a
  // few more times; it never re-creates the banner once shown.
  for (const delay of [1500, 4000, 9000]) {
    setTimeout(removeExtensionReloadBanner, delay);
  }

  syncSiteStateFromStorage();
  startCopyListSync();
  startMidjourneyMediaObserver();
  startXPostObserver();

})();
