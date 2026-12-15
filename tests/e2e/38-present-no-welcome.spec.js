import { test, expect } from '@playwright/test';
import { makeFixtureDir, seedFiles, startServer, removeFixtureDir } from './helpers.js';

// 0.8.1 (岡本「window おとしたときに、これでてくるのいらんくない？」「なんも操作
// できんしこれ」): a present window (`?view=present` — `mdv show`, the page
// window button) has no sidebar and no ⌘E, so the "Select a file" screen
// there is a dead end. Once it has no document it closes itself; when the
// browser refuses, one sentence says so — never the welcome and its keys.
// Red before the fix: ⌘W / a missing file left `.welcome` on screen.

test.describe.configure({ mode: 'serial' });

let dir;
let server;

test.beforeAll(async () => {
  dir = await makeFixtureDir('mdv-e2e-nowelcome-');
  await seedFiles(dir, { 'a.md': '# A\n\n本文\n' });
  server = await startServer(dir);
});
test.afterAll(async () => { await server.stop(); await removeFixtureDir(dir); });

const present = (p) => `${server.baseURL}/?path=${encodeURIComponent(p)}&view=present`;

async function expectNoWelcome(page, sentence) {
  await expect(page.locator('#content .present-ended')).toHaveText(sentence);
  await expect(page.locator('#content .welcome')).toHaveCount(0);
  await expect(page.locator('#content kbd')).toHaveCount(0);
}

test('⌘W in the page window (a popup) closes that window', async ({ page, context }) => {
  await page.goto(`${server.baseURL}/?path=a.md`);
  await expect(page.locator('#content h1')).toHaveText('A');
  const [pop] = await Promise.all([context.waitForEvent('page'), page.locator('#pageWindowBtn').click()]);
  await expect(pop.locator('#content h1')).toHaveText('A');
  const closed = pop.waitForEvent('close');
  // the page is gone before the key-up, so press() itself rejects — the
  // 'close' event is what this test checks
  await pop.keyboard.press('ControlOrMeta+w').catch(() => {});
  await closed;
  // the window it came from keeps its document
  await expect(page.locator('#content h1')).toHaveText('A');
});

test('⌘W where the browser refuses window.close: one sentence, no welcome', async ({ page }) => {
  await page.addInitScript(() => { window.close = () => {}; });
  await page.goto(present('a.md'));
  await expect(page.locator('#content h1')).toHaveText('A');
  await page.keyboard.press('ControlOrMeta+w');
  await expectNoWelcome(page, 'この文書は閉じられました。このウィンドウを閉じてください。');
});

test('a file that cannot be opened: one sentence, no welcome', async ({ page }) => {
  page.on('dialog', (d) => d.dismiss());
  await page.goto(present('nope.md'));
  await expectNoWelcome(page, 'この文書を開けませんでした。このウィンドウを閉じてください。');
});

test('no file in the URL (a refused window reloaded after ⌘W): no welcome', async ({ page }) => {
  await page.addInitScript(() => { window.close = () => {}; });
  await page.goto(`${server.baseURL}/?view=present`);
  await expectNoWelcome(page, 'この文書は閉じられました。このウィンドウを閉じてください。');
});

test('an ordinary window is unchanged: ⌘W on the last tab shows the welcome', async ({ page }) => {
  await page.goto(`${server.baseURL}/?path=a.md`);
  await expect(page.locator('#content h1')).toHaveText('A');
  await page.keyboard.press('ControlOrMeta+w');
  await expect(page.locator('#content .welcome h2')).toHaveText('Select a file');
  await expect(page.locator('#content .present-ended')).toHaveCount(0);
});
