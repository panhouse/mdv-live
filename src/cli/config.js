/**
 * Project config file loader (Phase 4 new feature).
 *
 * Recognized file: `mdv.config.json`, read from `rootDir` — for the viewer
 * command that's "the directory mdv serves" (the resolved target
 * directory); for `mdv convert` (which has no "served directory") it's the
 * current working directory the command was invoked from.
 *
 * Precedence, applied by the callers that resolve final option values
 * (src/cli/registry.js's runViewer, src/cli/convert.js's runConvert):
 *   CLI flags > mdv.config.json > built-in defaults (src/config/constants.js)
 *
 * This module only loads + validates the file; it does not know about CLI
 * flags or defaults.
 */

import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

import { atomicWrite } from '../utils/atomicWrite.js';
import { withLock } from '../concurrency/pathLock.js';
import { UsageError } from './errors.js';
import { looksLikePresetName } from '../styles/presetDirs.js';

export const CONFIG_FILENAME = 'mdv.config.json';

const KNOWN_KEYS = ['port', 'depth', 'css', 'pdfOptions', 'open'];

/**
 * Load and validate `mdv.config.json` from `rootDir`.
 *
 * - Absent file → `{}`.
 * - Malformed JSON or a JSON value that isn't a plain object → throws
 *   UsageError naming the file.
 * - Unknown keys → `console.warn` once, listing all of them, then ignored.
 * - `css` / `pdfOptions` are resolved to absolute paths (relative to
 *   `rootDir`, i.e. relative to the config file itself) so callers never
 *   need to know where the config file lived. 0.6.29: a `css` that is a
 *   style name, label or `default` (what `mdv style <folder> <name>`
 *   writes) stays as written — `mdv convert` resolves it like `mdv pdf`.
 * - Recognized keys with the wrong type are silently dropped (treated as
 *   absent) rather than erroring — a config file is optional convenience,
 *   not a strict schema contract.
 *
 * @param {string} rootDir - Directory to look for mdv.config.json in.
 * @returns {Promise<{port?: number, depth?: number, css?: string, pdfOptions?: string, open?: boolean}>}
 */
export async function loadConfig(rootDir) {
  const configPath = path.join(rootDir, CONFIG_FILENAME);

  let raw;
  try {
    raw = await fs.readFile(configPath, 'utf-8');
  } catch (err) {
    if (err.code === 'ENOENT') return {};
    throw new UsageError(`Error: could not read ${configPath}: ${err.message}`);
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new UsageError(`Error: ${configPath} is not valid JSON: ${err.message}`);
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new UsageError(`Error: ${configPath} must contain a JSON object`);
  }

  const unknownKeys = Object.keys(parsed).filter((key) => !KNOWN_KEYS.includes(key));
  if (unknownKeys.length > 0) {
    console.warn(`Warning: ignoring unknown key(s) in ${configPath}: ${unknownKeys.join(', ')}`);
  }

  const config = {};
  if (typeof parsed.port === 'number') config.port = parsed.port;
  if (typeof parsed.depth === 'number') config.depth = parsed.depth;
  if (typeof parsed.open === 'boolean') config.open = parsed.open;
  if (typeof parsed.css === 'string') {
    config.css = looksLikePresetName(parsed.css) ? parsed.css : path.resolve(rootDir, parsed.css);
  }
  if (typeof parsed.pdfOptions === 'string') {
    config.pdfOptions = path.resolve(rootDir, parsed.pdfOptions);
  }

  return config;
}

/** Thrown by updateConfig when the file is there but not a JSON object (code CONFIG_INVALID). */
export class ConfigFileError extends Error {
  constructor(file) {
    super(`not valid JSON object (fix or remove it; nothing was written): ${file}`);
    this.code = 'CONFIG_INVALID';
  }
}

/** The object in a mdv.config.json's text ({} for none = null); a broken one throws ConfigFileError. */
function parseConfigText(raw, file) {
  if (raw === null) return {};
  let config;
  try { config = JSON.parse(raw); } catch { throw new ConfigFileError(file); }
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new ConfigFileError(file);
  return config;
}

/**
 * What updateConfig(dir, mutate) would leave (0.6.37 — `mdv style <folder>`
 * checks the answer BEFORE writing): the object, or null when the file
 * would be removed (left empty). Writes nothing; a broken file throws
 * ConfigFileError.
 * @returns {Record<string, unknown>|null}
 */
export function previewConfig(dir, mutate) {
  const file = path.join(dir, CONFIG_FILENAME);
  let raw = null;
  try { raw = fsSync.readFileSync(file, 'utf-8'); } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const config = parseConfigText(raw, file);
  mutate(config);
  return Object.keys(config).length ? config : null;
}

/**
 * Change `mdv.config.json` in `dir` (0.6.28, `mdv style <folder>`): read
 * it, let `mutate(obj)` change the object, write it back atomically. Every
 * other key is kept as it was; a missing file starts as {}. A broken file
 * throws ConfigFileError and is never overwritten. An object left empty
 * removes the file (an empty config would still stop the upward search in
 * src/styles/autoStyle.js).
 * @param {string} dir
 * @param {(config: Record<string, unknown>) => void} mutate
 * @returns {Promise<{file: string, config: Record<string, unknown>, removed: boolean, changed: boolean}>}
 */
export async function updateConfig(dir, mutate) {
  const file = path.join(dir, CONFIG_FILENAME);
  return withLock(file, async () => {
    let raw = null;
    let stat = null;
    try {
      stat = await fs.stat(file);
      raw = await fs.readFile(file, 'utf-8');
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    const config = parseConfigText(raw, file);
    const before = JSON.stringify(config);
    mutate(config);
    if (raw !== null && JSON.stringify(config) === before) return { file, config, removed: false, changed: false };
    if (Object.keys(config).length === 0) {
      if (raw !== null) await fs.unlink(file);
      return { file, config, removed: raw !== null, changed: raw !== null };
    }
    await atomicWrite(file, JSON.stringify(config, null, 2) + '\n', stat);
    return { file, config, removed: false, changed: true };
  });
}

export default loadConfig;
