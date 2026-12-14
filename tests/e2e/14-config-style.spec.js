import { test, expect } from '@playwright/test';
import { makeFixtureDir, seedFiles, startServer, removeFixtureDir } from './helpers.js';

// 0.6.27: the Style panel (CSS / PDF options path fields) is gone — the
// style is decided by Claude Code only (`mdv show/pdf --style`, front
// matter `css:`, mdv.config.json). mdv.config.json's `css` / `pdfOptions`
// still act as the default, through the file's own style (GET
// /api/doc-style, same rule as `mdv pdf`), and a panel value left in an
// old browser's localStorage is never read again.

let fixtureDir;
let server;

test.beforeAll(async () => {
  fixtureDir = await makeFixtureDir('mdv-e2e-configstyle-');
  await seedFiles(fixtureDir, {
    'doc.md': '# 設定スタイル\n\n本文\n',
    'mdv.config.json': '{"css":"report.css"}',
    'report.css': 'h1 { letter-spacing: 0.2em; color: rgb(10, 20, 30); }\n',
    'mine.css': 'h1 { color: rgb(255, 0, 0); }\n',
    'opts/mdv.config.json': '{"pdfOptions":"pdf-options.json"}',
    'opts/pdf-options.json': '{"format":"A4"}',
    'opts/doc.md': '# 余白だけ\n'
  });
  server = await startServer(fixtureDir);
});

test.afterAll(async () => {
  await server.stop();
  await removeFixtureDir(fixtureDir);
});

/** Catch the PDF button's request without generating a real PDF. */
async function capturePdfExport(page) {
  const bodies = [];
  await page.route('**/api/pdf/export', async (route) => {
    bodies.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: 'application/pdf', body: '%PDF-1.4\n%%EOF\n' });
  });
  return bodies;
}

test('config-style: there is no Style button and no Style panel', async ({ page }) => {
  await page.goto(server.baseURL + '/?path=doc.md');
  await expect(page.locator('#content h1')).toHaveText('設定スタイル');
  await expect(page.locator('#printBtn')).toBeVisible();
  await expect(page.locator('#pdfStyleToggle')).toHaveCount(0);
  await expect(page.locator('#pdfStylePanel')).toHaveCount(0);
  await expect(page.locator('.pdf-style-panel')).toHaveCount(0);
  await expect(page.locator('.toolbar')).not.toContainText('Style');
});

test('config-style: mdv.config.json css is the file\'s style on the ordinary screen', async ({ page }) => {
  await page.goto(server.baseURL + '/?path=doc.md');
  await expect(page.locator('#content h1')).toHaveCSS('color', 'rgb(10, 20, 30)');
  await expect.poll(() => page.locator('#content h1').evaluate((h) => parseFloat(getComputedStyle(h).letterSpacing))).toBeGreaterThan(0);
});

test('config-style: paths an old Style panel left in localStorage change nothing (screen nor PDF)', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mdv-pdf-style-path', 'mine.css');
    localStorage.setItem('mdv-pdf-options-path', 'opts/pdf-options.json');
  });
  const bodies = await capturePdfExport(page);
  await page.goto(server.baseURL + '/?path=doc.md');
  await expect(page.locator('#content h1')).toHaveCSS('color', 'rgb(10, 20, 30)');
  await page.waitForTimeout(300);
  await expect(page.locator('#content h1')).toHaveCSS('color', 'rgb(10, 20, 30)');
  await page.locator('#printBtn').click();
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0]).toEqual({ filePath: 'doc.md', auto: true });
});

test('config-style: mdv.config.json pdfOptions alone still sends the PDF button to the server', async ({ page }) => {
  await page.addInitScript(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  const bodies = await capturePdfExport(page);
  await page.goto(server.baseURL + '/?path=opts%2Fdoc.md');
  await expect(page.locator('#content h1')).toHaveText('余白だけ');
  await page.waitForTimeout(300);
  await page.locator('#printBtn').click();
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0]).toEqual({ filePath: 'opts/doc.md', auto: true });
  expect(await page.evaluate(() => window.__printed)).toBe(0);
});
