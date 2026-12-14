/**
 * MDV - Pop-out anchors: shared, DOM-light helpers (0.6.18).
 *
 * A part of a rendered markdown file can be pulled out into its own window
 * (src/static/popout.html) that keeps following the file while an AI edits
 * it. The part is NOT addressed by "N-th block of the document" — adding a
 * paragraph or a block above it would silently swap in a different part.
 * It is addressed by WHERE it lives in the heading outline:
 *
 *   section anchor  { kind: 'section', h }      h = heading path, e.g.
 *                   [[1, '長い資料'], [2, '第3回（12/14）話の筋']]
 *   block anchor    { kind: 'block', h, b, f, n, x }
 *                   h = path of the section the code block sits in ([] =
 *                   before the first heading), b = its index among that
 *                   section's code blocks, f = its first line, n = how many
 *                   code blocks that section had, x = its text last shown.
 *
 * resolveAnchor() finds the part again in fresh HTML:
 *   - the heading path must match exactly one heading (else missing /
 *     ambiguous — the pop-out then KEEPS its last view and says so);
 *   - a block (0.6.19): by CONTENT, not position — the section's block whose
 *     lines are closest to the text last shown (`x`), if it is clearly the
 *     closest (two blocks swapped → it follows its own text); a section
 *     that had and has exactly one block keeps it through any edit;
 *     otherwise missing. Never "some other block".
 *
 * Mermaid blocks are not code blocks here (they render as diagrams).
 * The same functions run on the main window's DOM and on DOMParser output.
 */

export const HEADING_SELECTOR = 'h1, h2, h3, h4, h5, h6';

/** Heading level (1–6) of an element, or 0 if it is not a heading. */
export function headingLevel(el) {
    const m = /^H([1-6])$/.exec(el && el.tagName ? el.tagName : '');
    return m ? Number(m[1]) : 0;
}

/** True for a fenced mermaid block (rendered as a diagram, not popped out). */
export function isMermaidPre(pre) {
    return !!pre.querySelector('code.language-mermaid');
}

function firstLine(pre) {
    return (pre.textContent || '').split('\n').find((l) => l.trim() !== '') || '';
}

/** Share of non-empty lines two texts have in common (Dice, 0..1). Pure. */
export function lineSimilarity(a, b) {
    const lines = (t) => String(t || '').split('\n').map((l) => l.trim()).filter(Boolean);
    const la = lines(a);
    const lb = lines(b);
    if (!la.length || !lb.length) return 0;
    const pool = new Map();
    lb.forEach((l) => pool.set(l, (pool.get(l) || 0) + 1));
    let common = 0;
    for (const l of la) {
        const c = pool.get(l);
        if (c) { common++; pool.set(l, c - 1); }
    }
    return (2 * common) / (la.length + lb.length);
}

/** Thresholds for following a block by its content. */
export const BLOCK_MATCH_MIN = 0.5;
export const BLOCK_MATCH_MARGIN = 0.2;

/**
 * Pick the block in `candidates` ({text}) that is the anchor's block.
 * @returns {number} index into candidates, or -1 when not sure
 */
export function pickBlock(candidates, anchor) {
    const last = typeof anchor.x === 'string' ? anchor.x : (anchor.f || '');
    const scored = candidates.map((c, i) => ({ i, s: lineSimilarity(last, c.text) })).sort((p, q) => q.s - p.s);
    if (scored.length && scored[0].s >= BLOCK_MATCH_MIN
        && (scored.length === 1 || scored[0].s - scored[1].s >= BLOCK_MATCH_MARGIN)) {
        return scored[0].i;
    }
    if (candidates.length === 1 && anchor.n === 1) return 0;
    return -1;
}

function samePath(a, b) {
    return a.length === b.length && a.every((x, i) => x[0] === b[i][0] && x[1] === b[i][1]);
}

/**
 * Heading outline + code blocks of a container, in document order.
 * @returns {{headings: {el: Element, level: number, text: string, path: [number, string][]}[],
 *            blocks: {el: Element, path: [number, string][], index: number, firstLine: string, count: number}[]}}
 */
export function outline(container) {
    const headings = [];
    const blocks = [];
    const stack = [];
    let sectionBlocks = [];
    const flush = () => {
        sectionBlocks.forEach((b) => { b.count = sectionBlocks.length; });
        sectionBlocks = [];
    };
    for (const el of container.querySelectorAll(HEADING_SELECTOR + ', pre')) {
        const level = headingLevel(el);
        if (level) {
            flush();
            while (stack.length && stack[stack.length - 1][0] >= level) stack.pop();
            stack.push([level, el.textContent.trim()]);
            headings.push({ el, level, text: el.textContent.trim(), path: stack.map((x) => [...x]) });
        } else if (!isMermaidPre(el) && !el.closest('pre:not(:scope)')) {
            const block = { el, path: stack.map((x) => [...x]), index: sectionBlocks.length, firstLine: firstLine(el), text: el.textContent || '', count: 0 };
            sectionBlocks.push(block);
            blocks.push(block);
        }
    }
    flush();
    return { headings, blocks };
}

/** Anchor for a heading / code block entry of outline(). */
export function sectionAnchor(heading) {
    return { kind: 'section', h: heading.path };
}
export function blockAnchor(block) {
    return { kind: 'block', h: block.path, b: block.index, f: block.firstLine, n: block.count, x: block.text };
}

/** Nodes of the section that starts at `heading` (up to the next heading of the same or a higher level). */
export function sectionNodes(heading) {
    const level = headingLevel(heading);
    const nodes = [heading];
    for (let el = heading.nextElementSibling; el; el = el.nextElementSibling) {
        const l = headingLevel(el);
        if (l && l <= level) break;
        nodes.push(el);
    }
    return nodes;
}

/**
 * Find an anchor's part again.
 * @returns {{status: 'ok', nodes: Element[], anchor: object} | {status: 'missing'|'ambiguous', reason: string}}
 */
export function resolveAnchor(container, anchor) {
    if (!anchor || !Array.isArray(anchor.h)) return { status: 'missing', reason: 'bad anchor' };
    const { headings, blocks } = outline(container);
    if (anchor.h.length) {
        const hits = headings.filter((h) => samePath(h.path, anchor.h));
        if (hits.length === 0) return { status: 'missing', reason: `見出し「${anchor.h[anchor.h.length - 1][1]}」が見つかりません` };
        if (hits.length > 1) return { status: 'ambiguous', reason: `見出し「${anchor.h[anchor.h.length - 1][1]}」が ${hits.length} か所あります` };
        if (anchor.kind === 'section') {
            return { status: 'ok', nodes: sectionNodes(hits[0].el), anchor };
        }
    } else if (anchor.kind === 'section') {
        return { status: 'missing', reason: 'bad anchor' };
    }
    const inSection = blocks.filter((b) => samePath(b.path, anchor.h));
    const at = pickBlock(inSection, anchor);
    const pick = at >= 0 ? inSection[at] : null;
    if (!pick) return { status: 'missing', reason: 'このコードブロックを特定できません（中身が大きく変わったか、似たブロックが並んでいます）' };
    return { status: 'ok', nodes: [pick.el], anchor: blockAnchor(pick) };
}

/** Stable identity of a pop-out window (window.open name / server-side key). */
export function popoutKey(path, anchor) {
    const id = anchor.kind === 'block' ? [anchor.kind, anchor.h, anchor.b] : [anchor.kind, anchor.h];
    return path + '\u0000' + JSON.stringify(id);
}

/** URL of the pop-out page. */
export function popoutUrl(path, anchor) {
    const params = new URLSearchParams({ path, a: JSON.stringify(anchor) });
    return '/static/popout.html?' + params.toString();
}

/** Parse the pop-out page's query string → {path, anchor}. */
export function parsePopoutQuery(search) {
    const params = new URLSearchParams(search);
    let anchor;
    try { anchor = JSON.parse(params.get('a') || 'null'); } catch { anchor = null; }
    return { path: params.get('path') || '', anchor };
}

/**
 * Pick the heading a user/agent named: exact text first; otherwise a
 * heading containing it — only if exactly one does. Pure (works on
 * {text, path} lists from the DOM or from markdown-it tokens).
 * @returns {{status: 'ok', heading: object} | {status: 'ambiguous'|'not-found', candidates: string[]}}
 */
export function matchHeading(headings, query) {
    const q = String(query || '').trim();
    const exact = headings.filter((h) => h.text === q);
    if (exact.length === 1) return { status: 'ok', heading: exact[0] };
    if (exact.length > 1) return { status: 'ambiguous', candidates: exact.map((h) => h.path.map((x) => x[1]).join(' > ')) };
    const partial = headings.filter((h) => h.text.includes(q));
    if (partial.length === 1) return { status: 'ok', heading: partial[0] };
    if (partial.length > 1) return { status: 'ambiguous', candidates: partial.map((h) => h.text) };
    return { status: 'not-found', candidates: headings.map((h) => h.text).slice(0, 50) };
}

/**
 * Window size that fits the part (content px + chrome), clamped to the
 * screen. Pure so it can be unit-tested.
 */
export function popoutWindowSize(contentWidth, contentHeight, screenWidth, screenHeight) {
    const CHROME_W = 64;   // body padding + scrollbar
    const CHROME_H = 120;  // header + padding + browser title bar
    const width = Math.max(360, Math.min(Math.ceil(contentWidth) + CHROME_W, Math.floor(screenWidth * 0.95)));
    const height = Math.max(240, Math.min(Math.ceil(contentHeight) + CHROME_H, Math.floor(screenHeight * 0.9)));
    return { width, height };
}
