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
export function presetDirs(opts = {}) {
  return presetDirCandidates(opts).filter(isDir);
}

/** The same folders whether they exist or not (0.6.33: the style watcher also waits for one to be made). */
export function presetDirCandidates({ env = process.env, home = os.homedir() } = {}) {
  const dirs = [];
  if (env.MDV_STYLES_DIR) dirs.push(path.resolve(env.MDV_STYLES_DIR));
  dirs.push(path.join(home, '.mdv', 'styles'));
  return dirs.filter((dir, i) => dirs.indexOf(dir) === i);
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

/** The label `mdv styles` lists for the built-in default (0.6.31: also accepted wherever `default` is). */
export const DEFAULT_LABEL = '標準';

/** True for the built-in default: its name or its label. */
export function isDefaultStyle(value) {
  return value === 'default' || (typeof value === 'string' && value.normalize('NFC') === DEFAULT_LABEL);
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

/** A styles.json that is not the documented shape (code CATALOG_INVALID, 0.6.31). */
export class CatalogError extends Error {
  constructor(file, why) {
    super(`${why} (fix or remove it): ${file}`);
    this.code = 'CATALOG_INVALID';
  }
}

/**
 * The catalog `styles.json` of a preset folder, checked (0.6.31): {} when
 * there is none; anything else that is not the documented shape throws
 * CatalogError — `aliases: {}` used to crash the viewer (TypeError).
 */
export function readCatalog(dir) {
  const file = path.join(dir, 'styles.json');
  let text;
  try {
    text = fs.readFileSync(file, 'utf-8');
  } catch (err) {
    if (err.code === 'ENOENT') return {};
    throw new CatalogError(file, 'cannot read');
  }
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new CatalogError(file, 'not valid JSON'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new CatalogError(file, 'not a JSON object');
  for (const [name, info] of Object.entries(parsed)) {
    const bad = !info || typeof info !== 'object' || Array.isArray(info)
      || (info.label !== undefined && typeof info.label !== 'string')
      || (info.for !== undefined && typeof info.for !== 'string')
      || (info.aliases !== undefined && !(Array.isArray(info.aliases) && info.aliases.every((a) => typeof a === 'string')))
      || (info.slides !== undefined && typeof info.slides !== 'boolean');
    if (bad) throw new CatalogError(file, `"${name}" is not {label?: string, aliases?: string[], for?: string, slides?: boolean}`);
  }
  return parsed;
}

/**
 * Optional catalog `styles.json` in a preset folder (0.6.18): the words an
 * agent (or the owner) uses for a style, and what it is for.
 *   { "report": { "label": "提案書", "aliases": ["報告", "レポート"], "for": "提案書・レポート（A4）" } }
 * 0.7.3: `"slides": true` marks a style for Marp decks (see entry()).
 * For listing (`mdv styles`, the styles to choose from): a missing or
 * broken file → no labels (the first CSS comment line is used as the
 * description). Looking a label up goes through readCatalog (checked).
 */
export function loadCatalog(dir) {
  try {
    return readCatalog(dir);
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
    // 0.7.3: a style for Marp decks (`"slides": true` in styles.json). Only
    // a deck wears it, and a deck wears no other (src/styles/autoStyle.js).
    slides: info.slides === true,
    css,
    pdfOptions: pairedPdfOptions(dir, name),
    dir,
  };
}

/**
 * Find preset `name` — a CSS file name, or a catalog label / alias
 * (「提案書」→ report). 0.6.31: a label may hold "/" (「提案/報告」) — only
 * the file-name lookup needs a plain name. A catalog that has to be read
 * for a label and is broken throws CatalogError (CATALOG_INVALID).
 * @returns {{name: string, label: string|null, aliases: string[], for: string, slides: boolean, css: string, pdfOptions: string|null, dir: string}|null}
 */
export function findPreset(name, dirs = presetDirs()) {
  if (looksLikePresetName(name)) {
    for (const dir of dirs) {
      if (isFile(path.join(dir, `${name}.css`))) return entry(dir, name, loadCatalog(dir));
    }
  }
  const wanted = String(name).normalize('NFC');
  for (const dir of dirs) {
    const catalog = readCatalog(dir);
    for (const [key, info] of Object.entries(catalog)) {
      const words = [info.label, ...(info.aliases || [])].filter((w) => typeof w === 'string');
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
 * @returns {{name: string, label: string|null, for: string, slides: boolean}[]}
 */
export function styleChoices(dirs = presetDirs()) {
  return [
    { name: 'default', label: DEFAULT_LABEL, for: 'built-in (A4, 20mm margins)', slides: false },
    ...listPresets(dirs).map((p) => ({ name: p.name, label: p.label, for: p.for, slides: p.slides })),
  ];
}
