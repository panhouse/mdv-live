/**
 * MDV - which server a window is showing (0.6.33).
 *
 * The server says its id first on every WebSocket connection
 * ({type:'server', id}: the served folder's fingerprint, src/server.js).
 * A window keeps the first id it learned; after a reconnect, another id
 * means another folder's server took the same port — the window then stops
 * (keeps what it shows, loads nothing) and says SERVER_CHANGED_TEXT, so a
 * screen shown to a customer never swaps to another customer's file of the
 * same name. DOM-free (tests/test-present-safety.js).
 */
export const SERVER_CHANGED_TEXT = '接続先が変わりました';

export function createServerIdentity() {
    let known = null;
    return {
        /** @returns {'first'|'same'|'changed'|'unknown'} */
        learn(id) {
            if (typeof id !== 'string' || !id) return 'unknown';
            if (known === null) { known = id; return 'first'; }
            return known === id ? 'same' : 'changed';
        }
    };
}
