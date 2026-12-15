/**
 * File operations API routes
 *
 * Error responses go through utils/errors.js (sendError/mkError) so every
 * route returns the normalized `{ ok:false, code, error }` envelope with a
 * stable HTTP status and no raw fs error message leakage. Mutating routes
 * (save/delete/mkdir/move) are Origin/Host-guarded (CSRF defense, same rule
 * as src/api/marpNote/guards.js) and serialize per-path through
 * concurrency/pathLock.js; save additionally goes through
 * utils/atomicWrite.js (temp file + rename, permission-preserving).
 */

import fs from 'fs/promises';
import { pipeline } from 'stream';
import path from 'path';
import mime from 'mime-types';
import { getFileType } from '../utils/fileTypes.js';
import { renderFile } from '../rendering/index.js';
import { renderXlsxPreview, renderPptxPreview, renderDocxPreview } from '../rendering/office.js';
import { resolveWithinRoot, isRootPath, isTaken } from '../utils/path.js';
import { escapeHtml } from '../utils/html.js';
import { mkError, sendError, ERROR_STATUS } from '../utils/errors.js';
import { atomicWrite } from '../utils/atomicWrite.js';
import { withLock } from '../concurrency/pathLock.js';
import { makeOriginGuard } from './middleware/originGuard.js';
import { broadcastTreeUpdate } from '../websocket.js';
import { BINARY_SNIFF_BYTES, OFFICE_PREVIEW_MAX_BYTES } from '../config/constants.js';

// Maps a lowercase extension to the office.js renderer that understands it.
// Kept next to fileTypes.js's officePreview flag (which decides *whether* to
// attempt a preview at all) but separate, since the flag is a filename-level
// concept while this is purely "which parser".
const OFFICE_RENDERERS = {
  xlsx: renderXlsxPreview,
  pptx: renderPptxPreview,
  docx: renderDocxPreview,
};

/**
 * Check whether a file or directory exists at the given path.
 * @param {string} fullPath - Absolute path
 * @returns {Promise<boolean>} True if it exists
 */
async function pathExists(fullPath) {
  return fs.access(fullPath).then(() => true).catch(() => false);
}

/**
 * Whether an existing file is binary: its type says so (PDF, Office,
 * images...) or its first bytes hold a NUL (a type the table does not know,
 * e.g. a database). 0.7.4: a text save used to replace such a file. When
 * the bytes cannot be read (write-only), the type alone decides.
 * @param {string} fullPath - Absolute path of an existing file
 * @param {string} relativePath - Path as named by the client (for the type)
 * @returns {Promise<boolean>}
 */
async function isBinaryFile(fullPath, relativePath) {
  if (getFileType(relativePath).binary) return true;
  let handle;
  try {
    handle = await fs.open(fullPath, 'r');
  } catch (err) {
    // a file we may write but not read (chmod 200): the name decides
    if (err.code === 'EACCES' || err.code === 'EPERM') return false;
    throw err;
  }
  try {
    const buf = Buffer.alloc(BINARY_SNIFF_BYTES);
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    return buf.subarray(0, bytesRead).includes(0);
  } finally {
    await handle.close();
  }
}

/**
 * Broadcast tree_update to all WebSocket clients, if any are connected.
 * Delegates payload construction to the single SSOT helper in
 * src/websocket.js; only the lazy app.locals.wss lookup (populated by
 * server.js AFTER setupFileRoutes runs) and the null-guard stay local.
 * @param {Express} app - Express app instance
 * @returns {void}
 */
function notifyTreeUpdate(app) {
  const wss = app.locals.wss;
  if (wss) broadcastTreeUpdate(wss);
}

/**
 * Normalize a caught error for a write-path failure. Passes through errors
 * that already carry one of our own recognized codes (e.g. atomicWrite's
 * `READONLY`/`WRITE_FAILED`); wraps anything else (raw fs errors, etc.) as a
 * generic WRITE_FAILED with a fixed message so fs paths/messages never leak.
 * @param {Error} err - Caught error
 * @returns {Error} Coded error safe to pass to sendError
 */
function toWriteError(err) {
  if (err && err.code && err.code in ERROR_STATUS) return err;
  return mkError('WRITE_FAILED', 'write failed', { cause: err });
}

/**
 * Same as toWriteError but for read-path failures (READ_FAILED).
 * @param {Error} err - Caught error
 * @returns {Error} Coded error safe to pass to sendError
 */
function toReadError(err) {
  if (err && err.code && err.code in ERROR_STATUS) return err;
  return mkError('READ_FAILED', 'read failed', { cause: err });
}

/**
 * Build download URL for a file
 * @param {string} relativePath - Relative path to file
 * @returns {string} Download URL
 */
function buildDownloadUrl(relativePath) {
  return `/api/download?path=${encodeURIComponent(relativePath)}`;
}

/**
 * Build response for binary files with appropriate media URLs
 * @param {string} name - File name
 * @param {object} fileType - File type info
 * @param {string} downloadUrl - Download URL
 * @returns {object} Response object
 */
function buildBinaryFileResponse(name, fileType, downloadUrl) {
  const response = {
    name,
    fileType: fileType.type,
    icon: fileType.icon,
    downloadUrl
  };

  switch (fileType.type) {
    case 'image':
      response.imageUrl = downloadUrl;
      break;
    case 'pdf':
      response.pdfUrl = downloadUrl;
      break;
    case 'video':
    case 'audio':
      response.mediaUrl = downloadUrl;
      break;
  }

  return response;
}

/**
 * Attempt to build an office "vibe preview" response for a docx/xlsx/pptx
 * file. Returns null (never throws) whenever a preview isn't possible —
 * oversized file, unrecognized extension, corrupt/unsupported document,
 * read failure — so the caller can fall back to the plain binary-file
 * response exactly as it would have without this feature.
 * @param {string} fullPath - Absolute path to the file (already validated)
 * @param {string} name - Basename (used both for the extension lookup and
 *   the response's `name` field)
 * @param {string} icon - fileType.icon to echo back unchanged
 * @param {string} downloadUrl - Pre-built /api/download URL
 * @param {number} size - File size in bytes (from a stat already taken by
 *   the caller, so this never stats the file a second time)
 * @returns {Promise<object|null>}
 */
async function tryBuildOfficePreviewResponse(fullPath, name, icon, downloadUrl, size) {
  if (size > OFFICE_PREVIEW_MAX_BYTES) return null;

  const ext = path.extname(name).slice(1).toLowerCase();
  const renderer = OFFICE_RENDERERS[ext];
  if (!renderer) return null;

  try {
    const buffer = await fs.readFile(fullPath);
    const { html } = renderer(buffer);
    return { name, fileType: 'office', icon, content: html, downloadUrl };
  } catch (_err) {
    return null;
  }
}

/**
 * Setup file routes
 * @param {Express} app - Express app instance
 * @param {{ port?: number, allowedHosts?: string[] }} [options] - Optional
 *   Origin-guard configuration; mirrors setupMarpNoteRoutes(app, options).
 *   When omitted, the guard reads `req.app.locals.allowedHosts` per request
 *   (the contract createMdvServer maintains — see src/server.js).
 * @returns {void}
 */
/** MIME types a browser runs script in when shown (see /raw/*). */
const SCRIPTABLE_TYPES = new Set([
  'text/html', 'application/xhtml+xml', 'image/svg+xml', 'application/xml', 'text/xml'
]);
// Same allowances the HTML preview iframe had, minus allow-same-origin.
const RAW_SANDBOX_CSP = 'sandbox allow-scripts allow-forms allow-modals';

export function setupFileRoutes(app, options = {}) {
  const { rootDir } = app.locals;
  const originGuard = makeOriginGuard(options);

  // Serve raw files (for HTML preview with relative paths)
  app.get('/raw/*', async (req, res) => {
    const relativePath = req.params[0];
    const { valid, fullPath } = await resolveWithinRoot(relativePath, rootDir);

    if (!relativePath || !valid) {
      return sendError(res, mkError('ACCESS_DENIED', 'Access denied'));
    }

    try {
      const stat = await fs.stat(fullPath);
      if (!stat.isFile()) {
        return sendError(res, mkError('NOT_A_FILE', 'Not a file'));
      }

      const mimeType = mime.lookup(fullPath) || 'application/octet-stream';
      res.setHeader('Content-Type', mimeType);
      // 0.7.4: a page that can run script (an .html/.svg in the folder)
      // gets its own opaque origin, wherever it is shown — the HTML preview
      // iframe, an <iframe>/<object> in a .md, or opened directly. Its
      // fetches then carry `Origin: null`, which the write routes' Origin
      // guard rejects; same-origin it could delete/overwrite any file.
      if (SCRIPTABLE_TYPES.has(mimeType)) {
        res.setHeader('Content-Security-Policy', RAW_SANDBOX_CSP);
      }
      res.sendFile(fullPath);
    } catch (err) {
      if (err.code === 'ENOENT') {
        return sendError(res, mkError('NOT_FOUND', 'File not found'));
      }
      return sendError(res, toReadError(err));
    }
  });

  // Get file content
  app.get('/api/file', async (req, res) => {
    const { path: relativePath } = req.query;
    const { valid, fullPath } = await resolveWithinRoot(relativePath, rootDir);

    if (!relativePath) {
      return sendError(res, mkError('PATH_REQUIRED', 'Path is required'));
    }
    if (!valid) {
      return sendError(res, mkError('ACCESS_DENIED', 'Access denied'));
    }

    try {
      const stats = await fs.stat(fullPath);
      if (stats.isDirectory()) {
        return sendError(res, mkError('IS_DIRECTORY', 'Cannot read directory'));
      }

      const fileType = getFileType(relativePath);
      const name = path.basename(relativePath);

      if (fileType.binary) {
        const downloadUrl = buildDownloadUrl(relativePath);

        if (fileType.officePreview) {
          const preview = await tryBuildOfficePreviewResponse(
            fullPath, name, fileType.icon, downloadUrl, stats.size
          );
          if (preview) return res.json(preview);
        }

        return res.json(buildBinaryFileResponse(name, fileType, downloadUrl));
      }

      // HTML files: return htmlUrl for iframe preview + raw content for editing
      if (fileType.type === 'html') {
        const content = await fs.readFile(fullPath, 'utf-8');
        const escaped = escapeHtml(content);
        return res.json({
          name,
          fileType: 'html',
          icon: 'html',
          htmlUrl: `/raw/${relativePath}`,
          content: `<pre><code class="language-html">${escaped}</code></pre>`,
          raw: content
        });
      }

      const relativeDir = path.dirname(relativePath);
      const rendered = await renderFile(fullPath, relativeDir === '.' ? '' : relativeDir, { rootDir });
      res.json({ name, ...rendered });
    } catch (err) {
      if (err.code === 'ENOENT') {
        return sendError(res, mkError('NOT_FOUND', 'File not found'));
      }
      return sendError(res, toReadError(err));
    }
  });

  // Save file content
  app.post('/api/file', originGuard, async (req, res) => {
    const { path: relativePath, content } = req.body;
    const { valid, fullPath } = await resolveWithinRoot(relativePath, rootDir);

    if (!relativePath) {
      return sendError(res, mkError('PATH_REQUIRED', 'Path is required'));
    }
    if (!valid) {
      return sendError(res, mkError('ACCESS_DENIED', 'Access denied'));
    }

    // Write through symlinks: the old fs.writeFile followed them, but
    // atomicWrite's rename would replace the LINK itself with a regular
    // file, orphaning the real target. Resolve the real path first (for a
    // new file, resolve its parent directory) and lock/write on that, so a
    // symlinked file's target is updated and the link survives. Resolution
    // failures fall back to the validated fullPath — atomicWrite then
    // surfaces the underlying fs error as before.
    const isNewFile = !(await pathExists(fullPath));
    try {
      if (!isNewFile && await isBinaryFile(fullPath, relativePath)) {
        return sendError(res, mkError('NOT_TEXT_FILE', 'A binary file cannot be overwritten with text'));
      }
    } catch (err) {
      return sendError(res, toReadError(err));
    }
    let targetPath = fullPath;
    try {
      targetPath = isNewFile
        ? path.join(await fs.realpath(path.dirname(fullPath)), path.basename(fullPath))
        : await fs.realpath(fullPath);
    } catch {
      targetPath = fullPath;
    }

    await withLock(targetPath, async () => {
      try {
        // Only a *new* file changes the tree structure; editing existing
        // content does not. Broadcasting tree_update on every autosave makes
        // all clients re-fetch and re-render the whole tree needlessly (a
        // tree storm during normal editing). Content updates already reach
        // watchers via the targeted file_update channel, so an
        // existing-file save stays silent.
        let originalStat = null;
        if (!isNewFile) {
          try {
            originalStat = await fs.stat(targetPath);
          } catch {
            originalStat = null;
          }
        }

        await atomicWrite(targetPath, content, originalStat);
        if (isNewFile) {
          // atomicWrite's temp file is created 0600 and rename carries that
          // over; a brand-new file should get the same umask-based default
          // fs.writeFile produced (typically 0644), so shared directories
          // and downstream tools keep group/world read access.
          await fs.chmod(targetPath, 0o666 & ~process.umask());
          notifyTreeUpdate(app);
        }
        res.json({ success: true });
      } catch (err) {
        sendError(res, toWriteError(err));
      }
    });
  });

  // Delete file or directory
  app.delete('/api/file', originGuard, async (req, res) => {
    const { path: relativePath } = req.query;
    const { valid, fullPath } = await resolveWithinRoot(relativePath, rootDir);

    if (!relativePath) {
      return sendError(res, mkError('PATH_REQUIRED', 'Path is required'));
    }
    if (!valid) {
      return sendError(res, mkError('ACCESS_DENIED', 'Access denied'));
    }
    if (isRootPath(fullPath, rootDir)) {
      return sendError(res, mkError('ROOT_FORBIDDEN', 'The open folder itself cannot be deleted'));
    }

    await withLock(fullPath, async () => {
      try {
        const stats = await fs.stat(fullPath);
        if (stats.isDirectory()) {
          await fs.rm(fullPath, { recursive: true });
        } else {
          await fs.unlink(fullPath);
        }

        notifyTreeUpdate(app);
        res.json({ success: true });
      } catch (err) {
        if (err.code === 'ENOENT') {
          return sendError(res, mkError('NOT_FOUND', 'File not found'));
        }
        sendError(res, toWriteError(err));
      }
    });
  });

  // Create directory
  app.post('/api/mkdir', originGuard, async (req, res) => {
    const { path: relativePath } = req.body;
    const { valid, fullPath } = await resolveWithinRoot(relativePath, rootDir);

    if (!relativePath) {
      return sendError(res, mkError('PATH_REQUIRED', 'Path is required'));
    }
    if (!valid) {
      return sendError(res, mkError('ACCESS_DENIED', 'Access denied'));
    }

    await withLock(fullPath, async () => {
      try {
        await fs.mkdir(fullPath, { recursive: true });
        notifyTreeUpdate(app);
        res.json({ success: true });
      } catch (err) {
        sendError(res, toWriteError(err));
      }
    });
  });

  // Move/rename file or directory
  app.post('/api/move', originGuard, async (req, res) => {
    const { source, destination } = req.body;

    if (!source || !destination) {
      return sendError(res, mkError('SOURCE_DEST_REQUIRED', 'Source and destination are required'));
    }

    const sourceResult = await resolveWithinRoot(source, rootDir);
    const destResult = await resolveWithinRoot(destination, rootDir);

    if (!sourceResult.valid || !destResult.valid) {
      return sendError(res, mkError('ACCESS_DENIED', 'Access denied'));
    }
    if (isRootPath(sourceResult.fullPath, rootDir) || isRootPath(destResult.fullPath, rootDir)) {
      return sendError(res, mkError('ROOT_FORBIDDEN', 'The open folder itself cannot be moved or replaced'));
    }

    // Serialized on the source path (the identity of the entity being
    // moved). The destination is deliberately NOT also locked: nested
    // withLock calls on the same key deadlock, and source === destination
    // would otherwise need special-casing.
    await withLock(sourceResult.fullPath, async () => {
      try {
        // fs.rename replaces an existing destination without a word.
        if (await isTaken(destResult.fullPath, sourceResult.fullPath)) {
          return sendError(res, mkError('ALREADY_EXISTS', 'A file or folder with that name already exists'));
        }
        await fs.rename(sourceResult.fullPath, destResult.fullPath);
        notifyTreeUpdate(app);
        res.json({ success: true });
      } catch (err) {
        sendError(res, toWriteError(err));
      }
    });
  });

  // Download file (with Range Request support for video/audio streaming)
  app.get('/api/download', async (req, res) => {
    const { path: relativePath } = req.query;
    const { valid, fullPath } = await resolveWithinRoot(relativePath, rootDir);

    if (!relativePath) {
      return sendError(res, mkError('PATH_REQUIRED', 'Path is required'));
    }
    if (!valid) {
      return sendError(res, mkError('ACCESS_DENIED', 'Access denied'));
    }

    try {
      const stat = await fs.stat(fullPath);
      if (!stat.isFile()) {
        return sendError(res, mkError('NOT_A_FILE', 'Not a file'));
      }

      const rangeHeader = req.headers.range;
      if (!rangeHeader) {
        return res.sendFile(fullPath);
      }

      // Range Request for video/audio streaming
      const fileSize = stat.size;
      const match = /^bytes=(\d+)-(\d+)?$/.exec(rangeHeader);
      if (!match) {
        return res.status(416).set('Content-Range', `bytes */${fileSize}`).end();
      }
      const start = Number(match[1]);
      if (start >= fileSize) {
        return res.status(416).set('Content-Range', `bytes */${fileSize}`).end();
      }
      const end = Math.min(match[2] ? Number(match[2]) : fileSize - 1, fileSize - 1);
      if (end < start) {
        return res.status(416).set('Content-Range', `bytes */${fileSize}`).end();
      }
      const chunkSize = end - start + 1;
      const mimeType = mime.lookup(fullPath) || 'application/octet-stream';

      // 0.7.4: open before the 206 goes out, so an unreadable file is an
      // error answer; and stream through pipeline(), so a read error later
      // ends this response instead of the whole server (an 'error' event
      // with no listener).
      const handle = await fs.open(fullPath, 'r');
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunkSize,
        'Content-Type': mimeType,
      });

      pipeline(handle.createReadStream({ start, end }), res, (err) => {
        if (err && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
          console.error('Download stream error:', err.message);
        }
      });
    } catch (err) {
      if (err.code === 'ENOENT') {
        return sendError(res, mkError('NOT_FOUND', 'File not found'));
      }
      return sendError(res, toReadError(err));
    }
  });
}

export default setupFileRoutes;
