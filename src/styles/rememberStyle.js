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
import { checkSameProject, projectRoot, resolveAutoStyle } from './autoStyle.js';
import { findPreset, isDefaultStyle, looksLikePresetName, pairedPdfOptions, presetDirs } from './presetDirs.js';

const toPosix = (p) => p.split(path.sep).join('/');
const realpathOr = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

/** `.mdv/state.json` of the project that holds `mdPath`, and the file's key in it. */
export function memoryLocation(mdPath, opts = {}) {
  const root = projectRoot(path.dirname(mdPath), opts);
  return { root, file: path.join(root, '.mdv', 'state.json'), key: toPosix(path.relative(root, mdPath)).normalize('NFC') };
}

/** Thrown when .mdv/state.json exists but is not a JSON object, cannot be read, or is reached through a link (code STATE_INVALID). */
export class StateFileError extends Error {
  constructor(file, why = 'not valid JSON') {
    super(`${why} (fix or remove it; nothing was written): ${file}`);
    this.code = 'STATE_INVALID';
  }
}

const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };

/**
 * 0.6.34: a project folder that is itself a link (~/projects/A_link → B)
 * is another project — never written through. (Read is fine: it shows
 * what that project remembers.) Code OUTSIDE_PROJECT, like `mdv style <folder>`.
 */
function refuseLinkedProject(root, mdPath, opts) {
  // 0.6.40: nor a file whose path only passes through a link into another
  // project (A/link_B/doc.md, B_link/sub/doc.md)
  checkSameProject(mdPath, opts);
  if (!isLink(root)) return;
  const err = new Error(`the project folder is a symbolic link to another folder (nothing was written): ${root}`);
  err.code = 'OUTSIDE_PROJECT';
  throw err;
}

/**
 * 0.6.37: throws OUTSIDE_PROJECT when remembering a style for `mdPath` (the
 * path as the caller was given it, before links are resolved) would write
 * through a linked project folder — the same check rememberStyle makes.
 * `mdv show --style` resolves the file's real path before it writes, so it
 * asks this first with the path it was given.
 */
export function checkRememberWritable(mdPath, opts = {}) {
  refuseLinkedProject(memoryLocation(mdPath, opts).root, mdPath, opts);
}

/** The state file's object; {} if there is none. 0.6.20: a broken one throws — never read as empty and overwritten. */
function readState(file) {
  // 0.6.28: a .mdv (or state.json) that is a link may be another project's
  // — never read or written through it. An unreadable file is not "empty".
  if (isLink(path.dirname(file)) || isLink(file)) throw new StateFileError(file, 'a symbolic link');
  let text;
  try {
    text = fs.readFileSync(file, 'utf-8');
  } catch (err) {
    if (err.code === 'ENOENT') return {};
    throw new StateFileError(file, 'cannot read');
  }
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new StateFileError(file); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new StateFileError(file);
  // 0.6.31: "styles" of another shape (a string, an array) was dropped on
  // the next write, or written into and silently not saved.
  const { styles } = parsed;
  if (styles !== undefined && (!styles || typeof styles !== 'object' || Array.isArray(styles))) {
    throw new StateFileError(file, '"styles" is not an object');
  }
  return parsed;
}

/**
 * Check `.mdv/state.json` of the project that holds `mdPath` can be read
 * (0.6.31): throws StateFileError (STATE_INVALID) like the writes do. For
 * a caller that must stop BEFORE writing anything else.
 */
export function checkStateFile(mdPath, opts = {}) {
  readState(memoryLocation(mdPath, opts).file);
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
 * 0.6.31: `default` or its label 標準; then a preset name / label / alias
 * (a label may hold "/") BEFORE the value is taken as a CSS path.
 * @returns {{ok: true, name: string, css: string|null, pdfOptions: string|null, preset: boolean}
 *          | {ok: false, error: string, code?: 'CATALOG_INVALID'}}
 *   css = absolute CSS (null = built-in default)
 */
export function resolveStyleOption(mdPath, style, { find = findPreset, home, dirs } = {}) {
  if (isDefaultStyle(style)) return { ok: true, name: 'default', css: null, pdfOptions: null, preset: true };
  if (!String(style).toLowerCase().endsWith('.css')) {
    let preset;
    try { preset = find(style); } catch (e) {
      if (e.code === 'CATALOG_INVALID') return { ok: false, code: e.code, error: e.message };
      throw e;
    }
    if (preset) return { ok: true, name: preset.name, css: preset.css, pdfOptions: preset.pdfOptions, preset: true, ...(preset.slides === true ? { slides: true } : {}) };
    if (looksLikePresetName(style)) return { ok: false, error: `style not found: ${style} (see: mdv styles)` };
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
  const allowed = [projectRoot(path.dirname(mdPath), home ? { home } : {}), ...(dirs ?? presetDirs({ home }))].map(realpathOr);
  const real = realpathOr(css);
  if (!css.toLowerCase().endsWith('.css') || !allowed.some((root) => { const rel = path.relative(root, real); return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel); })) {
    return { ok: false, error: `css outside the project: ${style}` };
  }
  return { ok: true, name: path.basename(css, '.css'), css, pdfOptions: pairedPdfOptions(path.dirname(css), path.basename(css, '.css')), preset: false };
}

/** The value `chosen` (from resolveStyleOption) is remembered as, relative to `root`. */
function memoryValue(chosen, root) {
  return chosen.preset ? chosen.name : toPosix(path.relative(root, chosen.css));
}

/** Remember `chosen` (from resolveStyleOption) for `mdPath`. The .md is never touched. */
export async function rememberStyle(mdPath, chosen, opts = {}) {
  const { root, file, key } = memoryLocation(mdPath, opts);
  refuseLinkedProject(root, mdPath, opts);
  const value = memoryValue(chosen, root);
  await withLock(file, async () => {
    const state = readState(file);
    const styles = state.styles || {};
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
  const { root, file, key } = memoryLocation(mdPath, opts);
  refuseLinkedProject(root, mdPath, opts);
  return withLock(file, async () => {
    const state = readState(file);
    const styles = state.styles || null;
    if (!styles || !Object.hasOwn(styles, key)) return false;
    delete styles[key];
    await atomicWrite(file, JSON.stringify({ ...state, styles }, null, 2) + '\n');
    return true;
  });
}

/**
 * Remember `chosen` for `mdPath`, then answer what really applies — by the
 * ONE rule the screen and `mdv pdf` use (src/styles/autoStyle.js: front
 * matter css: > remembered > mdv.config.json > default). 0.6.28: `mdv show
 * --style`, `mdv pdf --style` and `mdv style` all go through here, so none
 * of them prints or reports the chosen style while a front matter css:
 * still wins on screen (effective:false, source 'front-matter').
 * @param {string} mdPath
 * @param {string} content - the file's text
 * @param {{ok: true, name: string, css: string|null, preset: boolean}} chosen - from resolveStyleOption
 * @param {object} [opts] - resolveAutoStyle options (home, findPreset, serverRoot ...)
 * @param {(picked: ReturnType<typeof resolveAutoStyle>) => void} [beforeWrite] - 0.6.37: runs
 *   on a non-failing answer before anything is written; a throw writes nothing
 * @returns {Promise<{picked: ReturnType<typeof resolveAutoStyle>, effective: boolean}>} nothing is written when picked.error
 */
export async function rememberAndResolve(mdPath, content, chosen, opts = {}, beforeWrite = null) {
  // 0.6.34: answer first ("what if it were remembered"), write only when
  // that answer is not a failure — a failed call used to change state.json.
  const homeOpt = opts.home ? { home: opts.home } : {};
  const { root } = memoryLocation(mdPath, homeOpt);
  const picked = resolveAutoStyle(mdPath, content, { ...opts, remembered: { value: memoryValue(chosen, root), root } });
  if (!picked.error) {
    if (beforeWrite) beforeWrite(picked);
    await rememberStyle(mdPath, chosen, homeOpt);
  }
  // 0.7.3: a style of the other kind (a document style on a Marp deck, a
  // slide style on a document) is remembered but does not apply (ignored)
  return { picked, effective: !picked.error && picked.source === 'remembered' && !picked.ignored };
}
