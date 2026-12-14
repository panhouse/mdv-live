import { test, expect } from '@playwright/test';
import { makeFixtureDir, seedFiles, startServer, removeFixtureDir } from './helpers.js';
import { popoutUrl } from '../../src/static/lib/blockPopout.js';

// 0.6.33: the present window and a pop-out as an executive reads them on a
// monitor (Carbon 2026-12-14 見た目 1〜6, Astra 追加). Screen-only: the
// ordinary window keeps the style's own look, and the PDF is made from the
// style's CSS alone (styles.css never reaches it). One test per point; each
// was red before 0.6.33.

test.describe.configure({ mode: 'serial' });

let dir;
let server;
// the parts of the 契約書 / 提案書 presets that matter here
const STYLE = [
  'html { font-family: "Hiragino Mincho ProN", "Yu Mincho", serif; font-size: 10.5pt; }',
  'h1 { font-size: 18pt; letter-spacing: 0.4em; text-align: center; }',
  'h2 { font-size: 12pt; margin: 8mm 0 3mm 0; }',
  'table { font-size: 9.5pt; }',
  'th { background-color: #1a3a6a; color: #fff; text-align: center; }',
  'tbody tr:nth-child(even) td { background-color: #eeeeee; }',
  'code { font-size: 9.5pt; }',
  'pre { font-size: 9pt; }',
].join('\n');
const DOC = [
  '---', 'css: look.css', '---', '',
  '# AI 導入 契約書', '',
  '## 結論', '', '撮って頼むだけになります。`AI` で読み取ります。', '',
  '## 進め方', '', '| 週 | やる事 |', '|---|---|', '| 1週目 | 写真の読み取りを試す |', '| 2週目 | 日報の下書き |', '',
  '## 長い表', '', '| 週 | やる事 |', '|---|---|', '| 1 | a |', '| 2 | b |', '| 3 | c |', '',
  '## 話の筋', '', '```', '問い：楽になるのか', '└─ 理由：写真を AI が読む', '```', '',
].join('\n');

test.beforeAll(async () => {
  dir = await makeFixtureDir('mdv-e2e-exec-look-');
  await seedFiles(dir, { 'doc.md': DOC, 'look.css': STYLE });
  server = await startServer(dir);
});

test.afterAll(async () => {
  await server.stop();
  await removeFixtureDir(dir);
});

const present = () => `${server.baseURL}/?path=doc.md&view=present`;
const ordinary = () => `${server.baseURL}/?path=doc.md`;
const popout = (h) => server.baseURL + popoutUrl('doc.md', { kind: 'section', h: [[1, 'AI 導入 契約書'], ...(h ? [[2, h]] : [])] });
const css = (loc, prop) => loc.evaluate((el, p) => getComputedStyle(el)[p], prop);
const px = async (loc, prop) => parseFloat(await css(loc, prop));
const lum = (loc) => loc.evaluate((el) => {
  const [r, g, b] = getComputedStyle(el).backgroundColor.match(/\d+/g).map(Number);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
});

async function open(page, url, root = '#content') {
  await page.goto(url);
  // the style is on
  await expect(page.locator('#doc-style-css')).toHaveCount(1);
  await expect(page.locator(`${root} h1`)).toBeVisible();
}

test('追加: the style\'s html {} (Mincho) reaches the document — not the viewer\'s own bars', async ({ page }) => {
  await open(page, ordinary());
  await expect.poll(() => css(page.locator('#content h2').first(), 'fontFamily')).toContain('Hiragino Mincho ProN');
  expect(await css(page.locator('.sidebar'), 'fontFamily')).not.toContain('Mincho');
  await open(page, present());
  expect(await css(page.locator('#content p').first(), 'fontFamily')).toContain('Hiragino Mincho ProN');
});

test('1: on a wide monitor the text stops at about 46em in the middle (present and pop-out)', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1000 });
  await open(page, present());
  const box = await page.locator('#content .markdown-body').boundingBox();
  expect(box.width).toBeLessThanOrEqual(46 * 18 + 1);
  const content = await page.locator('#content').boundingBox();
  const left = box.x - content.x;
  const right = content.x + content.width - (box.x + box.width);
  expect(Math.abs(left - right)).toBeLessThanOrEqual(20); // a scrollbar's width at most
  await open(page, popout(), '#popoutBody');
  expect((await page.locator('#popoutBody').boundingBox()).width).toBeLessThanOrEqual(46 * 18 + 1);
});

test('2: the table header is a light navy ground with navy bold text (the style\'s solid navy stays in the ordinary window)', async ({ page }) => {
  await open(page, present());
  const th = page.locator('#content th').first();
  expect(await lum(th)).toBeGreaterThan(200);
  expect(await css(th, 'color')).toBe('rgb(26, 58, 106)');
  expect(Number(await css(th, 'fontWeight'))).toBeGreaterThanOrEqual(600);
  await open(page, ordinary());
  expect(await css(page.locator('#content th').first(), 'backgroundColor')).toBe('rgb(26, 58, 106)');
});

test('3: th is left like its cells; a two-row table has no stripe, a longer one keeps it', async ({ page }) => {
  await open(page, present());
  expect(await css(page.locator('#content th').first(), 'textAlign')).toBe('left');
  const two = page.locator('#content table').nth(0);
  expect(await css(two.locator('tbody tr').nth(1).locator('td').first(), 'backgroundColor')).toBe('rgba(0, 0, 0, 0)');
  const three = page.locator('#content table').nth(1);
  expect(await css(three.locator('tbody tr').nth(1).locator('td').first(), 'backgroundColor')).toBe('rgb(238, 238, 238)');
  await open(page, ordinary());
  expect(await css(page.locator('#content th').first(), 'textAlign')).toBe('center');
  expect(await css(page.locator('#content table').nth(0).locator('tbody tr').nth(1).locator('td').first(), 'backgroundColor')).toBe('rgb(238, 238, 238)');
});

test('4: h2 is 1.15–1.25× the text, with more room above than below, the same whatever follows', async ({ page }) => {
  await open(page, present());
  const p = await px(page.locator('#content p').first(), 'fontSize');
  const h2 = page.locator('#content h2');
  const size = await px(h2.first(), 'fontSize');
  expect(size / p).toBeGreaterThanOrEqual(1.15);
  expect(size / p).toBeLessThanOrEqual(1.25);
  expect(await px(h2.nth(1), 'marginTop')).toBeGreaterThan(await px(h2.nth(1), 'marginBottom'));
  // gap from a heading to what follows: a paragraph, a table, a code block
  const gaps = await page.locator('#content h2').evaluateAll((hs) => hs.map((h) => Math.round(h.nextElementSibling.getBoundingClientRect().top - h.getBoundingClientRect().bottom)));
  expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(1);
});

test('5: the title is not spaced out (<= 0.04em) on the screens; the ordinary window keeps 0.4em', async ({ page }) => {
  for (const [url, root] of [[present(), '#content'], [popout(), '#popoutBody']]) {
    await open(page, url, root);
    const h1 = page.locator(`${root} h1`);
    expect(await px(h1, 'letterSpacing') || 0).toBeLessThanOrEqual(0.04 * await px(h1, 'fontSize'));
  }
  await open(page, ordinary());
  const h1 = page.locator('#content h1');
  expect(await px(h1, 'letterSpacing')).toBeCloseTo(0.4 * await px(h1, 'fontSize'), 1);
});

test('6: text 18px, tables and code 16px and up (present and pop-out); the ordinary window keeps the style\'s sizes', async ({ page }) => {
  for (const [url, root] of [[present(), '#content'], [popout(), '#popoutBody']]) {
    await open(page, url, root);
    expect(await px(page.locator(`${root} p`).first(), 'fontSize')).toBe(18);
    expect(await px(page.locator(`${root} td`).first(), 'fontSize')).toBeGreaterThanOrEqual(16);
    expect(await px(page.locator(`${root} p code`).first(), 'fontSize')).toBeGreaterThanOrEqual(16);
    expect(await px(page.locator(`${root} pre code`).first(), 'fontSize')).toBeGreaterThanOrEqual(16);
  }
  await open(page, ordinary());
  expect(await px(page.locator('#content p').first(), 'fontSize')).toBeCloseTo(14, 0);
});
