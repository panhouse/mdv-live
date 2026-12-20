/**
 * MDV - Markdown Viewer Server
 * Express + WebSocket server with Marp support
 */

import express from 'express';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createServer } from 'http';
import path from 'path';
import { fileURLToPath } from 'url';

import { setupDiffRoutes } from './api/diff.js';
import { setupFileRoutes } from './api/file.js';
import { setupMarpNoteRoutes } from './api/marpNote.js';
import { makeOriginGuard, buildAllowedHosts } from './api/middleware/originGuard.js';
import { setupPdfRoutes } from './api/pdf.js';
import { setupSearchRoutes } from './api/search.js';
import { setupShowRoutes } from './api/show.js';
import { setupDocStyleRoutes } from './api/docStyle.js';
import { setupTreeRoutes } from './api/tree.js';
import { setupUploadRoutes } from './api/upload.js';
import { BIND_HOST, DEFAULT_PORT, DEFAULT_DEPTH, JSON_BODY_LIMIT } from './config/constants.js';
import { createChangeJournal } from './services/changeJournal.js';
import { mkError, sendError } from './utils/errors.js';
import { getVersion } from './utils/version.js';
import { setupWatcher } from './watcher.js';
import { setupStyleWatcher } from './styleWatcher.js';
import { presetDirs } from './styles/presetDirs.js';
import { setupWebSocket } from './websocket.js';
import { sweepStaleTemps } from './utils/atomicWrite.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATIC_DIR = path.join(__dirname, 'static');
const VERSION = getVersion();

/** The served folder's fingerprint (its real path, hashed — never the path itself). */
function serverIdFor(rootDir) {
  let real = rootDir;
  try { real = fs.realpathSync(rootDir); } catch { /* not there yet: the resolved path */ }
  return createHash('sha256').update(real.normalize('NFC')).digest('hex').slice(0, 16);
}

/**
 * Setup API routes for the Express app
 * @param {express.Application} app - Express application instance
 */
function setupApiRoutes(app, options) {
  setupTreeRoutes(app);
  setupFileRoutes(app);
  setupUploadRoutes(app);
  setupPdfRoutes(app);
  setupSearchRoutes(app);
  setupDiffRoutes(app);
  setupShowRoutes(app);
  setupDocStyleRoutes(app);
  setupMarpNoteRoutes(app, { port: options.port });

  app.get('/api/info', (req, res) => {
    res.json({
      rootPath: app.locals.rootDir,
      version: VERSION,
      // 0.6.18: what this server can do — `mdv show` only reuses a server
      // that answers show requests window-by-window ('show-reply').
      // 0.8.0 'heading-index': the main window finds the n-th of same-named headings
      features: ['show-reply', 'doc-style', 'heading-index'],
      // 0.6.31: where this server finds named styles — `mdv show` warns
      // when it reuses a server that looks elsewhere than the CLI does
      styleDirs: presetDirs(),
      // 0.6.33: which folder this server is (the windows' guard, src/websocket.js)
      serverId: app.locals.serverId,
      // which process this is — `mdv -l` / `mdv -k <PID>` where there is no
      // lsof/ps (Windows) find the PID here (src/cli/serverRegistry.js)
      pid: process.pid,
      // 0.6.43: the file watcher's first scan is done (a write before it is
      // never reported) — `mdv show` waits for this on a server it started
      watching: app.locals.watching === true,
      // 0.6.45: how deep the watcher looks — `mdv show` does not call a file below it watchReady
      depth: app.locals.depth
    });
  });

  // Shuts the process down — same Origin/Host guard as the marpNote
  // mutation routes (see the app.locals contract note in createMdvServer).
  // `?pid=<n>` (mdv -k without lsof, src/cli/serverRegistry.js): stop only
  // if this is process <n> — another server that took the port since it was
  // found stays up. Without it (the screen's button) it stops as before.
  app.post('/api/shutdown', makeOriginGuard(), (req, res) => {
    if (req.query.pid !== undefined && String(req.query.pid) !== String(process.pid)) {
      return sendError(res, mkError('PID_MISMATCH', 'this server is not the process asked to stop'));
    }
    res.json({ success: true });
    setTimeout(() => process.exit(0), 100);
  });
}

/**
 * Create and configure the MDV server
 * @param {Object} options - Server options
 * @param {string} options.rootDir - Root directory to serve
 * @param {number} [options.port=8642] - Port to listen on (DEFAULT_PORT)
 * @param {number} [options.depth=3] - Directory watch depth (prevents EMFILE errors)
 * @returns {{ app: express.Application, server: http.Server, watcher: FSWatcher, wss: WebSocketServer, port: number, start: () => Promise<{port: number}>, stop: () => Promise<void> }}
 */
export function createMdvServer(options) {
  const { rootDir, port = DEFAULT_PORT, depth = DEFAULT_DEPTH } = options;

  const app = express();
  const server = createServer(app);

  app.locals.rootDir = path.resolve(rootDir);
  app.locals.depth = depth;
  // 0.6.33: the served folder's fingerprint. Sent to every window when it
  // connects (src/websocket.js); a window that was showing another folder's
  // file stops instead of loading this folder's file of the same name (the
  // same port reused by `mdv B` after `mdv A` ended). The same folder
  // restarted keeps its id, so a restart does not stop the windows.
  app.locals.serverId = serverIdFor(app.locals.rootDir);
  // Change-tracking backend (0.6.3): one journal instance for the whole
  // server. src/api/diff.js reads/records against it per-request;
  // src/watcher.js records a snapshot on every filesystem change (wired
  // below, once the instance exists). Must be set before setupApiRoutes()
  // runs, since setupDiffRoutes(app) reads app.locals.changeJournal at
  // route-setup time.
  app.locals.changeJournal = createChangeJournal();

  // --- app.locals contract for Origin/Host guard consumers -----------------
  // Any mutation route that wants src/api/middleware/originGuard.js's
  // makeOriginGuard() (file.js POST/DELETE/mkdir/move, upload.js, the
  // /api/shutdown route, ...) calls it with NO options; the middleware then
  // reads `req.app.locals.allowedHosts` per request, so every route agrees
  // on this one Origin/Host allow-list. Initialized from the requested
  // `port` option here and REFRESHED with the actual bound port inside
  // `start()` — so `port: 0` (OS-assigned ephemeral port) guards correctly.
  app.locals.port = port;
  app.locals.allowedHosts = buildAllowedHosts(port);

  app.use(express.json({ limit: JSON_BODY_LIMIT }));
  app.use(express.urlencoded({ extended: true, limit: JSON_BODY_LIMIT }));
  app.use('/static', express.static(STATIC_DIR));

  // 0.6.41: a window's write names the server it learned first
  // (X-Mdv-Server, lib/apiClient.js). Another id = another folder's server
  // took the port before the window noticed — write nothing. No header (the
  // CLI, an older window) and reads are not checked.
  app.use(['/api/file', '/api/mkdir', '/api/move', '/api/upload', '/api/marp/decks'], (req, res, next) => {
    const sent = req.get('X-Mdv-Server');
    if (req.method === 'GET' || req.method === 'HEAD' || !sent || sent === app.locals.serverId) return next();
    return sendError(res, mkError('SERVER_CHANGED', 'this window shows another folder\'s server — nothing was written'));
  });
  setupApiRoutes(app, { port });

  // Body-parser error handler (size limit, malformed JSON) must come AFTER
  // the routes so route-level errors fall through to the default handler.
  app.use((err, req, res, next) => {
    if (err && err.type === 'entity.too.large') {
      return sendError(res, mkError('PAYLOAD_TOO_LARGE', 'request body exceeds limit'));
    }
    if (err && err.type === 'entity.parse.failed') {
      return sendError(res, mkError('INVALID_NOTE', 'malformed JSON'));
    }
    next(err);
  });

  // Catch-all: serve index.html for SPA (path-based routing)
  // Express matches routes in order, so API/static routes above take priority
  app.get('*', (req, res) => {
    res.sendFile(path.join(STATIC_DIR, 'index.html'));
  });

  const wss = setupWebSocket(server, { serverId: app.locals.serverId });
  const watcher = setupWatcher(app.locals.rootDir, wss, { depth, journal: app.locals.changeJournal });
  // 0.6.43: resolves once chokidar's initial scan is done. Before that a
  // write to a file the scan has not reached yet is never reported (the
  // watcher only hears changes to what it already watches). listen() does
  // not wait for it — on a large root the scan takes minutes — but anything
  // that writes right after start() and expects file_update must await it.
  // 0.6.43: also told in /api/info (`watching`) — `mdv show` that started
  // this server waits for it, so an agent's edit right after show is seen.
  app.locals.watching = false;
  const watching = new Promise((resolve) => watcher.once('ready', () => {
    app.locals.watching = true;
    resolve();
  }));

  // 0.6.29: open windows follow a style change (.mdv/state.json,
  // mdv.config.json, the CSS) without redrawing the document.
  const styleWatcher = setupStyleWatcher(app.locals.rootDir, wss);

  app.locals.watcher = watcher;
  app.locals.wss = wss;

  function start() {
    // Best-effort sweep of stale temp files left by a previous crashed write.
    sweepStaleTemps(app.locals.rootDir).catch(() => {});
    return new Promise((resolve) => {
      server.listen(port, BIND_HOST, () => {
        // Resolve with the ACTUAL bound port (not the requested `port`
        // option) so callers passing `port: 0` for an OS-assigned ephemeral
        // port can discover what it was.
        const boundPort = server.address().port;
        // Refresh the Origin/Host allow-list with the real bound port (see
        // the app.locals contract above) so ephemeral-port servers guard
        // correctly. Guards read app.locals lazily per request.
        app.locals.port = boundPort;
        app.locals.allowedHosts = buildAllowedHosts(boundPort);
        console.log(`MDV server running at http://localhost:${boundPort}`);
        resolve({ port: boundPort });
      });
    });
  }

  function stop() {
    return new Promise((resolve) => {
      watcher.close();
      styleWatcher.close();
      // 0.6.33: an open window must not keep the port (ws leaves clients of
      // an attached server open, and server.close waits for them).
      wss.clients.forEach((client) => client.terminate());
      wss.close();
      server.close(resolve);
      server.closeAllConnections();
    });
  }

  return { app, server, watcher, watching, wss, port, start, stop };
}

export default createMdvServer;
