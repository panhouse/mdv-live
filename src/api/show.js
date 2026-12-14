/**
 * POST /api/show — "show this file (at this heading) in the window you
 * already have open" (0.6.18, backs `mdv show`).
 *
 * Body: { path: <rootDir-relative>, heading?: <heading text> }.
 * Sends `{ type: 'show', path, heading }` to every connected main viewer
 * window (src/static/modules/websocket.js opens it as a tab and scrolls to
 * the heading) and answers `{ ok: true, path, delivered: <window count> }`.
 * `delivered: 0` tells the CLI no window is open, so it should open one.
 *
 * Origin/Host-guarded like every other mutation route (it makes open
 * windows navigate). The CLI sends `Sec-Fetch-Site: same-origin` from
 * localhost.
 */

import fs from 'node:fs/promises';

import { MAX_RELATIVE_PATH_LENGTH } from '../config/constants.js';
import { makeOriginGuard } from './middleware/originGuard.js';
import { mkError, sendError } from '../utils/errors.js';
import { resolveWithinRoot } from '../utils/path.js';

const MAX_HEADING_LENGTH = 500;

export function setupShowRoutes(app) {
  app.post('/api/show', makeOriginGuard(), async (req, res) => {
    const { path: relativePath, heading } = req.body || {};
    if (typeof relativePath !== 'string' || !relativePath || relativePath.length > MAX_RELATIVE_PATH_LENGTH) {
      return sendError(res, mkError('PATH_REQUIRED', 'path is required'));
    }
    if (heading !== undefined && (typeof heading !== 'string' || heading.length > MAX_HEADING_LENGTH)) {
      return sendError(res, mkError('PATH_REQUIRED', 'heading must be a string'));
    }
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
    const message = { type: 'show', path: relativePath };
    if (heading) message.heading = heading;
    const delivered = wss ? wss.broadcastToViewers(message) : 0;
    res.json({ ok: true, path: relativePath, delivered });
  });
}

export default setupShowRoutes;
