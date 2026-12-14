/**
 * MDV - "Present" view (0.6.18, the window `mdv show` opens).
 *
 * Owner: 「相手にスタイルありの md を表示するのに特化」. A window opened by
 * `mdv show` (URL `?view=present`) shows only the document in its style:
 * the file list is folded (and not rendered at all while folded, so other
 * files' / customers' names never appear when the screen is shared), no
 * tab bar, no edit / upload / review / shutdown buttons. The sidebar
 * toggle button and its shortcut still unfold the list on purpose.
 *
 * A window opened the ordinary way (`mdv <folder>`) is unchanged.
 * The view survives the URL rewrites tabs make (utils.updateUrlPath keeps
 * `view=present` while this is on).
 */
import { elements } from './dom.js';

export const PRESENT_PARAM = 'present';

export const PresentView = {
    on: false,

    /** Call once at bootstrap, before the file tree loads. */
    init(search = window.location.search) {
        this.on = new URLSearchParams(search).get('view') === PRESENT_PARAM;
        if (!this.on) return;
        document.body.classList.add('present-mode');
        elements.sidebar.classList.add('collapsed');
    }
};
