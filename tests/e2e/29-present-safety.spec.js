import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { makeFixtureDir, seedFiles, findFreePort, removeFixtureDir } from './helpers.js';
import { createMdvServer } from '../../src/server.js';
import { popoutUrl } from '../../src/static/lib/blockPopout.js';

// 0.6.33 (Astra 2026-12-14 機能.md 項1・項2). The screens shown to the other
// side stay on the document they were opened on:
// 項1 — after `mdv A` ends and `mdv B` takes the same port, a present window
//   and a pop-out keep A's text and say 接続先が変わりました; they do not load
//   B's file of the same name (red before: the reconnect re-read doc.md from B).
//   The same folder restarted is not "changed" (the window keeps following).
// 項2 — a link to this server (relative, /…, http://localhost:<port>/…) does
//   not take a pop-out or a present window anywhere; another site opens in a
//   new tab (red before: the pop-out had no link guard at all, and the present
//   window let any http… link through).

test.describe.configure({ mode: 'serial' });

let dirA;
let dirB;
let dirL;
const running = [];

async function serve(rootDir, port) {
  const mdv = createMdvServer({ rootDir, port, depth: 3 });
  await mdv.start();
  running.push(mdv);
  return mdv;
}
async function stop(mdv) {
  await mdv.stop();
  running.splice(running.indexOf(mdv), 1);
}

test.beforeAll(async () => {
  dirA = await makeFixtureDir('mdv-e2e-safety-A-');
  dirB = await makeFixtureDir('mdv-e2e-safety-B-');
  dirL = await makeFixtureDir('mdv-e2e-safety-links-');
  await seedFiles(dirA, { 'doc.md': '# 資料\n\nA社向けの本文。\n' });
  await seedFiles(dirB, { 'doc.md': '# 資料\n\nB社の非公開資料。\n' });
  await seedFiles(dirL, { 'B/doc.md': '# B社の非公開資料\n' });
});

test.afterAll(async () => {
  for (const mdv of [...running]) await mdv.stop();
  for (const d of [dirA, dirB, dirL]) await removeFixtureDir(d);
});

const CHANGED = '接続先が変わりました';

test('項1 present: another folder on the same port → A stays, 接続先が変わりました, nothing of B', async ({ page }) => {
  const port = await findFreePort();
  const a = await serve(dirA, port);
  await page.goto(`http://localhost:${port}/?path=doc.md&view=present`);
  await expect(page.locator('#content')).toContainText('A社向けの本文');
  await stop(a);
  const b = await serve(dirB, port);
  await expect(page.locator('#serverChangedNotice')).toHaveText(CHANGED, { timeout: 10_000 });
  // a focus (the window brought forward in the meeting) does not re-read either
  await page.evaluate(() => window.dispatchEvent(new window.Event("focus")));
  await page.waitForTimeout(800);
  await expect(page.locator('#content')).toContainText('A社向けの本文');
  await expect(page.locator('body')).not.toContainText('B社');
  await stop(b);
});

test('項1 present: the same folder restarted is not "changed" — the window keeps following', async ({ page }) => {
  const port = await findFreePort();
  const a = await serve(dirA, port);
  await page.goto(`http://localhost:${port}/?path=doc.md&view=present`);
  await expect(page.locator('#content')).toContainText('A社向けの本文');
  await stop(a);
  const again = await serve(dirA, port);
  await page.waitForTimeout(4000); // reconnects every 3s
  await writeFile(path.join(dirA, 'doc.md'), '# 資料\n\nA社向けの本文（直した）。\n');
  await expect(page.locator('#content')).toContainText('（直した）', { timeout: 8000 });
  await expect(page.locator('#serverChangedNotice')).toHaveCount(0);
  await stop(again);
  await writeFile(path.join(dirA, 'doc.md'), '# 資料\n\nA社向けの本文。\n');
});

test('項1 pop-out: another folder on the same port → the part stays, 接続先が変わりました', async ({ page }) => {
  const port = await findFreePort();
  const a = await serve(dirA, port);
  await page.goto(`http://localhost:${port}` + popoutUrl('doc.md', { kind: 'section', h: [[1, '資料']] }));
  await expect(page.locator('#popoutScale')).toContainText('A社向けの本文');
  await stop(a);
  const b = await serve(dirB, port);
  await expect(page.locator('#popoutWarning')).toHaveText(CHANGED, { timeout: 20_000 });
  await page.waitForTimeout(500);
  await expect(page.locator('#popoutScale')).toContainText('A社向けの本文');
  await expect(page.locator('body')).not.toContainText('B社');
  await stop(b);
});

async function linkFixture(port) {
  await writeFile(path.join(dirL, 'doc.md'), [
    '# 公開', '', '## 節', '',
    '[ルート](/B/doc.md) [相対](B/doc.md) [絶対](http://localhost:' + port + '/B/doc.md) [外](https://example.com/x) [節へ](#節)', '',
  ].join('\n'));
}

async function clickStays(page, name, partSel) {
  const before = page.url();
  await page.getByRole('link', { name, exact: true }).click();
  await page.waitForTimeout(400);
  expect(page.url(), name).toBe(before);
  await expect(page.locator(partSel)).toContainText('公開');
  await expect(page.locator('body')).not.toContainText('B社');
}

async function externalNewTab(page, partSel) {
  await page.context().route('https://example.com/**', (route) => route.fulfill({ body: 'ok', contentType: 'text/plain' }));
  const before = page.url();
  const [tab] = await Promise.all([page.context().waitForEvent('page'), page.getByRole('link', { name: '外', exact: true }).click()]);
  await tab.waitForLoadState();
  expect(tab.url()).toBe('https://example.com/x');
  expect(page.url()).toBe(before);
  await expect(page.locator(partSel)).toContainText('公開');
  await tab.close();
}

test('項2 pop-out: links to this server do nothing; another site opens in a new tab', async ({ page }) => {
  const port = await findFreePort();
  const s = await serve(dirL, port);
  await linkFixture(port);
  await page.goto(`http://localhost:${port}` + popoutUrl('doc.md', { kind: 'section', h: [[1, '公開']] }));
  await expect(page.locator('#popoutScale')).toContainText('ルート');
  for (const name of ['ルート', '相対', '絶対']) await clickStays(page, name, '#popoutScale');
  await externalNewTab(page, '#popoutScale');
  await stop(s);
});

test('項2 present: links to this server (also the absolute localhost URL) do nothing; another site opens in a new tab', async ({ page }) => {
  const port = await findFreePort();
  const s = await serve(dirL, port);
  await linkFixture(port);
  await page.goto(`http://localhost:${port}/?path=doc.md&view=present`);
  await expect(page.locator('#content')).toContainText('ルート');
  for (const name of ['ルート', '相対', '絶対']) await clickStays(page, name, '#content');
  await externalNewTab(page, '#content');
  await stop(s);
});
