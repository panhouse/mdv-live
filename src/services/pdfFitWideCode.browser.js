/* global document, Document, getComputedStyle */
/*
 * Injected into the document PDF's page (0.6.21, dogfood 2026-12-14): a code
 * block wider than the page (a box-drawing tree) was clipped on the right of
 * the PDF — the browser prints the overflow hidden, so the text layer still
 * has it but nobody can see it. Like the present window, shrink the code to
 * fit instead of cutting it.
 *
 * The page is laid out for the screen here and for paper when it prints, so
 * the size is a CSS expression evaluated at print time: the code's widest
 * line in em (measured now) against the block's width (`cqi`, the <pre> is
 * the container). Blocks that already fit keep their size (min()).
 * Only `white-space: pre`/`nowrap` code — wrapping code is never cut.
 */
(function fitWideCode() {
  // From Document.prototype: an `<img name="querySelectorAll">` replaces the
  // name on `document` (HTML named access).
  for (const code of Document.prototype.querySelectorAll.call(document, 'pre > code')) {
    const cs = getComputedStyle(code);
    if (cs.whiteSpace !== 'pre' && cs.whiteSpace !== 'nowrap') continue;
    const size = parseFloat(cs.fontSize);
    const range = Document.prototype.createRange.call(document);
    range.selectNodeContents(code);
    const width = range.getBoundingClientRect().width
      + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
    if (!size || !width) continue;
    const em = (width / size) * 1.03; // a little room for rounding / bold glyphs
    code.parentElement.style.setProperty('container-type', 'inline-size', 'important');
    code.style.setProperty('font-size', `min(${size}px, calc(100cqi / ${em.toFixed(3)}))`, 'important');
  }
})();
