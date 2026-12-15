/**
 * Is this markdown a Marp deck? Kept apart from marpitAdapter.js (0.7.5) so
 * callers that only need the answer — the CLI, style resolution — do not
 * load @marp-team/marp-core.
 */

/**
 * Marp 互換 marker (`marp: true` を frontmatter に含むか)。
 * @param {string} content
 * @returns {boolean}
 */
export function isMarp(content) {
  return /^---\s*\n[\s\S]*?marp:\s*true[\s\S]*?\n---/.test(content);
}
