/**
 * MDV - links on the screens shown to the other side (0.6.33).
 *
 * The present window (`?view=present`, also the Pop out button's window)
 * and the pop-out of one part show one document only. A link to this
 * server — relative, `/…`, `?path=…`, or an absolute
 * `http://localhost:<port>/…` — would open the ordinary viewer there, with
 * the file list and another customer's file; it is stopped. A link to
 * another host opens in a new tab (the shared window stays on the
 * document). `#anchor` and mailto:/tel: are left to the browser.
 */
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '0.0.0.0']);

/**
 * @param {string} href - the link's href as written
 * @param {string} base - the page's URL
 * @returns {'anchor'|'same-server'|'external'|'mail'|'blocked'}
 */
export function classifyLink(href, base) {
    if (typeof href !== 'string' || !href.trim()) return 'blocked';
    if (href.startsWith('#')) return 'anchor';
    let url;
    let page;
    try {
        url = new URL(href, base);
        page = new URL(base);
    } catch {
        return 'blocked';
    }
    if (url.protocol === 'http:' || url.protocol === 'https:') {
        if (url.origin === page.origin || url.hostname === page.hostname || LOOPBACK.has(url.hostname)) return 'same-server';
        return 'external';
    }
    if (url.protocol === 'mailto:' || url.protocol === 'tel:') return 'mail';
    return 'blocked';
}

/**
 * A click / middle-click handler for a shared screen's document. Call from
 * a `click` and an `auxclick` listener.
 * @returns {boolean} true when the link was handled here (stopped or sent to a new tab)
 */
export function guardSharedLink(event, base) {
    const link = event.target && event.target.closest ? event.target.closest('a[href]') : null;
    if (!link) return false;
    const href = link.getAttribute('href');
    const kind = classifyLink(href, base);
    if (kind === 'anchor' || kind === 'mail') return false;
    // a middle-click on another site already opens a new tab
    if (kind === 'external' && event.type === 'auxclick') return false;
    event.preventDefault();
    if (kind === 'external') window.open(new URL(href, base).href, '_blank', 'noopener');
    return true;
}
