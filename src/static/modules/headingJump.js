/**
 * MDV - Jump to a heading by its text (0.6.18, `mdv show --heading`).
 *
 * Used by the WebSocket `show` message (modules/websocket.js) and the
 * initial `?heading=` query (app.js). Exact text match first, then the
 * first heading that contains the text — so `--heading 話の筋` finds
 * 「第3回（12/14）話の筋」 too. 0.8.0: with an index (`headingIndex`, the
 * CLI sends it when the text is not unique) the n-th heading with exactly
 * that text, or none.
 */
import { elements } from './dom.js';
import { state } from './state.js';
import { HEADING_SELECTOR } from '../lib/blockPopout.js';
import { goToSlide } from './marpState.js';

export function findHeading(root, text, index) {
    const wanted = String(text || '').trim();
    if (!wanted) return null;
    const headings = [...root.querySelectorAll(HEADING_SELECTOR)];
    if (Number.isInteger(index)) return headings.filter((h) => h.textContent.trim() === wanted)[index] || null;
    return headings.find((h) => h.textContent.trim() === wanted)
        || headings.find((h) => h.textContent.includes(wanted))
        || null;
}

/**
 * Scroll the open document to the heading. Deferred one task: opening or
 * switching a tab restores the tab's saved scrollTop in a setTimeout(0)
 * (modules/tabs.js renderActive), which would otherwise undo this jump.
 * @returns {Promise<boolean>} whether the heading was found
 */
export async function jumpToHeading(text, slideIndex, index) {
    // The file's own CSS arrives asynchronously and changes heading
    // positions — scroll only after it is applied (modules/pdfStyle.js).
    await state.docStyleReady.catch(() => {});
    return new Promise((resolve) => {
        setTimeout(() => {
            // 0.6.20: on a Marp deck with the slide the CLI found the
            // markdown heading on, look on that slide only.
            const slides = [...elements.content.querySelectorAll('.marpit > svg[data-marpit-svg]')];
            const root = slides.length && Number.isInteger(slideIndex) ? slides[slideIndex] : elements.content;
            const heading = root ? findHeading(root, text, index) : null;
            if (!heading) return resolve(false);
            // 0.6.19: a heading on a Marp slide other than the shown one is
            // hidden — turn to that slide (the deck has no scroll position).
            const slide = heading.closest('svg[data-marpit-svg]');
            if (slide) {
                const index = slides.indexOf(slide);
                if (index < 0 || !goToSlide(index)) return resolve(false);
                return resolve(true);
            }
            heading.scrollIntoView({ block: 'start' });
            heading.classList.add('search-jump-flash');
            setTimeout(() => heading.classList.remove('search-jump-flash'), 1500);
            resolve(true);
        }, 0);
    });
}
