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

import MarkdownIt from 'markdown-it';

import { blankFrontMatter } from './frontMatter.js';

// Same options as the viewer's renderer (typographer changes quotes/dashes in text).
const md = new MarkdownIt({ html: true, typographer: true, breaks: true, linkify: true });

function inlineText(token) {
  return (token.children || [])
    .filter((t) => t.type === 'text' || t.type === 'code_inline' || t.type === 'softbreak')
    .map((t) => (t.type === 'softbreak' ? '\n' : t.content))
    .join('')
    .trim();
}

/**
 * @returns {{level: number, text: string, path: [number, string][], slide: number}[]}
 *   slide = how many top-level `---` rules come before it (its Marp slide, 0-based)
 */
export function extractHeadings(content) {
  const src = blankFrontMatter(content);
  const tokens = md.parse(src, {});
  const out = [];
  const stack = [];
  let slide = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'hr' && t.level === 0) slide++;
    if (t.type !== 'heading_open') continue;
    const level = Number(t.tag.slice(1));
    const text = inlineText(tokens[i + 1]);
    while (stack.length && stack[stack.length - 1][0] >= level) stack.pop();
    stack.push([level, text]);
    out.push({ level, text, path: stack.map((x) => [...x]), slide });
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
  const tokens = md.parse(blankFrontMatter(content), {});
  const out = [];
  const stack = [];
  let section = [];
  const flush = () => { section.forEach((b) => { b.count = section.length; }); section = []; };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'heading_open') {
      flush();
      const level = Number(t.tag.slice(1));
      while (stack.length && stack[stack.length - 1][0] >= level) stack.pop();
      stack.push([level, inlineText(tokens[i + 1])]);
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
