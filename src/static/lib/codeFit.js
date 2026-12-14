/**
 * MDV - fit a code block's font to its box (0.6.19, present view).
 *
 * DOM-free so it can be unit-tested (tests/test-code-fit.js). A wide block
 * (a logic tree drawn with box-drawing characters) must never be cut on the
 * right on a shared screen and must never wrap (wrapping breaks the tree).
 * So: shrink the font until the longest line fits; below `min` stop
 * shrinking and let the block scroll sideways instead (`scroll: true`).
 */

/** Smallest font the present view shrinks a code block to, in px. */
export const CODE_FIT_MIN_PX = 10;

/**
 * @param {{ base: number, natural: number, available: number, min?: number }} m
 *   base      current font size of the code text (px)
 *   natural   width the longest line needs at `base` (px)
 *   available inner width of the block's box (px)
 * @returns {{ fontPx: number|null, scroll: boolean }}
 *   fontPx null = leave the font as it is (it already fits)
 */
export function fitCodeFont({ base, natural, available, min = CODE_FIT_MIN_PX }) {
    if (!(base > 0) || !(natural > 0) || !(available > 0) || natural <= available) {
        return { fontPx: null, scroll: false };
    }
    // 0.98: glyph widths do not scale perfectly linearly (hinting) — keep a
    // small margin so the last character is never clipped.
    const wanted = Math.floor(base * (available / natural) * 0.98 * 100) / 100;
    if (wanted >= min) return { fontPx: wanted, scroll: false };
    return { fontPx: Math.min(min, base), scroll: true };
}
