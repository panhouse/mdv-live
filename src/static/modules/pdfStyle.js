/**
 * MDV - the document's own style on screen (and for the PDF button).
 *
 * 0.6.27: the Style panel (CSS / PDF options path fields) is gone. The
 * style is decided by Claude Code only — `mdv show/pdf --style` (remembered
 * in .mdv/state.json), a `css:` in the front matter, or mdv.config.json —
 * and the screen follows it through GET /api/doc-style (same rule as
 * `mdv pdf`, src/styles/autoStyle.js). Nothing is read from localStorage.
 */
import { state } from './state.js';
import { elements } from './dom.js';
import { scopeCss } from '../lib/scopeCss.js';
import { keepPlace } from '../lib/scrollAnchor.js';
import { requestsStopped } from '../lib/apiClient.js';

// Which file the <style id="doc-style-css"> belongs to. 0.6.21: kept in
// memory, not as a data-path attribute — the present window is shown to the
// other side and its DOM must not carry folder names (dogfood 2026-12-14).
const docStyleOwner = new WeakMap();

export const PdfStyleManager = {
    // ---- 0.6.18: the file's own style (GET /api/doc-style) -------------
    // Same rule as `mdv pdf` (src/styles/autoStyle.js): front matter `css:`,
    // else what `mdv show/pdf --style` remembered, else mdv.config.json,
    // else built-in.
    docStyleId: 'doc-style-css',
    docStyle: null, // {source, name, pdfOptions} of the active file, or null

    async syncDocStyle(tab) {
        const old = document.getElementById(this.docStyleId);
        // 0.6.20: another file's CSS comes off BEFORE this file's is fetched
        // — while it loads (or if it never does) the new document must not
        // wear the previous one (A社's `h1::before` on B社's page).
        if (old && (!tab || docStyleOwner.get(old) !== tab.path)) old.remove();
        if (!tab || tab.fileType !== 'markdown' || tab.isMarp) {
            if (old) old.remove();
            this.docStyle = null;
            return;
        }
        // 0.6.41: another folder's server now (lib/apiClient.js stopRequests)
        if (requestsStopped()) return;
        let data;
        try {
            const res = await fetch('/api/doc-style?path=' + encodeURIComponent(tab.path));
            data = await res.json();
        } catch (e) {
            console.error('doc style error:', e);
            return;
        }
        if (state.tabs[state.activeTabIndex] !== tab) return; // switched meanwhile
        const current = document.getElementById(this.docStyleId);
        // 0.6.30: a style swap keeps the block the reader was looking at at
        // the same height (lib/scrollAnchor.js), not the same scrollTop.
        const swap = (fn) => keepPlace(elements.content, elements.content.querySelector('.markdown-body'), fn);
        if (!data.ok) {
            if (current) swap(() => current.remove());
            this.docStyle = { source: data.code === 'STYLE_UNDECIDED' ? 'undecided' : 'error', name: null };
            if (data.code === 'STYLE_NOT_FOUND') {
                // 0.6.19: never a path on screen (the CLI's JSON has details)
                elements.statusText.textContent = 'Style not found';
                setTimeout(() => { elements.statusText.textContent = 'Connected'; }, 4500);
            }
            return;
        }
        this.docStyle = { source: data.source, name: data.name, pdfOptions: !!data.pdfOptions };
        if (!data.cssText) {
            if (current) swap(() => current.remove());
            return;
        }
        // 0.6.19: compare the CSS itself — two styles with the same name
        // and length (A/report.css, B/report.css) are different styles.
        const scoped = this.scopeCss(data.cssText);
        if (current && current.textContent === scoped) return; // unchanged: no flicker
        const style = document.createElement('style');
        style.id = this.docStyleId;
        style.dataset.name = data.name || '';
        docStyleOwner.set(style, tab.path);
        style.textContent = scoped;
        swap(() => {
            if (current) current.replaceWith(style);
            else document.head.appendChild(style);
        });
    },

    /** The print button should ask the server for the file's own style. */
    shouldUseDocStylePdf() {
        // 0.6.19: undecided / error → the ordinary print path (as before
        // 0.6.18), not a server PDF that fails with STYLE_UNDECIDED.
        // 0.6.27: PDF options alone (mdv.config.json `pdfOptions`, front
        // matter `pdf-options:`) also go to the server — they used to reach
        // it through the Style panel.
        const s = this.docStyle;
        if (!s || ['default', 'undecided', 'error'].includes(s.source)) return false;
        return s.name !== 'default' || s.pdfOptions;
    },

    scopeCss(cssText) {
        return scopeCss(cssText);
    }
};
