/**
 * Which CSS a markdown file "wants" without any flag (0.6.18).
 *
 * ONE rule shared by the screen (GET /api/doc-style → preview CSS), the
 * screen's PDF button (POST /api/pdf/export {auto}) and `mdv pdf`, so what
 * you see is what the PDF gets. (0.6.28: `mdv show/pdf/style --style` only
 * remember (2.) — the screen's Style panel is gone since 0.6.27.) First hit wins:
 *
 *   1. front matter   `css: <preset name | label | path relative to the .md | default>`
 *                     a person wrote (read only). source 'front-matter'
 *                     `pdf-options: <path relative to the .md>` (optional)
 *                     (0.6.20: before the remembered one — see below)
 *   2. remembered     what `mdv show/pdf/style` chose for this file, kept in
 *                     the project's .mdv/state.json (src/styles/rememberStyle.js;
 *                     the .md itself is never written). source 'remembered'
 *   3. mdv.config.json `css` / `pdfOptions`, nearest one walking up from
 *                     the .md's folder, never above the project (below).
 *                     0.6.27: `pdfOptions` without `css` → built-in CSS with
 *                     those PDF options (source 'mdv.config.json', name
 *                     'default'); it used to reach the screen's PDF button
 *                     only through the Style panel.
 *   4. nothing named  → source 'default' if the project has no styles/
 *                     CSS at all; source 'undecided' + `candidates` if it
 *                     does. A styles/ CSS is NEVER applied implicitly: a
 *                     project's styles/ is tuned for specific documents
 *                     (contracts: `hr { break-after: page }` ...) and breaks
 *                     minutes / logic trees. `mdv pdf` refuses 'undecided'
 *                     (non-zero + candidates) instead of printing unstyled.
 *
 * Any CSS used must really live (realpath) inside the project or a preset
 * folder (0.6.19). The project = the folder directly under ~/projects that
 * holds the file, else the nearest git root, else just the file's folder.
 * Nothing outside it is ever picked (a stray ~/styles must not restyle
 * every document). Only a plain folder (neither) served from its parent
 * also searches up to the viewer's root (0.6.20); a real project never
 * does, so the screen and `mdv pdf` answer the same (0.6.31).
 *
 * 0.7.3: slides and documents. A style marked `"slides": true` in its
 * styles.json is for Marp decks; every other style (and any CSS named by a
 * path) is for documents. A style of the other kind is still the answer's
 * `name` (it stays remembered) but does not apply: `css`/`pdfOptions` are
 * null and `ignored` says why — 'not-slide-style' (a deck keeps its own
 * Marp theme) or 'slide-style' (a document keeps the built-in look). The
 * screen, its PDF button and `mdv pdf` all read this one answer.
 *
 * Paired PDF options follow src/styles/presetDirs.js pairedPdfOptions()
 * (pdf-options-<name>.json → shorter names → pdf-options.json) in the
 * folder the CSS lives in, unless the source names its own.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { readFrontMatter } from '../rendering/frontMatter.js';
import { isMarp } from '../rendering/marpDetect.js';
import { findPreset, isDefaultStyle, looksLikePresetName, pairedPdfOptions, presetDirs } from './presetDirs.js';
import { readRememberedStyle } from './rememberStyle.js';

export { readFrontMatter };

function isFile(p) {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}
function realpath(p) {
  try { return fs.realpathSync(p); } catch { return path.resolve(p); }
}
function insideAny(file, roots) {
  return roots.some((root) => {
    const rel = path.relative(root, file);
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  });
}
function isDir(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

/**
 * The project of `mdDir` and whether it is a real one (0.6.31): a folder
 * under ~/projects or a git root = `bounded`; otherwise just the folder.
 * 0.8.0: exported for `mdv style <folder>` (src/cli/style.js folderInProject).
 */
export function findProject(mdDir, home = os.homedir()) {
  const start = path.resolve(mdDir);
  const projects = path.join(path.resolve(home), 'projects');
  // 0.6.40: ~/projects may itself be a link (another volume) — a path
  // already resolved (mdv show resolves the file first) is under its target
  for (const base of new Set([projects, realpath(projects)])) {
    const rel = path.relative(base, start);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      return { root: path.join(base, rel.split(path.sep)[0]), bounded: true };
    }
  }
  for (let dir = start; dir !== path.dirname(dir) && dir !== path.resolve(home); dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) return { root: dir, bounded: true };
  }
  return { root: start, bounded: false };
}

/**
 * 0.6.40: throws OUTSIDE_PROJECT when the folder of `mdPath` (as given,
 * before links are resolved) really is in another project than the one its
 * path names — a folder link inside project A to project B
 * (A/link_B/doc.md), or a link from anywhere to a folder of a project
 * (B_link/sub/doc.md). mdv style / show / pdf refuse it: they would write
 * B's .mdv/state.json, serve all of B, or overwrite B's PDF (the server
 * refuses such a link too). A linked .md file in a project's own folder
 * keeps its 0.6.28 meaning (remembered in the project it is named in).
 */
export function checkSameProject(mdPath, { home = os.homedir() } = {}) {
  const dir = path.dirname(path.resolve(mdPath));
  const realDir = realpath(dir);
  const named = findProject(dir, home);
  const actual = findProject(realDir, home);
  if (actual.bounded && realpath(named.root) !== actual.root) {
    const err = new Error(`the file's folder is in another project, reached through a link (nothing was done): ${dir} → ${realDir}; use its own path`);
    err.code = 'OUTSIDE_PROJECT';
    throw err;
  }
}

/** The project folder that bounds the search (see the module docstring). */
export function projectRoot(mdDir, { home = os.homedir(), stopAt } = {}) {
  if (stopAt) return path.resolve(stopAt);
  return findProject(mdDir, home).root;
}

/**
 * The viewer's root, when it may widen the search (0.6.20) — only for a
 * plain folder (neither under ~/projects nor in git). 0.6.31: a real
 * project is never widened to its parent: served from a common parent
 * (~/projects), the screen took the parent's mdv.config.json and CSS —
 * another customer's style — while `mdv pdf` did not.
 */
function wideningRoot(mdDir, { home, serverRoot }) {
  if (!serverRoot) return null;
  return findProject(mdDir, home).bounded ? null : path.resolve(serverRoot);
}

/** Folders from `start` up to and including `top` (start itself if top is not above it). */
function ancestors(start, top) {
  const out = [];
  let dir = path.resolve(start);
  const stop = path.resolve(top);
  const rel = path.relative(stop, dir);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return [dir];
  for (;;) {
    out.push(dir);
    if (dir === stop || dir === path.dirname(dir)) break;
    dir = path.dirname(dir);
  }
  return out;
}

/** Folders searched for mdv.config.json / styles/ (step 3), nearest first. */
function configDirs(mdDir, { home, stopAt, serverRoot }) {
  const top = projectRoot(mdDir, { home, stopAt });
  const server = wideningRoot(mdDir, { home, serverRoot });
  const serverAbove = server && server !== top && !path.relative(server, top).startsWith('..') && !path.isAbsolute(path.relative(server, top));
  return ancestors(mdDir, serverAbove ? server : top);
}

/**
 * Every file whose change can change what resolveAutoStyle() answers for
 * `mdPath` (0.6.29, src/styleWatcher.js — the open screen follows a style
 * change at once). The .md itself is not listed (its own file_update
 * already re-reads the style).
 * @param {string} mdPath - absolute path of the markdown file
 * @param {ReturnType<typeof resolveAutoStyle>|null} picked - its current answer (the CSS it uses is watched too)
 * @param {{home?: string, stopAt?: string, serverRoot?: string, presetDirs?: string[]}} [opts]
 * @returns {{files: string[], presetDirs: string[]}} files = exact paths (may not exist yet);
 *   presetDirs = folders whose *.css / styles.json all count
 */
export function styleDependencies(mdPath, picked, opts = {}) {
  const home = opts.home || os.homedir();
  const mdDir = path.dirname(mdPath);
  const files = [path.join(projectRoot(mdDir, { home }), '.mdv', 'state.json')];
  for (const dir of configDirs(mdDir, { home, stopAt: opts.stopAt, serverRoot: opts.serverRoot })) {
    files.push(path.join(dir, 'mdv.config.json'));
  }
  if (picked && picked.css) files.push(path.resolve(picked.css));
  return { files: [...new Set(files)], presetDirs: opts.presetDirs || presetDirs({ home }) };
}

/**
 * @param {string} mdPath - absolute path of the markdown file
 * @param {string} content - its text
 * @param {{home?: string, stopAt?: string, serverRoot?: string, findPreset?: typeof findPreset, remembered?: {value: string, root: string}|null, config?: {file: string, value: object|null}}} [opts]
 *   serverRoot = the viewer's root, also allowed to hold the CSS;
 *   remembered = use this instead of .mdv/state.json (answer before writing)
 *   config = {file, value}: 0.6.37 — read `value` (null = no file) instead of
 *   that mdv.config.json (`mdv style <folder>` answers before writing)
 * @returns {{css: string|null, pdfOptions: string|null, slides?: boolean, ignored?: 'not-slide-style'|'slide-style', source: 'remembered'|'front-matter'|'mdv.config.json'|'default'|'undecided', candidates?: string[], error?: string, code?: 'STYLE_NOT_FOUND'|'STATE_INVALID'|'CONFIG_INVALID'|'CATALOG_INVALID'|'STYLES_UNREADABLE'}}
 */
export function resolveAutoStyle(mdPath, content, opts = {}) {
  const home = opts.home || os.homedir();
  const find = opts.findPreset || findPreset;
  const mdDir = path.dirname(mdPath);
  const project = projectRoot(mdDir, { home });
  const allowed = [project, ...[wideningRoot(mdDir, { home, serverRoot: opts.serverRoot }), opts.stopAt].filter(Boolean).map((p) => path.resolve(p)), ...(opts.presetDirs || presetDirs({ home }))];

  // A named style → {css, pdfOptions, name}; a path is taken relative to `base`.
  const fromValue = (value, base, source) => {
    if (isDefaultStyle(value)) return { css: null, pdfOptions: null, source, name: 'default' };
    // 0.6.31: a name / label / alias first (a label may hold "/"), then a
    // path; a broken styles.json is an answer (CATALOG_INVALID), never a
    // throw — the viewer calls this from its routes and its watcher.
    if (!value.toLowerCase().endsWith('.css')) {
      let preset;
      try { preset = find(value); } catch (e) {
        if (e.code !== 'CATALOG_INVALID') throw e;
        return { css: null, pdfOptions: null, source, code: 'CATALOG_INVALID', error: e.message };
      }
      if (preset) return guard({ css: preset.css, pdfOptions: preset.pdfOptions, source, name: preset.name || value, ...(preset.slides === true ? { slides: true } : {}) }, value);
      if (looksLikePresetName(value)) return { css: null, pdfOptions: null, source, code: 'STYLE_NOT_FOUND', error: `css preset not found: ${value}` };
    }
    const css = path.resolve(base, value);
    if (!isFile(css)) return { css: null, pdfOptions: null, source, code: 'STYLE_NOT_FOUND', error: `css file not found: ${value}` };
    return guard({ css, pdfOptions: pairedPdfOptions(path.dirname(css), path.basename(css, '.css')), source, name: path.basename(css, '.css') }, value);
  };
  // 0.6.19: only a CSS whose real path is inside the project or a preset
  // folder is ever used (a symlink / `../..` must not pull in other files).
  const guard = (picked, value) => {
    if (!picked.css) return picked;
    if (!picked.css.toLowerCase().endsWith('.css') || !insideAny(realpath(picked.css), allowed.map(realpath))) {
      return { css: null, pdfOptions: null, source: picked.source, code: 'STYLE_NOT_FOUND', error: `css outside the project: ${value}` };
    }
    // 0.6.40: and the paired pdf-options-<name>.json next to it (a link
    // there pulled in another customer's header/footer)
    if (picked.pdfOptions && !insideAny(realpath(picked.pdfOptions), allowed.map(realpath))) {
      return { css: null, pdfOptions: null, source: picked.source, code: 'STYLE_NOT_FOUND', error: `pdf-options outside the project: ${picked.pdfOptions}` };
    }
    return picked;
  };
  // 0.6.34: a PDF options file named by a front matter / mdv.config.json
  // follows the same rule as the CSS (another customer's header/footer
  // must not be pulled in through `../B/pdf-options.json`).
  const withPdf = (picked, value, base) => {
    if (!value || picked.error) return picked;
    const file = path.resolve(base, value);
    if (!insideAny(realpath(file), allowed.map(realpath))) {
      return { css: null, pdfOptions: null, source: picked.source, code: 'STYLE_NOT_FOUND', error: `pdf-options outside the project: ${value}` };
    }
    return { ...picked, pdfOptions: file };
  };
  // 0.7.3: a style applies only to its own kind of file (module docstring)
  const deck = isMarp(content);
  const fit = (picked) => {
    if (picked.error || !picked.css) return picked;
    if (deck && picked.slides) return { ...picked, pdfOptions: null };
    if (!deck && !picked.slides) return picked;
    return { ...picked, css: null, pdfOptions: null, ignored: deck ? 'not-slide-style' : 'slide-style' };
  };

  // 1. a `css:` written in the file's own front matter (read, never
  // written). 0.6.20: before the remembered one — the memory is keyed by
  // path, and a new document made at the same path (another customer's)
  // must not wear the old one's style when it names its own.
  const fm = readFrontMatter(content);
  if (fm.css) {
    return fit(withPdf(fromValue(fm.css, mdDir, 'front-matter'), fm['pdf-options'] || fm.pdfOptions, mdDir));
  }

  // 2. what `mdv show/pdf --style` remembered (.mdv/state.json).
  // 0.6.34: opts.remembered ({value, root} | null) answers "what if it
  // were this" — `mdv style` asks before writing, so a failure writes nothing.
  const remembered = Object.hasOwn(opts, 'remembered') ? opts.remembered : readRememberedStyle(mdPath, { home });
  if (remembered && remembered.error) return { css: null, pdfOptions: null, source: 'remembered', code: 'STATE_INVALID', error: remembered.error };
  if (remembered) return fit(fromValue(remembered.value, remembered.root, 'remembered'));

  // 3. mdv.config.json, from the file's folder up to the project — or up to
  // the viewer's root when that is higher (0.6.20: a plain folder, neither
  // under ~/projects nor in git, served from its parent kept the parent's
  // mdv.config.json as before 0.6.19).
  const dirs = configDirs(mdDir, { home, stopAt: opts.stopAt, serverRoot: opts.serverRoot });

  let configPdfOptions = null;
  for (const dir of dirs) {
    const configPath = path.join(dir, 'mdv.config.json');
    let parsed;
    if (opts.config && path.resolve(opts.config.file) === configPath) {
      if (!opts.config.value) continue;
      parsed = opts.config.value;
    } else {
      if (!isFile(configPath)) continue;
      try {
        parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      } catch {
        return { css: null, pdfOptions: null, source: 'mdv.config.json', code: 'CONFIG_INVALID', error: `not valid JSON: ${configPath}` };
      }
    }
    if (parsed && typeof parsed.css === 'string') {
      return fit(withPdf(fromValue(parsed.css, dir, 'mdv.config.json'), typeof parsed.pdfOptions === 'string' ? parsed.pdfOptions : null, dir));
    }
    if (parsed && typeof parsed.pdfOptions === 'string') {
      const own = withPdf({ css: null, pdfOptions: null, source: 'mdv.config.json', name: 'default' }, parsed.pdfOptions, dir);
      if (own.error) return own;
      configPdfOptions = own.pdfOptions;
    }
    break; // a config without css: stop here, don't keep climbing past it
  }

  // 0.6.34: a Marp deck wears its own theme — never undecided (mdv pdf
  // refused a deck in a project with styles/ for a style it never uses)
  const candidates = [];
  for (const dir of deck ? [] : dirs) {
    const stylesDir = path.join(dir, 'styles');
    if (!isDir(stylesDir)) continue;
    // 0.6.34: an unreadable styles/ is an answer, never a throw (the
    // viewer's route and its style watcher call this)
    let names;
    try { names = fs.readdirSync(stylesDir); } catch (e) {
      return { css: null, pdfOptions: null, source: 'undecided', code: 'STYLES_UNREADABLE', error: `cannot read ${stylesDir} (${e.code || e.message}); fix its permissions or choose a style for this file` };
    }
    for (const f of names.sort()) {
      if (f.toLowerCase().endsWith('.css')) candidates.push(path.join(stylesDir, f));
    }
  }
  if (candidates.length) return { css: null, pdfOptions: null, source: 'undecided', candidates };
  if (configPdfOptions) return { css: null, pdfOptions: configPdfOptions, source: 'mdv.config.json', name: 'default' };
  return { css: null, pdfOptions: null, source: 'default' };
}

/**
 * 0.7.3: the slide style a Marp deck wears on screen and from the screen's
 * PDF button — the CSS text, or null (not a deck, no slide style, or the
 * style cannot be read: the deck then shows in its own theme, as before).
 * `mdv pdf` reports failures instead (src/cli/convert.js pdfStyleFor).
 * @param {string} mdPath
 * @param {string} content
 * @param {Parameters<typeof resolveAutoStyle>[2]} [opts]
 * @returns {string|null}
 */
export function slideCssFor(mdPath, content, opts = {}) {
  if (!isMarp(content)) return null;
  let picked;
  try { picked = resolveAutoStyle(mdPath, content, opts); } catch { return null; }
  if (picked.error || !picked.css || !picked.slides) return null;
  try { return fs.readFileSync(picked.css, 'utf-8'); } catch { return null; }
}
