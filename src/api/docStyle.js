/**
 * GET /api/doc-style?path=<rootDir-relative .md> (0.6.18).
 *
 * The CSS the file asks for, by the same rule `mdv pdf` uses
 * (src/styles/autoStyle.js: the file's remembered `css:` → mdv.config.json
 * → built-in). The screen applies it to the preview so what is on screen
 * is what the PDF gets; the screen's print button sends {auto:true} to
 * /api/pdf/export for the same reason.
 *
 *   200 { ok: true, source, name, cssText, pdfOptions }   cssText = null for built-in;
 *       pdfOptions = true when PDF options apply (never the path — 0.6.27,
 *       the screen's PDF button then asks the server for the PDF)
 *   STYLE_NOT_FOUND / STYLE_UNDECIDED (+ candidates)
 *
 * Read-only (no Origin guard, like /api/diff and /api/search). Only files
 * ending in .css are ever read, so a front matter cannot name another file.
 */

import fs from 'node:fs/promises';

import { mkError, sendError } from '../utils/errors.js';
import { resolveWithinRoot } from '../utils/path.js';
import { resolveAutoStyle } from '../styles/autoStyle.js';

/**
 * What GET /api/doc-style answers for the file at `fullPath` (0.6.29: also
 * src/styleWatcher.js, which compares answers to tell an open screen that
 * its style changed — one rule, so "changed" means "the screen would differ").
 * @returns {Promise<{picked: ReturnType<typeof resolveAutoStyle>|null, answer: {ok: true, source: string, name: string|null, cssText: string|null, pdfOptions: boolean} | {ok: false, code: string, error: string, candidates?: string[]}}>}
 */
export async function docStyleFor(fullPath, rootDir) {
  let content;
  try {
    content = await fs.readFile(fullPath, 'utf-8');
  } catch {
    return { picked: null, answer: { ok: false, code: 'NOT_FOUND', error: 'File not found' } };
  }
  const picked = resolveAutoStyle(fullPath, content, { serverRoot: rootDir });
  const fail = (code, error, extra = {}) => ({ picked, answer: { ok: false, code, error, ...extra } });
  // 0.6.31: a broken styles.json says so (it used to crash the server)
  if (picked.error) return fail(picked.code === 'CATALOG_INVALID' ? 'CATALOG_INVALID' : 'STYLE_NOT_FOUND', picked.error);
  if (picked.source === 'undecided') return fail('STYLE_UNDECIDED', 'no style is chosen for this file', { candidates: picked.candidates });
  let cssText = null;
  if (picked.css) {
    if (!picked.css.toLowerCase().endsWith('.css')) return fail('STYLE_NOT_FOUND', 'not a .css file');
    try {
      cssText = await fs.readFile(picked.css, 'utf-8');
    } catch {
      return fail('STYLE_NOT_FOUND', `css file not found: ${picked.css}`);
    }
  }
  return { picked, answer: { ok: true, source: picked.source, name: picked.name || (picked.css ? null : 'default'), cssText, pdfOptions: !!picked.pdfOptions } };
}

export function setupDocStyleRoutes(app) {
  app.get('/api/doc-style', async (req, res) => {
    const relativePath = req.query.path;
    if (typeof relativePath !== 'string' || !relativePath) {
      return sendError(res, mkError('PATH_REQUIRED', 'path is required'));
    }
    const { valid, fullPath } = await resolveWithinRoot(relativePath, app.locals.rootDir);
    if (!valid) return sendError(res, mkError('ACCESS_DENIED', 'Access denied'));
    const { answer } = await docStyleFor(fullPath, app.locals.rootDir);
    if (!answer.ok) return sendError(res, mkError(answer.code, answer.error, { candidates: answer.candidates }));
    res.json(answer);
  });
}

export default setupDocStyleRoutes;
