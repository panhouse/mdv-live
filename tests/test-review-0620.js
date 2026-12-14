/**
 * Review findings on 0.6.19 (Astra, 2026-12-14, second pass) — each test is
 * the reproduction it was reported with. The browser-side ones are in
 * tests/e2e/25-review-0620.spec.js.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { pickBlock } from '../src/static/lib/blockPopout.js';
import { looksLikeYaml, pdfInput, pdfSettings, pdfSource, readFrontMatter } from '../src/rendering/frontMatter.js';
import { renderMarkdown } from '../src/rendering/markdown.js';
import { resolveAutoStyle } from '../src/styles/autoStyle.js';
import { rememberStyle, resolveStyleOption } from '../src/styles/rememberStyle.js';
import { extractHeadings } from '../src/rendering/headings.js';

describe('review 0.6.20', () => {
  let dir;
  let home;
  before(async () => {
    dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-review-')));
    home = path.join(dir, 'home');
    await fs.mkdir(path.join(home, '.mdv', 'styles'), { recursive: true });
  });
  after(async () => { await fs.rm(dir, { recursive: true, force: true }); });

  it('#3 a block sharing half its lines is not the same block (A社 deleted → no B社)', () => {
    const anchor = { kind: 'block', h: [[1, '節']], b: 0, f: '価格', n: 2 };
    const last = '価格\nA社\n';
    assert.strictEqual(pickBlock([{ text: '価格\nB社\n' }], anchor, last), -1);
    // still follows its own text when the two swap, and an edit inside it in place
    assert.strictEqual(pickBlock([{ text: '価格\nB社\n' }, { text: '価格\nA社\n' }], anchor, last), 1);
    assert.strictEqual(pickBlock([{ text: '価格\nA社（改）\n' }, { text: '価格\nB社\n' }], anchor, last), 0);
  });

  it('#4/#11 front matter: Japanese keys are settings; a heading + list + line between rules is body text', () => {
    assert.strictEqual(looksLikeYaml('css: /Users/x/A社/report.css\n顧客: A社'), true);
    assert.deepStrictEqual(readFrontMatter('---\ncss: ./a.css\n顧客: A社\n---\n# 本文'), { css: './a.css', '顧客': 'A社' });
    const html = renderMarkdown('---\ncss: /Users/x/A社/report.css\n顧客: A社\n---\n# 本文\n');
    assert.ok(!html.includes('A社'), html);
    const body = renderMarkdown('---\n# 予算\n- 内訳\nTotal: 2000\n---\n\n本文\n');
    for (const w of ['予算', '内訳', 'Total: 2000']) assert.ok(body.includes(w), `${w} missing: ${body}`);
  });

  it('#11 the PDF gets the same front matter rule as the screen', () => {
    // body text between rules: md-to-pdf (gray-matter) would take it for settings and drop it
    const src = pdfSource('---\n見積金額は100万円です。\n---\n\n本文\n');
    assert.ok(!src.startsWith('---'), 'must not start with a front matter fence');
    assert.ok(src.includes('見積金額は100万円です。'));
    // real front matter is taken off (blank lines keep line numbers)
    const fm = pdfSource('---\ncss: a.css\n顧客: A社\n---\n# 本文\n');
    assert.ok(!fm.includes('A社') && fm.includes('# 本文'));
  });

  // 0.6.20 took the whole front matter off before md-to-pdf saw it,
  // so document_title (the PDF's title) and page_media_type: print (a
  // table's header row on every page) silently stopped working.
  it('document_title / page_media_type of the md front matter reach md-to-pdf; nothing else does', () => {
    const src = pdfInput('---\ncss: a.css\ndocument_title: 見積書｜A社\npage_media_type: print\nscript: evil.js\n---\n# 本文\n', '/x/fit.js');
    const head = src.slice(0, src.indexOf('\n---\n') + 1);
    assert.ok(head.includes('  - path: "/x/fit.js"\n'), head);
    assert.ok(head.includes('document_title: "見積書｜A社"\n'), head);
    assert.ok(head.includes('page_media_type: "print"\n'), head);
    assert.ok(!src.includes('evil.js') && !src.includes('a.css'), src);
    assert.ok(src.endsWith('# 本文\n'));
    assert.deepStrictEqual(pdfSettings('---\npage_media_type: paper\n---\n# x\n'), {});
    assert.deepStrictEqual(pdfSettings('# no front matter\n'), {});
  });

  it('#5 a new document at the same path naming its own css: wins over the remembered style', async () => {
    const proj = path.join(home, 'projects', '501_x');
    await fs.mkdir(proj, { recursive: true });
    await fs.writeFile(path.join(proj, 'A.css'), 'h1::before{content:"A社"}');
    await fs.writeFile(path.join(proj, 'B.css'), 'h1::before{content:"B社"}');
    const md = path.join(proj, '提案.md');
    await fs.writeFile(md, '# A社の提案\n');
    const chosen = resolveStyleOption(md, path.join(proj, 'A.css'), { home });
    assert.strictEqual(chosen.ok, true);
    await rememberStyle(md, chosen, { home });
    const content = '---\ncss: ./B.css\n---\n# B社の提案\n';
    await fs.writeFile(md, content);
    const picked = resolveAutoStyle(md, content, { home, presetDirs: [] });
    assert.strictEqual(picked.css, path.join(proj, 'B.css'));
  });

  it('#12 a plain folder (not under ~/projects, not git) served from its parent keeps the parent\'s mdv.config.json', async () => {
    const plain = path.join(dir, 'plain');
    await fs.mkdir(path.join(plain, 'sub'), { recursive: true });
    await fs.writeFile(path.join(plain, 'mdv.config.json'), '{"css":"report.css"}');
    await fs.writeFile(path.join(plain, 'report.css'), 'body{}');
    const md = path.join(plain, 'sub', 'doc.md');
    await fs.writeFile(md, '# x\n');
    const picked = resolveAutoStyle(md, '# x\n', { home, serverRoot: plain, presetDirs: [] });
    assert.strictEqual(picked.css, path.join(plain, 'report.css'));
  });

  it('0.6.27 mdv.config.json with pdfOptions but no css: built-in CSS with those PDF options (it used to reach the PDF button only via the Style panel)', async () => {
    const only = path.join(dir, 'optsonly');
    await fs.mkdir(only, { recursive: true });
    await fs.writeFile(path.join(only, 'mdv.config.json'), '{"pdfOptions":"pdf-options.json"}');
    const md = path.join(only, 'doc.md');
    await fs.writeFile(md, '# x\n');
    const picked = resolveAutoStyle(md, '# x\n', { home, serverRoot: only, presetDirs: [] });
    assert.deepStrictEqual(picked, { css: null, pdfOptions: path.join(only, 'pdf-options.json'), source: 'mdv.config.json', name: 'default' });
    // a project with styles/ to choose from stays undecided (no CSS is chosen)
    await fs.mkdir(path.join(only, 'styles'));
    await fs.writeFile(path.join(only, 'styles', 'report.css'), 'body{}');
    assert.strictEqual(resolveAutoStyle(md, '# x\n', { home, serverRoot: only, presetDirs: [] }).source, 'undecided');
  });

  it('#13 a broken .mdv/state.json is never overwritten — remembering stops with STATE_INVALID', async () => {
    const proj = path.join(home, 'projects', '502_y');
    await fs.mkdir(path.join(proj, '.mdv'), { recursive: true });
    const state = path.join(proj, '.mdv', 'state.json');
    const broken = '{"styles":{"a.md":"report",}}\n';
    await fs.writeFile(state, broken);
    await fs.writeFile(path.join(proj, 'b.md'), '# b\n');
    await fs.writeFile(path.join(proj, 'x.css'), 'body{}');
    const chosen = resolveStyleOption(path.join(proj, 'b.md'), path.join(proj, 'x.css'), { home });
    await assert.rejects(rememberStyle(path.join(proj, 'b.md'), chosen, { home }), (e) => e.code === 'STATE_INVALID');
    assert.strictEqual(await fs.readFile(state, 'utf-8'), broken);
    // reading it is an error too (not "nothing remembered")
    assert.ok(resolveAutoStyle(path.join(proj, 'a.md'), '# a', { home, presetDirs: [] }).error);
  });

  it('list: an explicit --style CSS outside the project is refused (so never remembered)', async () => {
    const proj = path.join(home, 'projects', '503_z');
    await fs.mkdir(proj, { recursive: true });
    const outside = path.join(dir, 'other-customer.css');
    await fs.writeFile(outside, 'body{}');
    await fs.writeFile(path.join(proj, 'c.md'), '# c\n');
    const r = resolveStyleOption(path.join(proj, 'c.md'), outside, { home });
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /outside the project/);
  });

  it('#8 a markdown heading knows its Marp slide (an HTML <h1> is not a candidate)', () => {
    const deck = '---\nmarp: true\n---\n\n<h1>予算</h1>\n\n---\n\n# 予算\n';
    const hs = extractHeadings(deck);
    assert.deepStrictEqual(hs.map((h) => [h.text, h.slide]), [['予算', 1]]);
  });
});
