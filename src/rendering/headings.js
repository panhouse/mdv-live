/**
 * Heading outline of a markdown source, server/CLI side (0.6.18).
 *
 * `mdv show --heading` resolves the heading BEFORE touching any window, so
 * a typo or an ambiguous name is an error with candidates (exit != 0), not
 * a silent "shown". Produces the same {level, text, path} shape the
 * browser's lib/blockPopout.js outline() builds from the DOM, so the path
 * it sends is found there. Text = what the browser's textContent gives:
 * the heading's inline text and code spans, without markup.
 */

import { createRequire } from 'node:module';

import { blankFrontMatter } from './frontMatter.js';

const require = createRequire(import.meta.url);

let parser = null;

/**
 * Same options as the viewer's renderer (typographer changes quotes/dashes
 * in text). Loaded on first use: the CLI imports this module for every
 * command (src/cli/show.js), and only a heading or block lookup needs it.
 */
function md() {
  if (!parser) {
    const MarkdownIt = require('markdown-it');
    parser = new MarkdownIt({ html: true, typographer: true, breaks: true, linkify: true });
  }
  return parser;
}

function inlineText(token) {
  return (token.children || [])
    .filter((t) => t.type === 'text' || t.type === 'code_inline' || t.type === 'softbreak')
    .map((t) => (t.type === 'softbreak' ? '\n' : t.content))
    .join('')
    .trim();
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return String.fromCodePoint(n); } catch { return m; }
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/**
 * 0.6.40: the <h1>..<h6> of an HTML block (a cover `<div><h1>提案書</h1></div>`)
 * — the pop-out page (lib/blockPopout.js outline()) counts every heading in
 * the DOM, so a path that skips them is never found there. Text = what
 * textContent gives (tags dropped, entities decoded); comments are not headings.
 */
function htmlHeadings(html) {
  const out = [];
  // 0.6.45: an attribute's value is not the DOM — `<div title="<h1>例</h1>">` has no heading
  const src = html.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[a-z][^\s>/]*(?:[^>"']|"[^"]*"|'[^']*')*>/gi, (tag) => tag.replace(/"[^"]*"|'[^']*'/g, '""'));
  for (const m of src.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi)) {
    out.push({ level: Number(m[1]), text: decodeEntities(m[2].replace(/<[^>]*>/g, '')).trim() });
  }
  return out;
}

/** The headings token i opens, in order: a markdown heading, or an HTML block's (html: true). */
function headingsAt(tokens, i) {
  const t = tokens[i];
  if (t.type === 'heading_open') return [{ level: Number(t.tag.slice(1)), text: inlineText(tokens[i + 1]), html: false }];
  if (t.type === 'html_block') return htmlHeadings(t.content).map((h) => ({ ...h, html: true }));
  return [];
}

function push(stack, h) {
  while (stack.length && stack[stack.length - 1][0] >= h.level) stack.pop();
  stack.push([h.level, h.text]);
}

/**
 * The markdown headings (an HTML <h1> is not one: `--heading` never picks
 * it). Their path counts the HTML headings above them too (0.6.40), as the
 * pop-out page's outline does.
 * @returns {{level: number, text: string, path: [number, string][], slide: number, nth: number, slideNth: number}[]}
 *   slide = how many top-level `---` rules come before it (its Marp slide, 0-based)
 *   nth / slideNth = 0.8.0: how many headings with the very same text (HTML
 *   ones included, as the DOM has them) come before it in the file / on its
 *   slide — the main window finds the n-th one (modules/headingJump.js)
 */
export function extractHeadings(content) {
  const src = blankFrontMatter(content);
  const tokens = md().parse(src, {});
  const out = [];
  const stack = [];
  let slide = 0;
  const seen = new Map();
  const seenOnSlide = new Map();
  const count = (map, key) => { const n = map.get(key) || 0; map.set(key, n + 1); return n; };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'hr' && t.level === 0) slide++;
    for (const h of headingsAt(tokens, i)) {
      push(stack, h);
      const nth = count(seen, h.text);
      const slideNth = count(seenOnSlide, `${slide}\u0000${h.text}`);
      if (!h.html) out.push({ level: h.level, text: h.text, path: stack.map((x) => [...x]), slide, nth, slideNth });
    }
  }
  return out;
}

/**
 * Code blocks of a markdown source with the section they sit in (0.6.19,
 * `mdv show --popout --block`). Same shape as the browser's
 * lib/blockPopout.js outline() blocks: path = heading path, index = place
 * among that section's own code blocks, count = how many it has, text =
 * the block's text. Mermaid fences are diagrams there, so skipped here too.
 * @returns {{path: [number, string][], index: number, count: number, firstLine: string, text: string}[]}
 */
export function extractBlocks(content) {
  const tokens = md().parse(blankFrontMatter(content), {});
  const out = [];
  const stack = [];
  let section = [];
  const flush = () => { section.forEach((b) => { b.count = section.length; }); section = []; };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const hs = headingsAt(tokens, i);
    if (hs.length) {
      flush();
      hs.forEach((h) => push(stack, h));
    } else if ((t.type === 'fence' || t.type === 'code_block') && !/^mermaid\b/.test((t.info || '').trim())) {
      const text = t.content;
      const block = {
        path: stack.map((x) => [...x]),
        index: section.length,
        count: 0,
        firstLine: text.split('\n').find((l) => l.trim() !== '') || '',
        text,
      };
      section.push(block);
      out.push(block);
    }
  }
  flush();
  return out;
}
