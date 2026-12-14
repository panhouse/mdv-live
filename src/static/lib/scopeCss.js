/**
 * MDV - scope a document style's CSS to the rendered document (0.6.18,
 * moved here 0.6.19 so the pop-out window uses the same rule).
 *
 * `html` / `body` / `:root` become the document container; every other selector is
 * prefixed with it, so a style never restyles the viewer's own chrome.
 */
export const DOC_SCOPE = '.markdown-body.pdf-style-preview';

// `html`, `:root`, `body` at the start of a selector (`html body h1`,
// `html > body`): the rest of the selector, or null when it does not start so.
const ROOT = /^(?:html|:root|body)(?=$|[\s>+~])/i;
function afterRootLead(selector) {
    let rest = selector;
    let found = false;
    let m;
    while ((m = ROOT.exec(rest))) {
        found = true;
        rest = rest.slice(m[0].length);
        const next = rest.replace(/^\s*>?\s*/, '');
        if (!ROOT.test(next)) break;
        rest = next;
    }
    return found ? rest.trim() : null;
}

export function scopeCss(cssText, scope = DOC_SCOPE) {
    const withoutComments = String(cssText || '').replace(/\/\*[\s\S]*?\*\//g, '');
    return withoutComments.replace(/([^{}]+)\{/g, (match, selectorText) => {
        const selectors = selectorText.trim();
        if (!selectors || selectors.startsWith('@')) return match;
        const scopedSelectors = selectors.split(',').map((selector) => {
            const trimmed = selector.trim();
            if (trimmed.startsWith(scope)) return trimmed;
            // 0.6.33: `html` is the document too (a contract's Mincho and
            // size are on `html {}`) — and a selector that starts at the
            // page (`html body h1`, `body > p`) starts at the document box.
            const rest = afterRootLead(trimmed);
            if (rest !== null) return rest ? `${scope} ${rest}` : scope;
            return `${scope} ${trimmed}`;
        });
        return `${scopedSelectors.join(', ')} {`;
    });
}
