import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

// dogfood 2026-12-14 (0.6.21): `mdv pdf` clipped the right of a wide
// box-drawing tree (the 271 copy pins `pre code { font-size:16.5px !important;
// white-space:pre !important }` and `pre { overflow-x:auto !important }`).
// The script the PDF page gets must shrink the code to the block's width at
// print time — laid out on screen first, then narrower on paper.
const SCRIPT = fileURLToPath(new URL('../../src/services/pdfFitWideCode.browser.js', import.meta.url));
const WIDE = '├── ' + '長い木の枝'.repeat(30) + '【終わり】';
const HTML = `<!doctype html><html><head><style>
pre{background:#F1F5F9!important;padding:20px 24px!important;overflow-x:auto!important}
pre code{font-size:16.5px!important;white-space:pre!important}
</style></head><body>
<pre id="wide"><code>結論\n${WIDE}\n└ 短い</code></pre>
<pre id="short"><code>短いブロック</code></pre>
</body></html>`;

async function textRightGap(page, id) {
  return page.evaluate((sel) => {
    const pre = document.getElementById(sel);
    const code = pre.querySelector('code');
    const r = document.createRange();
    r.selectNodeContents(code);
    const cs = getComputedStyle(pre);
    const inner = pre.getBoundingClientRect().right - parseFloat(cs.paddingRight);
    return { gap: inner - r.getBoundingClientRect().right, font: parseFloat(getComputedStyle(code).fontSize) };
  }, id);
}

test('a code block wider than the page shrinks to fit it at print width; a short one keeps its size', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.setContent(HTML);
  await page.addScriptTag({ path: SCRIPT });
  await page.emulateMedia({ media: 'print' });
  await page.setViewportSize({ width: 640, height: 900 }); // narrower, like A4 paper
  const wide = await textRightGap(page, 'wide');
  expect(wide.gap).toBeGreaterThanOrEqual(-1);
  expect(wide.font).toBeLessThan(16.5);
  const short = await textRightGap(page, 'short');
  expect(short.font).toBe(16.5);
});
