/**
 * MDV - Review and ✓ 確認 in the present window (0.8.2).
 *
 * Owner: 「reviewモードと確認ボタンを、別ウィンドウのpop upだとしても、
 * したのほうとかにつけられるといいかも … marp の下の右下にある消せるボタン
 * と一緒に」. The present window (`?view=present`, presentView.js) has no
 * toolbar, so the toolbar's own two buttons (#reviewModeToggle,
 * #diffConfirmBtn — same elements, same handlers, same shown/disabled rules
 * from reviewMode.js / diffReview.js) are moved into a small bar at the
 * bottom right with the Marp nav's look (`.marp-nav`), with its × (hide)
 * and N (show again). It can be dragged like the deck's nav (barDrag.js, 0.8.3):
 *
 *  - a Marp deck: into the deck's own `.marp-nav`, before its × — one bar,
 *    not two. contentRenderer.js rebuilds that nav on every render, so they
 *    are moved again each time the content changes;
 *  - any other document: into a bar of our own (`.present-review-bar`),
 *    kept on <body> so a re-render of #content does not remove it.
 *
 * What Review does here (starts OFF, the window's own state, no
 * /api/diff while OFF) is presentView.js's seal(); this module only places
 * the buttons. An ordinary window is untouched (init() returns).
 */
import { elements } from './dom.js';
import { state } from './state.js';
import { attachBarDrag } from './barDrag.js';

const CLOSE_ICON = `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
</svg>`;

export const PresentReviewBar = {
    _bar: null,

    /** @param {{ on: boolean }} present - PresentView (after its init()). */
    init(present) {
        if (!present.on) return;
        const bar = document.createElement('div');
        bar.className = 'marp-nav present-review-bar';
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'marp-close-nav';
        close.title = 'Hide (N to show)';
        close.innerHTML = CLOSE_ICON;
        close.addEventListener('click', () => bar.classList.add('hidden'));
        bar.append(close);
        this._bar = bar;
        attachBarDrag(bar);
        this._place();
        new MutationObserver(() => this._place()).observe(elements.content, { childList: true });
        document.addEventListener('keydown', (e) => this._onKey(e));
    },

    _buttons() {
        return [elements.reviewModeToggle, elements.diffConfirmBtn].filter(Boolean);
    },

    _deckNav() {
        return elements.content.querySelector(':scope > .marp-nav');
    },

    /** Put the two buttons in the deck's nav if there is one, else in ours. */
    _place() {
        const deckNav = this._deckNav();
        const host = deckNav || this._bar;
        const before = host.querySelector(':scope > .marp-close-nav');
        for (const btn of this._buttons()) {
            if (btn.parentElement !== host) host.insertBefore(btn, before);
        }
        if (deckNav) {
            this._bar.remove();
        } else if (!this._bar.isConnected) {
            document.body.append(this._bar);
        }
    },

    /** N toggles our bar; a deck's nav has its own N (contentRenderer.js). */
    _onKey(e) {
        if (e.key !== 'n' && e.key !== 'N') return;
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if (!this._bar.isConnected || this._deckNav()) return;
        if (state.isEditMode || !elements.dialogOverlay.classList.contains('hidden')) return;
        e.preventDefault();
        this._bar.classList.toggle('hidden');
    }
};
