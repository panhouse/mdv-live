/**
 * MDV - scope a document style's CSS to the rendered document (0.6.18,
 * moved here 0.6.19 so the pop-out window uses the same rule).
 *
 * `body` / `:root` become the document container; every other selector is
 * prefixed with it, so a style never restyles the viewer's own chrome.
 */
export const DOC_SCOPE = '.markdown-body.pdf-style-preview';

export function scopeCss(cssText, scope = DOC_SCOPE) {
    const withoutComments = String(cssText || '').replace(/\/\*[\s\S]*?\*\//g, '');
    return withoutComments.replace(/([^{}]+)\{/g, (match, selectorText) => {
        const selectors = selectorText.trim();
        if (!selectors || selectors.startsWith('@')) return match;
        const scopedSelectors = selectors.split(',').map((selector) => {
            const trimmed = selector.trim();
            if (trimmed === ':root' || trimmed === 'body') return scope;
            if (trimmed.startsWith(scope)) return trimmed;
            return `${scope} ${trimmed}`;
        });
        return `${scopedSelectors.join(', ')} {`;
    });
}
