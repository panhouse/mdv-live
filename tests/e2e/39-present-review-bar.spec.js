import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { makeFixtureDir, seedFiles, startServer, removeFixtureDir } from './helpers.js';

// 0.8.2: the present window (`mdv show`, the pop-out page) gets Review and
// ✓ 確認 in a small bar at the bottom right — the Marp nav's look and place,
// × hides it, N brings it back. A Marp deck gets them inside its own nav
// (one bar, not two).
// Safety line: Review starts OFF in every present window and is that
// window's own state — the ordinary window's saved Review setting is neither
// read nor written. While OFF no GET /api/diff is sent (0.7.5).
// Red before: the present window had no such buttons at all.

let dir;
let server;

test.beforeAll(async () => {
  dir = await makeFixtureDir('mdv-e2e-present-reviewbar-');
  await seedFiles(dir, {
    'doc.md': '# 一版\n\n消える段落。\n\n残る段落。\n',
    'deck.md': '---\nmarp: true\n---\n\n# 1枚目\n\n---\n\n# 2枚目\n'
  });
  server = await startServer(dir);
});

test.afterAll(async () => {
  await server.stop();
  await removeFixtureDir(dir);
});

function countDiffs(page) {
  const seen = [];
  page.on('request', (r) => { if (new URL(r.url()).pathname === '/api/diff') seen.push(r.url()); });
  return seen;
}

const present = (p) => `${server.baseURL}/?path=${encodeURIComponent(p)}&view=present`;

test('md: Review starts OFF (ignores the saved ON), turns on, confirms, never writes the saved setting', async ({ page }) => {
  // The ordinary window left Review ON in this browser.
  await page.addInitScript(() => { localStorage.setItem('mdv-review-mode', 'true'); });
  const diffs = countDiffs(page);
  await page.goto(present('doc.md'));
  await expect(page.locator('#content h1')).toHaveText('一版');

  const bar = page.locator('.present-review-bar');
  const review = bar.locator('#reviewModeToggle');
  const confirm = bar.locator('#diffConfirmBtn');
  await expect(review).toBeVisible();
  await expect(review).toHaveAttribute('aria-pressed', 'false');
  await expect(confirm).toBeHidden();
  // bottom right, like the Marp nav
  const box = await bar.boundingBox();
  const vp = page.viewportSize();
  expect(box.x + box.width).toBeGreaterThan(vp.width - 80);
  expect(box.y + box.height).toBeGreaterThan(vp.height - 80);
  await page.waitForTimeout(500);
  expect(diffs).toEqual([]);

  await review.click();
  await expect(review).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => diffs.length).toBeGreaterThan(0);
  await expect(confirm).toBeVisible();
  await expect(confirm).toBeDisabled(); // nothing changed yet

  await writeFile(path.join(dir, 'doc.md'), '# 二版\n\n残る段落。\n');
  await expect(page.locator('#content h1')).toHaveText('二版');
  await expect(page.locator('.diff-removed-inline')).toContainText('消える段落');
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(confirm).toBeDisabled();
  await expect(page.locator('.diff-removed-inline')).toHaveCount(0);

  // OFF again: no marks, and the ordinary window's saved ON is untouched.
  await review.click();
  await expect(review).toHaveAttribute('aria-pressed', 'false');
  await expect(confirm).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('mdv-review-mode'))).toBe('true');
  const before = diffs.length;
  await writeFile(path.join(dir, 'doc.md'), '# 三版\n\n残る段落。\n');
  await expect(page.locator('#content h1')).toHaveText('三版');
  await page.waitForTimeout(500);
  expect(diffs.length).toBe(before);
});

test('md: × hides the bar, N brings it back', async ({ page }) => {
  await page.goto(present('doc.md'));
  const bar = page.locator('.present-review-bar');
  await expect(bar).toBeVisible();
  await bar.locator('.marp-close-nav').click();
  await expect(bar).toBeHidden();
  await page.keyboard.press('n');
  await expect(bar).toBeVisible();
});

test('Marp: the two buttons sit in the deck nav — one bar; × hides it, N brings it back', async ({ page }) => {
  await page.goto(present('deck.md'));
  await expect(page.locator('.marpit')).toBeVisible();
  const navs = page.locator('.marp-nav:visible');
  await expect(navs).toHaveCount(1);
  const nav = navs.first();
  await expect(nav.locator('.slide-counter')).toBeVisible();
  await expect(nav.locator('#reviewModeToggle')).toBeVisible();
  await expect(nav.locator('#reviewModeToggle')).toHaveAttribute('aria-pressed', 'false');
  await nav.locator('.marp-close-nav').click();
  await expect(page.locator('.marp-nav:visible')).toHaveCount(0);
  await page.keyboard.press('n');
  await expect(page.locator('.marp-nav:visible')).toHaveCount(1);
  await expect(page.locator('.marp-nav:visible #reviewModeToggle')).toBeVisible();
});

test('ordinary window: Review stays in the toolbar, no bar', async ({ page }) => {
  await page.goto(`${server.baseURL}/?path=doc.md`);
  await expect(page.locator('#content h1')).toBeVisible();
  await expect(page.locator('.toolbar #reviewModeToggle')).toBeVisible();
  await expect(page.locator('.present-review-bar')).toHaveCount(0);
});
