import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { makeFixtureDir, seedFiles, startServer, removeFixtureDir } from './helpers.js';
import { popoutUrl } from '../../src/static/lib/blockPopout.js';

// 0.6.30: what the other side reads (?view=present and a pop-out) on a
// meeting-room monitor, with a style written for A4 PDF (the 提案書 preset's
// table 9.5pt / code 9pt / black code block). Guards:
// (1) table text and code >= 16px on that screen (0.6.35; 15/14 in 0.6.30); the ordinary
//     window and print media keep the style's own sizes (screen-only — the
//     PDF is made from the style's CSS alone);
// (2) the code block is light (not the A4 style's black band);
// (3) at 800px a wide logic tree is neither cut nor scrolled sideways: it
//     wraps, and the wrapped text stays to the right of its branch marks;
// (4) a style change keeps the block at the top of the view in place.
// Red before 0.6.30: (1)(2) the style's 12.7px/12px and #2a2a2a;
// (3) the tree shrank below 10px and scrolled; (4) the block moved.

test.describe.configure({ mode: 'serial' });

let fixtureDir;
let server;
// the parts of the 提案書 preset (report.css) that matter here
const A4_STYLE = [
  'html { font-size: 10.5pt; }',
  'h2 { border-left: 4pt solid #1a3a6a; padding-left: 4mm; }',
  'table { font-size: 9.5pt; }',
  'th { background-color: #1a3a6a; color: #fff; }',
  'code { font-size: 9.5pt; }',
  'pre { font-size: 9pt; background: #2a2a2a; color: #f0f0f0; white-space: pre-wrap; }',
  'pre code { background: transparent; color: inherit; }',
].join('\n');
const TREE = [
  '問い：AI で現場の書類仕事は楽になるのか',
  '├─ 理由1：写真から工程と場所を AI が読み取る　［例］配筋の写真 → 「3階 柱 配筋検査」と黒板の字まで読み、工程表の名前にそろえて写真の題に書き込む',
  '│   └─ 根拠：試しの30枚で27枚を正しく読めた',
  '└─ 理由2：日報の下書きを AI が作り、人は直すだけ　［背景］今は1日30分、月に10時間を日報に使っている。下書きは写真と予定表から作る【終わり】',
].join('\n');
const DOC = [
  '---', 'css: look.css', '---', '',
  '# 提案', '',
  '## 結論', '', '撮って頼むだけになります。', '',
  '## 話の筋', '', '```', TREE, '```', '',
  '## 進め方', '', '| 週 | やる事 |', '|---|---|', '| 1週目 | 写真の読み取りを試す |', '',
  ...Array.from({ length: 30 }, (_, i) => `## 節 ${i + 1}\n\n段落 ${i + 1}。日報と写真の整理を試した結果。\n`),
].join('\n');

test.beforeAll(async () => {
  fixtureDir = await makeFixtureDir('mdv-e2e-present-look-');
  await seedFiles(fixtureDir, { 'doc.md': DOC, 'look.css': A4_STYLE });
  server = await startServer(fixtureDir);
});

test.afterAll(async () => {
  await server.stop();
  await removeFixtureDir(fixtureDir);
});

const present = () => `${server.baseURL}/?path=doc.md&view=present`;
const px = (loc, prop) => loc.evaluate((el, p) => parseFloat(getComputedStyle(el)[p]), prop);
// relative luminance-ish of a computed rgb() colour, 0..255
const lum = (loc) => loc.evaluate((el) => {
  const [r, g, b] = getComputedStyle(el).backgroundColor.match(/\d+/g).map(Number);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
});

async function waitStyled(page, h2) {
  await expect(page.locator(h2).first()).toHaveCSS('border-left-style', 'solid');
}

test('present: table >= 16px, code >= 16px, a light code block (the A4 style is too small and black on screen)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(present());
  await waitStyled(page, '#content h2');
  expect(await px(page.locator('#content td').first(), 'fontSize')).toBeGreaterThanOrEqual(16);
  expect(await px(page.locator('#content th').first(), 'fontSize')).toBeGreaterThanOrEqual(16);
  const code = page.locator('#content pre code');
  await expect.poll(() => px(code, 'fontSize')).toBeGreaterThanOrEqual(16);
  expect(await lum(page.locator('#content pre'))).toBeGreaterThan(200);
  // the viewer's own GitHub-like h2 underline is not part of the style
  expect(await px(page.locator('#content h2').first(), 'borderBottomWidth')).toBe(0);
});

test('screen-only: the ordinary window and print media keep the style\'s own sizes and colours', async ({ page }) => {
  await page.goto(`${server.baseURL}/?path=doc.md`);
  await waitStyled(page, '#content h2');
  expect(await px(page.locator('#content td').first(), 'fontSize')).toBeCloseTo(12.67, 1);
  expect(await lum(page.locator('#content pre'))).toBeLessThan(60);

  await page.emulateMedia({ media: 'print' });
  await page.goto(present());
  await waitStyled(page, '#content h2');
  expect(await px(page.locator('#content td').first(), 'fontSize')).toBeCloseTo(12.67, 1);
  // (the pre's colour under print is the viewer's older print rule — not ours)
  expect(await px(page.locator('#content pre code'), 'fontSize')).toBeCloseTo(12.67, 1);
});

test('pop-out: the same screen sizes and a light code block', async ({ page }) => {
  await page.goto(server.baseURL + popoutUrl('doc.md', { kind: 'section', h: [[1, '提案'], [2, '進め方']] }));
  await waitStyled(page, '#popoutBody h2');
  expect(await px(page.locator('#popoutBody td').first(), 'fontSize')).toBeGreaterThanOrEqual(15);
  await page.goto(server.baseURL + popoutUrl('doc.md', { kind: 'section', h: [[1, '提案'], [2, '話の筋']] }));
  await waitStyled(page, '#popoutBody h2');
  expect(await lum(page.locator('#popoutBody pre'))).toBeGreaterThan(200);
});

async function treeWhole(page, preSel, rightEdge) {
  const pre = page.locator(preSel);
  await expect(pre).toContainText('【終わり】');
  // no sideways scroll
  await expect.poll(() => pre.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  // the text itself ends inside (highlight.js can make <code> clip by itself)
  await expect.poll(() => pre.evaluate((el, edge) => {
    const r = document.createRange();
    r.selectNodeContents(el.querySelector('code'));
    const right = edge === 'window' ? document.documentElement.clientWidth : el.getBoundingClientRect().right - parseFloat(getComputedStyle(el).paddingRight);
    return Math.round(r.getBoundingClientRect().right - right);
  }, rightEdge)).toBeLessThanOrEqual(1);
  // still readable: wrapped at the block's size, not shrunk (0.6.33: 16px and up)
  expect(await px(pre.locator('code'), 'fontSize')).toBeGreaterThanOrEqual(16);
  // wrapped as a tree: every row's text starts right of its branch marks
  const rows = await pre.evaluate((el) => [...el.querySelectorAll('.code-wrap-line')].map((row) => ({
    lead: row.querySelector('.code-wrap-lead').getBoundingClientRect().right,
    text: row.querySelector('.code-wrap-text').getBoundingClientRect().left,
    lines: row.querySelector('.code-wrap-text').getClientRects().length,
    textLines: Math.round(row.querySelector('.code-wrap-text').getBoundingClientRect().height / parseFloat(getComputedStyle(row).lineHeight)),
  })));
  expect(rows.length).toBe(TREE.split('\n').length);
  for (const r of rows) expect(r.text).toBeGreaterThanOrEqual(r.lead - 0.5);
  expect(rows.some((r) => r.textLines >= 2)).toBe(true); // something did wrap
}

test('800px present: a wide tree wraps as a tree — not cut, no sideways scroll, not shrunk', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await page.goto(present());
  await waitStyled(page, '#content h2');
  await treeWhole(page, '#content pre', 'box');
});

test('800px pop-out: the same tree wraps the same way', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await page.goto(server.baseURL + popoutUrl('doc.md', { kind: 'section', h: [[1, '提案'], [2, '話の筋']] }));
  await waitStyled(page, '#popoutBody h2');
  await treeWhole(page, '#popoutBody pre', 'window');
});

test('a style change keeps the block at the top of the view where it was (by element, not scrollTop)', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 700 });
  await page.goto(present());
  await waitStyled(page, '#content h2');
  const target = page.locator('#content h2', { hasText: '節 12' });
  await target.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  const top = () => target.evaluate((el) => el.getBoundingClientRect().top - document.getElementById('content').getBoundingClientRect().top);
  const before = await top();
  await page.waitForTimeout(700); // the server has learned what is open (27-style-follow)
  // a very different style: every block above gets taller
  await writeFile(path.join(fixtureDir, 'look.css'), A4_STYLE + '\nh2 { margin: 30mm 0 10mm; font-size: 22pt; color: rgb(0, 0, 200); }\np { font-size: 14pt; margin: 10mm 0; }\n');
  await expect(target).toHaveCSS('color', 'rgb(0, 0, 200)', { timeout: 6000 });
  await page.waitForTimeout(200); // the re-fit frames after the swap
  expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(20);
  await writeFile(path.join(fixtureDir, 'look.css'), A4_STYLE);
});
