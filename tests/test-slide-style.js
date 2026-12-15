/**
 * 0.7.3 slide styles: a style marked `"slides": true` in styles.json is
 * worn by Marp decks — on screen (the deck's rendered CSS) and in the PDF
 * (`mdv pdf`, the screen's PDF button) — and only by them.
 *
 * Guards (what breaks each):
 * - Marp + slide style → its CSS is in the deck's CSS, after the theme,
 *   scoped to the slides; `mdv style` says effective:true; `mdv pdf` hands
 *   it to marp-cli (drop the style in renderFile / pdfStyleFor → red)
 * - Marp + a document style → not applied, effective:false with
 *   styleIgnored:'not-slide-style' (apply every style to decks → red)
 * - a document + a slide style → not applied, styleIgnored:'slide-style'
 * - a deck with no style renders byte-for-byte as before and marp-cli gets
 *   no style (add the style unconditionally → red)
 */

import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { runStyle, runStyles } from '../src/cli/style.js';
import { convertToPdf, pdfStyleFor } from '../src/cli/convert.js';
import { renderFile } from '../src/rendering/index.js';
import { deckWithStyle, renderDeck } from '../src/rendering/marpitAdapter.js';
import { docStyleFor } from '../src/api/docStyle.js';

const DECK = '---\nmarp: true\nsize: 16:9\n---\n\n<div class="sidebar">1/2</div>\n\n# One\n\n---\n\n# Two\n';
const SLIDE_CSS = '.sidebar{background:#003f66}\nh1{color:rgb(1, 2, 3)}\n';

describe('slide styles (styles.json "slides": true)', () => {
  let dir;
  let presets;
  let project;
  const oldStylesDir = process.env.MDV_STYLES_DIR;
  const md = (rel) => path.join(project, rel);

  async function style(positionals) {
    const lines = [];
    const code = await runStyle({ values: { json: true }, positionals }, { write: (l) => lines.push(l), home: dir });
    return { code, out: JSON.parse(lines[0]) };
  }

  before(async () => {
    dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-slide-style-')));
    presets = path.join(dir, 'presets');
    process.env.MDV_STYLES_DIR = presets;
  });
  after(async () => {
    if (oldStylesDir === undefined) delete process.env.MDV_STYLES_DIR;
    else process.env.MDV_STYLES_DIR = oldStylesDir;
    await fs.rm(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    await fs.rm(presets, { recursive: true, force: true });
    await fs.mkdir(presets);
    await fs.writeFile(path.join(presets, 'deck.css'), SLIDE_CSS);
    await fs.writeFile(path.join(presets, 'report.css'), 'h1{color:rgb(9, 9, 9)}\n');
    await fs.writeFile(path.join(presets, 'styles.json'), JSON.stringify({
      deck: { label: '提案スライド', slides: true },
      report: { label: '提案書' },
    }));
    project = path.join(dir, 'projects', 'P');
    await fs.rm(project, { recursive: true, force: true });
    await fs.mkdir(project, { recursive: true });
    await fs.writeFile(md('deck.md'), DECK);
    await fs.writeFile(md('doc.md'), '# Doc\n');
  });

  it('a Marp deck wears a slide style on screen and in mdv pdf', async () => {
    const r = await style([md('deck.md'), '提案スライド']);
    assert.strictEqual(r.code, 0);
    assert.strictEqual(r.out.effective, true);
    assert.strictEqual(r.out.style, 'deck');
    assert.strictEqual(r.out.slides, true);
    assert.strictEqual(r.out.styleIgnored, undefined);

    const rendered = await renderFile(md('deck.md'), '', { rootDir: project });
    const plain = renderDeck(DECK);
    // after the theme, scoped to the slides
    assert.ok(rendered.css.startsWith(plain.css.slice(0, 200)));
    assert.match(rendered.css, /section \.sidebar\{background:#003f66\}/);
    assert.match(rendered.css, /rgb\(1, 2, 3\)/);
    assert.ok(rendered.css.indexOf('#003f66') > rendered.css.indexOf('div.marpit'));
    // the slides themselves are the same
    assert.strictEqual(rendered.content, plain.html);
    assert.strictEqual(rendered.raw, DECK);

    const picked = await pdfStyleFor(md('deck.md'), undefined, { home: dir });
    assert.strictEqual(picked.ok, true);
    assert.strictEqual(picked.slides, true);
    let call = null;
    const code = await convertToPdf(md('deck.md'), md('out.pdf'), picked.css, undefined, {
      slideCss: picked.css,
      exportMarpPdf: async (input, output, opts) => { call = { input, output, opts }; },
    });
    assert.strictEqual(code, 0);
    assert.strictEqual(call.input, md('deck.md'));
    assert.strictEqual(call.opts.styleCss, SLIDE_CSS);
  });

  it('a Marp deck keeps its own theme with a document style, and says why', async () => {
    const r = await style([md('deck.md'), '提案書']);
    assert.strictEqual(r.code, 0);
    assert.strictEqual(r.out.effective, false);
    assert.strictEqual(r.out.styleIgnored, 'not-slide-style');
    assert.strictEqual(r.out.css, null);

    const rendered = await renderFile(md('deck.md'), '', { rootDir: project });
    assert.strictEqual(rendered.css, renderDeck(DECK).css);
    const picked = await pdfStyleFor(md('deck.md'), undefined, { home: dir });
    assert.strictEqual(picked.ok, true);
    assert.strictEqual(picked.css, null);
    assert.strictEqual(picked.extra.styleIgnored, 'not-slide-style');
  });

  it('a document does not wear a slide style (built-in look), and says why', async () => {
    const r = await style([md('doc.md'), '提案スライド']);
    assert.strictEqual(r.code, 0);
    assert.strictEqual(r.out.effective, false);
    assert.strictEqual(r.out.styleIgnored, 'slide-style');
    const { answer } = await docStyleFor(md('doc.md'), project);
    assert.strictEqual(answer.ok, true);
    assert.strictEqual(answer.cssText, null);
  });

  it('a deck with no style is exactly as before (screen CSS and marp-cli input)', async () => {
    const r = await style([md('deck.md')]);
    assert.strictEqual(r.out.styleReason, 'default');
    const rendered = await renderFile(md('deck.md'), '', { rootDir: project });
    assert.strictEqual(rendered.css, renderDeck(DECK).css);
    assert.strictEqual(deckWithStyle(DECK, null), DECK);
    let call = null;
    const picked = await pdfStyleFor(md('deck.md'), undefined, { home: dir });
    await convertToPdf(md('deck.md'), md('out.pdf'), picked.css || undefined, undefined, {
      slideCss: picked.slides ? picked.css : null,
      exportMarpPdf: async (input, output, opts) => { call = { input, opts }; },
    });
    assert.strictEqual(call.input, md('deck.md'));
    assert.strictEqual(call.opts.styleCss, null);
  });

  it('styles new --slides makes a slide style; a copy of one is one too', async () => {
    const run = async (name, values) => {
      const lines = [];
      const code = await runStyles({ values: { json: true, ...values }, positionals: ['new', name] }, { write: (l) => lines.push(l), home: dir, env: { MDV_STYLES_DIR: presets } });
      return { code, out: JSON.parse(lines[0]) };
    };
    const a = await run('mine', { from: 'default', slides: true });
    assert.strictEqual(a.code, 0);
    assert.strictEqual(a.out.slides, true);
    const b = await run('mine2', { from: '提案スライド' });
    assert.strictEqual(b.out.slides, true);
    const catalog = JSON.parse(await fs.readFile(path.join(presets, 'styles.json'), 'utf-8'));
    assert.strictEqual(catalog.mine.slides, true);
    assert.strictEqual(catalog.mine2.slides, true);
    assert.strictEqual(catalog.report.slides, undefined);
  });

  it('a "slides" that is not true/false makes styles.json invalid', async () => {
    await fs.writeFile(path.join(presets, 'styles.json'), JSON.stringify({ deck: { label: '提案スライド', slides: 'yes' } }));
    const r = await style([md('deck.md'), '提案スライド']);
    assert.notStrictEqual(r.code, 0);
    assert.strictEqual(r.out.code, 'CATALOG_INVALID');
  });
});
