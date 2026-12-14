/**
 * WebSocket management for MDV
 */

import { WebSocketServer, WebSocket } from 'ws';
import { randomUUID } from 'node:crypto';

import { WS_MAX_PAYLOAD, MAX_RELATIVE_PATH_LENGTH, SHOW_REPLY_TIMEOUT_MS } from './config/constants.js';

/**
 * Check if a WebSocket client is ready to receive messages
 * @param {WebSocket} client - WebSocket client
 * @returns {boolean} True if client is open and ready
 */
function isClientReady(client) {
  return client.readyState === WebSocket.OPEN;
}

/**
 * Setup WebSocket server
 * @param {http.Server} server - HTTP server instance
 * @param {{serverId?: string|null}} [options] - sent as {type:'server', id} on connect
 * @returns {WebSocketServer} WebSocket server instance
 */
export function setupWebSocket(server, { serverId = null } = {}) {
  const wss = new WebSocketServer({ server, maxPayload: WS_MAX_PAYLOAD });
  const clientWatches = new Map();
  // 0.6.18 (`mdv show`): main viewer windows announce themselves with
  // {type:'hello', role:'viewer'} and say {type:'active'} when focused /
  // made visible; a show request goes to the ONE most recently active
  // viewer, never to all of them. Pop-out windows say
  // {type:'hello', role:'popout', key, status, reason} after they have
  // rendered (or failed to find) their part.
  const viewers = new Map(); // ws -> lastActive (ms)
  const popouts = new Map(); // ws -> {key, status, reason}
  const pending = new Map(); // requestId -> resolve(reply)
  const waiters = new Set(); // () => void, re-checked on every hello

  // 0.6.29: src/styleWatcher.js learns which files are open from this.
  const watchesChanged = () => wss.emit('mdv:watches');
  const forget = (ws) => {
    if (clientWatches.delete(ws)) watchesChanged();
    viewers.delete(ws);
    popouts.delete(ws);
  };
  const wake = () => waiters.forEach((w) => w());

  wss.on('connection', (ws) => {
    clientWatches.set(ws, new Set());
    // 0.6.33: first thing a window hears — which server it reached
    // (src/server.js serverIdFor). It loads nothing before this.
    if (serverId) ws.send(JSON.stringify({ type: 'server', id: serverId }));

    ws.on('message', (data) => {
      try {
        const message = JSON.parse(data.toString());

        if (message.type === 'watch') {
          if (typeof message.path !== 'string' || message.path.length > MAX_RELATIVE_PATH_LENGTH) return;
          const watches = clientWatches.get(ws);
          watches.clear();
          watches.add(message.path);
          watchesChanged();
        } else if (message.type === 'hello' && message.role === 'viewer') {
          // 0.6.19: only present windows take shows (an ordinary window
          // carries the file list and other files' tabs).
          if (message.present !== true) return;
          viewers.set(ws, Date.now());
          wake();
        } else if (message.type === 'active' && viewers.has(ws)) {
          viewers.set(ws, Date.now());
        } else if (message.type === 'hello' && message.role === 'popout' && typeof message.key === 'string') {
          popouts.set(ws, {
            key: message.key,
            status: message.status === 'ok' ? 'ok' : 'missing',
            reason: typeof message.reason === 'string' ? message.reason : null,
          });
          wake();
        } else if (message.type === 'show_result' && typeof message.requestId === 'string') {
          const resolve = pending.get(message.requestId);
          if (resolve) resolve(message);
        }
      } catch (err) {
        console.error('WebSocket message error:', err);
      }
    });

    ws.on('close', () => forget(ws));

    ws.on('error', (err) => {
      console.error('WebSocket error:', err);
      forget(ws);
    });
  });

  /** Resolve with check()'s first truthy value, re-checking on each hello; null after waitMs. */
  const waitFor = (check, waitMs) => new Promise((resolve) => {
    const first = check();
    if (first || waitMs <= 0) return resolve(first || null);
    let timer;
    const waiter = () => {
      const hit = check();
      if (!hit) return;
      clearTimeout(timer);
      waiters.delete(waiter);
      resolve(hit);
    };
    timer = setTimeout(() => { waiters.delete(waiter); resolve(null); }, waitMs);
    waiters.add(waiter);
  });

  /** Send `data` + a requestId to one client and wait for its show_result. */
  const ask = (ws, data) => new Promise((resolve) => {
    const requestId = randomUUID();
    const timer = setTimeout(() => {
      pending.delete(requestId);
      resolve({ ok: false, code: 'SHOW_TIMEOUT', error: 'the window did not answer' });
    }, SHOW_REPLY_TIMEOUT_MS);
    pending.set(requestId, (reply) => {
      clearTimeout(timer);
      pending.delete(requestId);
      resolve(reply);
    });
    ws.send(JSON.stringify({ ...data, requestId }));
  });

  const latestViewer = () => {
    let best = null;
    let bestAt = -1;
    viewers.forEach((at, ws) => {
      if (isClientReady(ws) && at > bestAt) { best = ws; bestAt = at; }
    });
    return best;
  };

  /**
   * Show a file in the most recently active main window (waiting up to
   * waitMs for one to connect). Resolves with the window's own answer.
   */
  wss.requestShow = async (data, { waitMs = 0 } = {}) => {
    const ws = await waitFor(latestViewer, waitMs);
    if (!ws) return { ok: false, code: 'NO_WINDOW', error: 'no mdv window is open' };
    return ask(ws, { ...data, type: 'show' });
  };

  /**
   * The pop-out window for `key`: focus it if it is open (waiting up to
   * waitMs for it to connect and render). Resolves with its status.
   */
  wss.requestPopout = async (key, { waitMs = 0 } = {}) => {
    const find = () => {
      for (const [ws, info] of popouts) {
        if (info.key === key && isClientReady(ws)) return ws;
      }
      return null;
    };
    const ws = await waitFor(find, waitMs);
    if (!ws) return { ok: false, code: 'NO_WINDOW', error: 'the pop-out window is not open' };
    return ask(ws, { type: 'popout_focus' });
  };

  wss.broadcast = (data) => {
    const message = JSON.stringify(data);
    wss.clients.forEach((client) => {
      if (isClientReady(client)) {
        client.send(message);
      }
    });
  };

  // 0.6.41: a watched path is matched by its NFC form — macOS keeps a
  // name with a dakuten as the app wrote it (NFD from Finder, a browser's
  // save, Slack), the watcher reports it so, and `mdv show` watches it NFC.
  // The update carries the path as that window wrote it.
  // 0.6.45: on macOS only — elsewhere the two forms are two files (another
  // file's text was sent to the window); there the exact path, as 0.6.37.
  const watchedAs = (watches, filePath) => {
    if (!watches) return null;
    if (watches.has(filePath)) return filePath;
    if (process.platform !== 'darwin') return null;
    const nfc = filePath.normalize('NFC');
    for (const w of watches) if (w.normalize('NFC') === nfc) return w;
    return null;
  };

  /** Does any window watch `filePath` (in any Unicode normal form)? */
  wss.isWatched = (filePath) => [...clientWatches.values()].some((w) => watchedAs(w, filePath) !== null);

  wss.broadcastFileUpdate = (filePath, data) => {
    wss.clients.forEach((client) => {
      if (!isClientReady(client)) {
        return;
      }
      const as = watchedAs(clientWatches.get(client), filePath);
      if (as !== null) {
        client.send(JSON.stringify(as === filePath || !('path' in data) ? data : { ...data, path: as }));
      }
    });
  };

  wss.clientWatches = clientWatches;

  return wss;
}

/**
 * Broadcast a tree_update event to all connected clients.
 *
 * This is the ONLY place the `tree_update` payload should be constructed.
 * (Today `src/watcher.js` and `src/api/file.js` still build their own copy
 * of this payload inline — they are rewired to call this helper in a later
 * phase of the refactor; see refactoring-2026-07-strategy.md Phase 2.)
 *
 * @param {WebSocketServer} wss - WebSocket server returned by setupWebSocket
 * @returns {void}
 */
export function broadcastTreeUpdate(wss) {
  wss.broadcast({ type: 'tree_update' });
}

export default setupWebSocket;
