/**
 * MDV - "Present" view (0.6.18, the window `mdv show` opens).
 *
 * Owner: 「相手にスタイルありの md を表示するのに特化」. A window opened by
 * `mdv show` (URL `?view=present`) shows only the document in its style,
 * centred and as wide as the window allows. It is safe to share the screen:
 *
 *  - the file list is never fetched (not just hidden — no other file or
 *    customer name reaches this page at all), and the sidebar cannot be
 *    unfolded; ⌘K search, links to other files and unread badges are off;
 *  - Review marks (struck-through deleted lines) and Marp speaker notes
 *    are never drawn;
 *  - one document at a time (tabs.js keeps a single tab), no tab bar, no
 *    edit / style / review / upload / shutdown buttons, no "Connected";
 *  - a wide code block (a logic tree) is never cut on the right and never
 *    wrapped: its font shrinks to the box (lib/codeFit.js), and only below
 *    the floor does it scroll sideways.
 *
 * A window opened the ordinary way (`mdv <folder>`) is unchanged.
 * The view survives the URL rewrites tabs make (utils.updateUrlPath keeps
 * `view=present` while this is on).
 */
import { elements } from './dom.js';
import { fitCodeFont } from '../lib/codeFit.js';

export const PRESENT_PARAM = 'present';

const noop = () => {};
const noopAsync = async () => {};

export const PresentView = {
    on: false,
    _fitQueued: false,

    /** Call once at bootstrap, before the file tree loads. */
    init(search = window.location.search) {
        this.on = new URLSearchParams(search).get('view') === PRESENT_PARAM;
        if (!this.on) return;
        document.body.classList.add('present-mode');
        elements.sidebar.classList.add('collapsed');
    },

    /**
     * Close everything that would bring another file's name into this
     * window. Called from app.js after its own wraps, so it replaces those
     * too. Managers are passed in (setter-injection style) to avoid imports
     * that would make this module depend on the whole app.
     */
    seal({ fileTree, search, unread, sidebar, review, editor }) {
        if (!this.on) return;
        for (const m of ['load', 'update', 'expandDirectory', 'loadMore', 'expandToPath']) {
            fileTree[m] = noopAsync;
        }
        fileTree.scheduleRefresh = noop;
        search.open = noop;
        unread.decorate = noop;
        unread.handleFilesChanged = noop;
        unread.openNextUnread = noop;
        sidebar.toggle = noop;
        // No review marks (a deleted line, a customer name in it, would come
        // back struck through) even if Review was left ON in this browser.
        review.isOn = () => false;
        // 0.6.20: no ⌘E — the raw text (a Marp deck's speaker notes, the
        // front matter) is not for the other side.
        editor.toggle = noopAsync;
        editor.show = noopAsync;
        this._watchCodeBlocks();
    },

    // ---- wide code blocks ---------------------------------------------

    _watchCodeBlocks() {
        const queue = () => this.queueFit();
        // Every render path (tab open, live update, refresh on focus, the
        // doc style arriving in <head>) ends in a DOM change of these two.
        new MutationObserver(queue).observe(elements.content, { childList: true, subtree: true });
        new MutationObserver(queue).observe(document.head, { childList: true });
        window.addEventListener('resize', queue);
        if (document.fonts && document.fonts.ready) document.fonts.ready.then(queue);
    },

    queueFit() {
        if (this._fitQueued) return;
        this._fitQueued = true;
        requestAnimationFrame(() => {
            this._fitQueued = false;
            this.fitCodeBlocks(elements.content);
        });
    },

    fitCodeBlocks(root) {
        for (const pre of root.querySelectorAll('.markdown-body pre')) {
            const text = pre.querySelector('code') || pre;
            if (text.classList.contains('language-mermaid')) continue;
            text.style.removeProperty('font-size');
            pre.classList.remove('present-code-scroll');
            const cs = getComputedStyle(pre);
            const pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
            const { fontPx, scroll } = fitCodeFont({
                base: parseFloat(getComputedStyle(text).fontSize),
                natural: pre.scrollWidth - pad,
                available: pre.clientWidth - pad
            });
            // important: a document's own <style> may pin the font with !important
            if (fontPx !== null) text.style.setProperty('font-size', fontPx + 'px', 'important');
            if (scroll) pre.classList.add('present-code-scroll');
        }
    }
};
