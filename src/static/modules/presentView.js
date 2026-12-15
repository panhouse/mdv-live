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
 *  - Marp speaker notes are never drawn; Review marks (struck-through
 *    deleted lines) only after Review is turned on in this window — it
 *    starts OFF every time and ignores the ordinary window's setting
 *    (0.8.2, the bar at the bottom right: presentReviewBar.js);
 *  - one document at a time (tabs.js keeps a single tab), no tab bar, no
 *    edit / style / review / upload / shutdown buttons, no "Connected";
 *  - a wide code block (a logic tree) is never cut on the right and never
 *    needs a sideways scroll: its font shrinks a little to the box, and
 *    below the floor it wraps, a tree keeping its branch marks
 *    (lib/codeFit.js, 0.6.30);
 *  - 0.8.1: never the "Select a file" screen — it points at a sidebar and
 *    an ⌘E this window does not have (岡本「なんも操作できんしこれ」). With
 *    no document left (⌘W, a file that cannot be opened) the window
 *    closes itself; if the browser refuses, one sentence says so (end()).
 *
 * A window opened the ordinary way (`mdv <folder>`) is unchanged.
 * The view survives the URL rewrites tabs make (utils.updateUrlPath keeps
 * `view=present` while this is on).
 */
import { elements } from './dom.js';
import { fitCodeBlocks } from '../lib/codeFit.js';

export const PRESENT_PARAM = 'present';

export const ENDED_TEXT = {
    closed: 'この文書は閉じられました。このウィンドウを閉じてください。',
    notOpened: 'この文書を開けませんでした。このウィンドウを閉じてください。'
};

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
        // index.html ships the welcome in #content — not here (0.8.1).
        elements.content.replaceChildren();
    },

    /**
     * 0.8.1: no document to show any more. Draw the one sentence first, then
     * ask the browser to close the window (a script-opened popup and a
     * Chromium `--app` window closed in testing); a refused one keeps the
     * sentence.
     * @param {'closed'|'notOpened'} reason
     */
    end(reason) {
        const p = document.createElement('p');
        p.className = 'present-ended';
        p.textContent = ENDED_TEXT[reason];
        elements.content.replaceChildren(p);
        if (reason === 'closed') window.close();
    },

    /**
     * Close everything that would bring another file's name into this
     * window. Called from app.js after its own wraps, so it replaces those
     * too. Managers are passed in (setter-injection style) to avoid imports
     * that would make this module depend on the whole app.
     */
    seal({ fileTree, search, unread, sidebar, review, editor, presenter, diff, content }) {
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
        // back struck through) even if Review was left ON in this browser:
        // 0.8.2 — Review here starts OFF and is this window's own; only
        // turning it on in this window's bar draws marks.
        review.windowOnly();
        // 0.6.20: no ⌘E — the raw text (a Marp deck's speaker notes, the
        // front matter) is not for the other side.
        editor.toggle = noopAsync;
        editor.show = noopAsync;
        // 0.6.41: no Presenter View either (its button and P) — it shows
        // the speaker notes this window never draws.
        presenter.open = noop;
        // 0.7.5: no review marks are drawn here, so no GET /api/diff either
        // (it ran on every open and every live update). 0.8.2: still none
        // while Review is OFF; turning it ON runs the check once and from
        // then on as the ordinary window does.
        const refresh = diff.refresh.bind(diff);
        const seed = diff._seedBaseline.bind(diff);
        diff.refresh = () => (review.isOn() ? refresh() : Promise.resolve());
        diff._seedBaseline = (path, hash) => { if (review.isOn()) seed(path, hash); };
        review.onChange((on) => { if (on) diff.refresh(); });
        // 0.8.1: the last (only) tab closed — ⌘W — ends this window.
        content.showWelcome = () => this.end('closed');
        this._watchCodeBlocks();
    },

    // ---- wide code blocks ---------------------------------------------

    _watchCodeBlocks() {
        const queue = () => this.queueFit();
        // Every render path (tab open, live update, refresh on focus, the
        // doc style arriving in <head>) ends in a DOM change of these two.
        this._observers = [
            new MutationObserver(queue),
            new MutationObserver(queue)
        ];
        this._observers[0].observe(elements.content, { childList: true, subtree: true });
        this._observers[1].observe(document.head, { childList: true });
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
        fitCodeBlocks(root);
        // A wrapped tree is rebuilt as rows — our own DOM change, not a new
        // render: drop it so the observers do not fit again in a loop.
        for (const o of this._observers || []) o.takeRecords();
    }
};
