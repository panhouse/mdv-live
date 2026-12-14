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
 * Optional catalog `styles.json` in a preset folder (0.6.18): the words an
 * agent (or the owner) uses for a style, and what it is for.
 *   { "report": { "label": "提案書", "aliases": ["報告", "レポート"], "for": "提案書・レポート（A4）" } }
 * Missing or broken file → no labels (the first CSS comment line is used
 * as the description).
 */
export function loadCatalog(dir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(dir, 'styles.json'), 'utf-8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** First meaningful line of the CSS's leading comment (fallback description). */
function cssDescription(cssPath) {
  let text;
  try { text = fs.readFileSync(cssPath, 'utf-8').slice(0, 2000); } catch { return ''; }
  const m = /^\s*\/\*([\s\S]*?)\*\//.exec(text);
  if (!m) return '';
  const line = m[1].split('\n').map((l) => l.replace(/^[\s*=-]+|[\s=-]+$/g, '')).find((l) => l);
  return line || '';
}

function entry(dir, name, catalog) {
  const css = path.join(dir, `${name}.css`);
  const info = catalog[name] || {};
  return {
    name,
    label: typeof info.label === 'string' ? info.label : null,
    aliases: Array.isArray(info.aliases) ? info.aliases.filter((a) => typeof a === 'string') : [],
    for: typeof info.for === 'string' ? info.for : cssDescription(css),
    css,
    pdfOptions: pairedPdfOptions(dir, name),
    dir,
  };
}

/**
 * Find preset `name` — a CSS file name, or a catalog label / alias
 * (「提案書」→ report).
 * @returns {{name: string, label: string|null, aliases: string[], for: string, css: string, pdfOptions: string|null, dir: string}|null}
 */
export function findPreset(name, dirs = presetDirs()) {
  for (const dir of dirs) {
    if (isFile(path.join(dir, `${name}.css`))) return entry(dir, name, loadCatalog(dir));
  }
  const wanted = String(name).normalize('NFC');
  for (const dir of dirs) {
    const catalog = loadCatalog(dir);
    for (const [key, info] of Object.entries(catalog)) {
      const words = [info && info.label, ...((info && info.aliases) || [])].filter((w) => typeof w === 'string');
      if (words.some((w) => w.normalize('NFC') === wanted) && isFile(path.join(dir, `${key}.css`))) {
        return entry(dir, key, catalog);
      }
    }
  }
  return null;
}

/**
 * Every preset visible from `dirs` (first folder wins on a name clash).
 * @returns {ReturnType<typeof findPreset>[]}
 */
export function listPresets(dirs = presetDirs()) {
  const seen = new Map();
  for (const dir of dirs) {
    const catalog = loadCatalog(dir);
    for (const file of fs.readdirSync(dir).sort()) {
      if (!file.toLowerCase().endsWith('.css')) continue;
      const name = file.slice(0, -4);
      if (!seen.has(name)) seen.set(name, entry(dir, name, catalog));
    }
  }
  return [...seen.values()];
}

/**
 * The styles an agent can pick, for error / undecided JSON (0.6.19): the
 * built-in default first, then every preset — name, the word people use
 * (label) and what it is for. Same set `mdv styles --json` lists.
 * @returns {{name: string, label: string|null, for: string}[]}
 */
export function styleChoices(dirs = presetDirs()) {
  return [
    { name: 'default', label: '標準', for: 'built-in (A4, 20mm margins)' },
    ...listPresets(dirs).map((p) => ({ name: p.name, label: p.label, for: p.for })),
  ];
}
