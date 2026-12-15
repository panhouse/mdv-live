import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { makeFixtureDir, seedFiles, startServer, removeFixtureDir } from './helpers.js';

// 0.7.4 (A2): after closing the active tab, the window could keep watching
// the closed file — close() never re-sent `watch`; only the focus re-read
// did, and that one skips image/PDF/video tabs — and a file_update was
// applied to whatever tab was showing without looking at its path. So the
// closed file's text was drawn over the remaining tab (and with editing on
// could be saved into it), while the remaining file was no longer watched.
//
// Red before: (1) B's text replaces the image; (2) the window's last watch
// stays b.md.

// 1x1 PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av7czFnnAAAAAElFTkSuQmCC',
  'base64'
);

let dir;
let server;

test.beforeAll(async () => {
  dir = await makeFixtureDir('mdv-e2e-closed-tab-');
  await seedFiles(dir, { 'b.md': '# B\n\nB original.\n' });
  await writeFile(path.join(dir, 'pic.png'), PNG);
  server = await startServer(dir);
});

test.afterAll(async () => {
  await server.stop();
  await removeFixtureDir(dir);
});

test('a closed tab\'s file does not show in the remaining tab, and the remaining file is watched', async ({ page }) => {
  const watches = [];
  page.on('websocket', (ws) => ws.on('framesent', (f) => {
    const m = JSON.parse(String(f.payload));
    if (m.type === 'watch') watches.push(m.path);
  }));
  await page.goto(server.baseURL + '/');
  await page.locator('.tree-item[data-path="pic.png"] [data-action="open"]').click();
  await expect(page.locator('#content .image-preview img')).toBeVisible();
  await page.locator('.tree-item[data-path="b.md"] [data-action="open"]').click();
  await expect(page.locator('#content')).toContainText('B original.');

  const tabs = page.locator('#tabBar .tab');
  await tabs.filter({ hasText: 'b.md' }).locator('.tab-close').click();
  await expect(tabs).toHaveCount(1);
  await expect(page.locator('#content .image-preview img')).toBeVisible();

  // (1) the closed file changes: the image stays, B's text does not come in
  await writeFile(path.join(dir, 'b.md'), '# B\n\nB changed after close.\n', 'utf-8');
  await page.waitForTimeout(1500);
  await expect(page.locator('#content')).not.toContainText('B changed after close.');
  await expect(page.locator('#content .image-preview img')).toBeVisible();

  // (2) the window now watches the file it shows
  expect(watches.at(-1)).toBe('pic.png');
});
