/**
 * MDV - Pop-out buttons on rendered code blocks (0.6.18).
 *
 * Owner request: 「別ウィンドウでとりだしたい この部分だけ」 — a big
 * monospace block (e.g. a box-drawing logic tree) should be viewable on
 * its own in a separate window that keeps following the file.
 *
 * ContentRenderer.render() calls attach() for markdown files right after
 * the server HTML is inserted (before mermaid replaces its <pre>s), so the
 * N used here matches lib/blockPopout.js's "N-th <pre> of the server HTML".
 *
 * Each <pre> is wrapped in `.pre-popout-wrap` (position: relative) and the
 * button sits in the wrapper, not in the <pre>: a button inside a
 * horizontally scrolling <pre> would scroll away with the text. The
 * <pre> itself (and its data-source-line, used by the Review surface) is
 * untouched; diffReview's _topLevelBlock() simply sees the wrapper as the
 * top-level block.
 */
import { isMermaidPre, popoutUrl, popoutWindowName, popoutWindowSize } from '../lib/blockPopout.js';

const POPOUT_ICON = `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13.5 6H5.25A2.25 2.25 0 003 8.25v10.5A2.25 2.25 0 005.25 21h10.5A2.25 2.25 0 0018 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25"/></svg>`;

export const PopoutButtons = {
    /**
     * @param {Element} container - the element holding the server-rendered HTML
     * @param {string} path - rootDir-relative path of the file being shown
     */
    attach(container, path) {
        if (!container || !path) return;
        const pres = container.querySelectorAll('pre');
        pres.forEach((pre, index) => {
            if (isMermaidPre(pre)) return;
            const wrap = document.createElement('div');
            wrap.className = 'pre-popout-wrap';
            pre.replaceWith(wrap);
            wrap.appendChild(pre);

            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'block-popout-btn';
            btn.title = 'このブロックだけ別ウィンドウで開く（元のファイルの変更に追従）';
            btn.setAttribute('aria-label', 'このブロックを別ウィンドウで開く');
            btn.dataset.block = String(index);
            btn.innerHTML = POPOUT_ICON;
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.open(path, index, pre);
            });
            wrap.appendChild(btn);
        });
    },

    open(path, index, pre) {
        const code = pre.querySelector('code') || pre;
        const { width, height } = popoutWindowSize(
            code.scrollWidth, pre.scrollHeight,
            window.screen.availWidth || 1440, window.screen.availHeight || 900
        );
        const win = window.open(
            popoutUrl(path, index),
            popoutWindowName(path, index),
            `popup,width=${width},height=${height}`
        );
        if (win) win.focus();
        return win;
    }
};
