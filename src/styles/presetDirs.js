/**
 * Named CSS presets from style folders (0.6.18, agent-friendly convert).
 *
 * Before this, `--style` only knew the built-in `default`; every other
 * style had to be passed as a CSS path, and the matching Puppeteer
 * options as a separate `--pdf-options` path. Agents kept copying the
 * same two absolute paths into each project (and getting the pairing
 * wrong — onepager CSS with the A4 margin-0 options, etc.).
 *
 * Now `--style <name>` also looks for `<name>.css` in, in order:
 *   1. $MDV_STYLES_DIR            (explicit override)
 *   2. ~/.mdv/styles              (user-level preset folder)
 * A value containing a path separator or ending in `.css` is always a
 * path, never a name — so project-local customised styles are referenced
 * by path and can't silently shadow a preset of the same name.
 *
 * Paired PDF options (used only when --pdf-options is not given):
 *   pdf-options-<name>.json, then the same with the last `-part` dropped
 *   (onepager-fill → pdf-options-onepager.json), then pdf-options.json,
 *   all in the folder the CSS was found in. None → built-in defaults.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Folders searched for named presets, in priority order (existing only). */
export function presetDirs({ env = process.env, home = os.homedir() } = {}) {
  const dirs = [];
  if (env.MDV_STYLES_DIR) dirs.push(path.resolve(env.MDV_STYLES_DIR));
  dirs.push(path.join(home, '.mdv', 'styles'));
  return dirs.filter((dir, i) => dirs.indexOf(dir) === i && isDir(dir));
}

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/** True when a --style value should be treated as a preset name, not a path. */
export function looksLikePresetName(value) {
  return typeof value === 'string'
    && value.length > 0
    && !value.includes('/')
    && !value.includes(path.sep)
    && !value.toLowerCase().endsWith('.css');
}

/** Paired pdf-options JSON for preset `name` in `dir`, or null. */
export function pairedPdfOptions(dir, name) {
  const parts = name.split('-');
  for (let n = parts.length; n >= 1; n--) {
    const candidate = path.join(dir, `pdf-options-${parts.slice(0, n).join('-')}.json`);
    if (isFile(candidate)) return candidate;
  }
  const generic = path.join(dir, 'pdf-options.json');
  return isFile(generic) ? generic : null;
}

/**
 * Find preset `name`.
 * @returns {{name: string, css: string, pdfOptions: string|null, dir: string}|null}
 */
export function findPreset(name, dirs = presetDirs()) {
  for (const dir of dirs) {
    const css = path.join(dir, `${name}.css`);
    if (isFile(css)) return { name, css, pdfOptions: pairedPdfOptions(dir, name), dir };
  }
  return null;
}

/**
 * Every preset visible from `dirs` (first folder wins on a name clash).
 * @returns {{name: string, css: string, pdfOptions: string|null, dir: string}[]}
 */
export function listPresets(dirs = presetDirs()) {
  const seen = new Map();
  for (const dir of dirs) {
    for (const file of fs.readdirSync(dir).sort()) {
      if (!file.toLowerCase().endsWith('.css')) continue;
      const name = file.slice(0, -4);
      if (!seen.has(name)) seen.set(name, { name, css: path.join(dir, file), pdfOptions: pairedPdfOptions(dir, name), dir });
    }
  }
  return [...seen.values()];
}
