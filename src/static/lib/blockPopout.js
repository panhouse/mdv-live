/**
 * MDV - Block pop-out: shared, DOM-light helpers (0.6.18).
 *
 * A rendered markdown code block (`<pre>`) can be pulled out into its own
 * browser window (src/static/popout.html) that keeps following the source
 * file. Both sides must agree on WHICH block "block N" is, so that rule
 * lives here once:
 *
 *   block N = the N-th `<pre>` (0-based, document order) in the
 *             server-rendered HTML of the file (`/api/file` `content`,
 *             WebSocket `file_update` `content`).
 *
 * The main window counts over the server HTML *before* mermaid swaps its
 * `<pre>`s for SVG (so mermaid blocks still occupy an index but never get
 * a button), and the pop-out counts over the same server HTML parsed with
 * DOMParser — same input, same order, same N.
 */

/** URL of the pop-out page for block `index` of `path`. */
export function popoutUrl(path, index) {
    const params = new URLSearchParams({ path, block: String(index) });
    return '/static/popout.html?' + params.toString();
}

/**
 * window.open() target name: one window per (file, block) so pressing the
 * button twice re-focuses the same window instead of stacking copies.
 */
export function popoutWindowName(path, index) {
    return 'mdv-popout:' + path + '#' + index;
}

/** True for a fenced mermaid block (rendered as a diagram, not popped out). */
export function isMermaidPre(pre) {
    return !!pre.querySelector('code.language-mermaid');
}

/**
 * Pick block `index` out of server-rendered HTML.
 * @param {string} html - server-rendered file HTML
 * @param {number} index - 0-based block number
 * @param {DOMParser} parser
 * @returns {Element|null} the `<pre>` element, or null if the file no longer has it
 */
export function pickBlock(html, index, parser) {
    const doc = parser.parseFromString(`<div>${html}</div>`, 'text/html');
    const pres = doc.querySelectorAll('pre');
    return Number.isInteger(index) && index >= 0 && index < pres.length ? pres[index] : null;
}

/**
 * Window size that fits the block (content px + chrome), clamped to the
 * screen. Pure so it can be unit-tested.
 */
export function popoutWindowSize(contentWidth, contentHeight, screenWidth, screenHeight) {
    const CHROME_W = 64;   // body padding + scrollbar
    const CHROME_H = 120;  // header + padding + browser title bar
    const width = Math.max(360, Math.min(Math.ceil(contentWidth) + CHROME_W, Math.floor(screenWidth * 0.95)));
    const height = Math.max(240, Math.min(Math.ceil(contentHeight) + CHROME_H, Math.floor(screenHeight * 0.9)));
    return { width, height };
}
