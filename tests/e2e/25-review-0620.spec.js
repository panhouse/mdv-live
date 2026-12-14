import { test, expect } from '@playwright/test';
import { realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { makeFixtureDir, seedFiles, startServer, removeFixtureDir } from './helpers.js';
import { runShow } from '../../src/cli/show.js';

// Review of 0.6.19 (Astra, 2026-12-14, second pass): each test is the
// reproduction it was reported with. Unit-level ones: tests/test-review-0620.js.

test.describe.configure({ mode: 'default' });

let dir;
let server;
const TREE = Array.from({ length: 120 }, (_, i) => `├── 見積書の項目名と費用の内訳 ${i}`).join('\n');

test.beforeAll(async () => {
  dir = await makeFixtureDir('mdv-e2e-review0620-');
  await seedFiles(dir, {
    'A/a.md': '---\ncss: ./a.css\n---\n# A の資料\n',
    'A/a.css': 'h1::before { content: "A社"; }',
    'B/b.md': '---\ncss: ./b.css\n---\n# B の資料\n',
    'B/b.css': 'h1::before { content: "B社"; }',
    's/1/2/3/4/5/one.md': '# 一\n\n最初の本文\n',
    'slow/two.md': '# 二\n',
    'e/1/2/3/4/5/doc.md': '# 消す前の本文\n', // below the watch depth: no file_update
    'deck/deck.md': '---\nmarp: true\n---\n\n<h1>予算</h1>\n\n---\n\n# 予算\n\n二枚目\n',
    'fm/doc.md': '---\ncss: /Users/x/A社/report.css\n顧客: A社\n---\n# 本文\n',
    'notes/deck.md': '---\nmarp: true\n---\n\n# 表紙\n\n<!-- A社との交渉 -->\n',
    'order/doc.md': '# 節\n\n```\nA社の1\nA社の2\n```\n\n```\nB社の1\nB社の2\n```\n',
    'long/doc.md': '# 木\n\n```\n' + TREE + '\n```\n',
  });
  server = await startServer(dir);
});

test.afterAll(async () => {
  await server.stop();
  await removeFixtureDir(dir);
});

async function show(file, values = {}, extra = {}) {
  const lines = [];
  const code = await runShow({ values: { json: true, ...values }, positionals: [path.join(dir, file)] }, {
    write: (l) => lines.push(l),
    discoverServers: async () => [{ port: server.port, root: (await realpath(dir)).normalize('NFC'), version: '9.9.9', features: ['show-reply'] }],
    ...extra,
  });
  return { code, out: JSON.parse(lines[0]) };
}
const present = (p) => `${server.baseURL}/?path=${encodeURIComponent(p)}&view=present`;
const before = (page) => page.locator('#content h1').evaluate((h) => getComputedStyle(h, '::before').content);

test('#1 while B\'s CSS is loading (or never loads), B\'s page does not wear A\'s CSS', async ({ page }) => {
  await page.goto(present('A/a.md'));
  await expect.poll(() => before(page)).toBe('"A社"');
  await page.route('**/api/doc-style?path=B*', (route) => route.abort());
  const r = await show('B/b.md', { open: true });
  expect(r.out.shown).toBe(true);
  await expect(page.locator('#content h1')).toHaveText(/B の資料/);
  await page.waitForTimeout(300);
  expect(await before(page)).not.toBe('"A社"');
});

test('#2 a slow re-read of A that lands after B is shown is not drawn on B\'s screen', async ({ page }) => {
  await page.goto(present('s/1/2/3/4/5/one.md'));
  await expect(page.locator('#content')).toContainText('最初の本文');
  let release;
  const held = new Promise((r) => { release = r; });
  let holdOnce = true; // only A's re-read is held; nothing else
  await page.route('**/api/file?path=s%2F1%2F2%2F3%2F4%2F5%2Fone.md*', async (route) => {
    if (holdOnce) { holdOnce = false; await held; }
    await route.continue().catch(() => {});
  });
  await writeFile(path.join(dir, 's/1/2/3/4/5/one.md'), '# 一\n\nA社の新しい本文\n');
  await page.evaluate(() => window.dispatchEvent(new window.Event('focus')));
  await page.waitForTimeout(200);
  const r = await show('slow/two.md', { open: true });
  expect(r.out.shown).toBe(true);
  release();
  await page.waitForTimeout(800);
  await expect(page.locator('#content h1')).toHaveText('二');
  await expect(page.locator('#content')).not.toContainText('A社の新しい本文');
});

test('#4 present window: ⌘E does not open the raw text (Marp speaker notes)', async ({ page }) => {
  await page.goto(present('notes/deck.md'));
  await expect(page.locator('#content svg[data-marpit-svg]').first()).toBeVisible();
  await page.keyboard.press('Meta+e');
  await page.keyboard.press('Control+e');
  await page.waitForTimeout(400);
  expect(await page.content()).not.toContain('A社との交渉');
});

test('#4 a front matter with a Japanese key (顧客: A社) and an absolute css path is not shown as text', async ({ page }) => {
  await page.goto(present('fm/doc.md'));
  await expect(page.locator('#content h1')).toHaveText('本文');
  await expect(page.locator('#content')).not.toContainText('A社');
  await expect(page.locator('#content')).not.toContainText('/Users/');
});

test('#6 --block 1 again after the blocks were reordered shows the CURRENT 1st block', async ({ context }) => {
  const opened = [];
  const openUrl = async (u) => { const p = await context.newPage(); opened.push(p); await p.goto(u); };
  const r1 = await show('order/doc.md', { popout: true, block: '1' }, { openUrl, openWaitMs: 10_000 });
  expect(r1.out.shown).toBe(true);
  await expect(opened[0].locator('#popoutScale pre')).toContainText('A社の1');
  await writeFile(path.join(dir, 'order/doc.md'), '# 節\n\n```\nB社の1\nB社の2\n```\n\n```\nA社の1\nA社の2\n```\n');
  await expect(opened[0].locator('#popoutScale pre')).toContainText('A社の1'); // the open window follows its own block
  await opened[0].waitForTimeout(500);
  const r2 = await show('order/doc.md', { popout: true, block: '1' }, { openUrl, openWaitMs: 10_000 });
  expect(r2.out.shown).toBe(true);
  const shownNow = opened[opened.length - 1];
  await expect(shownNow.locator('#popoutScale pre')).toContainText('B社の1');
});

test('#7 a file emptied and shown again is drawn empty — never the old text with shown:true', async ({ page }) => {
  await page.goto(present('e/1/2/3/4/5/doc.md'));
  await expect(page.locator('#content h1')).toHaveText('消す前の本文');
  await writeFile(path.join(dir, 'e/1/2/3/4/5/doc.md'), '');
  const r = await show('e/1/2/3/4/5/doc.md', { open: true });
  expect(r.out.shown).toBe(true);
  await expect(page.locator('#content')).not.toContainText('消す前の本文');
});

test('#8 Marp: --heading 予算 turns to the slide with the markdown heading, not the HTML <h1>', async ({ page }) => {
  await page.goto(present('deck/deck.md'));
  await expect(page.locator('#content svg[data-marpit-svg]').first()).toBeVisible();
  const r = await show('deck/deck.md', { open: true, heading: '予算' });
  expect(r.out.shown).toBe(true);
  await expect.poll(() => page.evaluate(() => {
    const slides = [...document.querySelectorAll('.marpit > svg[data-marpit-svg]')];
    const shown = slides.find((s) => getComputedStyle(s).display !== 'none' && s.getBoundingClientRect().width > 0);
    return shown ? shown.textContent : '';
  })).toContain('二枚目');
});

test('#10 a pop-out of a 120-line tree opens (URL under the 16 KB request limit)', async ({ context }) => {
  const opened = [];
  const r = await show('long/doc.md', { popout: true, block: '1' }, { openUrl: async (u) => { const p = await context.newPage(); opened.push(p); await p.goto(u); }, openWaitMs: 10_000 });
  expect(r.out.shown).toBe(true);
  expect(opened[0].url().length).toBeLessThan(8000);
  await expect(opened[0].locator('#popoutScale pre')).toContainText('見積書の項目名と費用の内訳 119');
});
