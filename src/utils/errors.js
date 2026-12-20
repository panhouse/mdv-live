/**
 * Single source of truth for application error codes, HTTP status mapping,
 * and error construction.
 *
 * Replaces the four duplicated `mkError` helpers and the scattered
 * status-code logic that the audit flagged.
 *
 * KEEP IN SYNC with src/static/lib/errorCodes.js ERROR_CODES — that file
 * mirrors every key below (plus a few client-only codes) so frontend
 * modules can compare against `ERROR_CODES.X` instead of hand-typing the
 * string. If you add/rename a code here, update the other file too.
 */

export const ERROR_STATUS = Object.freeze({
  PATH_INVALID: 403,
  NOT_FOUND: 404,
  NOT_MARP: 400,
  OUT_OF_RANGE: 400,
  INVALID_NOTE: 400,
  MULTI_NOTE_READONLY: 409,
  STALE: 412,
  IF_MATCH_REQUIRED: 428,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  ORIGIN_REJECTED: 403,
  READONLY: 403,
  NOT_PARSEABLE: 500,
  WRITE_FAILED: 500,
  READ_FAILED: 500,
  // Added so src/api/file.js, tree.js, pdf.js, upload.js can migrate their
  // hand-rolled res.status().json({error}) calls to sendError() without
  // changing any HTTP status (see refactoring-2026-07-strategy.md Phase 2).
  PATH_REQUIRED: 400, // "Path is required" / "filePath is required"
  ACCESS_DENIED: 403, // "Access denied" (validatePath/validatePathReal failed)
  NOT_A_FILE: 400, // "Not a file" (target exists but is a directory)
  IS_DIRECTORY: 400, // "Cannot read directory" (GET /api/file on a dir)
  SOURCE_DEST_REQUIRED: 400, // "Source and destination are required" (move)
  NO_FILES_UPLOADED: 400, // "No files uploaded" (POST /api/upload)
  PDF_TOOL_UNAVAILABLE: 503, // services/pdf.js throws err.code === this
  PDF_EXPORT_FAILED: 500, // generic PDF export failure
  SEARCH_QUERY_REQUIRED: 400, // GET /api/search: `q` missing/empty, or exceeds SEARCH_QUERY_MAX_LENGTH
  // 0.6.18 `mdv show` (POST /api/show) and the screen's style (GET /api/doc-style)
  NO_WINDOW: 409, // no main / pop-out window is connected to show it in
  SHOW_TIMEOUT: 504, // a window got the request but did not answer
  HEADING_NOT_FOUND: 404, // the window could not find the heading
  PART_NOT_FOUND: 409, // the pop-out could not find its part (keeps its last view)
  STYLE_NOT_FOUND: 404, // the CSS the file names does not exist
  STYLE_UNDECIDED: 409, // no CSS named, but the project has styles/ to choose from
  // 0.6.31
  OUTPUT_INVALID: 400, // `mdv pdf/convert -o`: not a .pdf, or the input file itself (nothing is written)
  CATALOG_INVALID: 500, // a preset folder's styles.json is not the documented shape
  // 0.6.41: a window's write names another server (X-Mdv-Server) — another folder took the port
  SERVER_CHANGED: 409,
  // 0.7.4: the write routes refuse what silently destroys data
  ROOT_FORBIDDEN: 403, // delete/move of the served folder itself
  ALREADY_EXISTS: 409, // move/upload onto a name that is taken (never replaced)
  NOT_TEXT_FILE: 409, // a text save onto an existing binary file (PDF, Office, ...)
  // POST /api/shutdown?pid=<n> reached another process than <n> (another server took the port)
  PID_MISMATCH: 409,
  // client-only codes (do not produce HTTP responses)
  NETWORK_ERROR: 0,
  DEGRADED: 0
});

/** Construct a coded Error with optional `cause`. */
export function mkError(code, message, opts = {}) {
  const err = new Error(message || code);
  err.code = code;
  if (opts.cause) err.cause = opts.cause;
  if (opts.currentEtag) err.currentEtag = opts.currentEtag;
  if (opts.candidates) err.candidates = opts.candidates;
  return err;
}

/** Send an Error as a normalized JSON response. Stack traces are NOT leaked. */
export function sendError(res, err) {
  const code = err && err.code in ERROR_STATUS ? err.code : 'WRITE_FAILED';
  const status = ERROR_STATUS[code] || 500;
  const payload = {
    ok: false,
    code,
    // `error` predates `code` (pre-0.6.0 flat shape). It is now PERMANENT
    // public API, not a compat shim awaiting removal: the package has been
    // on npm/GitHub as a public tool since 0.6.9, so external callers may
    // match on it (decided 2026-07-09).
    error: (err && err.message) || code
  };
  if (err && err.currentEtag) payload.currentEtag = err.currentEtag;
  if (err && Array.isArray(err.candidates)) payload.candidates = err.candidates;
  return res.status(status).json(payload);
}
