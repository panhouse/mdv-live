/**
 * MDV - drag the small bottom-right bar (0.8.3).
 *
 * The one home of "the bar can be dragged": the Marp nav (contentRenderer.js,
 * ordinary and present window, fullscreen or not) and the present window's
 * own bar for a non-Marp document (presentReviewBar.js) both call
 * attachBarDrag(). Grab the bar anywhere but a button; it never leaves the
 * viewport.
 *
 * The place is the window's, kept in memory only (never localStorage): a
 * window shows one bar at a time, and the Marp nav is rebuilt on every
 * render, so a new bar takes the last place. A window resize pulls it back
 * inside.
 */

/** @type {{ left: number, top: number } | null} */
let place = null;
/** Bars on screen now (a Marp nav leaves when its signal aborts). */
const bars = new Set();
let resizeBound = false;

function clampTo(bar, left, top) {
    return {
        left: Math.max(0, Math.min(window.innerWidth - bar.offsetWidth, left)),
        top: Math.max(0, Math.min(window.innerHeight - bar.offsetHeight, top))
    };
}

function apply(bar) {
    if (!place) return;
    place = clampTo(bar, place.left, place.top);
    bar.style.left = place.left + 'px';
    bar.style.top = place.top + 'px';
    bar.style.right = 'auto';
    bar.style.bottom = 'auto';
    bar.style.transform = 'none';
}

function onResize() {
    for (const bar of bars) if (bar.isConnected) apply(bar);
}

/**
 * @param {HTMLElement} bar
 * @param {{ signal?: AbortSignal }} [opts] - aborts the document handlers
 *   (the Marp nav is replaced on every render).
 */
export function attachBarDrag(bar, { signal } = {}) {
    bars.add(bar);
    signal?.addEventListener('abort', () => bars.delete(bar));
    apply(bar);
    if (!resizeBound) {
        window.addEventListener('resize', onResize);
        resizeBound = true;
    }

    let start = null;
    bar.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || e.target.closest('button')) return;
        const rect = bar.getBoundingClientRect();
        start = { x: e.clientX, y: e.clientY, left: rect.left, top: rect.top };
        bar.classList.add('dragging');
        e.preventDefault();
    }, { signal });

    document.addEventListener('mousemove', (e) => {
        if (!start) return;
        place = { left: start.left + e.clientX - start.x, top: start.top + e.clientY - start.y };
        apply(bar);
    }, { signal });

    document.addEventListener('mouseup', () => {
        if (!start) return;
        start = null;
        bar.classList.remove('dragging');
    }, { signal });
}
