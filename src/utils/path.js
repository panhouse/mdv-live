/**
 * Path security utilities
 */

import path from 'path';
import fs from 'fs/promises';

/**
 * Validate that a path is within the allowed root directory.
 * Prevents path traversal attacks, null byte injection, and absolute path access.
 * @param {string} targetPath - Relative path to validate
 * @param {string} rootDir - Allowed root directory
 * @returns {boolean} True if path is safe and within rootDir
 */
export function validatePath(targetPath, rootDir) {
  // Reject null bytes (injection attack vector)
  if (targetPath.includes('\0') || targetPath.includes('%00')) {
    return false;
  }

  // Reject absolute paths
  if (path.isAbsolute(targetPath)) {
    return false;
  }

  // Reject path traversal attempts
  if (targetPath.includes('..')) {
    return false;
  }

  // Verify resolved path stays within root directory
  const resolved = path.resolve(rootDir, targetPath);
  const resolvedRoot = path.resolve(rootDir);

  return resolved === resolvedRoot || resolved.startsWith(resolvedRoot + path.sep);
}

/**
 * Validate path with symlink resolution.
 * Calls validatePath first, then verifies the real filesystem path stays within rootDir.
 * @param {string} targetPath - Relative path to validate
 * @param {string} rootDir - Allowed root directory
 * @returns {Promise<boolean>} True if path is safe after symlink resolution
 */
export async function validatePathReal(targetPath, rootDir) {
  if (!validatePath(targetPath, rootDir)) {
    return false;
  }

  const fullPath = path.resolve(rootDir, targetPath);
  try {
    const realPath = await fs.realpath(fullPath);
    const realRoot = await fs.realpath(rootDir);
    return realPath === realRoot || realPath.startsWith(realRoot + path.sep);
  } catch (err) {
    if (err.code === 'ENOENT') {
      // File/dir doesn't exist yet — walk up to find nearest existing ancestor
      const realRoot = await fs.realpath(rootDir);
      let current = fullPath;
      while (current !== path.dirname(current)) {
        current = path.dirname(current);
        try {
          const realAncestor = await fs.realpath(current);
          return realAncestor === realRoot || realAncestor.startsWith(realRoot + path.sep);
        } catch (e) {
          if (e.code !== 'ENOENT') return false;
          // Keep walking up
        }
      }
      return false;
    }
    return false;
  }
}

/**
 * One form for an absolute path, to compare a path chokidar hands to an
 * `ignored` matcher with one Node made. chokidar 4 gives those matchers
 * forward slashes on Windows too (`C:/Users/a`), Node gives `C:\Users\a`;
 * `resolve` turns both into the native form (on macOS / Linux it changes
 * nothing for an absolute path). `pth` is `path` (`path.win32` in tests).
 * @param {string} p - Absolute path, either separator
 * @param {typeof path} [pth]
 * @returns {string}
 */
export function samePathKey(p, pth = path) {
  return pth.resolve(p);
}

/**
 * Convert absolute path to relative path with forward slashes
 * @param {string} fullPath - Absolute file path
 * @param {string} rootDir - Root directory
 * @returns {string} Relative path using forward slashes
 */
export function getRelativePath(fullPath, rootDir) {
  return path.relative(rootDir, fullPath).split(path.sep).join('/');
}

/**
 * Validate a relative path (via validatePathReal, symlink-aware) and resolve
 * it to an absolute path within rootDir.
 *
 * SSOT replacement for the near-identical private `resolveAndValidate`
 * helpers that used to be duplicated across src/api/*.js (see
 * refactoring-2026-07-strategy.md Phase 2, item "resolveWithinRoot()").
 *
 * @param {string} relativePath - Relative path to validate
 * @param {string} rootDir - Root directory
 * @returns {Promise<{ valid: boolean, fullPath: string }>} Validation result with full path
 */
export async function resolveWithinRoot(relativePath, rootDir) {
  if (!relativePath || !await validatePathReal(relativePath, rootDir)) {
    return { valid: false, fullPath: '' };
  }
  return { valid: true, fullPath: path.join(rootDir, relativePath) };
}

/**
 * True when `fullPath` names the served folder itself (".", "./", "a/..").
 * 0.7.4: delete/move of the root answered success and removed the whole
 * folder — routes that remove or rename refuse it (ROOT_FORBIDDEN).
 * @param {string} fullPath - Absolute path (from resolveWithinRoot)
 * @param {string} rootDir - Root directory
 * @returns {boolean}
 */
export function isRootPath(fullPath, rootDir) {
  return path.resolve(fullPath) === path.resolve(rootDir);
}

/**
 * True when something already exists at `fullPath` (a file, folder or
 * link) — 0.7.4: move and upload used to replace it silently, so they
 * refuse a taken name (ALREADY_EXISTS). When `samePath` names the same
 * entry (a rename that only changes letter case on a case-insensitive
 * disk), the name counts as free.
 * @param {string} fullPath - Absolute destination path
 * @param {string} [samePath] - Absolute path of the entry being moved
 * @returns {Promise<boolean>}
 */
export async function isTaken(fullPath, samePath) {
  let dest;
  try {
    dest = await fs.lstat(fullPath);
  } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw err;
  }
  if (!samePath) return true;
  try {
    const src = await fs.lstat(samePath);
    return !(src.dev === dest.dev && src.ino === dest.ino);
  } catch {
    return true;
  }
}
