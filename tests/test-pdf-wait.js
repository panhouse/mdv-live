/**
 * The document PDF is printed only after what the page needs has arrived.
 *
 * Until 0.8.3 the page waited for the network to be quiet for 500 ms
 * (md-to-pdf's `networkidle0`), about one second on every PDF. Now it waits
 * for the page's load, its fonts and its images (`<img>` and CSS
 * backgrounds), then prints. These tests serve an image and a web font
 * slowly from a small server of their own and check that both are in the
 * PDF: a wait that printed earlier would leave a broken-image icon and the
 * fallback font.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PDF_TEST_TIMEOUT_MS = 60000;
const SLOW_MS = 800;

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = (c ^ buf[i]) >>> 0;
    for (let j = 0; j < 8; j++) c = (c & 1) ? ((c >>> 1) ^ 0xedb88320) >>> 0 : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePng(w, h) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw[y * (1 + w * 3) + 1 + x * 3 + 2] = 0xff;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Pixel sizes (`WxH`) of the image XObjects in a PDF. */
function pdfImageSizes(buf) {
  const text = buf.toString('latin1');
  const sizes = [];
  for (const m of text.matchAll(/\/Subtype\s*\/Image/g)) {
    const dict = text.slice(text.lastIndexOf(' obj', m.index), text.indexOf('stream', m.index));
    const w = /\/Width\s+(\d+)/.exec(dict);
    const h = /\/Height\s+(\d+)/.exec(dict);
    if (w && h) sizes.push(`${w[1]}x${h[1]}`);
  }
  return sizes;
}

/** Names of the fonts embedded in a PDF (the subset prefix `ABCDEF+` taken off). */
function pdfFontNames(buf) {
  return [...buf.toString('latin1').matchAll(/\/BaseFont\s*\/(?:[A-Z]{6}\+)?([^\s/<>[\]()]+)/g)].map((m) => m[1]);
}

describe('document PDF waits for slow images and fonts', () => {
  let server;
  let origin;
  let dir;
  const font = require.resolve('katex/dist/fonts/KaTeX_Typewriter-Regular.woff2');

  before(async () => {
    const files = {
      '/slow.png': { type: 'image/png', body: makePng(91, 37) },
      '/slow-bg.png': { type: 'image/png', body: makePng(83, 29) },
      '/slow-lazy.png': { type: 'image/png', body: makePng(67, 23) },
      '/slow.woff2': { type: 'font/woff2', body: await fs.readFile(font) },
    };
    server = http.createServer((req, res) => {
      const f = files[new URL(req.url, 'http://127.0.0.1').pathname];
      setTimeout(() => {
        if (!f) { res.writeHead(404).end(); return; }
        res.writeHead(200, { 'Content-Type': f.type, 'Access-Control-Allow-Origin': '*' }).end(f.body);
      }, SLOW_MS);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-pdf-wait-'));
  });

  after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  });

  // The page's load event already waits for an <img> in the markdown; what
  // it does not wait for is asked for later: a background in the style's CSS
  // (added after the load) and a lazy image below the first screen.
  it('slow images are in the PDF at their own size: <img>, lazy <img>, background from the style\'s CSS', { timeout: PDF_TEST_TIMEOUT_MS }, async () => {
    const { exportMarkdownPdf } = await import('../src/services/pdf.js');
    const md = path.join(dir, 'images.md');
    await fs.writeFile(md, `# Slow images\n\n![slow](${origin}/slow.png)\n\n<div class="bg"></div>\n\n<div style="height:3000px"></div>\n\n<img loading="lazy" src="${origin}/slow-lazy.png">\n`);
    const out = path.join(dir, 'images.pdf');
    await exportMarkdownPdf(md, out, { styleConfig: {
      css: `.bg { width: 83px; height: 29px; background: url('${origin}/slow-bg.png'); }`,
      pdfOptions: { format: 'A4', printBackground: true },
    } });
    const sizes = pdfImageSizes(await fs.readFile(out));
    assert.ok(sizes.includes('91x37'), `the slow <img> must be in the PDF at 91x37; got [${sizes.join(', ')}]`);
    assert.ok(sizes.includes('67x23'), `the slow lazy <img> must be in the PDF at 67x23; got [${sizes.join(', ')}]`);
    assert.ok(sizes.includes('83x29'), `the slow background must be in the PDF at 83x29; got [${sizes.join(', ')}]`);
  });

  // Making a lazy image eager in place (`img.loading = 'eager'`) loaded it,
  // but page.pdf then took about 2 s longer (seen on macOS; not on Linux).
  // Compared with the same md without `loading="lazy"` (a ratio, not
  // seconds: the machine sets those).
  it('a lazy image below the first screen does not slow the PDF down', { timeout: PDF_TEST_TIMEOUT_MS }, async () => {
    const { exportMarkdownPdf } = await import('../src/services/pdf.js');
    await fs.writeFile(path.join(dir, 'fast.png'), makePng(41, 17));
    const time = async (name, attrs) => {
      const md = path.join(dir, `${name}.md`);
      await fs.writeFile(md, `# Timing\n\n<div style="height:3000px"></div>\n\n<img ${attrs}src="fast.png">\n`);
      let best = Infinity;
      for (let i = 0; i < 2; i++) {
        const t = performance.now();
        await exportMarkdownPdf(md, path.join(dir, `${name}.pdf`));
        best = Math.min(best, performance.now() - t);
      }
      return best;
    };
    const plain = await time('plain', '');
    const lazy = await time('lazy', 'loading="lazy" ');
    assert.ok(pdfImageSizes(await fs.readFile(path.join(dir, 'lazy.pdf'))).includes('41x17'), 'the lazy image is in the PDF');
    assert.ok(lazy < plain * 2, `with a lazy image ${Math.round(lazy)} ms, without ${Math.round(plain)} ms`);
  });

  // The copy keeps a `loading` attribute, so CSS that selects on it still
  // matches (a copy with the attribute removed dropped out of `img[loading]`).
  it('a lazy image that the md styles by its loading attribute is still in the PDF', { timeout: PDF_TEST_TIMEOUT_MS }, async () => {
    const { exportMarkdownPdf } = await import('../src/services/pdf.js');
    await fs.writeFile(path.join(dir, 'attr.png'), makePng(53, 19));
    const md = path.join(dir, 'attr.md');
    await fs.writeFile(md, '<style>img:not([loading]) { display: none !important; }</style>\n\n<img loading="lazy" src="attr.png">\n');
    const out = path.join(dir, 'attr.pdf');
    await exportMarkdownPdf(md, out);
    const sizes = pdfImageSizes(await fs.readFile(out));
    assert.ok(sizes.includes('53x19'), `the image must be in the PDF at 53x19; got [${sizes.join(', ')}]`);
  });

  // The font is named in the style's CSS, added after the page's load event.
  it('text set in a slow web font from the style\'s CSS is printed in that font', { timeout: PDF_TEST_TIMEOUT_MS }, async () => {
    const { exportMarkdownPdf } = await import('../src/services/pdf.js');
    const md = path.join(dir, 'font.md');
    await fs.writeFile(md, '<p class="slow">The quick brown fox</p>\n');
    const out = path.join(dir, 'font.pdf');
    await exportMarkdownPdf(md, out, { styleConfig: {
      css: `@font-face { font-family: SlowFont; src: url('${origin}/slow.woff2') format('woff2'); }\n.slow { font-family: SlowFont; }`,
      pdfOptions: { format: 'A4' },
    } });
    const fonts = pdfFontNames(await fs.readFile(out));
    assert.ok(fonts.some((f) => /KaTeX.?Typewriter/i.test(f)), `the slow web font must be in the PDF; fonts: [${fonts.join(', ')}]`);
  });
});
