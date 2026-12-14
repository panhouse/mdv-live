import { test, expect } from '@playwright/test';
import { realpath, rm, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { makeFixtureDir, seedFiles, startServer, removeFixtureDir } from './helpers.js';
import { runShow } from '../../src/cli/show.js';
import { popoutUrl } from '../../src/static/lib/blockPopout.js';

// 0.6.19 guards found by review (Astra / Carbon, 2026-12-14). Each test is
// the reproduction it was reported with; each was red before the fix.
// The present window (`mdv show`) is shown to the other side: nothing from
// another customer, nothing stale reported as "shown".

test.describe.configure({ mode: 'serial' });

let dir;
let server;
const MARP = ['---', 'marp: true', '---', '', '# 表紙', '', '<!-- A社との交渉内容 -->', '', '---', '', '# 結論', ''].join('\n');

test.beforeAll(async () => {
  dir = await makeFixtureDir('mdv-e2e-guards-');
  await seedFiles(dir, {
    'A/a.md': '---\ncss: ./report.css\n---\n# A の資料\n',
    'A/report.css': 'h1::before { content: "A社"; }',
    'B/b.md': '---\ncss: ./report.css\n---\n# B の資料\n',
    'B/report.css': 'h1::before { content: "B社"; }',
    'deck/deck.md': MARP,
    'review/doc.md': '# 文書\n\nA社の段落。\n\n残る段落。\n',
    'stale/one.md': '# 一\n\n旧版\n',
    'stale/two.md': '# 二\n',
    'nostyle/doc.md': '# 文書\n',
    'nostyle/styles/report.css': 'h1 { color: red; }',
    'cfg/mdv.config.json': '{"css":"red.css"}',
    'cfg/red.css': 'h1 { color: rgb(255, 0, 0); }',
    'cfg/blue.css': 'h1 { color: rgb(0, 0, 255); }',
    'cfg/doc.md': '# 色\n',
    'missing/doc.md': '---\ncss: ../A社/report.css\n---\n# 無いスタイル\n',
    'pop/社内用/doc.md': '# 予算\n\n```\n100万円\n```\n',
    'swap/doc.md': '# 節\n\n```\nA社のブロック\nA社の2行目\n```\n\n```\nB社のブロック\nB社の2行目\n```\n',
    'wide/doc.md': '---\ncss: ./look.css\n---\n# 広い\n\n```\n├── ' + '長い木の枝'.repeat(40) + '【終わり】\n```\n',
    'wide/look.css': 'h1 { color: rgb(9, 8, 7); }',
    '顧客Z社_秘/doc.md': '---\ncss: ./look.css\n---\n# 見せる資料\n',
    '顧客Z社_秘/look.css': 'h1 { color: rgb(1, 2, 3); }',
  });
  server = await startServer(dir);
});

test.afterAll(async () => {
  await server.stop();
  await removeFixtureDir(dir);
});

const deps = (extra = {}) => ({
  write: () => {},
  discoverServers: async () => [{ port: server.port, root: (await realpath(dir)).normalize('NFC'), version: '9.9.9', features: ['show-reply'] }],
  ...extra,
});
async function show(file, values = {}, extra = {}) {
  const lines = [];
  const code = await runShow({ values: { json: true, ...values }, positionals: [path.join(dir, file)] },
    deps({ write: (l) => lines.push(l), ...extra }));
  return { code, out: JSON.parse(lines[0]) };
}
const present = (p) => `${server.baseURL}/?path=${encodeURIComponent(p)}&view=present`;

test('1: another file whose CSS has the same name and length gets ITS css, not the previous one', async ({ page }) => {
  await page.goto(present('A/a.md'));
  await expect(page.locator('#content h1')).toHaveText(/A の資料/);
  await expect.poll(() => page.locator('#content h1').evaluate((h) => getComputedStyle(h, '::before').content)).toBe('"A社"');
  const r = await show('B/b.md', { open: true });
  expect(r.out.shown).toBe(true);
  await expect(page.locator('#content h1')).toHaveText(/B の資料/);
  await expect.poll(() => page.locator('#content h1').evaluate((h) => getComputedStyle(h, '::before').content)).toBe('"B社"');
});

test('2: --open never reuses an ordinary window (file list, other tabs) — it opens a present one', async ({ context }) => {
  const ordinary = await context.newPage();
  await ordinary.goto(`${server.baseURL}/?path=A%2Fa.md`);
  await expect(ordinary.locator('#statusText')).toHaveText('Connected');
  const opened = [];
  const r = await show('B/b.md', { open: true }, { openUrl: async (u) => { const p = await context.newPage(); opened.push(p); await p.goto(u); }, openWaitMs: 10_000 });
  expect(r.out).toMatchObject({ shown: true, window: 'opened' });
  expect(opened).toHaveLength(1);
  expect(opened[0].url()).toContain('view=present');
  await expect(ordinary.locator('#content h1')).toHaveText(/A の資料/);
  await ordinary.close();
  await opened[0].close();
});

test('3: two code blocks of a section swap places — the pop-out keeps showing its own block', async ({ page }) => {
  const pop = page;
  await pop.goto(server.baseURL + popoutUrl('swap/doc.md', { kind: 'block', h: [[1, '節']], b: 0, f: 'A社のブロック', n: 2 }));
  await expect(pop.locator('#popoutScale pre')).toContainText('A社のブロック');
  const abs = path.join(dir, 'swap/doc.md');
  await writeFile(abs, '# 節\n\n```\nB社のブロック\nB社の2行目\n```\n\n```\nA社のブロック\nA社の2行目\n```\n');
  await pop.waitForTimeout(800);
  await expect(pop.locator('#popoutScale pre')).toContainText('A社のブロック');
  await expect(pop.locator('#popoutScale')).not.toContainText('B社');
  await pop.close();
});

test('4: Review left ON in this browser — the present window never draws deleted lines', async ({ page }) => {
  await page.goto(`${server.baseURL}/?path=review%2Fdoc.md`);
  await page.locator('#reviewModeToggle').click();
  await expect(page.locator('#content')).toContainText('A社の段落');
  await page.waitForTimeout(300); // baseline recorded
  await writeFile(path.join(dir, 'review/doc.md'), '# 文書\n\n残る段落。\n');
  await expect(page.locator('.diff-removed-inline')).toContainText('A社の段落');
  await page.goto(present('review/doc.md'));
  await expect(page.locator('#content h1')).toHaveText('文書');
  await page.waitForTimeout(500);
  expect(await page.content()).not.toContain('A社の段落');
});

test('5: a Marp deck in the present window carries no speaker notes (not even in the DOM)', async ({ page }) => {
  await page.goto(present('deck/deck.md'));
  await expect(page.locator('.marpit')).toBeVisible();
  expect(await page.content()).not.toContain('A社との交渉内容');
});

test('6: the pop-out window shows the file name (title only), never its folders', async ({ context }) => {
  const opened = [];
  const r = await show('pop/社内用/doc.md', { popout: true, heading: '予算' }, { openUrl: async (u) => { const p = await context.newPage(); opened.push(p); await p.goto(u); }, openWaitMs: 10_000 });
  expect(r.out.shown).toBe(true);
  // 0.6.23: no header bar — the file name is only in the title, never the folder
  await expect(opened[0].locator('#popoutBody')).toBeVisible();
  await expect.poll(() => opened[0].title()).toContain('doc.md');
  expect(await opened[0].title()).not.toContain('社内用');
  expect(await opened[0].evaluate(() => document.body.innerText)).not.toContain('社内用');
  await opened[0].close();
});

test('7: a style that cannot be read never puts a path on screen', async ({ page }) => {
  await page.goto(`${server.baseURL}/?path=missing%2Fdoc.md`);
  await expect(page.locator('#content h1')).toHaveText('無いスタイル');
  await expect(page.locator('#statusText')).toHaveText('Style not found');
  await expect(page.locator('#statusText')).not.toContainText('/');
});

test('8: a file changed while another was shown — showing it again shows the new text, then "shown"', async ({ page }) => {
  await page.goto(present('stale/one.md'));
  await expect(page.locator('#content')).toContainText('旧版');
  await show('stale/two.md', { open: true });
  await expect(page.locator('#content h1')).toHaveText('二');
  await writeFile(path.join(dir, 'stale/one.md'), '# 一\n\n新版\n');
  await page.waitForTimeout(300);
  const r = await show('stale/one.md', { open: true });
  expect(r.out.shown).toBe(true);
  await expect(page.locator('#content')).toContainText('新版');
});

test('9: --heading on the 2nd Marp slide turns to that slide', async ({ page }) => {
  await page.goto(present('deck/deck.md'));
  await expect(page.locator('.marpit')).toBeVisible();
  const r = await show('deck/deck.md', { open: true, heading: '結論' });
  expect(r.out.shown).toBe(true);
  await expect(page.locator('.slide-counter')).toHaveText('2 / 2');
});

test('10: --style beats mdv.config.json on screen too', async ({ page }) => {
  await page.goto(present('cfg/doc.md'));
  await expect(page.locator('#content h1')).toHaveCSS('color', 'rgb(255, 0, 0)');
  const r = await show('cfg/doc.md', { open: true, style: path.join(dir, 'cfg/blue.css') });
  expect(r.out).toMatchObject({ shown: true, styleReason: 'option', style: 'blue' });
  await expect(page.locator('#content h1')).toHaveCSS('color', 'rgb(0, 0, 255)');
  // the .md itself was not written
  expect(await readFile(path.join(dir, 'cfg/doc.md'), 'utf-8')).toBe('# 色\n');
});

test('11: a file deleted and written again — the pop-out shows the new text', async ({ context }) => {
  const opened = [];
  const openUrl = async (u) => { const p = await context.newPage(); opened.push(p); await p.goto(u); };
  await show('pop/社内用/doc.md', { popout: true, heading: '予算' }, { openUrl, openWaitMs: 10_000 });
  const pop = opened[0];
  await expect(pop.locator('#popoutScale')).toContainText('100万円');
  const abs = path.join(dir, 'pop/社内用/doc.md');
  await rm(abs);
  await pop.waitForTimeout(1500);
  await writeFile(abs, '# 予算\n\n```\n200万円\n```\n');
  await expect(pop.locator('#popoutScale')).toContainText('200万円', { timeout: 8000 });
  const r = await show('pop/社内用/doc.md', { popout: true, heading: '予算' }, { openUrl });
  expect(r.out).toMatchObject({ shown: true, window: 'existing' });
  await pop.close();
});

test('12: no style chosen while styles/ exists — the ordinary PDF button prints as before (no STYLE_UNDECIDED)', async ({ page }) => {
  await page.addInitScript(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  const exports = [];
  page.on('request', (r) => { if (r.url().includes('/api/pdf/export')) exports.push(r.url()); });
  await page.goto(`${server.baseURL}/?path=nostyle%2Fdoc.md`);
  await expect(page.locator('#content h1')).toHaveText('文書');
  await page.waitForTimeout(300);
  await page.locator('#printBtn').click();
  await expect.poll(() => page.evaluate(() => window.__printed)).toBe(1);
  expect(exports).toEqual([]);
});

test('carbon 1: a Style panel value left in this browser does not replace the document\'s style (present and ordinary window)', async ({ page }) => {
  // 0.6.27: the panel is gone; an old browser may still hold its value.
  await page.addInitScript(() => { localStorage.setItem('mdv-pdf-style-path', 'cfg/red.css'); });
  await page.goto(present('wide/doc.md'));
  await expect(page.locator('#content h1')).toHaveCSS('color', 'rgb(9, 8, 7)');
  await page.goto(`${server.baseURL}/?path=wide%2Fdoc.md`);
  await expect(page.locator('#content h1')).toHaveCSS('color', 'rgb(9, 8, 7)');
  await page.waitForTimeout(300);
  await expect(page.locator('#content h1')).toHaveCSS('color', 'rgb(9, 8, 7)');
});

test('carbon 4: pop-out of one code block — fits the width by default and wears the document\'s style', async ({ context }) => {
  const opened = [];
  const r = await show('wide/doc.md', { popout: true, block: '' }, { openUrl: async (u) => { const p = await context.newPage(); opened.push(p); await p.goto(u); }, openWaitMs: 10_000 });
  expect(r.out).toMatchObject({ shown: true, view: 'popout' });
  const pop = opened[0];
  await expect(pop.locator('#popoutScale pre')).toContainText('【終わり】');
  await expect.poll(() => pop.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await expect(pop.locator('#popoutBody')).toHaveClass(/pdf-style-preview/);
  await pop.close();
});

test('dogfood 0.6.20: the present window\'s DOM carries no folder name, even on the document style element', async ({ page }) => {
  await page.goto(present('顧客Z社_秘/doc.md'));
  await expect(page.locator('#content h1')).toHaveCSS('color', 'rgb(1, 2, 3)');
  const html = await page.evaluate(() => document.documentElement.outerHTML);
  expect(html.includes('顧客Z社_秘')).toBe(false);
});

test('dogfood 0.6.21: pop-out in a narrow window — "fit" shrinks the highlighted tree so its right end is inside the window', async ({ context }) => {
  const opened = [];
  const r = await show('wide/doc.md', { popout: true, block: '' }, { openUrl: async (u) => { const p = await context.newPage(); opened.push(p); await p.goto(u); }, openWaitMs: 10_000 });
  expect(r.out).toMatchObject({ shown: true, view: 'popout' });
  const pop = opened[0];
  await expect(pop.locator('#popoutScale pre code.hljs')).toContainText('【終わり】');
  await pop.setViewportSize({ width: 430, height: 700 });
  // the right end of the text (not the box: highlight.js makes <code> scroll by itself)
  await expect.poll(() => pop.evaluate(() => {
    const r = document.createRange();
    r.selectNodeContents(document.querySelector('#popoutScale pre code'));
    return Math.round(r.getBoundingClientRect().right - document.documentElement.clientWidth);
  })).toBeLessThanOrEqual(0);
  await pop.close();
});
