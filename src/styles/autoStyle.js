/**
 * Which CSS a markdown file "wants" without any flag (0.6.18).
 *
 * ONE rule shared by the screen (GET /api/doc-style → preview CSS), the
 * screen's PDF button (POST /api/pdf/export {auto}) and `mdv pdf`, so what
 * you see is what the PDF gets. (--style / the Style panel come first in
 * their own paths.) First hit wins:
 *
 *   1. front matter   `css: <preset name | label | path relative to the .md | default>`
 *                     (source 'remembered': `mdv show/pdf --style` write it)
 *                     `pdf-options: <path relative to the .md>` (optional)
 *   2. mdv.config.json `css` / `pdfOptions`, nearest one walking up from
 *                     the .md's folder, never above the project (below)
 *   3. nothing named  → source 'default' if the project has no styles/
 *                     CSS at all; source 'undecided' + `candidates` if it
 *                     does. A styles/ CSS is NEVER applied implicitly: a
 *                     project's styles/ is tuned for specific documents
 *                     (contracts: `hr { break-after: page }` ...) and breaks
 *                     minutes / logic trees. `mdv pdf` refuses 'undecided'
 *                     (non-zero + candidates) instead of printing unstyled.
 *
 * The project = the server root when called from the viewer (`stopAt`);
 * otherwise the folder directly under ~/projects that holds the file, else
 * the nearest git root, else just the file's folder. Nothing outside it is
 * ever picked (a stray ~/styles must not restyle every document).
 *
 * Paired PDF options follow src/styles/presetDirs.js pairedPdfOptions()
 * (pdf-options-<name>.json → shorter names → pdf-options.json) in the
 * folder the CSS lives in, unless the source names its own.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { findPreset, looksLikePresetName, pairedPdfOptions } from './presetDirs.js';

/** Minimal front matter reader: top `---` block, flat `key: value` lines. */
export function readFrontMatter(content) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/.exec(content || '');
  if (!m) return {};
  const out = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (!kv) continue;
    out[kv[1]] = kv[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

function isFile(p) {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}
function isDir(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

/** The project folder that bounds the search (see the module docstring). */
export function projectRoot(mdDir, { home = os.homedir(), stopAt } = {}) {
  const start = path.resolve(mdDir);
  if (stopAt) return path.resolve(stopAt);
  const projects = path.join(path.resolve(home), 'projects');
  const rel = path.relative(projects, start);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    return path.join(projects, rel.split(path.sep)[0]);
  }
  for (let dir = start; dir !== path.dirname(dir) && dir !== path.resolve(home); dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
  }
  return start;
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

/**
 * @param {string} mdPath - absolute path of the markdown file
 * @param {string} content - its text
 * @param {{home?: string, stopAt?: string, findPreset?: typeof findPreset}} [opts]
 * @returns {{css: string|null, pdfOptions: string|null, source: 'remembered'|'mdv.config.json'|'default'|'undecided', candidates?: string[], error?: string}}
 */
export function resolveAutoStyle(mdPath, content, opts = {}) {
  const home = opts.home || os.homedir();
  const find = opts.findPreset || findPreset;
  const mdDir = path.dirname(mdPath);

  const fm = readFrontMatter(content);
  if (fm.css === 'default') return { css: null, pdfOptions: null, source: 'remembered', name: 'default' };
  if (fm.css) {
    let css;
    let pdfOptions;
    let name;
    if (looksLikePresetName(fm.css)) {
      const preset = find(fm.css);
      if (!preset) return { css: null, pdfOptions: null, source: 'remembered', error: `css preset not found: ${fm.css}` };
      css = preset.css;
      pdfOptions = preset.pdfOptions;
      name = preset.name || fm.css;
    } else {
      css = path.resolve(mdDir, fm.css);
      if (!isFile(css)) return { css: null, pdfOptions: null, source: 'remembered', error: `css file not found: ${css}` };
      pdfOptions = pairedPdfOptions(path.dirname(css), path.basename(css, '.css'));
      name = path.basename(css, '.css');
    }
    const fmPdf = fm['pdf-options'] || fm.pdfOptions;
    if (fmPdf) pdfOptions = path.resolve(mdDir, fmPdf);
    return { css, pdfOptions, source: 'remembered', name };
  }

  const dirs = ancestors(mdDir, projectRoot(mdDir, { home, stopAt: opts.stopAt }));

  for (const dir of dirs) {
    const configPath = path.join(dir, 'mdv.config.json');
    if (!isFile(configPath)) continue;
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
    } catch {
      return { css: null, pdfOptions: null, source: 'mdv.config.json', error: `not valid JSON: ${configPath}` };
    }
    if (parsed && typeof parsed.css === 'string') {
      return {
        css: path.resolve(dir, parsed.css),
        pdfOptions: typeof parsed.pdfOptions === 'string' ? path.resolve(dir, parsed.pdfOptions) : null,
        source: 'mdv.config.json',
        name: path.basename(parsed.css, '.css')
      };
    }
    break; // a config without css: stop here, don't keep climbing past it
  }

  const candidates = [];
  for (const dir of dirs) {
    const stylesDir = path.join(dir, 'styles');
    if (!isDir(stylesDir)) continue;
    for (const f of fs.readdirSync(stylesDir).sort()) {
      if (f.toLowerCase().endsWith('.css')) candidates.push(path.join(stylesDir, f));
    }
  }
  if (candidates.length) return { css: null, pdfOptions: null, source: 'undecided', candidates };
  return { css: null, pdfOptions: null, source: 'default' };
}
