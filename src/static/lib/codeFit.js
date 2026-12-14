/**
 * MDV - fit a code block to its box (0.6.19 present view; 0.6.30 also the
 * pop-out, and wrap instead of scroll).
 *
 * The other side does not operate the shared screen, so a wide code block
 * (a logic tree drawn with box-drawing characters) must never be cut on the
 * right nor need a sideways scroll. First the font shrinks a little (down
 * to CODE_FIT_MIN_PX, still readable on a meeting-room monitor); a block
 * still too wide then wraps — a tree line keeps its branch marks in a
 * column of their own (`├─ ` / `│  ` continued below), so the wrapped text
 * stays to the right of the branch and the tree reads as a tree.
 *
 * `fitCodeFont` / `splitTreeLine` are DOM-free (tests/test-code-fit.js);
 * `fitCodeBlocks` applies them to a rendered document.
 */

/** Smallest font a wide code block shrinks to before it wraps, in px
 *  (0.6.33: 16 — code is 16px and up on the shared screens). */
export const CODE_FIT_MIN_PX = 16;

/**
 * @param {{ base: number, natural: number, available: number, min?: number }} m
 *   base      current font size of the code text (px)
 *   natural   width the longest line needs at `base` (px)
 *   available inner width of the block's box (px)
 * @returns {{ fontPx: number|null, wrap: boolean }}
 *   fontPx null = leave the font as it is
 */
export function fitCodeFont({ base, natural, available, min = CODE_FIT_MIN_PX }) {
    if (!(base > 0) || !(natural > 0) || !(available > 0) || natural <= available) {
        return { fontPx: null, wrap: false };
    }
    // 0.98: glyph widths do not scale perfectly linearly (hinting) — keep a
    // small margin so the last character is never clipped.
    const wanted = Math.floor(base * (available / natural) * 0.98 * 100) / 100;
    if (wanted >= min) return { fontPx: wanted, wrap: false };
    // Too wide even at the floor: wrap at the block's own size (a small
    // font AND wrapped lines would be the worst of both).
    return { fontPx: null, wrap: true };
}

// Box drawing (U+2500–257F) and the arrows/spaces a tree is indented with.
const BOX = /[\u2500-\u257F]/;
const LEAD = /^[\s\u3000\u2500-\u257F]*/;

/**
 * Split one line of a tree into its branch marks and its text.
 * `cont` is what the marks become on a wrapped continuation row: a branch
 * that goes on (├ │) stays a vertical bar, everything else is blank space
 * of the same width (`hide` = draw invisibly to keep the width).
 * @returns {{ lead: string, text: string, cont: Array<{ch: string, hide: boolean}> }}
 */
export function splitTreeLine(line) {
    const lead = (line.match(LEAD) || [''])[0];
    const text = line.slice(lead.length);
    const cont = [...lead].map((ch) => {
        if (ch === '│' || ch === '├' || ch === '┃' || ch === '┣') return { ch: ch === '├' ? '│' : ch === '┣' ? '┃' : ch, hide: false };
        return { ch, hide: !/\s|\u3000/.test(ch) };
    });
    return { lead, text, cont };
}

/**
 * A block is drawn as a tree (wrapped per line) when it has box drawing,
 * all of it in front of each line's text. 0.6.41: box drawing after the
 * text (`│ API │ ──▶ │ DB │`) is a diagram — wrapping breaks its frames,
 * and its frame rows (marks only) cannot wrap at all: it is left unwrapped
 * and scrolls sideways (the pop-out scales it to the window).
 */
export function isTreeText(text) {
    if (!BOX.test(text)) return false;
    return text.split('\n').every((line) => !BOX.test(splitTreeLine(line).text));
}

// The <code> of each wrapped block as it was before wrapping (restored
// before every fit, so a resize re-measures the real text).
const original = new WeakMap();

function unwrap(pre, text) {
    if (original.has(text)) {
        text.replaceChildren(...original.get(text));
        original.delete(text);
    }
    pre.classList.remove('code-wrap');
}

function wrapTree(text, doc) {
    original.set(text, [...text.childNodes]);
    const lines = text.textContent.replace(/\n$/, '').split('\n');
    const rows = lines.map((line) => {
        const { lead, text: rest, cont } = splitTreeLine(line);
        const row = doc.createElement('span');
        row.className = 'code-wrap-line';
        const leadBox = doc.createElement('span');
        leadBox.className = 'code-wrap-lead';
        const first = doc.createElement('span');
        first.textContent = lead;
        const more = doc.createElement('span');
        more.className = 'code-wrap-cont';
        more.setAttribute('aria-hidden', 'true');
        // enough continuation rows for any wrap; the box clips the rest
        for (let i = 0; i < 12; i++) {
            for (const c of cont) {
                if (c.hide) {
                    const h = doc.createElement('span');
                    h.className = 'hide';
                    h.textContent = c.ch;
                    more.append(h);
                } else {
                    more.append(c.ch);
                }
            }
            more.append('\n');
        }
        leadBox.append(first, more);
        const body = doc.createElement('span');
        body.className = 'code-wrap-text';
        body.textContent = rest || '​';
        row.append(leadBox, body);
        return row;
    });
    text.replaceChildren(...rows);
}

/**
 * Fit every code block under `root` (not mermaid) to its box.
 * Idempotent: undoes its own previous fit first.
 * @param {Element} root
 * @param {{ min?: number }} [opts] the font floor (CODE_FIT_MIN_PX)
 */
export function fitCodeBlocks(root, { min = CODE_FIT_MIN_PX } = {}) {
    for (const pre of root.querySelectorAll('.markdown-body pre')) {
        const text = pre.querySelector('code') || pre;
        if (text.classList.contains('language-mermaid')) continue;
        unwrap(pre, text);
        text.style.removeProperty('font-size');
        const cs = getComputedStyle(pre);
        const pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
        const { fontPx, wrap } = fitCodeFont({
            base: parseFloat(getComputedStyle(text).fontSize),
            natural: pre.scrollWidth - pad,
            available: pre.clientWidth - pad,
            min
        });
        // important: a document's own <style> may pin the font with !important
        if (fontPx !== null) text.style.setProperty('font-size', fontPx + 'px', 'important');
        if (!wrap) continue;
        const content = text.textContent;
        if (BOX.test(content) && !isTreeText(content)) continue; // a diagram
        pre.classList.add('code-wrap');
        if (isTreeText(content)) wrapTree(text, pre.ownerDocument);
    }
}
