/**
 * Make a link for a test, on every OS the tests run on.
 *
 * Windows refuses fs.symlink (EPERM) to a user without the "create symbolic
 * links" right — the usual case (no admin shell, Developer Mode off). There:
 * - a folder link is made as a junction instead. A junction needs no right,
 *   so it is the folder link a Windows user can really make; the safety
 *   tests ("a link out of the project is refused") still run against it.
 * - a file link has no such stand-in: the test is skipped, with the reason.
 *
 * Usage inside a test:  if (!await link(t, target, linkPath)) return;
 */

import fs from 'node:fs/promises';
import path from 'node:path';

export const NO_FILE_LINK =
  'Windows without the symbolic-link right: a file link cannot be made here (a junction is for folders only)';

/**
 * @param {import('node:test').TestContext} t - the running test (skipped when the link cannot be made)
 * @param {string} target - what the link points to (relative to the link's folder, as fs.symlink)
 * @param {string} linkPath - where the link is made
 * @returns {Promise<boolean>} true when the link exists; false when the test was skipped
 */
export async function link(t, target, linkPath) {
  try {
    await fs.symlink(target, linkPath);
    return true;
  } catch (err) {
    if (err.code !== 'EPERM' || process.platform !== 'win32') throw err;
  }
  const absolute = path.resolve(path.dirname(linkPath), target);
  const stat = await fs.stat(absolute).catch(() => null);
  if (stat && stat.isDirectory()) {
    await fs.symlink(absolute, linkPath, 'junction');
    return true;
  }
  t.skip(NO_FILE_LINK);
  return false;
}
