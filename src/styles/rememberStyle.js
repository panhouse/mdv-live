/**
 * Remember the style an agent picked for a file (0.6.18).
 *
 * `mdv show --style X` / `mdv pdf --style X` write `css: X` into the
 * file's front matter, so the screen (GET /api/doc-style) and the next
 * `mdv pdf` without --style use the same CSS — no person ever types a
 * style in. The viewer hides front matter (rendering/markdown.js), so the
 * line never shows on screen and never moves a pop-out anchor.
 *
 * Only the `css:` line is touched; other front matter keys stay as they
 * are. No front matter → one is added at the top.
 */

import fs from 'node:fs';
import path from 'node:path';

import { atomicWrite } from '../utils/atomicWrite.js';
import { withLock } from '../concurrency/pathLock.js';
import { findPreset, looksLikePresetName, pairedPdfOptions } from './presetDirs.js';

const FRONT_MATTER = /^---(\r?\n)([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/** New content with `css: <value>` set in the front matter. Pure. */
export function setFrontMatterCss(content, value) {
  const text = String(content || '');
  const m = FRONT_MATTER.exec(text);
  if (!m) return `---\ncss: ${value}\n---\n${text}`;
  const eol = m[1];
  const lines = m[2].split(/\r?\n/);
  const i = lines.findIndex((l) => /^css\s*:/.test(l));
  if (i >= 0) {
    if (lines[i] === `css: ${value}`) return text;
    lines[i] = `css: ${value}`;
  } else {
    lines.push(`css: ${value}`);
  }
  const rebuilt = `---${eol}${lines.join(eol)}${eol}---${eol}`;
  return rebuilt + text.slice(m[0].length);
}

/**
 * Resolve an explicit --style value for `mdPath`.
 * @returns {{ok: true, value: string, name: string, css: string|null, pdfOptions: string|null}
 *          | {ok: false, error: string}}
 *   value = what to write into the front matter (preset name, or the CSS
 *   path relative to the .md); css = absolute CSS (null = built-in default)
 */
export function resolveStyleOption(mdPath, style, { find = findPreset } = {}) {
  if (style === 'default') return { ok: true, value: 'default', name: 'default', css: null, pdfOptions: null };
  if (looksLikePresetName(style)) {
    const preset = find(style);
    if (!preset) return { ok: false, error: `style not found: ${style} (see: mdv styles)` };
    return { ok: true, value: preset.name, name: preset.name, css: preset.css, pdfOptions: preset.pdfOptions };
  }
  const css = path.resolve(style);
  try {
    if (!fs.statSync(css).isFile()) throw new Error();
  } catch {
    return { ok: false, error: `css file not found: ${css}` };
  }
  const rel = path.relative(path.dirname(mdPath), css).split(path.sep).join('/');
  return { ok: true, value: rel, name: path.basename(css, '.css'), css, pdfOptions: pairedPdfOptions(path.dirname(css), path.basename(css, '.css')) };
}

/** Write `css: <value>` into the file's front matter (no-op if already so). */
export async function rememberStyle(mdPath, value) {
  await withLock(mdPath, async () => {
    const before = await fs.promises.readFile(mdPath, 'utf-8');
    const after = setFrontMatterCss(before, value);
    if (after !== before) await atomicWrite(mdPath, after);
  });
}
