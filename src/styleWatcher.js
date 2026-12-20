/**
 * The open screen follows a style change at once (0.6.29).
 *
 * What a .md wears on screen (GET /api/doc-style, src/styles/autoStyle.js)
 * depends on files the main watcher (src/watcher.js) never sees or never
 * reports to that file's windows: the project's .mdv/state.json (a dotfile
 * folder — hidden by src/utils/ignorePatterns.js on purpose), mdv.config.json
 * (watched, but only its own watchers hear of it), the CSS in use (a project
 * styles/ file) and the preset folders ($MDV_STYLES_DIR, ~/.mdv/styles —
 * outside the served folder). So `mdv style <md> 提案書` or an edit of the
 * preset CSS left every open window on the old CSS until it next redrew.
 *
 * This watches exactly those files for the .md files some window has open
 * (the per-client "watch" registry in src/websocket.js), coalesces changes
 * (STYLE_WATCH_DEBOUNCE_MS), re-asks docStyleFor() for each open .md and
 * sends `{type:'doc_style', path}` only to the windows of a file whose
 * answer really changed — the windows re-fetch their style; the document
 * is not re-rendered. The ignore list is not touched: this is a separate,
 * narrow watcher that lets through nothing but the listed files.
 */

import chokidar from 'chokidar';
import fs from 'node:fs';
import path from 'node:path';

import { STYLE_WATCH_DEBOUNCE_MS } from './config/constants.js';
import { docStyleFor } from './api/docStyle.js';
import { styleDependencies } from './styles/autoStyle.js';
import { presetDirCandidates } from './styles/presetDirs.js';
import { getFileType } from './utils/fileTypes.js';
import { resolveWithinRoot, samePathKey } from './utils/path.js';

const exists = (p) => { try { fs.statSync(p); return true; } catch { return false; } };
const isPresetFile = (p, pth = path) => /\.css$/i.test(p) || pth.basename(p) === 'styles.json';

/**
 * chokidar's `ignored` for this watcher: everything is ignored but the kept
 * folders, the kept paths and the CSS / styles.json directly in a preset
 * folder. chokidar 4 hands it forward slashes on Windows too, so both
 * sides are compared by samePathKey. `pth` is `path` (`path.win32` /
 * `path.posix` in tests).
 * @param {{dirs: Iterable<string>, paths: Iterable<string>, presets: Iterable<string>}} keep
 * @param {typeof path} [pth]
 * @returns {(p: string) => boolean}
 */
export function styleWatchIgnored(keep, pth = path) {
  const key = (p) => samePathKey(p, pth);
  const dirs = new Set([...keep.dirs].map(key));
  const paths = new Set([...keep.paths].map(key));
  const presets = new Set([...keep.presets].map(key));
  return (p) => {
    const k = key(p);
    return !(dirs.has(k) || paths.has(k) || (presets.has(pth.dirname(k)) && isPresetFile(k, pth)));
  };
}

/**
 * @param {string} rootDir - the served folder
 * @param {import('ws').WebSocketServer} wss - from setupWebSocket (clientWatches, broadcastFileUpdate)
 * @param {{home?: string}} [options]
 * @returns {{close: () => Promise<void>, check: () => Promise<void>}}
 */
export function setupStyleWatcher(rootDir, wss, options = {}) {
  const depOpts = options.home ? { home: options.home } : {};
  const answers = new Map(); // open .md (rootDir-relative) -> JSON of its doc-style answer
  // 0.6.33: open .md -> the CSS it last wore. Kept while that CSS is gone
  // (deleted, not yet put back), so putting it back is seen too.
  const lastCss = new Map();
  let fsw = null;
  let fswKey = '';
  let keep = { dirs: new Set(), paths: new Set(), presets: new Set() };
  let timer = null;
  let running = null;
  let again = false;
  let closed = false;

  const openFiles = () => {
    const out = new Set();
    for (const watches of wss.clientWatches.values()) {
      for (const p of watches) if (getFileType(p).type === 'markdown') out.add(p);
    }
    return out;
  };

  /** Re-point the narrow chokidar watcher at `files` + `presetDirs` (only when they changed). */
  function rewatch(files, presetDirs) {
    const dirs = new Set();
    const paths = new Set();
    // A file or folder that does not exist yet (.mdv/state.json before the
    // first `mdv style`, 0.6.33: ~/.mdv/styles made after the server
    // started) is caught by watching its nearest existing folder and
    // letting through only the path down to it.
    const reach = (target) => {
      let dir = target;
      while (!exists(dir) && dir !== path.dirname(dir)) { paths.add(dir); dir = path.dirname(dir); }
      dirs.add(dir);
    };
    presetDirs.forEach(reach);
    for (const file of files) {
      paths.add(file);
      reach(path.dirname(file));
    }
    const key = JSON.stringify([[...dirs].sort(), [...paths].sort()]);
    if (key === fswKey) return;
    fswKey = key;
    keep = { dirs, paths, presets: new Set(presetDirs) };
    const old = fsw;
    fsw = null;
    if (old) old.close().catch(() => {});
    if (dirs.size === 0) return;
    const next = chokidar.watch([...dirs], {
      ignoreInitial: true,
      persistent: true,
      depth: 3,
      ignored: styleWatchIgnored(keep),
    });
    next.on('all', schedule);
    // anything written while the old watcher was being replaced
    next.on('ready', schedule);
    next.on('error', (err) => console.error('Style watcher error:', err));
    fsw = next;
  }

  async function runCheck() {
    const open = openFiles();
    for (const rel of [...answers.keys()]) if (!open.has(rel)) answers.delete(rel);
    for (const rel of [...lastCss.keys()]) if (!open.has(rel)) lastCss.delete(rel);
    const files = new Set();
    const presetDirs = open.size ? presetDirCandidates(depOpts) : [];
    for (const rel of open) {
      const { valid, fullPath } = await resolveWithinRoot(rel, rootDir);
      if (!valid || closed) continue;
      const { picked, answer } = await docStyleFor(fullPath, rootDir);
      const fingerprint = JSON.stringify(answer);
      const before = answers.get(rel);
      answers.set(rel, fingerprint);
      if (before !== undefined && before !== fingerprint) {
        wss.broadcastFileUpdate(rel, { type: 'doc_style', path: rel });
      }
      const deps = styleDependencies(fullPath, picked, { ...depOpts, serverRoot: rootDir });
      deps.files.forEach((f) => files.add(f));
      // 0.6.33: the .md itself — its front matter `css:` picks the CSS, and
      // a switch to another CSS must move the watch to that one.
      files.add(fullPath);
      if (picked && picked.css) lastCss.set(rel, path.resolve(picked.css));
      else if (lastCss.has(rel)) files.add(lastCss.get(rel));
    }
    if (!closed) rewatch(files, presetDirs);
  }

  /** Run one check now, or once more after the running one. */
  function check() {
    if (closed) return Promise.resolve();
    if (running) { again = true; return running; }
    running = runCheck()
      .catch((err) => console.error('Style watcher check failed:', err))
      .finally(() => {
        running = null;
        if (again) { again = false; check(); }
      });
    return running;
  }

  function schedule() {
    if (closed || timer) return;
    timer = setTimeout(() => { timer = null; check(); }, STYLE_WATCH_DEBOUNCE_MS);
  }

  // A window opened / switched / closed a file: learn that file's current
  // style (the baseline a later change is compared with) and its files.
  wss.on('mdv:watches', schedule);

  return {
    check,
    async close() {
      closed = true;
      clearTimeout(timer);
      wss.off('mdv:watches', schedule);
      if (fsw) await fsw.close();
    },
  };
}

export default setupStyleWatcher;
