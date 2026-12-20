/**
 * File watcher for MDV using chokidar
 */

import chokidar from 'chokidar';
import os from 'os';
import fs from 'node:fs/promises';
import path from 'path';
import {
  AWAIT_WRITE_FINISH_POLL_MS,
  AWAIT_WRITE_FINISH_STABILITY_MS,
  FILES_CHANGED_DEBOUNCE_MS,
  JOURNAL_MAX_FILE_BYTES,
  TREE_UPDATE_DEBOUNCE_MS
} from './config/constants.js';
import { renderFile } from './rendering/index.js';
import { makeEtag } from './utils/etag.js';
import { getFileType } from './utils/fileTypes.js';
import { ignoredBelow } from './utils/ignorePatterns.js';
import { samePathKey } from './utils/path.js';
import { broadcastTreeUpdate as sendTreeUpdate } from './websocket.js';

const TREE_CHANGE_EVENTS = ['add', 'unlink', 'addDir', 'unlinkDir'];

/**
 * Setup file watcher
 * @param {string} rootDir - Root directory to watch
 * @param {WebSocketServer} wss - WebSocket server for broadcasting
 * @param {Object} [options] - Watcher options
 * @param {number} [options.depth=3] - Directory depth to watch (prevents EMFILE errors)
 * @param {{ record: (path: string, content: string) => string }} [options.journal] -
 *   Change journal (src/services/changeJournal.js) to record a snapshot of
 *   every changed file into, BEFORE broadcasting file_update. Optional so
 *   callers that don't need change tracking (e.g. tests exercising the
 *   watcher in isolation) can omit it.
 * @returns {FSWatcher} Chokidar watcher instance
 */
export function setupWatcher(rootDir, wss, options = {}) {
  const { depth = 3, journal } = options;

  // Started from the home folder, the watcher used to walk ~/Library and hit
  // sockets (SingletonSocket, app group containers) that cannot be watched,
  // printing an error with a stack for each one without end. Skip macOS's
  // ~/Library, and anything that is neither a file nor a folder.
  const homeLibrary = path.join(os.homedir(), 'Library');
  const skipUnwatchable = (p, stats) =>
    samePathKey(p) === homeLibrary || (stats !== undefined && !stats.isFile() && !stats.isDirectory());

  const watcher = chokidar.watch(rootDir, {
    ignored: [ignoredBelow(rootDir), skipUnwatchable],
    persistent: true,
    ignoreInitial: true,
    depth,
    awaitWriteFinish: {
      stabilityThreshold: AWAIT_WRITE_FINISH_STABILITY_MS,
      pollInterval: AWAIT_WRITE_FINISH_POLL_MS
    }
  });

  function toRelativePath(filePath) {
    return path.relative(rootDir, filePath).split(path.sep).join('/');
  }

  // Coalesce bursts: a bulk FS operation (git checkout, npm install, unzip)
  // fires many add/unlink events. Emit at most one tree_update per debounce
  // window so clients don't re-fetch and re-render the whole tree per event.
  let treeUpdateTimer = null;

  function broadcastTreeUpdate() {
    if (treeUpdateTimer) return; // a broadcast is already scheduled for this burst
    treeUpdateTimer = setTimeout(() => {
      treeUpdateTimer = null;
      sendTreeUpdate(wss);
    }, TREE_UPDATE_DEBOUNCE_MS);
  }

  // Unread/seen tree badges (0.6.5, event-driven per
  // docs/plan-review-surface-0.6.x.md §③, consumed by
  // src/static/modules/unreadBadges.js): coalesce filesystem changes into
  // ONE `files_changed` broadcast per debounce window, same shape as
  // broadcastTreeUpdate() above but carrying WHICH paths changed (keyed by
  // path in this Map, so a path touched more than once in one burst
  // collapses to its latest kind/etag) — the client never hash-scans the
  // whole tree, it only reacts to this feed plus diffReview.js's
  // markSeen()/getLastSeen() baseline. Sent to ALL clients (wss.broadcast),
  // unlike file_update's watch-scoped delivery, since every open client's
  // tree (not just the active tab) needs the badge.
  let filesChangedItems = new Map();
  let filesChangedTimer = null;

  // Per-path monotonic event sequence (codex 0.6.5 round-6): the async
  // add/change handlers hash file contents, so a slow handler for an OLD
  // event can finish after a newer event's handler (rapid rewrite then
  // delete, large-to-small rewrite) and would otherwise overwrite the
  // newer item in the coalescing Map. Each handler claims a sequence
  // number SYNCHRONOUSLY at event time; by schedule time, only the
  // holder of the path's newest sequence may write.
  let fsEventCounter = 0;
  const pathEventSeq = new Map();

  function claimEventSeq(relativePath) {
    const seq = ++fsEventCounter;
    pathEventSeq.set(relativePath, seq);
    return seq;
  }

  function scheduleFilesChanged(item, seq) {
    if (seq !== undefined && pathEventSeq.get(item.path) !== seq) {
      return; // a newer fs event for this path superseded this work
    }
    filesChangedItems.set(item.path, { item, seq });
    if (filesChangedTimer) return; // a broadcast is already scheduled for this burst
    filesChangedTimer = setTimeout(() => {
      filesChangedTimer = null;
      const flushed = filesChangedItems;
      filesChangedItems = new Map();
      // Two rules per flushed path (codex rounds 7-8):
      // 1. Superseded items are NOT broadcast: if the path's newest claim
      //    belongs to a still-in-flight handler (its render/hash outlived
      //    the debounce window), this queued item is stale — the in-flight
      //    handler will schedule the fresh one when it finishes.
      // 2. Hygiene: items that ARE the newest claim are fully consumed —
      //    drop their pathEventSeq entry so the table doesn't grow one
      //    entry per unique path forever.
      const items = [];
      for (const [p, { item, seq: flushedSeq }] of flushed) {
        if (flushedSeq !== undefined && pathEventSeq.get(p) !== flushedSeq) {
          continue; // rule 1: superseded — a newer handler owns this path
        }
        if (flushedSeq !== undefined) pathEventSeq.delete(p); // rule 2
        items.push(item);
      }
      if (items.length === 0) return;
      wss.broadcast({ type: 'files_changed', items });
    }, FILES_CHANGED_DEBOUNCE_MS);
  }

  // The badge feed only reports files the review surface can actually
  // track — the same {markdown, code, text} set diffReview.js's
  // DIFFABLE_FILE_TYPES covers. Anything else (html previews, binaries)
  // would become an unread the client can never mark seen by opening it
  // (codex 0.6.5 round-1).
  const isTrackable = (relativePath) => {
    const { type } = getFileType(relativePath);
    return type === 'markdown' || type === 'code' || type === 'text';
  };

  watcher.on('change', async (filePath) => {
    const relativePath = toRelativePath(filePath);
    // Claim only for badge-feed (trackable) paths — claiming for every
    // change would grow the sequence table with paths that never enter
    // the feed (codex round-7).
    const seq = isTrackable(relativePath) ? claimEventSeq(relativePath) : undefined;
    const relativeDir = path.dirname(relativePath);

    // 0.7.5: a file no window has open is not rendered — the result had no
    // receiver, and a big md or a rewritten binary cost memory and CPU on
    // every save. The badge feed and the journal still get the raw text.
    const watched = wss.isWatched ? wss.isWatched(relativePath) : true;
    if (!watched) {
      if (seq === undefined) return; // not trackable: nothing else uses it
      try {
        const raw = await fs.readFile(filePath, 'utf-8');
        if (journal) journal.record(relativePath, raw);
        scheduleFilesChanged({ path: relativePath, etag: makeEtag(raw), kind: 'changed' }, seq);
      } catch (err) {
        console.error(`Error reading ${relativePath}:`, err);
      }
      return;
    }

    try {
      const rendered = await renderFile(filePath, relativeDir === '.' ? '' : relativeDir, { rootDir });

      // Change tracking (0.6.3): journal the raw source BEFORE broadcasting,
      // so a diff request racing this WS message can already use this
      // version as a `from` baseline. `etag` is set AFTER spreading
      // `...rendered` so every text-renderable file gets a content-hash
      // etag on file_update — Marp decks already computed one (identical
      // value, since it's also makeEtag() of the same raw source); this
      // just makes it universal instead of Marp-only.
      if (journal) journal.record(relativePath, rendered.raw);
      const etag = makeEtag(rendered.raw);

      // Same raw-content etag file_update carries, reused (not
      // recomputed) so a hash the badge feed reports is guaranteed to
      // match the one diffReview.js's baseline comparison sees. Only
      // trackable types — see isTrackable below (codex 0.6.5 round-1).
      if (isTrackable(relativePath)) {
        scheduleFilesChanged({ path: relativePath, etag, kind: 'changed' }, seq);
      }

      wss.broadcastFileUpdate(relativePath, {
        type: 'file_update',
        path: relativePath,
        ...rendered,
        etag
      });
    } catch (err) {
      console.error(`Error rendering ${relativePath}:`, err);
    }
  });

  // Brand-new files only (not directories). The etag lets the client
  // judge 'added' exactly like 'changed' (compare vs its baseline) —
  // without it, a late-arriving add after create+open flipped a just-seen
  // file back to unread, while skipping those flips left recreated files
  // wearing a stale ✓ (codex 0.6.5 rounds 2-3; the hash resolves both
  // directions of that race). Oversized files ship without an etag and
  // the client falls back to unconditionally-unread.
  watcher.on('add', async (filePath) => {
    const relativePath = toRelativePath(filePath);
    if (!isTrackable(relativePath)) return;
    const seq = claimEventSeq(relativePath);
    let etag;
    try {
      const stat = await fs.stat(filePath);
      if (stat.size <= JOURNAL_MAX_FILE_BYTES) {
        const raw = await fs.readFile(filePath, 'utf-8');
        etag = makeEtag(raw);
        if (journal) journal.record(relativePath, raw);
      }
    } catch {
      // Unreadable/vanished before we got to it — fall through etag-less;
      // an unlink event will clean up if it's really gone.
    }
    scheduleFilesChanged(
      etag
        ? { path: relativePath, etag, kind: 'added' }
        : { path: relativePath, kind: 'added' },
      seq
    );
 
    // 0.6.19: a file deleted and written again arrives as unlink+add, never
    // 'change' — windows still watching it (a pop-out) must get the new text.
    const watched = wss.isWatched && wss.isWatched(relativePath);
    if (!watched) return;
    try {
      const relativeDir = path.dirname(relativePath);
      const rendered = await renderFile(filePath, relativeDir === '.' ? '' : relativeDir, { rootDir });
      wss.broadcastFileUpdate(relativePath, { type: 'file_update', path: relativePath, ...rendered, etag: makeEtag(rendered.raw) });
    } catch (err) {
      console.error(`Error rendering ${relativePath}:`, err);
    }
  });

  // Deleted files leave the badge feed too, or the client's unread map
  // keeps counting ghosts (and 次の未読へ opens a dead path). Renames
  // arrive as unlink+add pairs and are covered by both handlers
  // (codex 0.6.5 round-1).
  watcher.on('unlink', (filePath) => {
    const relativePath = toRelativePath(filePath);
    if (isTrackable(relativePath)) {
      const seq = claimEventSeq(relativePath);
      scheduleFilesChanged({ path: relativePath, kind: 'removed' }, seq);
    }
  });

  for (const event of TREE_CHANGE_EVENTS) {
    watcher.on(event, broadcastTreeUpdate);
  }

  // A file a window has open is always watched, even when it sits deeper
  // than `depth` (e.g. the server started in the home folder, where only the
  // top level is watched): add it to chokidar when a window starts watching.
  const addedForWindows = new Set();
  wss.on?.('mdv:watches', () => {
    for (const watches of wss.clientWatches?.values() ?? []) {
      for (const rel of watches) {
        const abs = path.resolve(rootDir, rel);
        // Only files deeper than `depth`: re-adding a file chokidar already
        // watches through its folder made Linux (inotify) drop its events.
        if (addedForWindows.has(abs) || rel.split('/').length - 1 <= depth) continue;
        if (abs !== rootDir && !abs.startsWith(rootDir.endsWith(path.sep) ? rootDir : rootDir + path.sep)) continue;
        addedForWindows.add(abs);
        watcher.add(abs);
      }
    }
  });

  // One line per kind of error, not a stack per path: a folder with many
  // unwatchable entries must not flood the terminal.
  const reportedErrors = new Set();
  watcher.on('error', (err) => {
    const key = err?.code || err?.message || String(err);
    if (reportedErrors.has(key)) return;
    reportedErrors.add(key);
    console.error(`Watcher error (${key}): ${err?.path || err?.message || err} — later ones of this kind are not shown`);
  });

  return watcher;
}

export default setupWatcher;
