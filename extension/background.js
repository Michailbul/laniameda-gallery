// Save to Gallery — Background service worker

// Capture-time conversion plus collection-derived type classification.
// Saved-status lookups are batched, cached and backed off (asset-status.js).
importScripts(
  "image-convert.js",
  "collection-classification.js",
  "asset-status.js",
  "save-targets.js",
  "midjourney-adapter.js",
  "midjourney-copy-list.js",
  "writer-choice.js",
  "history-sync.js",
);

const saveTargets = globalThis.SaveToGallerySaveTargets;

const CANONICAL_API_HOST = "gallery.laniameda.com";
const SAVE_ROUTE_PATH = "/api/extension/save";
const BOOKMARK_ROUTE_PATH = "/api/extension/design/save";
const FOLDERS_ROUTE_PATH = "/api/extension/folders";
const ASSET_STATUS_ROUTE_PATH = "/api/extension/asset-status";
const MOODBOARDS_ROUTE_PATH = "/api/extension/moodboards";
const SREFS_ROUTE_PATH = "/api/extension/srefs";
const MJ_QUEUE_ROUTE_PATH = "/api/extension/mj-queue";
const QUICK_EDIT_ROUTE_PATH = "/api/extension/prompt-edit";
const DESCRIBE_ROUTE_PATH = "/api/extension/prompt-describe";
const EXPAND_ROUTE_PATH = "/api/extension/prompt-expand";
// The agent in an MJ Queue thread's chat (mj-queue-panel.js, 23 Nov 2026).
const THREAD_CHAT_ROUTE_PATH = "/api/extension/mj-thread-chat";
// The collections the writer's cinematic shots can come from (Grow card → Shots → from).
const SHOTS_ROUTE_PATH = "/api/extension/cinematic-shots";
const WORLD_ROUTE_PATH = "/api/extension/prompt-world";
const WRITER_PROMPTS_ROUTE_PATH = "/api/extension/writer-prompts";
const PROVIDER_KEY_ROUTE_PATH = "/api/extension/provider-key";
const UPLOAD_ROUTE_PATH = "/api/extension/upload";
const X_POST_ROUTE_PATH = "/api/extension/x-post";
const COMMENTS_ROUTE_PATH = "/api/extension/comments";
const DEFAULT_API_URL = `https://${CANONICAL_API_HOST}${SAVE_ROUTE_PATH}`;
// Installs that stored an older host rewrite themselves to CANONICAL_API_HOST on
// the next call, so nobody has to re-enter the API URL after a domain move.
const LEGACY_API_HOSTS = new Set([
  "gallery.laniameda.space",
  "laniameda.gallery",
  "laniameda-galery.vercel.app",
]);
const DEFAULT_FOLDER_ID_KEY = "defaultFolderId";
const LAST_FOLDER_ID_KEY = "lastFolderId";
// Written by content.js on every save. See readSavePreset there — the presence
// of the array (not its length) marks an explicit "no collection" save.
const LAST_FOLDER_IDS_KEY = "lastFolderIds";
const QUICK_SAVE_COMMANDS = {
  "add-dear-annete": "world",
  "add-as-location": "location",
  "add-as-scene": "scene",
};
const COMMENT_SAVE_COMMAND = "add-with-comment";
// ⌘⇧P: the hovered image (or Midjourney's open one) with the last save's settings.
const LAST_SETTINGS_SAVE_COMMAND = "save-last-settings";
const CONTENT_SCRIPT_FILES = chrome.runtime.getManifest().content_scripts?.[0]?.js ?? [];
const CONTENT_STYLE_FILES = chrome.runtime.getManifest().content_scripts?.[0]?.css ?? [];
const SAVE_IMAGE_CONTEXT_MENU_ID = "save-image-to-laniameda";
const OPEN_SAVE_MENU_CONTEXT_MENU_ID = "open-save-menu-laniameda";
const DESCRIBE_CONTEXT_MENU_ID = "describe-image-laniameda";
// Pinterest's hover layer covers the <img>, so a right-click on a pin rarely
// gets Chrome's "image" context. The menu-opening item therefore shows on every
// context, limited to Pinterest pages. Match patterns can't wildcard a TLD.
const OPEN_SAVE_MENU_URL_PATTERNS = [
  "com", "co.uk", "de", "fr", "es", "it", "ca", "com.au", "com.mx", "jp",
  "ch", "at", "nz", "ie", "pt", "se", "dk", "cl", "ph", "co.kr", "ru",
].map((tld) => `*://*.pinterest.${tld}/*`);
const DISABLED_HOSTS_KEY = "disabledHosts";
// The save route is a serverless function with a hard request-body limit
// (Vercel answers HTTP 413 above ~4.5MB) and base64 inflates bytes by 4/3, so a
// capture over this size cannot ride inline. Those bytes go straight to R2 from
// here instead. Handing the gallery the URL to refetch was the old answer and
// it does not work: Pinterest's CDN rejects a server-side read, which surfaced
// as "Failed to fetch remote media".
const MAX_INLINE_CAPTURE_BYTES = 2_200_000;
const BUILTIN_DISABLED_HOSTS = [
  "gallery.laniameda.com",
  "gallery.laniameda.space",
  "laniameda.gallery",
  "laniameda-galery.vercel.app",
  "localhost",
  "127.0.0.1",
];

// A route may carry its own query ("/api/extension/image-edit?id=…"). The
// query goes in url.search: put into the pathname, its "?" became "%3F" and
// every such read answered 404 (image-edit threads, quick-run catalog, run
// progress and Recent, fixed in 0.45.0).
function normalizeRouteUrl(rawValue, routePath) {
  const value =
    typeof rawValue === "string" && rawValue.trim()
      ? rawValue.trim()
      : DEFAULT_API_URL;
  const [pathname, ...rest] = String(routePath || "/").split("?");
  const search = rest.length ? `?${rest.join("?")}` : "";

  try {
    const url = new URL(value);
    if (LEGACY_API_HOSTS.has(url.hostname)) {
      url.protocol = "https:";
      url.hostname = CANONICAL_API_HOST;
    }
    url.pathname = pathname;
    url.search = search;
    url.hash = "";
    return url.toString();
  } catch {
    const fallback = new URL(DEFAULT_API_URL);
    fallback.pathname = pathname;
    fallback.search = search;
    return fallback.toString();
  }
}

function normalizeApiUrl(rawValue) {
  return normalizeRouteUrl(rawValue, SAVE_ROUTE_PATH);
}

// All gallery API requests authenticate with the extension token
// (EXTENSION_API_TOKEN on the server). Set it in the popup settings.
function apiHeaders(config) {
  const headers = { "Content-Type": "application/json" };
  if (config.apiToken) {
    headers["X-Extension-Token"] = config.apiToken;
  }
  return headers;
}

// An unpacked copy can carry its sign-in next to its files, in
// local-config.json ({ "apiToken": "...", "apiUrl": "..." }; git-ignored and
// never touched by the sync). A copy with no token in its own storage takes it
// from there, so a second copy loaded from the same folder, or a reinstall, is
// signed in without pasting anything. A token set in the popup always wins.
async function seedConfigFromLocalFile() {
  try {
    const cfg = await chrome.storage.sync.get(["apiToken", "apiUrl"]);
    if (String(cfg.apiToken || "").trim()) return;
    const res = await fetch(chrome.runtime.getURL("local-config.json"), { cache: "no-store" });
    if (!res.ok) return;
    const file = await res.json();
    const apiToken = String(file?.apiToken || "").trim();
    if (!apiToken) return;
    const next = { apiToken };
    const apiUrl = String(file?.apiUrl || "").trim();
    if (apiUrl && !String(cfg.apiUrl || "").trim()) next.apiUrl = apiUrl;
    await chrome.storage.sync.set(next);
  } catch {
    /* no local file, or an unreadable one: the popup is the way in */
  }
}
const localConfigSeeded = seedConfigFromLocalFile();

async function getConfig() {
  await localConfigSeeded;
  return new Promise((resolve) => {
    chrome.storage.sync.get(
      [
        "apiUrl",
        "apiToken",
        DEFAULT_FOLDER_ID_KEY,
        LAST_FOLDER_ID_KEY,
        LAST_FOLDER_IDS_KEY,
      ],
      (cfg) => resolve({
        apiUrl: normalizeApiUrl(cfg.apiUrl),
        apiToken: String(cfg.apiToken || "").trim(),
        defaultFolderId: String(cfg[DEFAULT_FOLDER_ID_KEY] || "").trim(),
        lastFolderId: String(cfg[LAST_FOLDER_ID_KEY] || "").trim(),
        lastFolderIds: Array.isArray(cfg[LAST_FOLDER_IDS_KEY])
          ? normalizeFolderIds(cfg[LAST_FOLDER_IDS_KEY])
          : null,
      })
    );
  });
}

function isMidjourneyDocumentUrl(rawUrl) {
  return getUrlHost(rawUrl)?.includes("midjourney.com") ?? false;
}

function isTabMessageUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl) return false;
  try {
    const protocol = new URL(rawUrl).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

function getUrlHost(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl) return "";
  try {
    return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function normalizeDisabledHosts(rawHosts) {
  if (!Array.isArray(rawHosts)) return [];
  return rawHosts
    .map((host) => String(host).trim().toLowerCase().replace(/^www\./, ""))
    .filter(Boolean);
}

function normalizeFolderIds(rawFolderIds) {
  if (!Array.isArray(rawFolderIds)) return [];
  const seen = new Set();
  const folderIds = [];
  for (const rawFolderId of rawFolderIds) {
    const folderId = String(rawFolderId || "").trim();
    if (!folderId || seen.has(folderId)) continue;
    seen.add(folderId);
    folderIds.push(folderId);
  }
  return folderIds;
}

function isHostDisabled(disabledHosts, host) {
  if (!host) return false;
  return disabledHosts.some((disabledHost) =>
    host === disabledHost || host.endsWith(`.${disabledHost}`),
  );
}

async function isContextMenuSaveAllowed(sourceUrl) {
  const host = getUrlHost(sourceUrl);
  if (isMidjourneyDocumentUrl(sourceUrl)) return false;
  if (isHostDisabled(BUILTIN_DISABLED_HOSTS, host)) return false;

  const cfg = await chrome.storage.sync.get([DISABLED_HOSTS_KEY]);
  const disabledHosts = normalizeDisabledHosts(cfg[DISABLED_HOSTS_KEY]);
  return !isHostDisabled(disabledHosts, host);
}

// The context-menu save reuses the last save's collections so it lands where the
// in-page pickers last left off. Before any save the popup default seeds it.
async function getSavePresetFolderIds() {
  const config = await getConfig();
  if (config.lastFolderIds) return config.lastFolderIds;
  const seed = config.defaultFolderId || config.lastFolderId;
  return seed ? [seed] : [];
}

async function saveToGallery(payload) {
  const config = await getConfig();
  const folderIds = normalizeFolderIds(payload.folderIds);
  const folderId = payload.folderId || folderIds[0] || undefined;

  let response;
  try {
    response = await fetch(config.apiUrl, {
      method: "POST",
      headers: apiHeaders(config),
      body: JSON.stringify({
        mode: payload.mode || "save",
        imageUrl: payload.imageUrl,
        sourceUrl: payload.sourceUrl,
        folderId,
        folderIds,
        collectionPillar: payload.collectionPillar || undefined,
        promptText: payload.promptText || undefined,
        modelName: payload.modelName || undefined,
        midjourneyMetadata: payload.midjourneyMetadata || undefined,
        tagNames: payload.tagNames || [],
        file: payload.file || undefined,
        ingestKey: payload.ingestKey || undefined,
        r2Key: payload.r2Key || undefined,
        mediaContentHash: payload.mediaContentHash || undefined,
        mediaContentType: payload.mediaContentType || undefined,
        mediaSize: payload.mediaSize || undefined,
        mediaFileName: payload.mediaFileName || undefined,
        posterFile: payload.posterFile || undefined,
        imageWidth: payload.imageWidth || undefined,
        imageHeight: payload.imageHeight || undefined,
        mediaType: payload.mediaType || undefined,
        inputImages: Array.isArray(payload.inputImages) ? payload.inputImages : undefined,
        agentDescription: payload.agentDescription || undefined,
      }),
    });
  } catch (err) {
    return {
      ok: false,
      error: `Network error: ${err.message}`,
      apiUrl: config.apiUrl,
    };
  }

  let rawText = "";
  let data = null;
  try {
    rawText = await response.text();
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    // body wasn't JSON — keep the raw text for the error message
  }

  if (!response.ok) {
    const detail = data?.error || rawText.slice(0, 500) || "(empty body)";
    return {
      ok: false,
      error: `HTTP ${response.status} ${response.statusText}: ${detail}`,
      apiUrl: config.apiUrl,
      status: response.status,
    };
  }

  return { ok: true, result: data?.result };
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function hashBlob(blob) {
  if (!globalThis.crypto?.subtle) return undefined;
  try {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
    return Array.from(
      new Uint8Array(digest),
      (byte) => byte.toString(16).padStart(2, "0"),
    ).join("");
  } catch {
    return undefined;
  }
}

async function readImageDimensions(blob) {
  if (typeof createImageBitmap !== "function") return {};
  try {
    const bitmap = await createImageBitmap(blob);
    try {
      return { width: bitmap.width, height: bitmap.height };
    } finally {
      bitmap.close?.();
    }
  } catch {
    return {};
  }
}

function fileNameFromImageUrl(imageUrl, contentType) {
  try {
    const fileName = decodeURIComponent(new URL(imageUrl).pathname.split("/").pop() || "").trim();
    if (fileName) return fileName.slice(0, 500);
  } catch {
    // Fall through to a content-type-aware name.
  }
  return contentType === "image/png" ? "midjourney-original.png" : "captured-image";
}

// Fetch image bytes from the service worker. With `<all_urls>` host permissions
// the worker bypasses page CORS, so signed/CORS-locked CDN images (Krea,
// Recraft, etc.) can be captured client-side instead of relying on a
// server-side refetch that those CDNs would reject.
async function fetchCapturedImage(payload) {
  const imageUrl = typeof payload.imageUrl === "string" ? payload.imageUrl : "";
  const preferredContentType =
    payload.preferredContentType === "image/png" ? "image/png" : undefined;
  const requiredContentType =
    payload.requiredContentType === "image/png" ? "image/png" : undefined;
  if (!imageUrl) {
    return { ok: false, error: "imageUrl is required." };
  }

  let response;
  try {
    response = await fetch(imageUrl, {
      cache: "no-store",
      credentials: "include",
    });
  } catch (err) {
    return { ok: false, error: `Network error: ${err.message}` };
  }

  if (!response.ok) {
    return { ok: false, error: `HTTP ${response.status} ${response.statusText}` };
  }

  try {
    const blob = await response.blob();
    let sourceType = blob.type || response.headers.get("content-type") || "image/jpeg";
    if (requiredContentType === "image/png") {
      const isPng = await SaveToGalleryImageConvert.hasPngSignature(blob);
      if (!isPng) {
        return {
          ok: false,
          error: "Midjourney did not return the original PNG; nothing was saved.",
        };
      }
      sourceType = "image/png";
    }
    // Midjourney captures request PNG. Other WebP/AVIF captures are re-encoded
    // to JPEG while the browser still has the decoder. See image-convert.js.
    const media = await SaveToGalleryImageConvert.convertCapturedBlob(
      blob,
      sourceType,
      preferredContentType,
    );
    return { ok: true, blob: media.blob, contentType: media.contentType };
  } catch (err) {
    return { ok: false, error: `Decode error: ${err.message}` };
  }
}

async function fetchImageBytes(payload) {
  const captured = await fetchCapturedImage(payload);
  if (!captured.ok) return captured;

  if (captured.blob.size > MAX_INLINE_CAPTURE_BYTES) {
    const uploaded = await uploadCapturedImageToR2(payload.imageUrl, captured);
    if (uploaded.ok) {
      return {
        ok: true,
        r2Key: uploaded.r2Key,
        mediaContentHash: uploaded.mediaContentHash,
        contentType: uploaded.mediaContentType,
        mediaSize: uploaded.mediaSize,
        mediaFileName: uploaded.mediaFileName,
        posterFile: uploaded.posterFile,
        width: uploaded.imageWidth,
        height: uploaded.imageHeight,
      };
    }
    // Inline is still worth trying — the save route may accept it, and a 413
    // there is a clearer failure than losing the capture here.
    console.warn(
      "[Save to Gallery] R2 upload of an oversized capture failed:",
      uploaded.error,
    );
  }

  try {
    const base64 = arrayBufferToBase64(await captured.blob.arrayBuffer());
    if (!base64) {
      return { ok: false, error: "Empty image payload." };
    }
    // Dimensions of the bytes actually captured — the calling page usually
    // started from a small CDN variant, so its element size is not the file's.
    const measured = await SaveToGalleryImageConvert.measureBlobDimensions(
      captured.blob,
    );
    return {
      ok: true,
      base64,
      contentType: captured.contentType,
      width: measured?.width,
      height: measured?.height,
    };
  } catch (err) {
    return { ok: false, error: `Decode error: ${err.message}` };
  }
}

function blobFromBase64(base64, contentType) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: contentType || "application/octet-stream" });
}

// The page-side capture fallback (content.js, for CDNs the worker fetch loses
// to) holds bytes this worker never saw. Oversized, they cannot ride in the
// save request either, so they take the same R2 route.
async function uploadCapturedBytesToR2({ imageUrl, base64, contentType }) {
  if (typeof base64 !== "string" || !base64) {
    return { ok: false, error: "No captured bytes to upload." };
  }
  let blob;
  try {
    blob = blobFromBase64(base64, contentType);
  } catch (err) {
    return { ok: false, error: `Could not decode the capture: ${err.message}` };
  }
  return uploadCapturedImageToR2(imageUrl, { blob, contentType: blob.type });
}

async function uploadCapturedImageToR2(imageUrl, captured) {
  const [session, contentHash, dimensions, thumb] = await Promise.all([
    requestUploadSession({ action: "prepare" }),
    hashBlob(captured.blob),
    readImageDimensions(captured.blob),
    // Bytes that go browser → R2 skip the server image pipeline entirely, so
    // nothing else would ever build the preview the masonry loads.
    SaveToGalleryImageConvert.buildThumbnailBlob(captured.blob),
  ]);
  if (!session?.ok || !session.key || !session.url) {
    return { ok: false, error: session?.error || "Could not prepare the R2 upload." };
  }

  let uploadResponse;
  try {
    uploadResponse = await fetch(session.url, {
      method: "PUT",
      headers: { "Content-Type": captured.contentType || "application/octet-stream" },
      body: captured.blob,
    });
  } catch (err) {
    return { ok: false, error: `R2 upload failed: ${err.message}` };
  }
  if (!uploadResponse.ok) {
    return {
      ok: false,
      error: `R2 upload failed (${uploadResponse.status} ${uploadResponse.statusText}).`,
    };
  }

  const completed = await requestUploadSession({ action: "complete", key: session.key });
  if (!completed?.ok) {
    return { ok: false, error: completed?.error || "Could not finalize the R2 upload." };
  }

  return {
    ok: true,
    r2Key: session.key,
    mediaContentHash: contentHash,
    mediaContentType: captured.contentType,
    mediaSize: captured.blob.size,
    mediaFileName: fileNameFromImageUrl(imageUrl, captured.contentType),
    posterFile: await posterFileFromThumbnail(thumb),
    imageWidth: dimensions.width,
    imageHeight: dimensions.height,
  };
}

// The ingest contract carries a thumbnail for R2-hosted media as `posterFile`,
// inline base64. It is a 1024px JPEG, so it stays far below the body limit that
// forced the original out of the request in the first place.
async function posterFileFromThumbnail(thumb) {
  if (!thumb?.blob) return undefined;
  try {
    const base64 = arrayBufferToBase64(await thumb.blob.arrayBuffer());
    if (!base64) return undefined;
    return {
      base64,
      contentType: thumb.contentType,
      width: thumb.width,
      height: thumb.height,
      size: thumb.blob.size,
    };
  } catch (err) {
    console.warn("[Save to Gallery] could not encode the thumbnail:", err);
    return undefined;
  }
}

async function saveOriginalMidjourneyAsset(payload) {
  const captured = await fetchCapturedImage({
    imageUrl: payload.imageUrl,
    preferredContentType: "image/png",
    requiredContentType: "image/png",
  });
  if (!captured.ok) return captured;

  const uploaded = await uploadCapturedImageToR2(payload.imageUrl, captured);
  if (!uploaded.ok) return uploaded;

  const response = await saveToGallery({
    ...payload,
    r2Key: uploaded.r2Key,
    mediaContentHash: uploaded.mediaContentHash,
    mediaContentType: uploaded.mediaContentType,
    mediaSize: uploaded.mediaSize,
    mediaFileName: uploaded.mediaFileName,
    posterFile: uploaded.posterFile,
    imageWidth: uploaded.imageWidth,
    imageHeight: uploaded.imageHeight,
    mediaType: "image",
  });
  const comment = String(payload.comment || "").trim();
  if (!response.ok || !comment) {
    return { ...response, contentType: uploaded.mediaContentType };
  }
  const assetId = response.result?.assetId;
  const noted = await addExtensionComment(assetId, comment);
  return {
    ...response,
    contentType: uploaded.mediaContentType,
    commentSaved: noted.ok,
    commentError: noted.ok ? undefined : noted.error,
  };
}

// Only the page's own world can see the React props that hold a job's typed
// personalization codes, seed and speed. Asked for at save time, so nothing of
// ours stays running in the page.
async function readMidjourneyPageJob(jobId, sender) {
  const tabId = sender?.tab?.id;
  if (typeof tabId !== "number" || !/^[0-9a-f-]{20,}$/i.test(String(jobId || ""))) {
    return null;
  }
  if (!isMidjourneyDocumentUrl(sender.tab.url)) return null;
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [sender.frameId ?? 0] },
    world: "MAIN",
    func: globalThis.SaveToGalleryMidjourney.readJobFromPageWorld,
    args: [jobId],
  });
  return injection?.result ?? null;
}

// The one writer of the copy list, so two Midjourney tabs cannot overwrite each
// other. Tabs follow the list through chrome.storage.onChanged.
const midjourneyCopyList = globalThis.SaveToGalleryMidjourneyCopyList.createStore(
  chrome.storage.local,
);
const MIDJOURNEY_COPY_LIST_ACTIONS = {
  copyListAdd: (message) => midjourneyCopyList.add(message.entry),
  copyListAddDetails: (message) =>
    midjourneyCopyList.addDetails(message.key, message.details),
  copyListRemove: (message) => midjourneyCopyList.remove(message.key),
  copyListClear: () => midjourneyCopyList.clear(),
};

async function addExtensionComment(assetId, body) {
  const id = String(assetId || "").trim();
  const text = String(body || "").trim();
  if (!id) return { ok: false, error: "The save did not return an asset." };
  if (!text) return { ok: false, error: "Comment is empty." };
  const config = await getConfig();
  const url = normalizeRouteUrl(config.apiUrl, COMMENTS_ROUTE_PATH);
  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: apiHeaders(config),
      body: JSON.stringify({ assetId: id, body: text }),
    });
  } catch (err) {
    return { ok: false, error: err.message };
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok || !data?.ok) {
    return { ok: false, error: data?.error || `HTTP ${response.status}` };
  }
  return { ok: true };
}

let dearAnneteWorldId = "";

async function dearAnneteTarget(kind) {
  if (!dearAnneteWorldId) {
    const listed = await listMoodboards("");
    if (!listed?.ok) {
      throw new Error(listed?.error || "Could not load gallery worlds.");
    }
    dearAnneteWorldId = saveTargets.worldIdFromList(listed.worlds);
  }
  return saveTargets.buildQuickSave(kind, dearAnneteWorldId);
}

async function activeMidjourneyTab() {
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const tab = tabs[0];
  if (typeof tab?.id !== "number" || !isTabMessageUrl(tab.url)) {
    throw new Error("Open a Midjourney image first.");
  }
  if (!isMidjourneyDocumentUrl(tab.url)) {
    throw new Error("Open a Midjourney image first.");
  }
  return tab;
}

async function quickSaveMidjourney(kind) {
  const target = await dearAnneteTarget(kind);
  const tab = await activeMidjourneyTab();
  return chrome.tabs.sendMessage(tab.id, {
    action: "saveActiveMidjourneyAsset",
    folderId: target.folderId,
    folderIds: target.folderIds,
    tagNames: target.tagNames,
    savedLabel: target.label,
    triggeredByShortcut: true,
  });
}

async function openMidjourneyComment() {
  const target = await dearAnneteTarget("world");
  const tab = await activeMidjourneyTab();
  return chrome.tabs.sendMessage(tab.id, {
    action: "openGalleryComment",
    folderId: target.folderId,
    folderIds: target.folderIds,
    tagNames: target.tagNames,
    savedLabel: target.label,
  });
}

// A capture comes back either as inline base64 or, when it was too large for
// the request body, as an R2 key the bytes were already uploaded under. Both
// shapes map onto the same save fields.
function capturedMediaFields(captured) {
  if (!captured?.ok) return {};
  if (captured.r2Key) {
    return {
      r2Key: captured.r2Key,
      mediaContentHash: captured.mediaContentHash,
      mediaContentType: captured.contentType,
      mediaSize: captured.mediaSize,
      mediaFileName: captured.mediaFileName,
      posterFile: captured.posterFile,
    };
  }
  return captured.base64
    ? { file: { base64: captured.base64, contentType: captured.contentType } }
    : {};
}

async function saveContextMenuImageInBackground({ imageUrl, sourceUrl, folderIds }) {
  const captured = await fetchImageBytes({ imageUrl });
  const response = await saveToGallery({
    imageUrl,
    sourceUrl,
    folderIds,
    ...capturedMediaFields(captured),
    imageWidth: captured?.width,
    imageHeight: captured?.height,
  });
  return {
    ...response,
    captureError: captured?.ok ? undefined : captured?.error,
  };
}

async function handleOpenSaveMenuContextMenuClick(info, tab) {
  const sourceUrl =
    (typeof info.pageUrl === "string" && info.pageUrl) || tab?.url || "";
  if (typeof tab?.id !== "number" || !isTabMessageUrl(sourceUrl)) return;
  if (!(await isContextMenuSaveAllowed(sourceUrl))) return;

  try {
    await chrome.tabs.sendMessage(
      tab.id,
      {
        action: "openSaveMenuFromContextMenu",
        srcUrl: typeof info.srcUrl === "string" ? info.srcUrl : "",
      },
      { frameId: typeof info.frameId === "number" ? info.frameId : 0 },
    );
  } catch (err) {
    // The menu lives in the page — with no content script there is nothing to open.
    console.warn("[Save to Gallery] could not open the save menu:", err);
  }
}

async function handleImageContextMenuClick(info, tab) {
  if (info.menuItemId === DESCRIBE_CONTEXT_MENU_ID) {
    await describeFromContextMenu(info, tab);
    return;
  }
  if (info.menuItemId === OPEN_SAVE_MENU_CONTEXT_MENU_ID) {
    await handleOpenSaveMenuContextMenuClick(info, tab);
    return;
  }
  if (info.menuItemId !== SAVE_IMAGE_CONTEXT_MENU_ID) return;

  const imageUrl = typeof info.srcUrl === "string" ? info.srcUrl : "";
  if (!imageUrl) return;

  const sourceUrl =
    (typeof info.pageUrl === "string" && info.pageUrl) ||
    (typeof info.frameUrl === "string" && info.frameUrl) ||
    tab?.url ||
    "";

  if (!(await isContextMenuSaveAllowed(sourceUrl))) {
    return;
  }

  const folderIds = await getSavePresetFolderIds();

  if (typeof tab?.id === "number" && isTabMessageUrl(sourceUrl)) {
    try {
      const response = await chrome.tabs.sendMessage(tab.id, {
        action: "saveImageFromContextMenu",
        imageUrl,
        sourceUrl,
        folderId: folderIds[0],
        folderIds,
      });
      if (response?.handled) return;
    } catch {
      // The content script is not reachable on every page. Fall back to a
      // service-worker save so the context menu still works for normal image URLs.
    }
  }

  const response = await saveContextMenuImageInBackground({
    imageUrl,
    sourceUrl,
    folderIds,
  });
  if (!response.ok) {
    console.warn("[Save to Gallery] context menu save failed:", response);
  }
}

// Keep in sync with manifest.json content_scripts.
const CONTENT_SCRIPT_JS_FILES = [
  "image-convert.js",
  "image-qualification.js",
  "midjourney-adapter.js",
  "midjourney-copy-list.js",
  "krea-adapter.js",
  "higgsfield-adapter.js",
  "pinterest-adapter.js",
  "shotdeck-adapter.js",
  "x-adapter.js",
  "content.js",
];
const CONTENT_SCRIPT_CSS_FILES = ["styles.css"];

// After a reload/update, tabs that were already open hold a DEAD copy of the
// content script — saving from them fails until the page is refreshed.
// Re-inject a fresh copy so saving keeps working without a page reload; the
// new copy stamps itself as the active instance and the orphaned one retires
// (see content.js INSTANCE_ID/retireInstance).
async function reinjectContentScripts() {
  if (!chrome.scripting?.executeScript || !chrome.tabs?.query) return;

  let tabs = [];
  try {
    tabs = await chrome.tabs.query({ url: ["http://*/*", "https://*/*"] });
  } catch {
    return;
  }

  await Promise.allSettled(
    tabs.map(async (tab) => {
      if (typeof tab.id !== "number") return;
      // Restricted pages (web store, error pages) reject injection — skip them
      // silently; those tabs fall back to the content script's reload banner.
      // Midjourney tabs get every script (dock, queue, quick edit, packs):
      // each new copy hides the old copy's dock and box, so an update shows
      // without a page reload.
      const onMidjourney = /^https:\/\/([a-z0-9-]+\.)*midjourney\.com\//i.test(tab.url || "");
      await chrome.scripting.insertCSS({
        target: { tabId: tab.id },
        files: onMidjourney ? CONTENT_STYLE_FILES : CONTENT_SCRIPT_CSS_FILES,
      });
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: onMidjourney ? CONTENT_SCRIPT_FILES : CONTENT_SCRIPT_JS_FILES,
      });
      // The Describe watcher lives in the page itself (it installs once per page).
      if (onMidjourney) {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["mj-describe-hook.js"], world: "MAIN" });
      }
    }),
  );
}

function installContextMenus() {
  if (!chrome.contextMenus) return;
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create(
      {
        id: SAVE_IMAGE_CONTEXT_MENU_ID,
        title: "Save to laniameda",
        contexts: ["image"],
      },
      () => {
        // Ignore duplicate/create timing errors across service-worker restarts.
        void chrome.runtime.lastError;
      },
    );
    chrome.contextMenus.create(
      {
        id: DESCRIBE_CONTEXT_MENU_ID,
        title: "Describe to a prompt",
        contexts: ["image"],
      },
      () => {
        void chrome.runtime.lastError;
      },
    );
    chrome.contextMenus.create(
      {
        id: OPEN_SAVE_MENU_CONTEXT_MENU_ID,
        title: "Save to gallery…",
        contexts: ["image", "video", "link", "page"],
        documentUrlPatterns: OPEN_SAVE_MENU_URL_PATTERNS,
      },
      () => {
        void chrome.runtime.lastError;
      },
    );
  });
}

function updateContextMenuVisibility(info, tab) {
  const sourceUrl =
    (typeof info?.pageUrl === "string" && info.pageUrl) ||
    (typeof info?.frameUrl === "string" && info.frameUrl) ||
    tab?.url ||
    "";

  isContextMenuSaveAllowed(sourceUrl).then((isAllowed) => {
    for (const menuId of [SAVE_IMAGE_CONTEXT_MENU_ID, OPEN_SAVE_MENU_CONTEXT_MENU_ID]) {
      chrome.contextMenus.update(
        menuId,
        { visible: Boolean(isAllowed) },
        () => {
          void chrome.runtime.lastError;
        },
      );
    }
    chrome.contextMenus.refresh?.();
  }).catch(() => {});
}

async function captureTabScreenshot(tabId) {
  // Resolve the windowId from the tab so captureVisibleTab targets the right window.
  const tab = await chrome.tabs.get(tabId);
  const windowId = tab?.windowId;
  if (typeof windowId !== "number") {
    throw new Error("Could not resolve window for tab.");
  }
  const dataUrl = await chrome.tabs.captureVisibleTab(windowId, {
    format: "png",
  });
  if (!dataUrl || !dataUrl.startsWith("data:image/")) {
    throw new Error("Screenshot capture returned an empty result.");
  }
  // Strip the data:image/...;base64, prefix so Convex stores raw base64.
  const commaIndex = dataUrl.indexOf(",");
  const base64 = commaIndex >= 0 ? dataUrl.slice(commaIndex + 1) : "";
  if (!base64) {
    throw new Error("Screenshot is missing base64 payload.");
  }
  return base64;
}

async function bookmarkPage(payload) {
  const sourceUrl = typeof payload.sourceUrl === "string" ? payload.sourceUrl : "";
  if (!sourceUrl) {
    return { ok: false, error: "Source URL is required." };
  }
  const tabId = typeof payload.tabId === "number" ? payload.tabId : null;
  if (tabId === null) {
    return { ok: false, error: "Active tab id is required." };
  }

  let screenshotBase64;
  try {
    screenshotBase64 = await captureTabScreenshot(tabId);
  } catch (err) {
    return {
      ok: false,
      error: `Screenshot failed: ${err.message || String(err)}`,
    };
  }

  const config = await getConfig();
  const bookmarkUrl = normalizeRouteUrl(config.apiUrl, BOOKMARK_ROUTE_PATH);

  const body = {
    description: payload.description || undefined,
    captureKind: "website",
    saveIntent: "utility",
    inspirationType: "website",
    capture: {
      mode: "page",
      sourceUrl,
      sourceTitle: payload.sourceTitle || undefined,
      title: payload.title || undefined,
      screenshotBase64,
      screenshotContentType: "image/png",
    },
  };

  let response;
  try {
    response = await fetch(bookmarkUrl, {
      method: "POST",
      headers: apiHeaders(config),
      body: JSON.stringify(body),
    });
  } catch (err) {
    return {
      ok: false,
      error: `Network error: ${err.message}`,
      apiUrl: bookmarkUrl,
    };
  }

  let rawText = "";
  let data = null;
  try {
    rawText = await response.text();
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    // body wasn't JSON
  }

  if (!response.ok) {
    const detail = data?.error || rawText.slice(0, 500) || "(empty body)";
    return {
      ok: false,
      error: `HTTP ${response.status} ${response.statusText}: ${detail}`,
      apiUrl: bookmarkUrl,
      status: response.status,
    };
  }

  return { ok: true, result: data?.result };
}


// Crop the visible tab to one post. `crop` is in CSS pixels of the page's
// viewport; the screenshot is in device pixels, so scale by the ratio.
async function captureTabCrop(tab, crop) {
  if (typeof tab?.windowId !== "number") {
    throw new Error("Could not resolve window for tab.");
  }
  const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
  if (!dataUrl || !dataUrl.startsWith("data:image/")) {
    throw new Error("Screenshot capture returned an empty result.");
  }
  const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
  const viewportWidth = Number(crop.viewportWidth) || bitmap.width;
  const scale = bitmap.width / viewportWidth;
  const sx = Math.max(0, Math.round(Number(crop.x) * scale));
  const sy = Math.max(0, Math.round(Number(crop.y) * scale));
  const sw = Math.min(bitmap.width - sx, Math.round(Number(crop.width) * scale));
  const sh = Math.min(bitmap.height - sy, Math.round(Number(crop.height) * scale));
  if (!(sw > 0 && sh > 0)) {
    throw new Error("The post is not visible on screen.");
  }
  const canvas = new OffscreenCanvas(sw, sh);
  canvas.getContext("2d").drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
  bitmap.close?.();
  let blob = await canvas.convertToBlob({ type: "image/png" });
  if (blob.size > MAX_INLINE_CAPTURE_BYTES) {
    blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
  }
  return {
    base64: arrayBufferToBase64(await blob.arrayBuffer()),
    contentType: blob.type || "image/png",
  };
}

async function postXPost(config, body) {
  const url = normalizeRouteUrl(config.apiUrl, X_POST_ROUTE_PATH);
  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: apiHeaders(config),
      body: JSON.stringify(body),
    });
  } catch (err) {
    return { ok: false, error: `Network error: ${err.message}`, apiUrl: url };
  }
  let rawText = "";
  let data = null;
  try {
    rawText = await response.text();
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    // body wasn't JSON
  }
  if (!response.ok) {
    const detail = data?.error || rawText.slice(0, 500) || "(empty body)";
    return {
      ok: false,
      error: `HTTP ${response.status} ${response.statusText}: ${detail}`,
      apiUrl: url,
      status: response.status,
    };
  }
  return { ok: true, result: data?.result };
}

// Save an X post as a bookmark. Posts with media let the gallery fetch the
// first photo as the preview; text posts send a crop of the post. If the
// media fetch fails server-side, retry once with the crop.
async function saveXPost(payload, tab) {
  const post = payload.post;
  if (!post || typeof post.url !== "string") {
    return { ok: false, error: "Post URL is required." };
  }
  const config = await getConfig();
  const body = {
    post,
    folderIds: normalizeFolderIds(payload.folderIds),
    userNote: payload.userNote || undefined,
  };
  const hasMedia = Array.isArray(post.media) && post.media.length > 0;
  const crop = payload.crop && typeof payload.crop === "object" ? payload.crop : null;

  const withCrop = async () => {
    if (!crop) {
      return { ok: false, error: "Scroll the post into view and try again." };
    }
    let preview;
    try {
      preview = await captureTabCrop(tab, crop);
    } catch (err) {
      return { ok: false, error: `Screenshot failed: ${err.message || String(err)}` };
    }
    return postXPost(config, { ...body, preview });
  };

  if (!hasMedia) return withCrop();
  const result = await postXPost(config, body);
  if (!result.ok && crop && /media|preview/i.test(result.error || "")) {
    return withCrop();
  }
  return result;
}

// Read-only "already saved?" lookup — powers the In-gallery state on the
// Midjourney viewer save widget. One request carries every url asked for
// within a short window; answers are cached (see asset-status.js).
const assetStatus = globalThis.SaveToGalleryAssetStatus.createAssetStatusClient({
  fetchStatuses: (imageUrls) => fetchAssetStatuses(imageUrls),
});

function checkAssetStatus(payload) {
  return assetStatus.check(Array.isArray(payload.imageUrls) ? payload.imageUrls : []);
}

async function fetchAssetStatuses(imageUrls) {
  const config = await getConfig();
  const statusUrl = normalizeRouteUrl(config.apiUrl, ASSET_STATUS_ROUTE_PATH);

  let response;
  try {
    response = await fetch(statusUrl, {
      method: "POST",
      headers: apiHeaders(config),
      body: JSON.stringify({ imageUrls }),
    });
  } catch (err) {
    return { ok: false, error: `Network error: ${err.message}`, apiUrl: statusUrl };
  }

  let rawText = "";
  let data = null;
  try {
    rawText = await response.text();
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    // body wasn't JSON
  }

  if (!response.ok) {
    const detail = data?.error || rawText.slice(0, 500) || "(empty body)";
    return {
      ok: false,
      error: `HTTP ${response.status} ${response.statusText}: ${detail}`,
      apiUrl: statusUrl,
      status: response.status,
    };
  }

  return { ok: true, statuses: Array.isArray(data?.statuses) ? data.statuses : [] };
}

// ── Moodboards (gallery moodboard codes for the Midjourney dock) ──

// The --sref codes a world's styles and presets use (Rerun random, mj-rerun.js).
async function listWorldSrefs(world) {
  if (!world) return { ok: true, srefs: [] };
  const config = await getConfig();
  const url = `${normalizeRouteUrl(config.apiUrl, SREFS_ROUTE_PATH)}?world=${encodeURIComponent(world)}`;
  try {
    const response = await fetch(url, { method: "GET", headers: apiHeaders(config) });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) return { ok: false, status: response.status, error: data?.error || `HTTP ${response.status}` };
    return data;
  } catch (err) {
    return { ok: false, error: `Network error: ${err.message}` };
  }
}

async function listMoodboards(world) {
  const config = await getConfig();
  let url = normalizeRouteUrl(config.apiUrl, MOODBOARDS_ROUTE_PATH);
  if (world) {
    url += `?world=${encodeURIComponent(world)}`;
  }
  let response;
  try {
    response = await fetch(url, { method: "GET", headers: apiHeaders(config) });
  } catch (err) {
    return { ok: false, error: `Network error: ${err.message}` };
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    // body wasn't JSON
  }
  if (!response.ok || !data) {
    return {
      ok: false,
      status: response.status,
      error: data?.error || `HTTP ${response.status}`,
    };
  }
  return data;
}

// The dock's own presets (board, profiles, settings) are kept as gallery style
// presets of the world, so the gallery's prompt runs can use them.
async function syncDockPresets(world, presets) {
  if (!world || !Array.isArray(presets)) return { ok: false, error: "Nothing to sync." };
  const config = await getConfig();
  const url = normalizeRouteUrl(config.apiUrl, MOODBOARDS_ROUTE_PATH);
  const body = {
    action: "syncPresets",
    world,
    presets: presets.slice(0, 32).map((preset) => ({ id: String(preset.id || ""), name: String(preset.name || ""), codes: Array.isArray(preset.codes) ? preset.codes : [], params: preset.params || "" })),
  };
  try {
    const response = await fetch(url, { method: "POST", headers: { ...apiHeaders(config), "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return await response.json().catch(() => ({ ok: response.ok }));
  } catch (err) {
    return { ok: false, error: `Network error: ${err.message}` };
  }
}

// The Midjourney Queue panel reads the queue (GET) and saves edits, skips and
// the record of a send Michael made himself (POST). It never submits a job.
async function mjQueueRequest(message) {
  const config = await getConfig();
  let url = normalizeRouteUrl(config.apiUrl, MJ_QUEUE_ROUTE_PATH);
  const post = message.method === "POST";
  if (!post && message.query) {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(message.query)) {
      if (value != null && value !== "") search.set(key, String(value));
    }
    const text = search.toString();
    if (text) url += `?${text}`;
  }
  let response;
  try {
    response = await fetch(url, {
      method: post ? "POST" : "GET",
      headers: apiHeaders(config),
      body: post ? JSON.stringify(message.body || {}) : undefined,
    });
  } catch (err) {
    return { ok: false, error: `Network error: ${err.message}` };
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    // body wasn't JSON
  }
  if (!response.ok || !data) {
    return { ok: false, status: response.status, error: data?.error || `HTTP ${response.status}` };
  }
  return data;
}

// ── The writer: this Mac, Cloud · fal or Cloud · Pika ──
// Every writer call (quick edit, the describer, Grow) runs where the art
// director picked (writer-choice.js, chrome.storage.sync writerMode):
//   local  the laniameda writer bridge (extension-writer/ in the repo, a
//          LaunchAgent on 127.0.0.1) runs `claude -p` on the chosen Claude
//          model. The gallery still builds the messages and reads the answer:
//          stage "messages" fetches them, the bridge writes, stage "finish"
//          hands the raw answer back.
//   fal    the gallery's providers, fal only (`provider: "fal"`).
//   pika   the gallery's providers, Pika only.
// It never moves somewhere else by itself (Michael, 22 Nov 2026): a failure
// comes back with `where`, and the card offers the other place as one click.
//
// The default writer model (MJ settings → Writer, 19 Nov 2026) is one setting
// for every tool, and each tool's system prompt can be replaced there: the
// custom text rides on every call as `rules`, and the system prompt each
// answer was written with is kept as "last sent" for the panel to show.
const WRITER_BRIDGE = "http://127.0.0.1:47615";
const WRITER_KEYS = { mode: "writerMode", model: "writerModel", rules: "writerRules", lastSystem: "writerLastSystem" };
const writerChoice = globalThis.SaveToGalleryWriterChoice;
// Models the bridge can run (DeepSeek is cloud only). An older bridge lists fewer in /health.
const WRITER_LOCAL_MODELS = ["haiku", "sonnet", "opus", "fable"];
const RECREATE_ROUTE_PATH = "/api/extension/image-edit-recreate";
const WRITER_TOOL_BY_PATH = { [EXPAND_ROUTE_PATH]: "grow", [DESCRIBE_ROUTE_PATH]: "describe", [RECREATE_ROUTE_PATH]: "describe", [QUICK_EDIT_ROUTE_PATH]: "edit", [THREAD_CHAT_ROUTE_PATH]: "chat" };
let writerSeen = { at: 0, up: false, models: [] };

async function writerSettings() {
  const stored = await chrome.storage.sync.get([WRITER_KEYS.mode, WRITER_KEYS.model]).catch(() => ({}));
  return { mode: writerChoice.modeOf(stored?.[WRITER_KEYS.mode]), model: writerChoice.modelOf(stored?.[WRITER_KEYS.model]) };
}

async function writerBridgeUp(fresh = false) {
  if (!fresh && Date.now() - writerSeen.at < 20_000) return writerSeen.up;
  let up = false;
  let models = [];
  try {
    const response = await fetch(`${WRITER_BRIDGE}/health`, { signal: AbortSignal.timeout(900), cache: "no-store" });
    const health = response.ok ? await response.json().catch(() => null) : null;
    up = Boolean(health?.ok);
    models = Array.isArray(health?.models) ? health.models : ["haiku", "sonnet"];
  } catch {
    up = false;
  }
  writerSeen = { at: Date.now(), up, models };
  return up;
}
const bridgeRuns = (model) => WRITER_LOCAL_MODELS.includes(model) && writerSeen.models.includes(model);

async function writerBridgeWrite(messages, maxTokens, model, purpose) {
  try {
    const response = await fetch(`${WRITER_BRIDGE}/v1/write`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages, maxTokens, model, purpose }),
      // Opus and Fable on a whole world bible need longer than Haiku.
      signal: AbortSignal.timeout(model === "haiku" ? 120_000 : 200_000),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.ok) return { ok: false, error: data?.error || `the bridge answered ${response.status}` };
    return data;
  } catch (err) {
    writerSeen = { at: 0, up: false, models: [] };
    return { ok: false, error: err?.name === "TimeoutError" ? "it took too long" : "the bridge is not answering" };
  }
}

// The art director's own system prompt for a tool, when he wrote one.
async function writerRulesFor(tool) {
  if (!tool) return undefined;
  const stored = await chrome.storage.local.get(WRITER_KEYS.rules).catch(() => ({}));
  const text = stored?.[WRITER_KEYS.rules]?.[tool];
  return typeof text === "string" && text.trim() ? text : undefined;
}

// The system prompt the last answer of a tool was written with (MJ settings → Writer → Last sent).
async function rememberSystem(tool, res) {
  if (!tool || !res?.ok || typeof res.systemPrompt !== "string" || !res.systemPrompt) return;
  const stored = await chrome.storage.local.get(WRITER_KEYS.lastSystem).catch(() => ({}));
  const all = stored?.[WRITER_KEYS.lastSystem] && typeof stored[WRITER_KEYS.lastSystem] === "object" ? stored[WRITER_KEYS.lastSystem] : {};
  all[tool] = { at: Date.now(), model: res.model || "", world: res.world || "", text: res.systemPrompt.slice(0, 200_000) };
  await chrome.storage.local.set({ [WRITER_KEYS.lastSystem]: all }).catch(() => {});
}

// One writer call, where the picker says. A failure carries `where` (the place
// that failed), `model` and `offer` (the other place, for a one-click retry).
async function writerCall(path, body, place) {
  const tool = WRITER_TOOL_BY_PATH[path];
  const settings = { ...(await writerSettings()), ...(place ? { mode: writerChoice.modeOf(place) } : {}) };
  const rules = await writerRulesFor(tool);
  const model = writerChoice.modelOf(body.model || settings.model);
  const full = { ...body, model, ...(rules ? { rules } : {}) };
  const post = async (payload) => {
    const res = await describeFetchJson(path, { method: "POST", body: JSON.stringify(payload) });
    if (!payload.local || payload.local.stage === "finish") await rememberSystem(tool, res);
    return res;
  };
  const failed = (where, error) => {
    const res = { ok: false, error, where, model };
    return { ...res, offer: writerChoice.offerFor(res), offers: writerChoice.offersFor(res) };
  };
  if (settings.mode !== "local") {
    const res = await post({ ...full, provider: settings.mode });
    if (res?.ok) return res;
    const name = writerChoice.whereOf(settings.mode).name;
    return failed(settings.mode, `${name} failed: ${String(res?.error || "no answer").replace(/\.$/, "")}.`);
  }
  if (!writerChoice.runsOn("local", model)) return failed("local", `${writerChoice.modelInfo(model).name} does not run on this Mac.`);
  const up = await writerBridgeUp(true);
  if (!up) return failed("local", "The writer on this Mac is not running (extension-writer/install.sh starts it).");
  if (!bridgeRuns(model)) return failed("local", `The writer on this Mac is older and cannot run ${writerChoice.modelInfo(model).name}: run extension-writer/install.sh again.`);
  const prepared = await post({ ...full, local: { stage: "messages" } });
  if (!prepared?.ok) return failed("local", `The gallery could not prepare the local run: ${prepared?.error || "it refused the request"}.`);
  if (!prepared.local?.messages) return failed("local", "This gallery has no local runs yet.");
  const written = await writerBridgeWrite(prepared.local.messages, prepared.local.maxTokens, model, path === "/api/extension/image-edit-chat" ? "image-edit" : undefined);
  if (!written.ok) return failed("local", `The writer on this Mac failed: ${written.error}.`);
  const res = await post({ ...full, local: { stage: "finish", raw: written.text, model: written.model, ms: written.ms } });
  return res?.ok ? res : failed("local", res?.error || "Could not write.");
}

// A writer call that does not stop on one refused key or a sleeping bridge:
// the chosen place first, then the others (writerChoice.rotation). `hold`
// keeps the place that answered for the next step of the same answer. The
// result says where it moved from (`moved`), so the card can tell him.
async function writerCallAny(path, body, hold = {}) {
  const settings = await writerSettings();
  const model = writerChoice.modelOf(body.model || settings.model);
  const tried = [];
  for (const place of writerChoice.rotation(hold.mode || settings.mode, model)) {
    const res = await writerCall(path, { ...body, model: place.model }, place.mode);
    if (res?.ok) {
      hold.mode = place.mode;
      const wrote = { where: place.mode, label: writerChoice.label(place.mode, place.model) };
      return tried.length ? { ...res, wrote, moved: { from: writerChoice.whereOf(tried[0].where).name, why: tried[0].error } } : { ...res, wrote };
    }
    tried.push({ where: place.mode, error: String(res?.error || "no answer") });
    if (writerChoice.sameEverywhere(res?.error)) return res;
  }
  return { ok: false, error: `No writer answered. ${tried.map((entry) => entry.error).join(" ")}`.slice(0, 600), tried };
}

// The Shots switch (Grow card and quick edit, one setting): off, auto or
// random, and the collection the shots come from (empty = CINEMATIC SHOTS).
// Auto from the shelf is the gallery's default, so nothing is sent for it.
const SHOTS_KEY = "writerShots";
async function writerShots() {
  const stored = await chrome.storage.local.get(SHOTS_KEY).catch(() => ({}));
  const value = stored?.[SHOTS_KEY] || {};
  const mode = ["off", "auto", "random"].includes(value.mode) ? value.mode : "auto";
  const from = typeof value.from === "string" ? value.from.slice(0, 64) : "";
  return mode === "auto" && !from ? undefined : { mode, ...(from ? { from } : {}) };
}

// What the cards and the side panel show and switch: where the writer runs and on which model.
async function writerRequest(message) {
  if (message.do === "set") {
    const next = {};
    if (writerChoice.WHERE_KEYS.includes(message.mode)) next[WRITER_KEYS.mode] = message.mode;
    if (writerChoice.MODEL_KEYS.includes(message.model)) next[WRITER_KEYS.model] = message.model;
    await chrome.storage.sync.set(next).catch(() => {});
  }
  if (message.do === "prompts") {
    // The gallery's default system prompts and its model list, for MJ settings → Writer.
    return describeFetchJson(WRITER_PROMPTS_ROUTE_PATH, { method: "GET" });
  }
  if (message.do === "keys") {
    // Which fal / Pika key the cloud writer uses, checked, with its balance.
    return describeFetchJson(PROVIDER_KEY_ROUTE_PATH, { method: "GET" });
  }
  if (message.do === "saveKey") {
    const provider = message.provider === "pika" ? "pika" : "fal";
    const key = String(message.key || "").trim();
    if (!key) return { ok: false, error: "Paste a key first." };
    return describeFetchJson(PROVIDER_KEY_ROUTE_PATH, { method: "POST", body: JSON.stringify({ provider, key }) });
  }
  const [settings, up] = await Promise.all([writerSettings(), writerBridgeUp(Boolean(message.fresh))]);
  return {
    ok: true, ...settings, up, bridgeModels: up ? writerSeen.models : [],
    local: settings.mode === "local" && up && bridgeRuns(settings.model),
    label: writerChoice.label(settings.mode, settings.model),
  };
}

// The side panel's Keys tab (keys-panel.js): the gallery's sealed provider
// keys and sign-ins (several per provider, rotated by the gallery), and the
// Dreamina CLI on this Mac through the writer bridge.
async function providerKeysRequest(message) {
  const id = String(message.id || "");
  switch (message.do) {
    case "list":
      return describeFetchJson(`${PROVIDER_KEY_ROUTE_PATH}${message.check ? "?check=1" : ""}`, { method: "GET" });
    case "save": {
      const provider = message.provider === "pika" ? "pika" : "fal";
      const key = String(message.key || "").trim();
      if (!key) return { ok: false, error: "Paste a key first." };
      const label = String(message.label || "").trim().slice(0, 40);
      return describeFetchJson(PROVIDER_KEY_ROUTE_PATH, { method: "POST", body: JSON.stringify({ provider, key, ...(label ? { label } : {}) }) });
    }
    case "check":
      return describeFetchJson(PROVIDER_KEY_ROUTE_PATH, { method: "POST", body: JSON.stringify({ action: "check", id }) });
    case "update": {
      const body = { id };
      if (typeof message.label === "string") body.label = message.label.slice(0, 40);
      if (typeof message.paused === "boolean") body.paused = message.paused;
      if (message.unblock) body.unblock = true;
      if (["up", "down", "top"].includes(message.move)) body.move = message.move;
      return describeFetchJson(PROVIDER_KEY_ROUTE_PATH, { method: "PATCH", body: JSON.stringify(body) });
    }
    case "remove":
      return describeFetchJson(PROVIDER_KEY_ROUTE_PATH, { method: "DELETE", body: JSON.stringify({ id }) });
    case "local":
      try {
        const response = await fetch(`${WRITER_BRIDGE}/providers`, { signal: AbortSignal.timeout(60_000), cache: "no-store" });
        if (response.status === 404) return { ok: false, error: "old" };
        return (await response.json().catch(() => null)) || { ok: false, error: "down" };
      } catch {
        return { ok: false, error: "down" };
      }
    case "dreaminaLogin":
      try {
        const response = await fetch(`${WRITER_BRIDGE}/providers/dreamina/login`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: "{}", signal: AbortSignal.timeout(45_000),
        });
        if (response.status === 404) return { ok: false, error: "The writer bridge on this Mac is older: run extension-writer/install.sh again." };
        return (await response.json().catch(() => null)) || { ok: false, error: "The bridge did not answer." };
      } catch {
        return { ok: false, error: "The writer bridge on this Mac is not running (extension-writer/install.sh starts it)." };
      }
    default:
      return { ok: false, error: "Unknown request." };
  }
}

// A thread's chat (mj-queue-panel.js): Michael's message goes into the
// thread's chat first (so an agent on MCP can answer it too), then the writer
// answers where the picker says (This Mac, Cloud · fal, Cloud · Pika) and the
// gallery applies what it changes. A retry (messageId, after "Try …") answers
// the same message again. A failure leaves the message waiting, with why, and
// carries the other place as an offer. Nothing is sent to Midjourney.
async function threadChatRequest(message) {
  const batch = String(message.batch || "").trim();
  if (!batch) return { ok: false, error: "No thread." };
  if (writerChoice.WHERE_KEYS.includes(message.mode)) {
    await writerRequest({ do: "set", mode: message.mode, model: message.model });
  }
  let messageId = message.messageId ? String(message.messageId) : "";
  if (!messageId) {
    const text = String(message.text || "").trim();
    if (!text) return { ok: false, error: "Write something first." };
    const posted = await mjQueueRequest({ method: "POST", body: { action: "chat", batch, text } });
    if (!posted?.ok || !posted.message?.id) return { ok: false, error: posted?.error || "Not saved.", stage: "post" };
    messageId = posted.message.id;
  }
  const settings = await writerSettings();
  const res = await writerCall(THREAD_CHAT_ROUTE_PATH, { batch, messageId, model: settings.model });
  if (res?.ok) return { ...res, messageId };
  await mjQueueRequest({ method: "POST", body: { action: "chatFailed", messageId, error: String(res?.error || "The writer failed.").slice(0, 300) } }).catch(() => null);
  return { ...res, ok: false, messageId };
}

// Quick edit of a Midjourney prompt (mj-quick-edit.js): the gallery runs one
// short call on the default writer model (fal, then Pika) and returns the text.
async function quickEditRequest(message) {
  const body = {
    prompt: String(message.prompt || ""),
    selection: message.selection ? String(message.selection) : undefined,
    instruction: String(message.instruction || ""),
    system: message.system ? String(message.system) : undefined,
    // The default writer model (MJ settings → Writer), the same for every tool.
    model: (await writerSettings()).model,
    // Only the world picked for the quick edit is read (Michael, 23 Nov 2026):
    // never one guessed from the prompt's codes.
    world: message.fallbackWorld && message.fallbackWorld !== "none" && message.fallbackWorld !== "auto" ? String(message.fallbackWorld) : "none",
    shots: await writerShots(),
  };
  return writerCall(QUICK_EDIT_ROUTE_PATH, body);
}

// ── Describer (mj-describe-core.js): a picture into our Midjourney prompt ──
// The gallery runs the quick edit's agent with the picture; the worker only
// reads the image, carries the calls and files the pair when asked. Nothing
// here talks to Midjourney.

const DESCRIBE_EDGE = 1024;

async function describeFetchJson(path, init) {
  const config = await getConfig();
  let response;
  try {
    response = await fetch(normalizeRouteUrl(config.apiUrl, path), { ...init, headers: apiHeaders(config) });
  } catch (err) {
    return { ok: false, error: `Network error: ${err.message}` };
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data || data.ok === false) return { ok: false, status: response.status, error: data?.error || `HTTP ${response.status}` };
  return { ok: true, ...data };
}

// The picture at 1024 px as a JPEG data URL (Midjourney's CDN refuses the
// gallery's server, so the bytes travel with the request), plus its size.
async function prepareDescribeImage({ imageUrl, dataUrl }) {
  let blob;
  try {
    if (typeof dataUrl === "string" && dataUrl.startsWith("data:image/")) {
      blob = await (await fetch(dataUrl)).blob();
    } else if (typeof imageUrl === "string" && /^https?:\/\//.test(imageUrl)) {
      const response = await fetch(imageUrl, { credentials: "include", cache: "force-cache" });
      if (!response.ok) return { ok: false, error: `The picture answered ${response.status}.` };
      blob = await response.blob();
    } else {
      return { ok: false, error: "No picture." };
    }
    const bitmap = await createImageBitmap(blob);
    const width = bitmap.width;
    const height = bitmap.height;
    const scale = Math.min(1, DESCRIBE_EDGE / Math.max(width, height));
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
    const context = canvas.getContext("2d");
    context.fillStyle = "#191919";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    const jpeg = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.86 });
    return { ok: true, dataUrl: `data:image/jpeg;base64,${arrayBufferToBase64(await jpeg.arrayBuffer())}`, width, height };
  } catch (err) {
    return { ok: false, error: `Could not read the picture: ${err.message}` };
  }
}

async function saveDescribedPair(message) {
  const imageUrl = typeof message.imageUrl === "string" && /^https?:\/\//.test(message.imageUrl) ? message.imageUrl : undefined;
  let media = {};
  let width;
  let height;
  let hashSource = imageUrl || "";
  if (imageUrl) {
    const captured = await fetchImageBytes({ imageUrl });
    if (!captured.ok) return { ok: false, error: captured.error || "Could not read the picture." };
    media = capturedMediaFields(captured);
    width = captured.width;
    height = captured.height;
  } else if (typeof message.dataUrl === "string" && message.dataUrl.startsWith("data:image/")) {
    const [head, base64] = message.dataUrl.split(",");
    const contentType = /data:([^;]+)/.exec(head)?.[1] || "image/png";
    media = { file: { base64, contentType } };
    hashSource = base64.slice(0, 20000);
  } else {
    return { ok: false, error: "No picture to save." };
  }
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(hashSource));
  const key = [...new Uint8Array(digest)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
  const res = await saveToGallery({
    imageUrl,
    sourceUrl: message.pageUrl || imageUrl,
    folderIds: message.folderId ? [message.folderId] : [],
    collectionPillar: "inspirations",
    promptText: message.promptText,
    agentDescription: message.agentDescription,
    ingestKey: `describe:${key}`,
    imageWidth: width,
    imageHeight: height,
    ...media,
  });
  if (res?.ok && imageUrl) assetStatus.markSaved(imageUrl);
  return res;
}

async function describeRequest(message) {
  switch (message.op) {
    case "worlds": {
      const res = await listMoodboards();
      return res?.ok ? { ok: true, worlds: (res.worlds || []).map((w) => ({ key: w.key, name: w.name, worldId: w.worldId })) } : res;
    }
    case "prepare":
      return prepareDescribeImage(message);
    case "run":
      // The cinematographer's description and one V8.2 prompt (no world style laid over it).
      return writerCall(DESCRIBE_ROUTE_PATH, {
        image: message.image,
        descriptions: Array.isArray(message.descriptions) ? message.descriptions.slice(0, 4) : undefined,
        aspect: message.aspect || undefined,
        width: message.width || undefined,
        height: message.height || undefined,
        system: message.system || undefined,
        note: message.note || undefined,
      });
    case "queue":
      return describeFetchJson(MJ_QUEUE_ROUTE_PATH, {
        method: "POST",
        body: JSON.stringify({ action: "queue", batch: message.batch, world: message.world || undefined, items: [message.item] }),
      });
    case "save":
      return saveDescribedPair(message);
    default:
      return { ok: false, error: "Unknown describe step." };
  }
}

// ── Grow (mj-expand.js): one Midjourney frame into more prompts in its look ──
// The gallery's writer (Haiku 5.5) sees the picture and the command that made
// it; codes and params are put back on every result by the gallery. The worker
// reads the image and carries the calls. Nothing here talks to Midjourney.
async function expandRequest(message, sender) {
  switch (message.op) {
    case "openQueue": {
      // The click or key in the card is the user gesture sidePanel.open needs.
      try {
        if (sender?.tab?.windowId != null) await chrome.sidePanel.open({ windowId: sender.tab.windowId });
      } catch (err) {
        return { ok: false, error: `The side panel did not open: ${err.message}` };
      }
      await chrome.storage.sync.set({ extensionMode: "queue" }).catch(() => {});
      const batchKey = typeof message.batchKey === "string" ? message.batchKey.trim() : "";
      if (batchKey) {
        await chrome.storage.local.set({ stgMjqView: "thread", stgMjqBatch: batchKey }).catch(() => {});
        chrome.runtime.sendMessage({ action: "mjQueueOpenThread", batchKey }, () => { void chrome.runtime.lastError; });
      }
      return { ok: true };
    }
    case "worlds": {
      const res = await listMoodboards();
      return res?.ok ? { ok: true, worlds: (res.worlds || []).map((w) => ({ key: w.key, name: w.name, worldId: w.worldId })) } : res;
    }
    case "prepare":
      return prepareDescribeImage(message);
    case "writer":
      return writerRequest(message);
    case "worldOf":
      // Only the flags matter for this: the codes say which world it is.
      return describeFetchJson(WORLD_ROUTE_PATH, {
        method: "POST",
        body: JSON.stringify({ world: "auto", command: String(message.command || "").slice(0, 8000), frame: message.frame ? String(message.frame).slice(0, 600) : undefined }),
      });
    case "shotSources":
      return describeFetchJson(SHOTS_ROUTE_PATH, { method: "GET" });
    case "run":
      return writerCall(EXPAND_ROUTE_PATH, {
        shots: await writerShots(),
        image: message.image,
        command: message.command || undefined,
        preset: message.preset || undefined,
        idea: message.idea || undefined,
        count: message.count || undefined,
        world: message.world || undefined,
        frame: message.frame ? String(message.frame).slice(0, 600) : undefined,
        system: message.system || undefined,
        keepImages: message.keepImages || undefined,
        srefUrl: message.srefUrl || undefined,
        // "Use this image as" and "Replay previous prompts" (17 Nov 2026).
        attach: message.attach || undefined,
        attachUrl: message.attachUrl || undefined,
        previous: Array.isArray(message.previous) && message.previous.length ? message.previous.slice(0, 10).map((text) => String(text).slice(0, 3000)) : undefined,
        width: message.width || undefined,
        height: message.height || undefined,
      });
    case "queue":
      return describeFetchJson(MJ_QUEUE_ROUTE_PATH, {
        method: "POST",
        body: JSON.stringify({
          action: "queue",
          batch: message.batch,
          world: message.world || undefined,
          ...(message.mjFolderId ? { mjFolderId: message.mjFolderId } : {}),
          ...(message.mjFolderName ? { mjFolderName: message.mjFolderName } : {}),
          items: message.items,
        }),
      });
    default:
      return { ok: false, error: "Unknown grow step." };
  }
}

// Right-click an image → the side panel's Describe tab opens with it.
async function describeFromContextMenu(info, tab) {
  const imageUrl = typeof info.srcUrl === "string" ? info.srcUrl : "";
  if (!imageUrl) return;
  try {
    // Open first: the click is the user gesture sidePanel.open needs.
    if (tab?.windowId != null) await chrome.sidePanel.open({ windowId: tab.windowId });
  } catch (err) {
    console.warn("[Save to Gallery] side panel did not open:", err);
  }
  await chrome.storage.sync.set({ extensionMode: "describe" }).catch(() => {});
  await chrome.storage.session.set({ describePending: { imageUrl, pageUrl: info.pageUrl || tab?.url || "", at: Date.now() } });
}

// ── Collections (stored as `folders` rows) ──

async function getFolders() {
  const config = await getConfig();
  const foldersUrl = normalizeRouteUrl(config.apiUrl, FOLDERS_ROUTE_PATH);

  let response;
  try {
    response = await fetch(foldersUrl, {
      method: "GET",
      headers: apiHeaders(config),
    });
  } catch (err) {
    return { ok: false, error: `Network error: ${err.message}`, apiUrl: foldersUrl };
  }

  let rawText = "";
  let data = null;
  try {
    rawText = await response.text();
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    // body wasn't JSON
  }

  if (!response.ok) {
    const detail = data?.error || rawText.slice(0, 500) || "(empty body)";
    return {
      ok: false,
      error: `HTTP ${response.status} ${response.statusText}: ${detail}`,
      apiUrl: foldersUrl,
      status: response.status,
    };
  }

  const folders = Array.isArray(data?.folders) ? data.folders : [];
  return { ok: true, folders: await seedDefaultCollections(folders) };
}

// Collections every vault starts with. Each is created once per install, the
// first time the collection list loads, and only when no collection of that
// name exists. The seeded names are remembered so a collection you delete
// later stays deleted.
const DEFAULT_COLLECTIONS = ["Cars"];
const SEEDED_COLLECTIONS_KEY = "seededDefaultCollections";

async function seedDefaultCollections(folders) {
  let seeded = [];
  try {
    const stored = await chrome.storage.local.get(SEEDED_COLLECTIONS_KEY);
    seeded = Array.isArray(stored?.[SEEDED_COLLECTIONS_KEY])
      ? stored[SEEDED_COLLECTIONS_KEY]
      : [];
  } catch {
    return folders;
  }
  const existing = new Set(
    folders
      .filter((folder) => !folder?.parentFolderId)
      .map((folder) => String(folder?.name || "").trim().toLowerCase()),
  );
  let next = folders;
  const nextSeeded = [...seeded];
  for (const name of DEFAULT_COLLECTIONS) {
    const key = name.toLowerCase();
    if (nextSeeded.includes(key)) continue;
    if (!existing.has(key)) {
      const created = await createFolder({ name });
      if (!created.ok) continue; // retry on the next load
      if (created.folders.length) next = created.folders;
    }
    nextSeeded.push(key);
  }
  if (nextSeeded.length !== seeded.length) {
    try {
      await chrome.storage.local.set({ [SEEDED_COLLECTIONS_KEY]: nextSeeded });
    } catch {
      // Best effort: createFolder is an upsert, so a repeat is harmless.
    }
  }
  return next;
}

async function createFolder(payload) {
  const config = await getConfig();
  const foldersUrl = normalizeRouteUrl(config.apiUrl, FOLDERS_ROUTE_PATH);

  let response;
  try {
    response = await fetch(foldersUrl, {
      method: "POST",
      headers: apiHeaders(config),
      body: JSON.stringify({
        name: payload.name,
        description: payload.description || undefined,
      }),
    });
  } catch (err) {
    return { ok: false, error: `Network error: ${err.message}`, apiUrl: foldersUrl };
  }

  let rawText = "";
  let data = null;
  try {
    rawText = await response.text();
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    // body wasn't JSON
  }

  if (!response.ok) {
    const detail = data?.error || rawText.slice(0, 500) || "(empty body)";
    return {
      ok: false,
      error: `HTTP ${response.status} ${response.statusText}: ${detail}`,
      apiUrl: foldersUrl,
      status: response.status,
    };
  }

  return {
    ok: true,
    result: data?.result,
    folders: Array.isArray(data?.folders) ? data.folders : [],
  };
}

// The extension panel sends local files directly to R2 so large images and
// videos never cross Next.js or Convex as base64. This token-authenticated
// handshake only mints/finalizes the short-lived signed upload session.
async function requestUploadSession(payload) {
  const config = await getConfig();
  const uploadUrl = normalizeRouteUrl(config.apiUrl, UPLOAD_ROUTE_PATH);

  let response;
  try {
    response = await fetch(uploadUrl, {
      method: "POST",
      headers: apiHeaders(config),
      body: JSON.stringify({
        action: payload.action,
        key: payload.key || undefined,
      }),
    });
  } catch (err) {
    return { ok: false, error: `Network error: ${err.message}`, apiUrl: uploadUrl };
  }

  let rawText = "";
  let data = null;
  try {
    rawText = await response.text();
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    // body wasn't JSON
  }

  if (!response.ok) {
    const detail = data?.error || rawText.slice(0, 500) || "(empty body)";
    return {
      ok: false,
      error: `HTTP ${response.status} ${response.statusText}: ${detail}`,
      apiUrl: uploadUrl,
      status: response.status,
    };
  }

  return {
    ok: true,
    key: typeof data?.key === "string" ? data.key : undefined,
    url: typeof data?.url === "string" ? data.url : undefined,
  };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const copyListAction = MIDJOURNEY_COPY_LIST_ACTIONS[message.action];
  if (copyListAction) {
    copyListAction(message)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => {
        console.warn("[Save to Gallery] copy list write failed:", err?.message);
        sendResponse({ ok: false, error: err?.message || "Could not update the copy list." });
      });
    return true;
  }

  if (message.action === "readMidjourneyPageJob") {
    readMidjourneyPageJob(message.jobId, sender)
      .then(sendResponse)
      .catch((err) => {
        console.warn("[Save to Gallery] page job read failed:", err?.message);
        sendResponse(null);
      });
    return true;
  }

  if (message.action === "saveOriginalMidjourneyAsset") {
    saveOriginalMidjourneyAsset({
      imageUrl: message.imageUrl,
      sourceUrl: message.sourceUrl,
      promptText: message.promptText,
      modelName: message.modelName,
      midjourneyMetadata: message.midjourneyMetadata,
      folderId: message.folderId,
      folderIds: message.folderIds,
      tagNames: message.tagNames,
      comment: message.comment,
    })
      .then((result) => {
        if (result?.ok) assetStatus.markSaved(message.imageUrl);
        sendResponse(result);
      })
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.action === "saveImage") {
    saveToGallery({
      imageUrl: message.imageUrl,
      sourceUrl: message.sourceUrl,
      promptText: message.promptText,
      modelName: message.modelName,
      midjourneyMetadata: message.midjourneyMetadata,
      folderId: message.folderId,
      folderIds: message.folderIds,
      collectionPillar: message.collectionPillar,
      tagNames: message.tagNames,
      file: message.file,
      // Set instead of `file` when the capture was too large to inline and the
      // bytes went straight to R2.
      r2Key: message.r2Key,
      mediaContentHash: message.mediaContentHash,
      mediaContentType: message.mediaContentType,
      mediaSize: message.mediaSize,
      mediaFileName: message.mediaFileName,
      posterFile: message.posterFile,
      imageWidth: message.imageWidth,
      imageHeight: message.imageHeight,
      mediaType: message.mediaType,
      inputImages: message.inputImages,
    })
      .then((result) => {
        if (result?.ok) assetStatus.markSaved(message.imageUrl);
        sendResponse(result);
      })
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.action === "saveDroppedAsset") {
    saveToGallery({
      folderId: message.folderId,
      folderIds: message.folderIds,
      tagNames: message.tagNames,
      ingestKey: message.ingestKey,
      r2Key: message.r2Key,
      mediaContentHash: message.mediaContentHash,
      mediaContentType: message.mediaContentType,
      mediaSize: message.mediaSize,
      mediaFileName: message.mediaFileName,
      imageWidth: message.imageWidth,
      imageHeight: message.imageHeight,
      mediaType: message.mediaType,
      posterFile: message.posterFile,
    })
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.action === "uploadCapturedBytes") {
    uploadCapturedBytesToR2({
      imageUrl: message.imageUrl,
      base64: message.base64,
      contentType: message.contentType,
    })
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.action === "prepareAssetUpload") {
    requestUploadSession({ action: "prepare" })
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.action === "completeAssetUpload") {
    requestUploadSession({ action: "complete", key: message.key })
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.action === "updatePrompt") {
    saveToGallery({
      mode: "updatePrompt",
      imageUrl: message.imageUrl,
      sourceUrl: message.sourceUrl,
      promptText: message.promptText,
    })
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.action === "bookmarkPage") {
    bookmarkPage({
      tabId: message.tabId,
      sourceUrl: message.sourceUrl,
      sourceTitle: message.sourceTitle,
      title: message.title,
      description: message.description,
    })
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.action === "saveXPost") {
    saveXPost(
      {
        post: message.post,
        folderIds: message.folderIds,
        userNote: message.userNote,
        crop: message.crop,
      },
      _sender?.tab,
    )
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.action === "fetchImageBytes") {
    fetchImageBytes({
      imageUrl: message.imageUrl,
      preferredContentType: message.preferredContentType,
      requiredContentType: message.requiredContentType,
    })
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.action === "checkAssetStatus") {
    checkAssetStatus({ imageUrls: message.imageUrls })
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.action === "getFolders") {
    getFolders()
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.action === "mjQuickEdit") {
    quickEditRequest(message)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.action === "providerKeys") {
    providerKeysRequest(message)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.action === "writer") {
    writerRequest(message)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.action === "describe") {
    describeRequest(message)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.action === "mjExpand") {
    expandRequest(message, sender)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.action === "mjThreadChat") {
    threadChatRequest(message)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.action === "mjQueue") {
    mjQueueRequest(message)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.action === "syncDockPresets") {
    syncDockPresets(message.world, message.presets)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.action === "listWorldSrefs") {
    listWorldSrefs(message.world)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.action === "listMoodboards") {
    listMoodboards(message.world)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.action === "getDearAnneteTarget") {
    dearAnneteTarget("world")
      .then((target) => sendResponse({ ok: true, ...target }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.action === "createFolder") {
    createFolder({
      name: message.name,
      description: message.description,
    })
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }
});

installContextMenus();
async function configureSidePanel() {
  if (!chrome.sidePanel?.setPanelBehavior) return;
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (err) {
    console.warn("[Save to Gallery] could not enable the upload side panel:", err);
  }
}

void configureSidePanel();
// Saving on midjourney.com was found paused through the side panel's "Pause on
// this site" (18 Nov 2026): the save widget and the "already saved" lookups
// stopped with nothing on the page saying why, while the moodboard dock kept
// working. Midjourney is where saving matters most, so each install turns it
// back on once. A later pause stays: the page now shows a "paused" pill.
const MIDJOURNEY_RESUME_MARKER = "midjourneySaveResumed:2026-11-18";
async function resumeMidjourneySavingOnce() {
  try {
    const marker = await chrome.storage.local.get(MIDJOURNEY_RESUME_MARKER);
    if (marker[MIDJOURNEY_RESUME_MARKER]) return;
    const cfg = await chrome.storage.sync.get([DISABLED_HOSTS_KEY]);
    const hosts = normalizeDisabledHosts(cfg[DISABLED_HOSTS_KEY]);
    const kept = hosts.filter((host) => !isMidjourneyDocumentUrl(`https://${host}/`));
    if (kept.length !== hosts.length) {
      await chrome.storage.sync.set({ [DISABLED_HOSTS_KEY]: kept });
    }
    await chrome.storage.local.set({ [MIDJOURNEY_RESUME_MARKER]: Date.now() });
  } catch (err) {
    console.warn("[Save to Gallery] could not resume saving on Midjourney:", err?.message);
  }
}

chrome.runtime.onInstalled.addListener(() => {
  installContextMenus();
  void configureSidePanel();
  void resumeMidjourneySavingOnce().then(() => reinjectContentScripts());
});
chrome.runtime.onStartup.addListener(() => {
  installContextMenus();
  void configureSidePanel();
  void resumeMidjourneySavingOnce();
});
chrome.contextMenus.onShown?.addListener(updateContextMenuVisibility);
chrome.contextMenus.onClicked.addListener((info, tab) => {
  handleImageContextMenuClick(info, tab).catch((err) => {
    console.warn("[Save to Gallery] context menu handler failed:", err);
  });
});
// A tab opened before the extension was (re)loaded has no content script yet:
// inject it once, then deliver the message.
async function sendToActiveTab(message) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error("No active tab.");
  try {
    return await chrome.tabs.sendMessage(tab.id, message);
  } catch {
    await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: CONTENT_STYLE_FILES }).catch(() => undefined);
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: CONTENT_SCRIPT_FILES });
    return chrome.tabs.sendMessage(tab.id, message);
  }
}

// The extension is loaded unpacked from the gallery repo. When a pull changes
// the files on disk, the running worker is stale: compare the manifest on disk
// with the one this worker started from and reload. Checked at most once a minute.
let lastUpdateCheck = 0;
async function reloadIfUpdatedOnDisk() {
  if (Date.now() - lastUpdateCheck < 60_000) return;
  lastUpdateCheck = Date.now();
  try {
    const onDisk = await (await fetch(chrome.runtime.getURL("manifest.json"), { cache: "no-store" })).json();
    if (onDisk?.version && onDisk.version !== chrome.runtime.getManifest().version) chrome.runtime.reload();
  } catch {
    /* an unreadable manifest mid-write: try again next time */
  }
}
chrome.tabs.onActivated.addListener(() => { void reloadIfUpdatedOnDisk(); });

chrome.commands.onCommand.addListener((command) => {
  void reloadIfUpdatedOnDisk();
  const kind = QUICK_SAVE_COMMANDS[command];
  const run = command === LAST_SETTINGS_SAVE_COMMAND
    ? sendToActiveTab({ action: "saveWithLastSettings" })
    : kind
      ? quickSaveMidjourney(kind)
      : command === COMMENT_SAVE_COMMAND
        ? openMidjourneyComment()
        : null;
  if (!run) return;
  run.catch((err) => {
    console.warn("[Save to Gallery] shortcut failed:", err);
  });
});

// ---- Shared Recent lists (history-sync.js) ----
// Grow's pictures and the caught describes are the same in every browser the
// extension runs in: a change here goes up a moment later, and a card that
// shows the list asks for the gallery's copy when it opens.

const historySync = globalThis.SaveToGalleryHistorySync.createSyncer({
  fetchJson: describeFetchJson,
  storage: { get: (key) => chrome.storage.local.get(key), set: (value) => chrome.storage.local.set(value) },
});
const historyTimers = {};
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  for (const [kind, spec] of Object.entries(globalThis.SaveToGalleryHistorySync.KINDS)) {
    const change = changes[spec.storageKey];
    if (!change || historySync.isOwnWrite(kind, change.newValue)) continue;
    clearTimeout(historyTimers[kind]);
    historyTimers[kind] = setTimeout(() => void historySync.sync(kind, { force: true }), 2000);
  }
});
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.action !== "historySync") return false;
  const kinds = message.kind ? [message.kind] : Object.keys(globalThis.SaveToGalleryHistorySync.KINDS);
  Promise.all(kinds.map((kind) => historySync.sync(kind, { force: Boolean(message.force) })))
    .then((results) => sendResponse(results.length === 1 ? results[0] : { ok: results.every((r) => r?.ok), results }))
    .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
  return true;
});
chrome.runtime.onStartup.addListener(() => { void historySync.sync("grow"); void historySync.sync("describe"); });

// ---- fast: the Midjourney fast helper (mj-fast-helper.js, ⌥F) ----
// One frame, one instruction, a fal model, 1–4 takes, through the gallery
// (/api/extension/quick-run, which runs fal on the owner's key). The worker
// reads the frame once from Midjourney's CDN (the gallery's server cannot),
// uploads it to R2 and hands the gallery its key. "To Fantasy" puts a take into
// the local Fantasy Studio app as a waiting Seedance 2.5 draft: never a run,
// and no key of ours goes there.

const FAST_ROUTE_PATH = "/api/extension/quick-run";
const FAST_FANTASY_BASES = ["http://127.0.0.1:5273", "http://localhost:5273"];
const FAST_FANTASY_MODEL = "seedance-2.5";
// Fantasy refuses a draft without words; Michael rewrites it in the Drafts tab.
const FAST_FANTASY_DEFAULT_MOTION = "A slow, steady push-in. Small natural movement in the scene: light, air, fabric.";
const FAST_UPLOADS_KEY = "fastUploads";
const fastUploads = new Map(); // picture URL → { r2Key, width, height }

async function fastRemembered(imageUrl) {
  if (fastUploads.has(imageUrl)) return fastUploads.get(imageUrl);
  try {
    const stored = (await chrome.storage.session.get(FAST_UPLOADS_KEY))?.[FAST_UPLOADS_KEY] || {};
    if (stored[imageUrl]) fastUploads.set(imageUrl, stored[imageUrl]);
    return stored[imageUrl] || null;
  } catch {
    return null;
  }
}

async function fastRemember(imageUrl, upload) {
  fastUploads.set(imageUrl, upload);
  try {
    const stored = (await chrome.storage.session.get(FAST_UPLOADS_KEY))?.[FAST_UPLOADS_KEY] || {};
    stored[imageUrl] = upload;
    const keys = Object.keys(stored);
    for (const key of keys.slice(0, Math.max(0, keys.length - 60))) delete stored[key];
    await chrome.storage.session.set({ [FAST_UPLOADS_KEY]: stored });
  } catch {
    /* session storage is a cache only */
  }
}

// The frame (or a reference frame) as an R2 key fal can read. The PNG original
// first, then the lighter variants. One download per picture, remembered.
async function fastUploadPicture({ urls }) {
  const list = (Array.isArray(urls) ? urls : []).filter((url) => typeof url === "string" && /^https:\/\//.test(url)).slice(0, 3);
  if (!list.length) return { ok: false, error: "No picture." };
  for (const url of list) {
    const known = await fastRemembered(url);
    if (known?.r2Key) return { ok: true, ...known };
  }
  let lastError = "Could not read the picture.";
  for (const url of list) {
    const captured = await fetchCapturedImage({ imageUrl: url, preferredContentType: /\.png(\?|$)/.test(url) ? "image/png" : undefined });
    if (!captured.ok) { lastError = captured.error || lastError; continue; }
    const uploaded = await uploadCapturedImageToR2(url, captured);
    if (!uploaded.ok) return { ok: false, error: uploaded.error || "Could not upload the picture." };
    const upload = { r2Key: uploaded.r2Key, width: uploaded.imageWidth, height: uploaded.imageHeight };
    await fastRemember(list[0], upload);
    return { ok: true, ...upload };
  }
  return { ok: false, error: lastError };
}

async function fastFantasyFetch(path, init = {}) {
  let lastError = "";
  for (const base of FAST_FANTASY_BASES) {
    let response;
    try {
      response = await fetch(`${base}${path}`, { ...init, signal: AbortSignal.timeout(init.timeoutMs || 8000) });
    } catch (err) {
      lastError = err?.message || String(err);
      continue;
    }
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || data.error) return { ok: false, error: data?.error || `Fantasy Studio answered ${response.status}.` };
    return { ok: true, data };
  }
  return { ok: false, offline: true, error: "Open Fantasy Studio first.", detail: lastError };
}

async function fastFantasyProjects() {
  const res = await fastFantasyFetch("/api/projects", { method: "GET", timeoutMs: 3000 });
  if (!res.ok) return res;
  const projects = (res.data.projects || [])
    .filter((project) => project && project.id && !project.missing)
    .map((project) => ({ id: String(project.id), name: String(project.name || project.id), waiting: Number(project.drafts_waiting) || 0 }));
  return { ok: true, projects };
}

// The take's picture into the project's references/, then one waiting draft.
async function fastFantasySend(message) {
  const project = String(message.project || "");
  const imageUrl = String(message.imageUrl || "");
  if (!project || !/^https:\/\//.test(imageUrl)) return { ok: false, error: "Pick a Fantasy project and a take." };
  let bytes;
  try {
    const response = await fetch(imageUrl, { cache: "force-cache" });
    if (!response.ok) return { ok: false, error: `The take answered ${response.status}.` };
    bytes = await response.blob();
  } catch (err) {
    return { ok: false, error: `Could not read the take: ${err.message}` };
  }
  const ext = /jpe?g/.test(bytes.type) ? "jpg" : /webp/.test(bytes.type) ? "webp" : "png";
  const name = `mj-fast-${String(message.runId || "take").slice(-8)}-${Number(message.index) + 1 || 1}.${ext}`;
  const uploaded = await fastFantasyFetch(`/api/projects/${encodeURIComponent(project)}/references?name=${encodeURIComponent(name)}`, {
    method: "POST", body: bytes, timeoutMs: 30000,
  });
  if (!uploaded.ok) return uploaded;
  const file = { file: String(uploaded.data.file), bucket: "references", name };
  const draft = {
    model: FAST_FANTASY_MODEL,
    prompt: (String(message.prompt || "").trim() || FAST_FANTASY_DEFAULT_MOTION).slice(0, 1500),
    ...(message.asReference ? { refs: [file] } : { startFrame: file }),
    note: String(message.note || "From Midjourney").slice(0, 200),
    thread: String(message.thread || "From Midjourney").slice(0, 80),
  };
  const added = await fastFantasyFetch(`/api/projects/${encodeURIComponent(project)}/drafts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // review: true holds it in the Drafts tab. Nothing is sent or charged.
    body: JSON.stringify({ drafts: [draft], review: true, author: { kind: "agent", name: "Midjourney fast helper" } }),
    timeoutMs: 15000,
  });
  if (!added.ok) return added;
  const draftId = added.data.drafts?.[0]?.id;
  if (!draftId) return { ok: false, error: "Fantasy Studio added no draft." };
  let marked = null;
  if (message.runId) {
    marked = await describeFetchJson(FAST_ROUTE_PATH, {
      method: "POST",
      body: JSON.stringify({ action: "fantasy", runId: message.runId, index: Number(message.index) || 0, draftId, project: message.projectName || project }),
    });
  }
  return { ok: true, draftId, mode: added.data.mode, run: marked?.ok ? marked.run : undefined };
}

// The frame the edit started from, saved as it is (a Midjourney picture with its
// prompt), into the collection the card is working in.
async function fastSaveSource(message) {
  const urls = (Array.isArray(message.urls) ? message.urls : []).filter((url) => typeof url === "string" && /^https:\/\//.test(url)).slice(0, 3);
  if (!urls.length) return { ok: false, error: "No picture to save." };
  const folderId = typeof message.folderId === "string" && message.folderId ? message.folderId : undefined;
  let lastError = "Could not read the picture.";
  for (const url of urls) {
    const captured = await fetchCapturedImage({ imageUrl: url, preferredContentType: /\.png(\?|$)/.test(url) ? "image/png" : undefined });
    if (!captured.ok) { lastError = captured.error || lastError; continue; }
    const uploaded = await uploadCapturedImageToR2(url, captured);
    if (!uploaded.ok) return { ok: false, error: uploaded.error || "Could not upload the picture." };
    const { ok: _ok, ...media } = uploaded;
    void _ok;
    const saved = await saveToGallery({
      imageUrl: url, sourceUrl: message.pageUrl || undefined, promptText: message.promptText || undefined, modelName: "Midjourney",
      midjourneyMetadata: message.midjourneyMetadata || undefined, tagNames: message.section ? [String(message.section)] : [],
      ...(folderId ? { folderId, folderIds: [folderId] } : {}), ...media,
    });
    if (saved?.ok) assetStatus.markSaved(url);
    return saved;
  }
  return { ok: false, error: lastError };
}

// A kept picture into a Laniameda Studio project's library, as a finished
// render (Studio's own import: nothing is generated, nothing is charged).
async function fastStudioImport(message) {
  const project = String(message.project || "");
  const imageUrl = String(message.imageUrl || "");
  if (!project || !/^https:\/\//.test(imageUrl)) return { ok: false, error: "Pick a Studio project and a picture." };
  let bytes;
  try {
    const response = await fetch(imageUrl, { cache: "force-cache" });
    if (!response.ok) return { ok: false, error: `The picture answered ${response.status}.` };
    bytes = await response.blob();
  } catch (err) {
    return { ok: false, error: `Could not read the picture: ${err.message}` };
  }
  const ext = /jpe?g/.test(bytes.type) ? "jpg" : /webp/.test(bytes.type) ? "webp" : "png";
  const base = String(message.name || "midjourney").replace(/[^a-z0-9._-]+/gi, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "midjourney";
  const q = new URLSearchParams({ name: `${base}.${ext}` });
  if (message.folder) q.set("folder", String(message.folder).slice(0, 80));
  const res = await fastFantasyFetch(`/api/projects/${encodeURIComponent(project)}/import/file?${q}`, { method: "POST", body: bytes, timeoutMs: 30000 });
  if (!res.ok) return res;
  return { ok: true, file: res.data.generation?.file || res.data.generation?.id || "" };
}

async function fastPictureData(url) {
  if (typeof url !== "string" || !/^https:\/\//.test(url)) return { ok: false, error: "No picture." };
  try {
    const response = await fetch(url, { cache: "force-cache" });
    if (!response.ok) return { ok: false, error: `The picture answered ${response.status}.` };
    const blob = await response.blob();
    if (blob.size > 24_000_000) return { ok: false, error: "The picture is too large to drag." };
    const type = blob.type || "image/png";
    return { ok: true, type, dataUrl: `data:${type};base64,${arrayBufferToBase64(await blob.arrayBuffer())}` };
  } catch (err) {
    return { ok: false, error: `Could not read the picture: ${err.message}` };
  }
}

// One message to the Midjourney tab in front (the side panel's card lives outside the page).
async function fastTellTab(payload) {
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
  const tab = tabs.find((entry) => /^https:\/\/([a-z0-9-]+\.)*midjourney\.com\//i.test(entry.url || ""));
  if (!tab?.id) return { ok: false, error: "Open midjourney.com in this window first." };
  try {
    return (await chrome.tabs.sendMessage(tab.id, payload)) || { ok: false, error: "The Midjourney tab did not answer. Reload it." };
  } catch {
    return { ok: false, error: "The Midjourney tab did not answer. Reload it." };
  }
}

async function fastRequest(message) {
  const op = String(message.action || "").slice("fast:".length);
  switch (op) {
    case "writer":
      return writerRequest(message.choice ? { do: "set", ...message.choice } : {});
    case "threadList":
      return describeFetchJson("/api/extension/image-edit", { method: "GET" });
    // Every edit with its newest takes, for the All edits view.
    case "threadOverview":
      return describeFetchJson("/api/extension/image-edit?overview=1", { method: "GET" });
    case "threadHead":
      return describeFetchJson(`/api/extension/image-edit?id=${encodeURIComponent(message.id)}&head=1`, { method: "GET" });
    case "threadRead":
      return describeFetchJson(`/api/extension/image-edit?id=${encodeURIComponent(message.id)}`, { method: "GET" });
    case "threadFind":
      return describeFetchJson(`/api/extension/image-edit?key=${encodeURIComponent(String(message.key || "").slice(0, 160))}`, { method: "GET" });
    case "threadRemove":
      return describeFetchJson("/api/extension/image-edit", { method: "POST", body: JSON.stringify({ action: "remove", id: message.id }) });
    case "threadCreate":
      return describeFetchJson("/api/extension/image-edit", { method: "POST", body: JSON.stringify({ ...message.body, action: "create" }) });
    case "threadUpdate":
      return describeFetchJson("/api/extension/image-edit", { method: "POST", body: JSON.stringify({ ...message.body, action: "update" }) });
    case "chat": {
      const results = [];
      const hold = {};
      let moved;
      const savesTo = typeof message.savesTo === "string" && message.savesTo ? message.savesTo.slice(0, 200) : undefined;
      for (let step = 0; step < 6; step++) {
        const res = await writerCallAny("/api/extension/image-edit-chat", { id: message.id, messageId: message.messageId, results, ...(savesTo ? { savesTo } : {}) }, hold);
        moved = moved || res?.moved;
        if (!res?.ok || !res.tools?.length) return moved && res?.ok ? { ...res, moved } : res;
        for (const call of res.tools.slice(0, 3)) {
          if (results.length >= 15) return { ok: false, error: "The writer reached the Gallery reading limit. Ask a more specific question." };
          const read = await describeFetchJson("/api/extension/image-edit-gallery", { method: "POST", body: JSON.stringify({ id: message.id, name: call.name, arguments: call.arguments }) });
          results.push({ name: call.name, result: JSON.stringify(read?.ok ? read.result : { error: read?.error || "Gallery read failed." }).slice(0, 40000) });
        }
      }
      return { ok: false, error: "The writer reached the Gallery reading limit. Your message is saved." };
    }
    case "catalog": {
      const q = new URLSearchParams({ catalog: "1" });
      if (message.width) q.set("w", String(Math.round(message.width)));
      if (message.height) q.set("h", String(Math.round(message.height)));
      if (message.refs) q.set("refs", String(message.refs));
      return describeFetchJson(`${FAST_ROUTE_PATH}?${q}`, { method: "GET" });
    }
    case "worlds": {
      const res = await listMoodboards();
      return res?.ok ? { ok: true, worlds: (res.worlds || []).map((w) => ({ key: w.key, name: w.name, worldId: w.worldId })) } : res;
    }
    case "upload":
      return fastUploadPicture(message);
    case "start":
      return describeFetchJson(FAST_ROUTE_PATH, { method: "POST", body: JSON.stringify({ ...message.run, action: "start" }) });
    // The edit agent's Midjourney prompt, held in the queue until Michael sends it.
    case "queue":
      return describeFetchJson(MJ_QUEUE_ROUTE_PATH, {
        method: "POST",
        body: JSON.stringify({ action: "queue", createdBy: "image edit agent", batch: String(message.batch || "Image edits").slice(0, 120), world: message.world || undefined, items: [message.item] }),
      });
    case "runs": {
      const ids = (Array.isArray(message.ids) ? message.ids : []).map(String).filter(Boolean).slice(0, 30);
      return describeFetchJson(`${FAST_ROUTE_PATH}?ids=${encodeURIComponent(ids.join(","))}`, { method: "GET" });
    }
    case "recent":
      return describeFetchJson(`${FAST_ROUTE_PATH}?recent=1`, { method: "GET" });
    case "save":
    case "review":
      return describeFetchJson(FAST_ROUTE_PATH, { method: "POST", body: JSON.stringify({ ...message.body, action: op }) });
    // A take described and put back in the original frame's look, as one Midjourney command.
    case "recreate": {
      const imageUrl = String(message.imageUrl || "");
      if (!/^https:\/\//.test(imageUrl)) return { ok: false, error: "That take has no picture yet." };
      const prepared = await prepareDescribeImage({ imageUrl });
      if (!prepared.ok) return prepared;
      const attach = ["image", "sref", "none"].includes(message.attach) ? message.attach : "image";
      return writerCallAny(RECREATE_ROUTE_PATH, {
        image: prepared.dataUrl, width: prepared.width, height: prepared.height, takeUrl: imageUrl, attach,
        ...(message.command ? { command: String(message.command).slice(0, 6000) } : {}),
        ...(message.note ? { note: String(message.note).slice(0, 400) } : {}),
      });
    }
    // The picture as a data URL, so a take can be dragged into Midjourney as a file.
    case "picture":
      return fastPictureData(message.url);
    // The side panel has no Imagine bar of its own: the Midjourney tab writes it.
    case "bar":
      return fastTellTab({ action: "mjFastBar", text: String(message.text || "") });
    case "growTab":
      return fastTellTab({ action: "mjFastGrow", source: message.source, idea: String(message.idea || "") });
    case "folders": {
      const res = await getFolders();
      return res?.ok ? { ok: true, folders: (res.folders || []).map((folder) => ({ id: folder._id, name: folder.name, parent: folder.parentFolderId || "" })) } : res;
    }
    case "saveSource":
      return fastSaveSource(message);
    case "studioImport":
      return fastStudioImport(message);
    case "fantasyProjects":
      return fastFantasyProjects();
    case "fantasySend":
      return fastFantasySend(message);
    default:
      return { ok: false, error: "Unknown fast helper step." };
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (typeof message?.action !== "string" || !message.action.startsWith("fast:")) return false;
  fastRequest(message)
    .then(sendResponse)
    .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
  return true;
});

// ── Daily Style & Collection Spotlight catalog ──
function galleryOriginOf(apiUrl) {
  try {
    return new URL(String(apiUrl || "https://gallery.laniameda.com")).origin;
  } catch {
    return "https://gallery.laniameda.com";
  }
}

async function fetchDailySpotlightCatalog() {
  const config = await getConfig();
  if (!config?.apiUrl) return { ok: false, items: [] };
  const origin = galleryOriginOf(config.apiUrl);

  // 1. Prefer the unified server route when deployed
  try {
    const directUrl = normalizeRouteUrl(config.apiUrl, "/api/extension/daily-spotlight");
    const directRes = await fetch(directUrl, { method: "GET", headers: apiHeaders(config) });
    if (directRes.ok) {
      const data = await directRes.json().catch(() => null);
      if (data?.ok && Array.isArray(data.items)) return data;
    }
  } catch {
    // fall through to live deployed routes
  }

  // 2. Live fallback using already-deployed /api/extension/moodboards, /styles, and /folders
  const items = [];
  const [mbRes, foldersRes] = await Promise.all([
    listMoodboards().catch(() => null),
    getFolders().catch(() => null),
  ]);

  const worlds = Array.isArray(mbRes?.worlds) ? mbRes.worlds : [];
  const boards = Array.isArray(mbRes?.moodboards) ? mbRes.moodboards : [];

  for (const b of boards) {
    const thumbs = (Array.isArray(b.previews) ? b.previews : [])
      .map((p) => p.thumbUrl || p.url || "")
      .filter(Boolean)
      .slice(0, 4);
    items.push({
      id: `moodboard:${b.id}`,
      kind: "moodboard",
      name: b.name || b.shortName || "Moodboard",
      subtitle: b.collection || "Gallery Moodboard",
      line: b.styleTag ? `Tag: ${b.styleTag}` : "",
      status: b.status || "active",
      archived: b.status === "archived",
      updatedAt: Number(b.updatedAt || 0),
      frameCount: Number(b.itemCount || thumbs.length || 0),
      profileCodes: b.mjCode ? [b.mjCode] : [],
      thumbs,
      galleryUrl: `${origin}/moodboards/${b.id}`,
      mjUrl: b.mjUrl || null,
    });
  }

  // Pull named styles from worlds (bounded parallel batch)
  const stylePromises = worlds.slice(0, 18).map(async (w) => {
    try {
      const url = `${normalizeRouteUrl(config.apiUrl, "/api/extension/styles")}?world=${encodeURIComponent(w.key)}`;
      const res = await fetch(url, { method: "GET", headers: apiHeaders(config) });
      if (!res.ok) return [];
      const data = await res.json().catch(() => null);
      return Array.isArray(data?.styles) ? data.styles.map((s) => ({ ...s, _worldName: w.name })) : [];
    } catch {
      return [];
    }
  });
  const styleBatches = await Promise.all(stylePromises);
  const seenStyles = new Set();
  for (const batch of styleBatches) {
    for (const s of batch) {
      if (!s?.id || seenStyles.has(s.id)) continue;
      seenStyles.add(s.id);
      items.push({
        id: `style:${s.id}`,
        kind: "style",
        name: s.name,
        subtitle: s._worldName || s.worldShort || s.family || "",
        line: s.line || s.recipe || "",
        status: s.status || "draft",
        archived: s.status === "archived",
        updatedAt: Number(s.updatedAt || 0),
        frameCount: Number(s.frames || 0),
        thumbs: s.thumbUrl ? [s.thumbUrl] : [],
        galleryUrl: `${origin}/w/${s.world}/styles`,
      });
    }
  }

  // Add archived / curated collections from /api/extension/folders
  const folders = Array.isArray(foldersRes?.folders) ? foldersRes.folders : [];
  for (const f of folders) {
    const isArch = /\barchived?\b/i.test(f.name || "");
    if (!isArch && f.parentFolderId) continue;
    items.push({
      id: `collection:${f._id}`,
      kind: "collection",
      name: f.name || "Collection",
      subtitle: isArch ? "Archived Collection" : "Gallery Collection",
      line: String(f.description || "").slice(0, 140),
      status: isArch ? "archived" : "active",
      archived: isArch,
      updatedAt: Number(f.updatedAt || 0),
      thumbs: [],
      galleryUrl: `${origin}/w/${f._id}`,
    });
  }

  return { ok: true, items };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.action !== "dailySpotlight:catalog") return false;
  fetchDailySpotlightCatalog()
    .then(sendResponse)
    .catch((err) => sendResponse({ ok: false, items: [], error: err?.message || String(err) }));
  return true;
});
