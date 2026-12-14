/**
 * Front matter: the ONE rule for "is the top `---` block settings?" (0.6.19).
 *
 * Used by the renderer (hides it), the heading outline (`mdv show --heading`)
 * and the style lookup (reads `css:`). A top `---` block is front matter only
 * when its body reads as flat YAML: at least one `key: value` line, and every
 * other non-empty line is a key line, an indented continuation, a list item or
 * a `#` comment. Anything else (a table, a paragraph between two horizontal
 * rules) is body text and stays on screen — hiding it would drop content.
 */

const BLOCK = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const KEY_LINE = /^[A-Za-z_][\w-]*[ \t]*:(?:[ \t]|$)/;

/** True if `body` (the text between the two `---` lines) reads as flat YAML. */
export function looksLikeYaml(body) {
  let keys = 0;
  for (const line of String(body).split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (KEY_LINE.test(line)) { keys++; continue; }
    if (/^[ \t]+\S/.test(line) || /^-[ \t]/.test(line) || /^#/.test(line)) continue;
    return false;
  }
  return keys > 0;
}

/**
 * @param {string} content
 * @returns {{ block: string, body: string } | null}
 *   block = the whole matched text (both fences + trailing newline),
 *   body = what is between the fences; null = no front matter
 */
export function matchFrontMatter(content) {
  const m = BLOCK.exec(String(content || ''));
  if (!m || !looksLikeYaml(m[1])) return null;
  return { block: m[0], body: m[1] };
}

/** Same text with the front matter replaced by as many blank lines (line numbers stay). */
export function blankFrontMatter(content) {
  const fm = matchFrontMatter(content);
  if (!fm) return String(content || '');
  return '\n'.repeat(fm.block.split('\n').length - 1) + String(content).slice(fm.block.length);
}

/** Flat `key: value` pairs of the front matter ({} if none). */
export function readFrontMatter(content) {
  const fm = matchFrontMatter(content);
  if (!fm) return {};
  const out = {};
  for (const line of fm.body.split(/\r?\n/)) {
    const kv = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (!kv) continue;
    out[kv[1]] = kv[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}
