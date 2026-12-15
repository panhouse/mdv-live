import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { makeFixtureDir, seedFiles, startServer, removeFixtureDir } from './helpers.js';

// 0.7.5: the present window (`mdv show`) draws no review marks, so it asks
// the server for no diff either — not on open, not when the file changes.
// Red before the fix: every open and every live update sent GET /api/diff.
// An ordinary window still asks (the review surface needs it).

let dir;
let server;

test.beforeAll(async () => {
  dir = await makeFixtureDir('mdv-e2e-present-nodiff-');
  await seedFiles(dir, { 'doc.md': '# 一版\n\n本文\n' });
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

test('present window: no /api/diff on open or on a live update', async ({ page }) => {
  const diffs = countDiffs(page);
  await page.goto(`${server.baseURL}/?path=doc.md&view=present`);
  await expect(page.locator('#content h1')).toHaveText('一版');
  await writeFile(path.join(dir, 'doc.md'), '# 二版\n\n本文\n');
  await expect(page.locator('#content h1')).toHaveText('二版');
  await page.waitForTimeout(500);
  expect(diffs).toEqual([]);
});

test('ordinary window: still asks /api/diff', async ({ page }) => {
  const diffs = countDiffs(page);
  await page.goto(`${server.baseURL}/?path=doc.md`);
  await expect(page.locator('#content h1')).toHaveText(/版/);
  await expect.poll(() => diffs.length).toBeGreaterThan(0);
});
