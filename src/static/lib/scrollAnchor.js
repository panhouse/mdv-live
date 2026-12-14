/**
 * MDV - keep the reader's place across a style change (0.6.30).
 *
 * A style swap (`mdv style`, 0.6.29) changes every font size and margin
 * above the reader's place; the same scrollTop then shows another part and
 * the other side loses the line they were reading. So the place is kept by
 * element, not by number: the block that was at the top of the view comes
 * back to the same height after the swap.
 */

/**
 * The first block of `root` whose bottom is below the top of `scroller`'s
 * view, and how far its top is from that view top (px).
 * @param {Element} scroller the element that scrolls (or document.scrollingElement)
 * @param {Element} root     the document container (its children are the blocks)
 * @returns {{ el: Element, offset: number } | null}
 */
export function captureAnchor(scroller, root) {
    if (!scroller || !root) return null;
    const top = viewTop(scroller);
    for (const el of root.children) {
        const r = el.getBoundingClientRect();
        if (r.height === 0 && r.width === 0) continue;
        if (r.bottom > top + 1) return { el, offset: r.top - top };
    }
    return null;
}

/** Scroll so `anchor.el` is again `anchor.offset` px from the view top. */
export function restoreAnchor(scroller, anchor) {
    if (!scroller || !anchor || !anchor.el.isConnected) return;
    const delta = anchor.el.getBoundingClientRect().top - viewTop(scroller) - anchor.offset;
    // under 2px is rounding (fractional rects vs an integer scrollTop), not
    // a move — leave the scroll alone so a style that moves nothing keeps it
    if (Math.abs(delta) > 2) scroller.scrollTop += delta;
}

/**
 * Run `change` (sync) keeping the place; restores again on the next two
 * frames, after the layout that follows the change (code blocks re-fit,
 * fonts) has settled.
 */
export function keepPlace(scroller, root, change) {
    const anchor = captureAnchor(scroller, root);
    change();
    if (!anchor) return;
    restoreAnchor(scroller, anchor);
    requestAnimationFrame(() => {
        restoreAnchor(scroller, anchor);
        requestAnimationFrame(() => restoreAnchor(scroller, anchor));
    });
}

function viewTop(scroller) {
    const doc = scroller.ownerDocument;
    if (scroller === doc.scrollingElement || scroller === doc.documentElement) return 0;
    return scroller.getBoundingClientRect().top;
}
