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
import { findPreset, looksLikePresetName, pairedPdfOptions } from './presetDirs.js';

const toPosix = (p) => p.split(path.sep).join('/');

/** `.mdv/state.json` of the project that holds `mdPath`, and the file's key in it. */
export function memoryLocation(mdPath, opts = {}) {
  const root = projectRoot(path.dirname(mdPath), opts);
  return { root, file: path.join(root, '.mdv', 'state.json'), key: toPosix(path.relative(root, mdPath)).normalize('NFC') };
}

function readState(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * The remembered style of `mdPath`: { value, root } or null.
 * value = preset name | 'default' | css path relative to `root`.
 */
export function readRememberedStyle(mdPath, opts = {}) {
  const { root, file, key } = memoryLocation(mdPath, opts);
  const styles = readState(file).styles;
  const value = styles && typeof styles[key] === 'string' ? styles[key] : null;
  return value ? { value, root } : null;
}

/**
 * Resolve an explicit --style value for `mdPath`.
 * @returns {{ok: true, name: string, css: string|null, pdfOptions: string|null, preset: boolean}
 *          | {ok: false, error: string}}
 *   css = absolute CSS (null = built-in default)
 */
export function resolveStyleOption(mdPath, style, { find = findPreset } = {}) {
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
