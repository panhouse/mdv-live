/**
 * Thin HTTP client used by the main MDV window.
 *
 * Centralizes URL construction, common headers (If-Match), JSON parsing, and
 * error normalization. Loaded as a native ES module (`<script
 * type="module">`). Exposes named exports for direct `import`, and also
 * still sets `window.MDVApi` for any not-yet-migrated code that reads the
 * global directly.
 *
 * Note: POST /api/upload deliberately stays XHR-based in app.js (not here)
 * because it needs `progress` events for the upload progress bar, which
 * `fetch()` does not expose for request bodies.
 */

// 0.6.41: another folder's server took this window's port
// (modules/websocket.js _stop). From then on this window asks that server
// for nothing — no save (⌘E autosave wrote A's text over B's file of the
// same name), no file from the sidebar, no tree, no shutdown. Every request
// below goes through send().
let stoppedReason = null;

/** Refuse every request of this window from now on (`reason` is the error). */
function stopRequests(reason) {
  stoppedReason = reason;
}

/** Has stopRequests() been called? (requests made outside this client check it) */
function requestsStopped() {
  return stoppedReason !== null;
}

function send(url, options) {
  if (stoppedReason !== null) return Promise.reject(new Error(stoppedReason));
  return fetch(url, options);
}

// 0.6.41: between another folder's server taking the port and the socket
// noticing (up to 3s), a write would land in that folder. Every write names
// the server this window learned first (X-Mdv-Server); the server writes
// nothing for another id and answers 409 SERVER_CHANGED (src/server.js).
let serverId = null;
let onServerChanged = null;

/** The id /api/info gave when the page loaded (modules/websocket.js learnServer). */
function setServerId(id) {
  if (serverId === null && typeof id === 'string' && id) serverId = id;
}

/** Called once when a write is refused as SERVER_CHANGED (shows the notice). */
function whenServerChanged(fn) {
  onServerChanged = fn;
}

/** Headers for a write (also the upload's XHR). */
function writeHeaders(headers = {}) {
  return serverId ? { ...headers, 'X-Mdv-Server': serverId } : headers;
}

/** A 409 SERVER_CHANGED answer to a write: stop like the socket would. */
function reportStatus(status, code) {
  if (status === 409 && code === 'SERVER_CHANGED' && onServerChanged) onServerChanged();
}

async function sendWrite(url, options) {
  const res = await send(url, { ...options, headers: writeHeaders(options.headers) });
  if (res.status === 409) reportStatus(409, (await jsonOrEmpty(res.clone())).code);
  return res;
}

async function jsonOrEmpty(res) {
  try { return await res.json(); } catch { return {}; }
}

/**
 * Fetch `url`, parse the JSON body, and throw if the payload signals an
 * error (`data.error` or `data.detail`). Mirrors the app.js apiRequest() /
 * apiPost() helpers this client folds in.
 */
async function requestJson(url, options) {
  const response = await sendWrite(url, options);
  const data = await response.json();
  if (data.error || data.detail) {
    throw new Error(data.error || data.detail);
  }
  return data;
}

/** GET /api/marp/decks/:path */
async function getDeck(path) {
  const res = await send('/api/marp/decks/' + encodeURIComponent(path));
  return { res, data: await jsonOrEmpty(res) };
}

/** PUT /api/marp/decks/:path/slides/:N/note (If-Match required) */
async function saveMarpNote(path, slideIndex, note, ifMatch) {
  const url = '/api/marp/decks/' + encodeURIComponent(path)
    + '/slides/' + slideIndex + '/note';
  const res = await sendWrite(url, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'If-Match': ifMatch
    },
    body: JSON.stringify({ note })
  });
  return { res, data: await jsonOrEmpty(res) };
}

// --- Other MDV endpoints used throughout the app -------------------------

function fetchTree() { return send('/api/tree'); }
function expandTree(path) {
  return send('/api/tree/expand?path=' + encodeURIComponent(path));
}
/** GET /api/tree/page — next page of a large directory's children */
function pageTree(path, offset, limit) {
  const params = new URLSearchParams({ path: path || '', offset: String(offset || 0) });
  if (limit) params.set('limit', String(limit));
  return send('/api/tree/page?' + params.toString());
}
function fetchFile(path) {
  return send('/api/file?path=' + encodeURIComponent(path));
}
function saveFile(path, content, signal) {
  return sendWrite('/api/file', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, content }),
    signal
  });
}
function fetchInfo() { return send('/api/info'); }
function exportPdf(payload) {
  return send('/api/pdf/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
}

/** POST /api/mkdir — create a directory. Parses JSON, throws on API error. */
function mkdir(path) {
  return requestJson('/api/mkdir', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path })
  });
}

/** POST /api/move — move/rename a file or directory. Parses JSON, throws on API error. */
function moveItem(source, destination) {
  return requestJson('/api/move', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source, destination })
  });
}

/** DELETE /api/file — delete a file or directory. Parses JSON, throws on API error. */
function deleteFile(path) {
  return requestJson('/api/file?path=' + encodeURIComponent(path), { method: 'DELETE' });
}

/**
 * POST /api/shutdown — ask the server to stop. Returns the raw fetch
 * Promise (not parsed) — a connection failure is expected here (the server
 * disappears mid-response), so callers swallow errors themselves rather
 * than have this throw.
 */
function shutdown() {
  return send('/api/shutdown', { method: 'POST' });
}

/**
 * GET /api/search?q=&limit= — full-text search across the tree
 * (src/services/search.js). Returns the raw Response (not parsed, mirrors
 * fetchFile/fetchTree) so the caller can inspect `.ok`/`.status` and parse
 * `{ results, truncated, stats }` itself. `signal` is optional (mirrors
 * saveFile's abort-support) — modules/searchPalette.js aborts the previous
 * in-flight request when a newer keystroke supersedes it.
 */
function search(q, limit, signal) {
  const params = new URLSearchParams({ q });
  if (limit) params.set('limit', String(limit));
  return send('/api/search?' + params.toString(), signal ? { signal } : undefined);
}

/**
 * GET /api/diff?path=&from= — change-tracking line diff against a baseline
 * content hash (src/api/diff.js, backed by src/utils/lineDiff.js /
 * src/services/changeJournal.js). Returns the raw Response (not parsed,
 * mirrors search()/fetchTree()/fetchFile()) so the caller inspects
 * `.ok`/`.status` and parses `{ available, identical, currentHash, added,
 * changed, removedAt, reason? }` itself.
 *
 * `from` is optional — when falsy (missing/empty), the request omits the
 * query param entirely and the server treats it as "no known baseline"
 * (reports `unknown-baseline`, but still returns `currentHash`). Callers
 * (modules/diffReview.js) rely on that to learn a file's current content
 * hash the first time they see a path, since GET /api/file itself only
 * computes an `etag` for Marp decks — see modules/renderedFile.js's
 * docstring.
 * @param {string} path
 * @param {string} [from] - baseline content hash (`sha256:<hex>`)
 * @returns {Promise<Response>}
 */
function diff(path, from) {
  const params = new URLSearchParams({ path });
  if (from) params.set('from', from);
  return send('/api/diff?' + params.toString());
}

const api = {
  getDeck,
  saveMarpNote,
  fetchTree,
  expandTree,
  pageTree,
  fetchFile,
  saveFile,
  fetchInfo,
  exportPdf,
  mkdir,
  moveItem,
  deleteFile,
  shutdown,
  search,
  diff
};

export {
  stopRequests,
  requestsStopped,
  setServerId,
  whenServerChanged,
  writeHeaders,
  reportStatus,
  getDeck,
  saveMarpNote,
  fetchTree,
  expandTree,
  pageTree,
  fetchFile,
  saveFile,
  fetchInfo,
  exportPdf,
  mkdir,
  moveItem,
  deleteFile,
  shutdown,
  search,
  diff,
  api as MDVApi
};

if (typeof globalThis !== 'undefined') {
  globalThis.MDVApi = api;
}
