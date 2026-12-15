import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { makeFixtureDir, seedFiles, startServer, removeFixtureDir, buildMarpDeck } from './helpers.js';

// 0.8.3: the small bottom-right bar can be dragged on every screen — the
// Marp nav in the ordinary window and in the present window, and the
// present window's own bar for a non-Marp document. Grabbing a button does
// not drag (the button still works). The place is kept for the window's
// life: changing slides and re-rendering the file do not snap it back.
// Red before: the Marp nav moved only in fullscreen, the present window's
// own bar never moved.

let dir;
let server;

test.beforeAll(async () => {
  dir = await makeFixtureDir('mdv-e2e-bar-drag-');
  await seedFiles(dir, {
    'deck.md': buildMarpDeck(['n1', 'n2']),
    'pdeck.md': buildMarpDeck(['n1', 'n2']),
    'doc.md': '# 一版\n\n本文。\n'
  });
  server = await startServer(dir);
});

test.afterAll(async () => {
  await server.stop();
  await removeFixtureDir(dir);
});

const url = (p, present) =>
  `${server.baseURL}/?path=${encodeURIComponent(p)}${present ? '&view=present' : ''}`;

async function drag(page, x, y, dx, dy) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 6 });
  await page.mouse.up();
}

/** Drag the bar by its empty part (`grab`) and return its box after. */
async function dragBar(page, bar, grab) {
  const before = await bar.boundingBox();
  const g = await grab.boundingBox();
  await drag(page, g.x + g.width / 2, g.y + g.height / 2, -300, -200);
  const after = await bar.boundingBox();
  expect(after.x).toBeLessThan(before.x - 250);
  expect(after.y).toBeLessThan(before.y - 150);
  return after;
}

/** Pressing a button and moving does not move the bar. */
async function buttonDoesNotDrag(page, bar, button) {
  const before = await bar.boundingBox();
  const b = await button.boundingBox();
  await drag(page, b.x + b.width / 2, b.y + b.height / 2, -120, -80);
  const after = await bar.boundingBox();
  expect(Math.round(after.x)).toBe(Math.round(before.x));
  expect(Math.round(after.y)).toBe(Math.round(before.y));
}

function samePlace(a, b) {
  expect(Math.round(a.x)).toBe(Math.round(b.x));
  expect(Math.round(a.y)).toBe(Math.round(b.y));
}

for (const present of [false, true]) {
  const file = present ? 'pdeck.md' : 'deck.md';
  test(`Marp nav (${present ? 'present' : 'ordinary'} window): drags, buttons do not, kept across slides and re-render`, async ({ page }) => {
    await page.goto(url(file, present));
    await expect(page.locator('.marpit > svg[data-marpit-svg]')).toHaveCount(2);
    const nav = page.locator('.marp-nav');
    const counter = nav.locator('.slide-counter');
    await expect(counter).toHaveText('1 / 2');

    const moved = await dragBar(page, nav, counter);

    await buttonDoesNotDrag(page, nav, nav.locator('.marp-next'));
    await nav.locator('.marp-next').click();
    await expect(counter).toHaveText('2 / 2');
    samePlace(await nav.boundingBox(), moved);

    await page.keyboard.press('ArrowLeft');
    await expect(counter).toHaveText('1 / 2');
    samePlace(await nav.boundingBox(), moved);

    await writeFile(path.join(dir, file), buildMarpDeck(['n1', 'n2']).replace('# Slide 1', '# Slide 1 v2'));
    await expect(page.locator('.marpit')).toContainText('Slide 1 v2');
    samePlace(await page.locator('.marp-nav').boundingBox(), moved);

    // A smaller window pulls it back inside.
    await page.setViewportSize({ width: 400, height: 300 });
    await expect.poll(async () => {
      const b = await page.locator('.marp-nav').boundingBox();
      return b.x >= 0 && b.y >= 0 && b.x + b.width <= 400 + 1 && b.y + b.height <= 300 + 1;
    }).toBe(true);
  });
}

test('present window, non-Marp bar: drags, Review button does not, kept across re-render', async ({ page }) => {
  await page.goto(url('doc.md', true));
  await expect(page.locator('#content h1')).toHaveText('一版');
  const bar = page.locator('.present-review-bar');
  const review = bar.locator('#reviewModeToggle');
  await expect(review).toBeVisible();

  // The bar's own padding, left of its first button, is the empty part.
  const box = await bar.boundingBox();
  const first = await review.boundingBox();
  const before = box;
  const gx = (box.x + first.x) / 2;
  const gy = box.y + box.height / 2;
  await drag(page, gx, gy, -300, -200);
  const moved = await bar.boundingBox();
  expect(moved.x).toBeLessThan(before.x - 250);
  expect(moved.y).toBeLessThan(before.y - 150);

  await buttonDoesNotDrag(page, bar, review);
  await review.click();
  await expect(review).toHaveAttribute('aria-pressed', 'true');
  samePlace(await bar.boundingBox(), moved);

  await writeFile(path.join(dir, 'doc.md'), '# 二版\n\n本文。\n');
  await expect(page.locator('#content h1')).toHaveText('二版');
  samePlace(await bar.boundingBox(), moved);
});
