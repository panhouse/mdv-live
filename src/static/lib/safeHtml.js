/**
 * Keep a shown document's HTML, drop what would run as script in the
 * viewer's origin (0.7.4).
 *
 * The viewer keeps a document's raw HTML (markdown-it `html: true`, Marp),
 * and its write routes only check that a request comes from the viewer's
 * own origin — so an `<img onerror>` in a .md used to delete files. Every
 * place that puts a server-rendered document into the page goes through
 * here. Parsing happens in a <template> (an inert document: nothing loads,
 * no handler fires), the browser's own parser decides what is an attribute
 * (no regex), and only then are the nodes adopted into the page.
 *
 * Removed: <script>/<base> elements, every on* attribute, form
 * action/formaction (the server also accepts urlencoded bodies), and a URL
 * attribute (href, src, xlink:href, poster, data...) whose value starts with
 * javascript:/vbscript: — also an SVG <animate>/<set> that would put one
 * into href. Text that only mentions javascript: (an input's value, a title)
 * stays. An iframe's srcdoc stays (a sample to show) but the iframe gets an
 * empty sandbox: no script, its own origin. Everything else — classes,
 * inline styles, <style>, iframes to other sites, SVG — stays.
 * Pages served under /raw/ are handled by the server (a CSP sandbox header).
 */

const DROP_ELEMENTS = 'script, base';
const DROP_ATTRS = new Set(['action', 'formaction']);
/** Attributes whose value the browser follows as a URL. */
const URL_ATTRS = new Set([
  'href', 'src', 'xlink:href', 'poster', 'data', 'background', 'cite',
  'longdesc', 'lowsrc', 'dynsrc', 'codebase', 'formaction', 'action'
]);
/** SVG animation values that become the animated attribute's value. */
const ANIMATION_VALUE_ATTRS = new Set(['to', 'from', 'values', 'by']);
// Browsers ignore ASCII whitespace/control characters in and around a URL
// scheme ("  java\tscript:"), so compare with those removed.
const IGNORED_IN_SCHEME = /[\u0000-\u0020]/g;
const SCRIPT_URL = /^(?:javascript|vbscript):/i;
// an animation value list ("a;javascript:...") — any item that is one
const SCRIPT_URL_ITEM = /(?:^|;)(?:javascript|vbscript):/i;

function isScriptUrl(value) {
  return SCRIPT_URL.test(value.replace(IGNORED_IN_SCHEME, ''));
}

/**
 * Strip active content from every element under `root` in place.
 * @param {ParentNode} root - an element, a DocumentFragment or a Document
 */
export function stripActiveContent(root) {
  root.querySelectorAll(DROP_ELEMENTS).forEach((el) => el.remove());
  root.querySelectorAll('*').forEach((el) => {
    const animatesUrl = URL_ATTRS.has((el.getAttribute('attributeName') || '').toLowerCase());
    for (const { name, value } of [...el.attributes]) {
      const lower = name.toLowerCase();
      if (lower.startsWith('on') || DROP_ATTRS.has(lower)
        || (URL_ATTRS.has(lower) && isScriptUrl(value))
        || (animatesUrl && ANIMATION_VALUE_ATTRS.has(lower)
          && SCRIPT_URL_ITEM.test(value.replace(IGNORED_IN_SCHEME, '')))) {
        el.removeAttribute(name);
      }
    }
    if (el.localName === 'iframe' && el.hasAttribute('srcdoc')) {
      el.setAttribute('sandbox', '');
    }
  });
}

/**
 * Parse `html` inertly, strip it, and return the nodes as a fragment of the
 * current document (ready for append/replaceChildren).
 * @param {string} html
 * @returns {DocumentFragment}
 */
export function safeFragment(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  stripActiveContent(template.content);
  return document.importNode(template.content, true);
}
