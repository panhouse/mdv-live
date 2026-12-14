/**
 * MDV - Pop-out buttons on rendered code blocks and headings (0.6.18).
 *
 * Owner request: 「別ウィンドウでとりだしたい この部分だけ」 — a big
 * monospace block (e.g. a box-drawing logic tree), or a whole section
 * (heading + what follows it), should be viewable on its own in a
 * separate window that keeps following the file.
 *
 * ContentRenderer.render() calls attach() for markdown files right after
 * the server HTML is inserted. Each button carries an anchor (heading path
 * / section-local block, see lib/blockPopout.js) — never a document-wide
 * index, so edits above the part don't swap in another part.
 *
 * Code blocks: each <pre> is wrapped in `.pre-popout-wrap` (position:
 * relative) and the button sits in the wrapper, not in the <pre>: a button
 * inside a horizontally scrolling <pre> would scroll away with the text.
 * The <pre> itself (and its data-source-line, used by the Review surface)
 * is untouched; diffReview's _topLevelBlock() simply sees the wrapper as
 * the top-level block.
 *
 * Headings: the button is appended inside the heading (an icon only, so
 * the heading's text is unchanged).
 */
import {
    blockAnchor, outline, popoutKey, popoutUrl, popoutWindowSize, sectionAnchor, sectionNodes
} from '../lib/blockPopout.js';

const POPOUT_ICON = `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13.5 6H5.25A2.25 2.25 0 003 8.25v10.5A2.25 2.25 0 005.25 21h10.5A2.25 2.25 0 0018 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25"/></svg>`;

function makeButton(className, title, kind, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.title = title;
    btn.setAttribute('aria-label', title);
    btn.dataset.kind = kind;
    btn.innerHTML = POPOUT_ICON;
    btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        onClick();
    });
    return btn;
}

export const PopoutButtons = {
    /**
     * @param {Element} container - the element holding the server-rendered HTML
     * @param {string} path - rootDir-relative path of the file being shown
     */
    attach(container, path) {
        if (!container || !path) return;
        // Anchors first (lib/blockPopout.js outline), THEN touch the DOM.
        const { headings, blocks } = outline(container);

        blocks.forEach((block) => {
            const pre = block.el;
            const anchor = blockAnchor(block);
            const wrap = document.createElement('div');
            wrap.className = 'pre-popout-wrap';
            pre.replaceWith(wrap);
            wrap.appendChild(pre);
            wrap.appendChild(makeButton(
                'block-popout-btn',
                'このブロックだけ別ウィンドウで開く（元のファイルの変更に追従）',
                'block',
                () => {
                    const code = pre.querySelector('code') || pre;
                    this.open(path, anchor, code.scrollWidth, pre.scrollHeight);
                }
            ));
        });

        headings.forEach((heading) => {
            const el = heading.el;
            const anchor = sectionAnchor(heading);
            el.classList.add('has-section-popout');
            el.appendChild(makeButton(
                'section-popout-btn',
                'この見出しの節を別ウィンドウで開く（元のファイルの変更に追従）',
                'section',
                () => {
                    const nodes = sectionNodes(el);
                    const top = nodes[0].getBoundingClientRect().top;
                    const bottom = Math.max(...nodes.map((n) => n.getBoundingClientRect().bottom));
                    const width = Math.max(...nodes.map((n) => n.scrollWidth));
                    this.open(path, anchor, width, bottom - top);
                }
            ));
        });
    },

    open(path, anchor, contentWidth, contentHeight) {
        const { width, height } = popoutWindowSize(
            contentWidth, contentHeight,
            window.screen.availWidth || 1440, window.screen.availHeight || 900
        );
        const win = window.open(
            popoutUrl(path, anchor),
            'mdv-popout:' + popoutKey(path, anchor),
            `popup,width=${width},height=${height}`
        );
        if (win) win.focus();
        return win;
    }
};
