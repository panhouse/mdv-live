import { test, expect } from '@playwright/test';
import { readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { makeFixtureDir, seedFiles, startServer, removeFixtureDir } from './helpers.js';
import { runShow } from '../../src/cli/show.js';

// 0.6.18 `mdv show` in a real browser. Guards:
// (1) the present view (the window `mdv show` opens) shows no other file or
//     folder name — safe to share the screen — and no edit buttons; the
//     sidebar toggle still unfolds the list; an ordinary window is unchanged;
// (2) the screen uses the style remembered for the file (same as mdv pdf),
//     and the front matter that remembers it is not shown;
// (3) `--open` reaches ONE window (the most recently active) and is "shown"
//     only on that window's answer;
// (4) `--popout` opens the section once, keeps showing THAT section while
//     a paragraph + front matter are added above it, and is reused.

test.describe.configure({ mode: 'serial' });

let fixtureDir;
let server;
const DOC = [
  // a document's own <style> with !important (the 271 logic tree does this)
  '<style>pre code{font-size:16.5px!important}</style>', '',
  '# 企画', '',
  '## 第2回（12/7）話の筋', '', '前回の話。', '',
  '## 第3回（12/14）話の筋', '',
  '```', '問い', '├── 答え', '└── やり方', '```', '',
  '## 次の節', '', '後ろの段落。', '',
  '```', '├── ' + 'とても長い行の木の枝で、右の端まで続いて最後に終わりの印がある'.repeat(3) + '【終わり】', '```', '',
  '[別のファイル](../顧客A社/秘密の議事録.md)', ''
].join('\n');

test.beforeAll(async () => {
  fixtureDir = await makeFixtureDir('mdv-e2e-show-');
  await seedFiles(fixtureDir, {
    '04_提案/企画.md': '---\ncss: ../look.css\n---\n' + DOC,
    'look.css': 'h1 { color: rgb(1, 2, 3); }',
    '顧客A社/秘密の議事録.md': '# A\n',
    '顧客B社/別件.md': '# B\n',
  });
  server = await startServer(fixtureDir);
});

test.afterAll(async () => {
  await server.stop();
  await removeFixtureDir(fixtureDir);
});

const FILE = '04_提案/企画.md';
const showDeps = (extra = {}) => ({
  write: () => {},
  discoverServers: async () => [{ port: server.port, root: (await realpath(fixtureDir)).normalize('NFC'), version: '9.9.9', features: ['show-reply'] }],
  ...extra,
});
async function show(values, extra) {
  const lines = [];
  const code = await runShow({ values: { json: true, ...values }, positionals: [path.join(fixtureDir, FILE)] },
    showDeps({ write: (l) => lines.push(l), ...extra }));
  return { code, out: JSON.parse(lines[0]) };
}

test('present view: only the document in its style — no other names, no tab bar, no edit buttons', async ({ page }) => {
  await page.goto(`${server.baseURL}/?path=${encodeURIComponent(FILE)}&view=present`);
  await expect(page.locator('#content h1')).toHaveText(/企画/);
  await expect(page.locator('#content h1')).toHaveCSS('color', 'rgb(1, 2, 3)');

  const visible = await page.evaluate(() => document.body.innerText);
  for (const name of ['顧客A社', '秘密の議事録', '顧客B社', '別件', 'look.css', 'css:']) {
    expect(visible).not.toContain(name);
  }
  await expect(page.locator('#tabBar')).toBeHidden();
  await expect(page.locator('#editToggle')).toBeHidden();
  await expect(page.locator('#shutdownBtn')).toBeHidden();
  // 0.6.23: no toolbar at all (theme / PDF / file name) — the title has the name
  await expect(page.locator('.toolbar')).toBeHidden();
  await expect(page.locator('#themeToggle')).toBeHidden();
  await expect(page.locator('#printBtn')).toBeHidden();
  await expect(page).toHaveTitle('企画.md - MDV');
  // nor in a hover tooltip (dogfood 2026-12-14: the file name's title was "04_提案/企画.md")
  const titles = await page.evaluate(() => [...document.querySelectorAll('[title]')].map((e) => e.title));
  expect(titles.filter((t) => t.includes('04_提案'))).toEqual([]);
  // no maker's words on a shared screen
  await expect(page.locator('#statusText')).toBeHidden();
  await expect(page.locator('#sidebarToggle')).toBeHidden();
});

test('present view: the file list is never fetched — not in the DOM, not on the wire; ⌘K, ⌘B and links to other files are closed', async ({ page }) => {
  const treeCalls = [];
  page.on('request', (r) => { if (/\/api\/(tree|search)/.test(r.url())) treeCalls.push(r.url()); });
  await page.goto(`${server.baseURL}/?path=${encodeURIComponent(FILE)}&view=present`);
  await expect(page.locator('#content h1')).toHaveText(/企画/);
  await page.keyboard.press('Meta+b');
  await page.keyboard.press('Control+b');
  await page.keyboard.press('Meta+k');
  await page.keyboard.press('Control+k');
  await page.locator('#content a', { hasText: '別のファイル' }).click();
  await page.waitForTimeout(300);
  const html = await page.content();
  for (const name of ['顧客A社', '秘密の議事録', '顧客B社', '別件']) {
    expect(html.replace(/href="[^"]*"/g, '')).not.toContain(name);
  }
  expect(treeCalls).toEqual([]);
  await expect(page.locator('#content h1')).toHaveText(/企画/);
  expect(page.url()).toContain('view=present');
});

test('present view: the document is centred at page width; a wide code block is shown whole (not cut, no sideways scroll)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${server.baseURL}/?path=${encodeURIComponent(FILE)}&view=present`);
  const pre = page.locator('#content pre', { hasText: '【終わり】' });
  await expect(pre).toBeVisible();
  await expect.poll(() => pre.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  // The text itself ends inside the box. (scrollWidth alone is blind: highlight.js
  // makes the <code> a scroller of its own, so the <pre> "fits" while the right
  // side is clipped inside the code — dogfood 2026-12-14.)
  await expect.poll(() => pre.evaluate((el) => {
    const r = document.createRange();
    r.selectNodeContents(el.querySelector('code'));
    const box = el.getBoundingClientRect();
    return Math.round(r.getBoundingClientRect().right - (box.right - parseFloat(getComputedStyle(el).paddingRight)));
  })).toBeLessThanOrEqual(1);
  // 0.6.30: too wide even at the floor → wrapped at its own size, branch
  // marks kept in their column (tests/e2e/28-present-look.spec.js)
  await expect(pre).toHaveClass(/code-wrap/);
  const box = await page.locator('#content .markdown-body').boundingBox();
  const content = await page.locator('#content').boundingBox();
  const left = box.x - content.x;
  const right = content.x + content.width - (box.x + box.width);
  expect(Math.abs(left - right)).toBeLessThan(24); // centred
  // 0.6.35: a page, not the whole monitor — about 46em of 18px text
  // (tests/e2e/30-present-exec-look.spec.js), never narrowed by the style
  expect(box.width).toBeGreaterThan(46 * 18 - 2);
  expect(box.width).toBeLessThanOrEqual(46 * 18 + 1);
});

test('an ordinary window is unchanged (file list shown)', async ({ page }) => {
  await page.goto(server.baseURL + '/');
  await expect(page.locator('#fileTree')).toContainText('顧客A社');
  await expect(page.locator('#editToggle')).toBeVisible();
});

test('--open goes to the most recently active window only, and is "shown" on its answer', async ({ context }) => {
  const first = await context.newPage();
  await first.goto(`${server.baseURL}/?view=present`);
  const second = await context.newPage();
  await second.goto(`${server.baseURL}/?view=present`);
  await expect(second.locator('#statusText')).toHaveText('Connected');
  await expect(first.locator('#statusText')).toHaveText('Connected');
  await first.evaluate(() => window.dispatchEvent(new window.Event('focus')));
  await first.waitForTimeout(100);

  const r = await show({ open: true, heading: '第3回' });
  expect(r.code).toBe(0);
  expect(r.out).toMatchObject({ status: 'shown', view: 'main', window: 'existing', heading: '第3回（12/14）話の筋', styleReason: 'front-matter' });
  await expect(first.locator('#content h2').nth(1)).toHaveText(/第3回/);
  await expect(second.locator('#content h1')).toHaveCount(0);
  await first.close();
  await second.close();
});

test('a show arriving while the window is still opening the same file makes ONE tab (file name stays in the title)', async ({ page }) => {
  const opened = [];
  const openUrl = async (u) => { opened.push(u); await page.goto(u); };
  const r = await show({ open: true, heading: '第3回' }, { openUrl, openWaitMs: 10_000 });
  expect(r.out).toMatchObject({ status: 'shown', window: 'opened' });
  await expect(page).toHaveTitle('企画.md - MDV');
  await expect(page.locator('#tabBar .tab')).toHaveCount(1);
});

test('--popout: one window that keeps the same section through edits above it, reused on the next call', async ({ context }) => {
  const opened = [];
  const openUrl = async (u) => { const p = await context.newPage(); opened.push(p); await p.goto(u); };

  const r1 = await show({ popout: true, heading: '第3回' }, { openUrl, openWaitMs: 10_000 });
  expect(r1.code).toBe(0);
  expect(r1.out).toMatchObject({ status: 'shown', view: 'popout', window: 'opened' });
  expect(opened).toHaveLength(1);
  const pop = opened[0];
  await expect(pop.locator('#popoutScale h2')).toHaveText(/第3回/);
  await expect(pop.locator('#popoutScale pre')).toContainText('├── 答え');

  // AI edits: an overview paragraph + another front matter key at the top, then the tree
  const abs = path.join(fixtureDir, FILE);
  let text = await readFile(abs, 'utf-8');
  text = text.replace('---\ncss: ../look.css\n---\n', '---\ntitle: 企画\ncss: ../look.css\n---\n\n概要の段落。\n\n```\n別のブロック\n```\n\n');
  await writeFile(abs, text);
  await expect(pop.locator('#popoutWarning')).toBeHidden();
  text = text.replace('├── 答え', '├── 答え（直した）');
  await writeFile(abs, text);
  await expect(pop.locator('#popoutScale pre')).toContainText('答え（直した）');
  await expect(pop.locator('#popoutScale h2')).toHaveText(/第3回/);
  await expect(pop.locator('#popoutScale')).not.toContainText('別のブロック');

  const r2 = await show({ popout: true, heading: '第3回（12/14）話の筋' }, { openUrl });
  expect(r2.out).toMatchObject({ status: 'shown', window: 'existing' });
  expect(opened).toHaveLength(1);
});

test('0.6.36 --popout --url-only: opens nothing; the URL, opened in a tab (an app\'s built-in browser), shows only the section', async ({ page, context }) => {
  const opened = [];
  const r = await show({ popout: true, 'url-only': true, heading: '第3回' }, { openUrl: async (u) => { opened.push(u); } });
  expect(r.code).toBe(0);
  expect(r.out).toMatchObject({ status: 'url', shown: false, view: 'popout' });
  expect(opened).toEqual([]);
  expect(context.pages()).toHaveLength(1);
  await page.goto(r.out.url);
  await expect(page.locator('#popoutScale h2')).toHaveText(/第3回/);
  await expect(page.locator('#popoutScale pre')).toContainText('答え');
  await expect(page.locator('#popoutScale')).not.toContainText('前回の話');
  await expect(page.locator('#popoutScale')).not.toContainText('後ろの段落');
});

test('0.6.24: the ordinary window does not put the file name in the toolbar (the title has it)', async ({ page }) => {
  await page.goto(`${server.baseURL}/?path=${encodeURIComponent(FILE)}`);
  await expect(page.locator('#content h1')).toHaveText(/企画/);
  await expect(page).toHaveTitle('企画.md - MDV');
  expect(await page.locator('.toolbar').innerText()).not.toContain('企画.md');
});

test('0.6.24: the toolbar button opens this page in its own window — the present view (only the document), one window per file', async ({ page, context }) => {
  await page.goto(`${server.baseURL}/?path=${encodeURIComponent(FILE)}`);
  await expect(page.locator('#content h1')).toHaveText(/企画/);
  // no per-block / per-section buttons any more
  await expect(page.locator('.block-popout-btn, .section-popout-btn')).toHaveCount(0);
  const [win] = await Promise.all([context.waitForEvent('page'), page.locator('#pageWindowBtn').click()]);
  await expect(win.locator('#content h1')).toHaveText(/企画/);
  expect(new URL(win.url()).searchParams.get('view')).toBe('present');
  await expect(win.locator('.toolbar')).toBeHidden();
  // pressing again for the same file reuses that window (no second one)
  let extra = 0;
  context.on('page', () => { extra++; });
  await page.locator('#pageWindowBtn').click();
  await page.waitForTimeout(500);
  expect(extra).toBe(0);
  await win.close();
});

test('0.6.25: a narrow ordinary window never cuts the toolbar off on the right (buttons wrap)', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await page.goto(`${server.baseURL}/?path=${encodeURIComponent(FILE)}`);
  await expect(page.locator('#content h1')).toHaveText(/企画/);
  const over = await page.evaluate(() => { const t = document.querySelector('.toolbar'); return t.scrollWidth - t.clientWidth; });
  expect(over).toBeLessThanOrEqual(0);
  await expect(page.locator('#reviewModeToggle')).toBeInViewport();
});
