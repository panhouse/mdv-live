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

// Ignore leading comments on every selector (including :root after a comma).
const LEADING = /^(?:\s|\/\*[\s\S]*?\*\/|<!--|-->)+/;

function scopedSelector(selector, scope) {
    if (selector.startsWith(scope)) return selector;
    const rest = afterRootLead(selector);
    if (rest === '') return scope;
    return `${scope} ${rest ?? selector}`;
}

// Only delimiters at rule level matter. In particular, a data URL may
// contain semicolons and :has() and attribute values may contain commas.
function* delimiters(css) {
    let quote = '';
    let depth = 0;
    for (let i = 0; i < css.length; i++) {
        const c = css[i];
        if (c === '\\') {
            i++;
        } else if (quote) {
            if (c === quote || c === '\n' || c === '\r' || c === '\f') quote = '';
        } else if (c === '"' || c === "'") {
            quote = c;
        } else if (c === '/' && css[i + 1] === '*') {
            const end = css.indexOf('*/', i + 2);
            if (end < 0) return;
            i = end + 1;
        } else if (c === '(' || c === '[') {
            depth++;
        } else if (c === ')' || c === ']') {
            if (depth) depth--;
        } else if (!depth && ',;{}'.includes(c)) {
            yield i;
        }
    }
}

export function scopeCss(cssText, scope = DOC_SCOPE) {
    const css = String(cssText || '');
    let output = '';
    let start = 0;
    let rawDepth = 0;
    const commas = [];
    for (const i of delimiters(css)) {
        const c = css[i];
        // Declarations (including native nested selectors) and keyframe
        // steps belong to the enclosing rule, not to a new selector list.
        if (rawDepth) {
            if (c === '{') rawDepth++;
            if (c === '}' && --rawDepth === 0) {
                output += css.slice(start, i + 1);
                start = i + 1;
            }
            continue;
        }
        if (c === ',') {
            commas.push(i);
            continue;
        }
        const head = css.slice(start, i).replace(LEADING, '');
        if (c === ';') {
            // A statement ends here, before the next selector. Imported
            // sheets would bypass scoping. Drop escaped at-keywords too.
            if (!/^@(?:import\b|[\w-]*\\)/i.test(head)) output += head + ';';
        } else if (c === '}') {
            output += '}';
        } else if (head.startsWith('@')) {
            output += head + '{';
            // Group rules (@media, @supports, @container, @layer, …)
            // contain more rules. Descriptor blocks do not.
            if (/^@(?:font-face|page|property|counter-style|(?:-\w+-)?keyframes)\b/i.test(head)) rawDepth = 1;
        } else {
            const selectors = [];
            for (const end of [...commas, i]) {
                selectors.push(scopedSelector(css.slice(start, end).replace(LEADING, '').trimEnd(), scope));
                start = end + 1;
            }
            output += selectors.join(', ') + ' {';
            rawDepth = 1;
        }
        commas.length = 0;
        start = i + 1;
    }
    // Do not pass through an unterminated @import at EOF.
    return rawDepth ? output + css.slice(start) : output;
}

export function scopeInlineStyles(root) {
    for (const style of root.querySelectorAll('style')) {
        style.textContent = scopeCss(style.textContent);
    }
}
