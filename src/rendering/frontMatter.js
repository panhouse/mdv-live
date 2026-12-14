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

// 0.6.31: a leading BOM (Windows editors save one) is part of the block —
// without it the front matter showed as body text and its css: was ignored.
const BLOCK = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
// A top-level mapping key: any text (Japanese too — `顧客: A社`) up to a
// `:` followed by a space or the end of the line; not a comment, list item
// or indented line.
const KEY_LINE = /^(?![-#?\s])([^:]*?)[ \t]*:(?:[ \t]|$)/;

/**
 * True if `body` (the text between the two `---` lines) reads as a YAML
 * mapping (0.6.20): key lines; `#` comments; indented lines and `- ` items
 * only under a key (a `- ` item right after a key with no value, or after
 * another such item). So `# 予算 / - 内訳 / Total: 2000` (a heading, a
 * list, a line) is body text, not settings.
 */
export function looksLikeYaml(body) {
  let keys = 0;
  let prev = null; // 'key' | 'emptyKey' | 'item' | 'indent'
  for (const line of String(body).split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (/^#/.test(line)) continue;
    const key = KEY_LINE.exec(line);
    if (key && key[1].trim()) {
      keys++;
      prev = /:[ \t]*$/.test(line) ? 'emptyKey' : 'key';
      continue;
    }
    if (/^[ \t]+\S/.test(line) && prev) { prev = prev === 'item' ? 'item' : 'indent'; continue; }
    if (/^-([ \t]|$)/.test(line) && (prev === 'emptyKey' || prev === 'item')) { prev = 'item'; continue; }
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
    const kv = /^(?![-#?\s])([^:]*?)[ \t]*:(?:[ \t]+(.*))?$/.exec(line);
    if (!kv || !kv[1].trim()) continue;
    out[kv[1].trim()] = String(kv[2] || '').trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

/**
 * The text handed to md-to-pdf (0.6.20): it reads any top `---` block as
 * front matter (gray-matter) and drops it. Make the PDF follow the screen:
 * our front matter → blanked; a top `---` block that is body text → one
 * leading blank line, so md-to-pdf does not take it for settings.
 */
export function pdfSource(content) {
  const text = String(content || '');
  if (matchFrontMatter(text)) return blankFrontMatter(text);
  return /^\uFEFF?---[ \t]*\r?\n/.test(text) ? '\n' + text.replace(/^\uFEFF/, '') : text;
}

/**
 * The md-to-pdf settings a document's own front matter may still set.
 * pdfSource() blanks the whole front matter, so since 0.6.20
 * `document_title:` (the PDF's title — otherwise `localhost:<port>/.mdv-pdf-tmp…`)
 * and `page_media_type: print` (repeats a table's header row on every page)
 * silently stopped reaching md-to-pdf. Only these two are passed on:
 * anything else md-to-pdf understands (script, stylesheet, launch_options …)
 * must not be settable from a document.
 * @returns {{document_title?: string, page_media_type?: 'print'|'screen'}}
 */
export function pdfSettings(content) {
  const fm = readFrontMatter(content);
  const out = {};
  if (fm.document_title) out.document_title = fm.document_title;
  if (fm.page_media_type === 'print' || fm.page_media_type === 'screen') out.page_media_type = fm.page_media_type;
  return out;
}

/**
 * The whole text handed to md-to-pdf: mdv's own front matter (the script
 * that shrinks wide code to the page + pdfSettings) followed by pdfSource().
 * Values are JSON strings — valid YAML, nothing to escape by hand.
 */
export function pdfInput(content, scriptPath) {
  const settings = Object.entries(pdfSettings(content)).map(([k, v]) => `${k}: ${JSON.stringify(v)}\n`).join('');
  return `---\nscript:\n  - path: ${JSON.stringify(scriptPath)}\n${settings}---\n` + pdfSource(content);
}
