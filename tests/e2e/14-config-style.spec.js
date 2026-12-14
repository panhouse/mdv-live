import { test, expect } from '@playwright/test';
import { makeFixtureDir, seedFiles, startServer, removeFixtureDir } from './helpers.js';

// mdv.config.json's css flow (0.6.19): the screen applies it as the
// file's own style (GET /api/doc-style, same rule as `mdv pdf`). It is NOT
// copied into the Style panel any more — a panel value counts as the
// person's override and used to beat `mdv show --style` on screen. A value
// the person types into the panel still wins and persists.

let fixtureDir;
let server;

test.beforeAll(async () => {
  fixtureDir = await makeFixtureDir('mdv-e2e-configstyle-');
  await seedFiles(fixtureDir, {
    'doc.md': '# 設定スタイル\n\n本文\n',
    'mdv.config.json': '{"css":"report.css"}',
    'report.css': 'h1 { letter-spacing: 0.2em; }\n'
  });
  server = await startServer(fixtureDir, {
    pdfStyleDefaults: { css: 'report.css' }
  });
});

test.afterAll(async () => {
  await server.stop();
  await removeFixtureDir(fixtureDir);
});

test('config-style: mdv.config.json css is the file\'s style on screen; the panel stays empty until the person types', async ({ page }) => {
  await page.goto(server.baseURL + '/?path=doc.md');
  await expect(page.locator('#content h1')).toHaveCSS('letter-spacing', /\d/);
  await expect.poll(() => page.locator('#content h1').evaluate((h) => parseFloat(getComputedStyle(h).letterSpacing))).toBeGreaterThan(0);

  await page.locator('#pdfStyleToggle').click();
  await expect(page.locator('#pdfStylePanel')).toBeVisible();
  await expect(page.locator('#pdfStylePath')).toHaveValue('');

  // A user choice stored in localStorage must win over the config default.
  await page.locator('#pdfStylePath').fill('mine.css');
  await page.locator('#pdfStyleApply').click();
  await page.reload();
  await page.locator('#pdfStyleToggle').click();
  await expect(page.locator('#pdfStylePath')).toHaveValue('mine.css');
});
