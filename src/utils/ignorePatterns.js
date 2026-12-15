/**
 * Single source of truth for "paths hidden from the user" — the file tree
 * and the file watcher must agree on what is invisible.
 *
 * Before this file existed they had drifted: `src/api/tree.js` hid only
 * `node_modules`, `__pycache__`, `.git` while `src/watcher.js` hid 19
 * patterns (dotfiles, build output dirs, OS cruft, language caches). The
 * result was a live bug — directories like `dist/` or `venv/` rendered in
 * the tree but were not watched, so external changes to them never
 * refreshed the UI.
 *
 * One rule, two shapes for the two call sites:
 *  - `src/api/tree.js` walks one directory level at a time and only has
 *    the bare entry `name` → use `isIgnoredName`.
 *  - chokidar walks recursively and gives full paths → `ignoredBelow(root)`
 *    applies `isIgnoredName` to each name below the root.
 */

import path from 'node:path';

/**
 * Canonical list of ignored directory/file names (documentation + the
 * non-dotfile part of `isIgnoredName`). Dotfiles are handled separately
 * (any name starting with `.` is hidden) so several of these overlap with
 * that rule; they are still listed for clarity on what is intentionally
 * hidden.
 */
export const IGNORED_NAMES = Object.freeze([
  'node_modules',
  '__pycache__',
  '.git',
  '.cache',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  'venv',
  '.venv',
  'dist',
  'build',
  '.next',
  '.nuxt',
  'coverage',
  '.DS_Store',
  'Thumbs.db',
  'desktop.ini'
]);

/** Name suffixes that are always hidden (e.g. compiled Python bytecode). */
const IGNORED_SUFFIXES = Object.freeze(['.pyc']);

/**
 * Direct-child filter used by tree traversal (src/api/tree.js).
 * @param {string} name - Bare file/directory name (not a path)
 * @returns {boolean} True if the entry should be hidden from the tree
 */
export function isIgnoredName(name) {
  if (name.startsWith('.')) return true;
  if (IGNORED_NAMES.includes(name)) return true;
  return IGNORED_SUFFIXES.some((suffix) => name.endsWith(suffix));
}

/**
 * chokidar's `ignored` matcher for a watcher on `rootDir` (src/watcher.js).
 * The same names as the tree (`isIgnoredName`), applied to each name of the
 * path BELOW the root. 0.7.4: this used to be a separate regex list over the
 * full path, so a root under ~/.claude or build/ ignored every file in it,
 * and building.md matched /build/.
 * @param {string} rootDir - The watched root, as given to chokidar.watch
 * @returns {(p: string) => boolean} True if chokidar should skip `p`
 */
export function ignoredBelow(rootDir) {
  return (p) => {
    const rel = path.relative(rootDir, p);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return false;
    return rel.split(path.sep).some(isIgnoredName);
  };
}
