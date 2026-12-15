/**
 * POST /api/show — "show this file (at this heading) in the window I have,
 * and tell me when it is actually on screen" (0.6.18, backs `mdv show`).
 *
 * Body:
 *   { path, heading?, headingIndex?, waitMs? }   main window: the ONE most
 *       recently active viewer window opens the file as a tab and scrolls
 *       to the heading, then answers; waitMs = how long to wait for a
 *       window to connect first (the CLI just opened one); headingIndex
 *       (0.8.0) = which of the headings with that very text (0-based)
 *   { path, popout: { key }, waitMs? }      pop-out window with that key
 *       (lib/blockPopout.js popoutKey): focused if open; waitMs = how long
 *       to wait for a freshly opened one to connect and render its part
 *
 * Answers only after the window replied:
 *   200 { ok: true, status: 'shown', view: 'main'|'popout', path }
 *   NO_WINDOW (none connected in time) · SHOW_TIMEOUT (no answer) ·
 *   HEADING_NOT_FOUND · PART_NOT_FOUND (the pop-out kept its last view)
 *
 * Origin/Host-guarded like every other route that changes what a window
 * shows. The CLI sends `Sec-Fetch-Site: same-origin` from localhost.
 */

import fs from 'node:fs/promises';

import { MAX_RELATIVE_PATH_LENGTH, SHOW_MAX_WAIT_MS } from '../config/constants.js';
import { makeOriginGuard } from './middleware/originGuard.js';
import { mkError, sendError } from '../utils/errors.js';
import { resolveWithinRoot } from '../utils/path.js';

const MAX_HEADING_LENGTH = 500;
const MAX_KEY_LENGTH = 4000;

export function setupShowRoutes(app) {
  app.post('/api/show', makeOriginGuard(), async (req, res) => {
    const { path: relativePath, heading, headingIndex, popout, waitMs, slide } = req.body || {};
    if (typeof relativePath !== 'string' || !relativePath || relativePath.length > MAX_RELATIVE_PATH_LENGTH) {
      return sendError(res, mkError('PATH_REQUIRED', 'path is required'));
    }
    if (heading !== undefined && (typeof heading !== 'string' || heading.length > MAX_HEADING_LENGTH)) {
      return sendError(res, mkError('PATH_REQUIRED', 'heading must be a string'));
    }
    if (popout !== undefined && (!popout || typeof popout.key !== 'string' || !popout.key || popout.key.length > MAX_KEY_LENGTH)) {
      return sendError(res, mkError('PATH_REQUIRED', 'popout.key must be a string'));
    }
    const wait = Math.max(0, Math.min(Number(waitMs) || 0, SHOW_MAX_WAIT_MS));
    const { valid, fullPath } = await resolveWithinRoot(relativePath, app.locals.rootDir);
    if (!valid) {
      return sendError(res, mkError('ACCESS_DENIED', 'Access denied'));
    }
    try {
      const stat = await fs.stat(fullPath);
      if (!stat.isFile()) return sendError(res, mkError('NOT_A_FILE', 'Not a file'));
    } catch {
      return sendError(res, mkError('NOT_FOUND', 'File not found'));
    }

    const wss = app.locals.wss;
    if (!wss) return sendError(res, mkError('NO_WINDOW', 'no mdv window is open'));
    const view = popout ? 'popout' : 'main';
    const reply = popout
      ? await wss.requestPopout(popout.key, { waitMs: wait })
      : await wss.requestShow(heading ? {
        path: relativePath,
        heading,
        ...(Number.isInteger(headingIndex) && headingIndex >= 0 ? { headingIndex } : {}),
        ...(Number.isInteger(slide) && slide >= 0 ? { slide } : {}),
      } : { path: relativePath }, { waitMs: wait });
    if (!reply.ok) {
      const code = ['NO_WINDOW', 'SHOW_TIMEOUT', 'HEADING_NOT_FOUND', 'PART_NOT_FOUND'].includes(reply.code) ? reply.code : 'SHOW_TIMEOUT';
      return sendError(res, mkError(code, String(reply.error || reply.reason || code).slice(0, 300)));
    }
    res.json({ ok: true, status: 'shown', view, path: relativePath });
  });
}

export default setupShowRoutes;
