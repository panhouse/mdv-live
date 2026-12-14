/**
 * Remember the style an agent picked for a file (0.6.18; 0.6.19 store moved).
 *
 * `mdv show --style X` / `mdv pdf --style X` remember X for that file, so
 * the screen (GET /api/doc-style) and the next `mdv pdf` without --style use
 * the same CSS — no person ever types a style in.
 *
 * 0.6.19: remembered in the project's `.mdv/state.json`
 *   { "styles": { "<file path relative to the project>": "<preset | default | css path relative to the project>" } }
 * — NOT in the .md. Writing into the .md made an agent's next Edit fail
 * (the file changed after its Read) and dirtied git diffs. A `css:` line a
 * person wrote in the front matter is still read (src/styles/autoStyle.js),
 * never written.
 */

import fs from 'node:fs';
import path from 'node:path';

import { atomicWrite } from '../utils/atomicWrite.js';
import { withLock } from '../concurrency/pathLock.js';
import { projectRoot } from './autoStyle.js';
import { findPreset, looksLikePresetName, pairedPdfOptions, presetDirs } from './presetDirs.js';

const toPosix = (p) => p.split(path.sep).join('/');
const realpathOr = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

/** `.mdv/state.json` of the project that holds `mdPath`, and the file's key in it. */
export function memoryLocation(mdPath, opts = {}) {
  const root = projectRoot(path.dirname(mdPath), opts);
  return { root, file: path.join(root, '.mdv', 'state.json'), key: toPosix(path.relative(root, mdPath)).normalize('NFC') };
}

/** Thrown when .mdv/state.json exists but is not a JSON object (code STATE_INVALID). */
export class StateFileError extends Error {
  constructor(file) {
    super(`not valid JSON (fix or remove it; nothing was written): ${file}`);
    this.code = 'STATE_INVALID';
  }
}

/** The state file's object; {} if there is none. 0.6.20: a broken one throws — never read as empty and overwritten. */
function readState(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf-8');
  } catch {
    return {};
  }
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new StateFileError(file); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new StateFileError(file);
  return parsed;
}

/**
 * The remembered style of `mdPath`: { value, root } or null.
 * value = preset name | 'default' | css path relative to `root`.
 */
export function readRememberedStyle(mdPath, opts = {}) {
  const { root, file, key } = memoryLocation(mdPath, opts);
  let state;
  try { state = readState(file); } catch (e) { return { error: e.message, root }; }
  const styles = state.styles;
  const value = styles && typeof styles[key] === 'string' ? styles[key] : null;
  return value ? { value, root } : null;
}

/**
 * Resolve an explicit --style value for `mdPath`.
 * @returns {{ok: true, name: string, css: string|null, pdfOptions: string|null, preset: boolean}
 *          | {ok: false, error: string}}
 *   css = absolute CSS (null = built-in default)
 */
export function resolveStyleOption(mdPath, style, { find = findPreset, home } = {}) {
  if (style === 'default') return { ok: true, name: 'default', css: null, pdfOptions: null, preset: true };
  if (looksLikePresetName(style)) {
    const preset = find(style);
    if (!preset) return { ok: false, error: `style not found: ${style} (see: mdv styles)` };
    return { ok: true, name: preset.name, css: preset.css, pdfOptions: preset.pdfOptions, preset: true };
  }
  const css = path.resolve(style);
  try {
    if (!fs.statSync(css).isFile()) throw new Error();
  } catch {
    return { ok: false, error: `css file not found: ${style}` };
  }
  // 0.6.20: the same real-path check as the automatic choice (autoStyle.js)
  // — a CSS outside the project or the style folders is refused, and so
  // never remembered.
  const allowed = [projectRoot(path.dirname(mdPath), home ? { home } : {}), ...presetDirs(home ? { home } : {})].map(realpathOr);
  const real = realpathOr(css);
  if (!css.toLowerCase().endsWith('.css') || !allowed.some((root) => { const rel = path.relative(root, real); return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel); })) {
    return { ok: false, error: `css outside the project: ${style}` };
  }
  return { ok: true, name: path.basename(css, '.css'), css, pdfOptions: pairedPdfOptions(path.dirname(css), path.basename(css, '.css')), preset: false };
}

/** Remember `chosen` (from resolveStyleOption) for `mdPath`. The .md is never touched. */
export async function rememberStyle(mdPath, chosen, opts = {}) {
  const { root, file, key } = memoryLocation(mdPath, opts);
  const value = chosen.preset ? chosen.name : toPosix(path.relative(root, chosen.css));
  await withLock(file, async () => {
    const state = readState(file);
    const styles = state.styles && typeof state.styles === 'object' ? state.styles : {};
    if (styles[key] === value) return;
    styles[key] = value;
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await atomicWrite(file, JSON.stringify({ ...state, styles }, null, 2) + '\n');
  });
}

/**
 * Forget the remembered style of `mdPath` (`mdv style <file> --unset`, 0.6.28).
 * @returns {Promise<boolean>} true if there was one. No state file → nothing is created.
 */
export async function forgetStyle(mdPath, opts = {}) {
  const { file, key } = memoryLocation(mdPath, opts);
  return withLock(file, async () => {
    const state = readState(file);
    const styles = state.styles && typeof state.styles === 'object' ? state.styles : null;
    if (!styles || !Object.hasOwn(styles, key)) return false;
    delete styles[key];
    await atomicWrite(file, JSON.stringify({ ...state, styles }, null, 2) + '\n');
    return true;
  });
}
