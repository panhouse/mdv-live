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
 * Removed: <script>/<base> elements, every on* attribute, srcdoc,
 * form action/formaction (the server also accepts urlencoded bodies), and
 * any attribute whose value carries a javascript:/vbscript: URL (href, src,
 * xlink:href, an SVG <animate to=...>, a meta refresh...). Everything else —
 * classes, inline styles, <style>, iframes to other sites, SVG — stays.
 * Pages served under /raw/ are handled by the server (a CSP sandbox header).
 */

const DROP_ELEMENTS = 'script, base';
const DROP_ATTRS = new Set(['srcdoc', 'action', 'formaction']);
// Browsers ignore ASCII whitespace/control characters inside a URL scheme
// ("java\tscript:"), so compare with those removed.
const IGNORED_IN_SCHEME = /[\u0000- ]/g;
const SCRIPT_URL = /(?:javascript|vbscript):/i;

/**
 * Strip active content from every element under `root` in place.
 * @param {ParentNode} root - an element, a DocumentFragment or a Document
 */
export function stripActiveContent(root) {
  root.querySelectorAll(DROP_ELEMENTS).forEach((el) => el.remove());
  root.querySelectorAll('*').forEach((el) => {
    for (const { name, value } of [...el.attributes]) {
      const lower = name.toLowerCase();
      if (lower.startsWith('on') || DROP_ATTRS.has(lower)
        || SCRIPT_URL.test(value.replace(IGNORED_IN_SCHEME, ''))) {
        el.removeAttribute(name);
      }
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
