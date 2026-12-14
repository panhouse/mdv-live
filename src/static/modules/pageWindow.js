/**
 * MDV - "open this page in its own window" (0.6.24).
 *
 * Owner: 「このページごとに別画面でる」. The toolbar button opens the active
 * file as the present view (`?view=present`: only the document, no bars,
 * follows the file) in a separate browser window. One window per file —
 * pressing again for the same file brings that window back.
 */
import { elements } from './dom.js';
import { state } from './state.js';
import { PRESENT_PARAM } from './presentView.js';

export function pageWindowUrl(path) {
    return '/?' + new URLSearchParams({ path, view: PRESENT_PARAM }).toString();
}

export const PageWindow = {
    init() {
        const btn = elements.pageWindowBtn;
        if (!btn) return;
        btn.addEventListener('click', () => this.open());
    },

    open() {
        const tab = state.tabs[state.activeTabIndex];
        if (!tab) return null;
        const w = Math.min(1200, Math.floor((window.screen.availWidth || 1440) * 0.9));
        const h = Math.floor((window.screen.availHeight || 900) * 0.9);
        const win = window.open(pageWindowUrl(tab.path), 'mdv-page:' + tab.path, `popup,width=${w},height=${h}`);
        if (win) win.focus();
        return win;
    }
};
