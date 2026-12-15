import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { makeFixtureDir, seedFiles, startServer, removeFixtureDir, buildMarpDeck } from './helpers.js';

// 0.7.5: every Marp repaint added a document mousemove + mouseup handler
// (the nav drag) and never removed it, so a deck edited for an hour piled
// them up. Red before the fix: the count grows by one per repaint.

let dir;
let server;
const FILE = 'deck.md';

test.beforeAll(async () => {
  dir = await makeFixtureDir('mdv-e2e-marp-listeners-');
  await seedFiles(dir, { [FILE]: buildMarpDeck(['n1', 'n2']) });
  server = await startServer(dir);
});

test.afterAll(async () => {
  await server.stop();
  await removeFixtureDir(dir);
});

async function documentListeners(page) {
  const cdp = await page.context().newCDPSession(page);
  const { result } = await cdp.send('Runtime.evaluate', { expression: 'document' });
  const { listeners } = await cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId });
  await cdp.detach();
  const count = (type) => listeners.filter((l) => l.type === type).length;
  return { mousemove: count('mousemove'), mouseup: count('mouseup') };
}

test('repainting a Marp deck does not add document mouse handlers', async ({ page }) => {
  await page.goto(`${server.baseURL}/?path=${FILE}`);
  await expect(page.locator('.marpit > svg[data-marpit-svg]')).toHaveCount(2);
  const before = await documentListeners(page);
  for (let i = 1; i <= 3; i++) {
    await writeFile(path.join(dir, FILE), buildMarpDeck(['n1', 'n2']).replace('# Slide 1', `# Slide 1 v${i}`));
    await expect(page.locator('.marpit')).toContainText(`Slide 1 v${i}`);
  }
  const after = await documentListeners(page);
  expect(after).toEqual(before);
});

test('after repaints the nav can still be dragged in fullscreen', async ({ page }) => {
  await page.goto(`${server.baseURL}/?path=${FILE}`);
  await expect(page.locator('.marpit > svg[data-marpit-svg]')).toHaveCount(2);
  await writeFile(path.join(dir, FILE), buildMarpDeck(['n1', 'n2']).replace('# Slide 1', '# Slide 1 drag'));
  await expect(page.locator('.marpit')).toContainText('Slide 1 drag');
  await page.keyboard.press('f');
  await expect(page.locator('body')).toHaveClass(/marp-fullscreen/);
  const nav = page.locator('.marp-nav');
  const box = await nav.boundingBox();
  const counter = await page.locator('.slide-counter').boundingBox();
  const x = counter.x + counter.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 60, y - 60, { steps: 5 });
  await page.mouse.up();
  const moved = await nav.boundingBox();
  expect(Math.round(moved.y)).toBeLessThan(Math.round(box.y) - 30);
});
