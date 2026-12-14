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

// Same options as the viewer's renderer (typographer changes quotes/dashes in text).
const md = new MarkdownIt({ html: true, typographer: true, breaks: true, linkify: true });
const FRONTMATTER = /^---\s*\n[\s\S]*?\n---\s*(\n|$)/;

function inlineText(token) {
  return (token.children || [])
    .filter((t) => t.type === 'text' || t.type === 'code_inline' || t.type === 'softbreak')
    .map((t) => (t.type === 'softbreak' ? '\n' : t.content))
    .join('')
    .trim();
}

/** @returns {{level: number, text: string, path: [number, string][]}[]} */
export function extractHeadings(content) {
  const src = String(content || '').replace(FRONTMATTER, (m) => '\n'.repeat(m.split('\n').length - 1));
  const tokens = md.parse(src, {});
  const out = [];
  const stack = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type !== 'heading_open') continue;
    const level = Number(t.tag.slice(1));
    const text = inlineText(tokens[i + 1]);
    while (stack.length && stack[stack.length - 1][0] >= level) stack.pop();
    stack.push([level, text]);
    out.push({ level, text, path: stack.map((x) => [...x]) });
  }
  return out;
}
