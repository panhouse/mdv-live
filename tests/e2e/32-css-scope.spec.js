import { test, expect } from '@playwright/test';
import { makeFixtureDir, seedFiles, startServer, removeFixtureDir } from './helpers.js';
import { popoutUrl } from '../../src/static/lib/blockPopout.js';

// One document for all three views. Intercept even image URLs locally.
const css = `@import url("theme.css"); #tabBar{display:none}
@charset "UTF-8"; #sidebar{display:none}
@layer reset,theme; .toolbar{display:none}
@layer base; #popoutWarning{display:none!important}
@font-face{font-family:Roboto;src:local("Courier New")}
h1{position:fixed;inset:0;margin:0;background:white;z-index:9999}
html{font-size:10pt} h2{font-size:2rem}
body:has(h2) p, p:has(strong,em){color:red}
p{em{color:red}}
body > h1{background-image:url(https://example.invalid/logo.png)}`;
const front = '---\ncss: view.css\n---\n';
const doc = front + `
# Document

<style>button{display:none!important} button,#popoutWarning{--leak:yes} p{--inline:yes}</style>

<style>@import url("inline.css"); #popoutWarning{display:none!important}</style>

## Text

A *paragraph*.

<button id="inside">hidden in the document</button>
`;

test('document CSS leaves the ordinary controls, present margins and pop-out warning usable', async ({ page }) => {
  const dir = await makeFixtureDir('mdv-e2e-css-');
  await seedFiles(dir, { 'other.md': '# Other', 'doc.md': doc, 'view.css': css });
  const server = await startServer(dir);
  const imports = [];
  try {
    await page.route('https://example.invalid/**', route => route.abort());
    await page.route(/\/(theme|inline)\.css$/, route => {
      imports.push(route.request().url());
      return route.fulfill({ contentType: 'text/css', body: 'body{--imported:yes}' });
    });
    const open = async (url) => {
      if (url === 'ordinary') {
        // The tab bar only exists with more than one open file.
        await page.goto(server.baseURL + '/?path=other.md');
        await expect(page.locator('#content h1')).toHaveText('Other');
        await page.locator('.tree-item[data-path="doc.md"]').click();
      } else {
        await page.goto(server.baseURL + url);
      }
      await expect(page.locator('#doc-style-css')).toHaveCount(1);
      await expect(page.locator('.markdown-body p').first()).toHaveCSS('--inline', 'yes');
      await expect(page.locator('#inside')).toHaveCSS('display', 'none');
      const heading = page.locator('.markdown-body h1');
      await expect(heading).toHaveCSS('position', 'fixed');
      expect.soft(await page.locator('#themeToggle, #popoutWarning').first().evaluate(el =>
        getComputedStyle(el).getPropertyValue('--leak')), url + ' inline style').toBe('');
      expect.soft(await heading.evaluate(el => {
        const box = el.closest('.markdown-body').getBoundingClientRect();
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.left >= box.left && rect.top >= box.top && rect.right <= box.right && rect.bottom <= box.bottom;
      }), url + ' fixed bounds').toBe(true);
    };
    await open('ordinary');
    for (const sel of ['#sidebar', '#tabBar', '#tabBar .tab.active', '.toolbar', '#themeToggle', '#editToggle', '#printBtn']) {
      const control = page.locator(sel);
      expect.soft(await control.isVisible(), sel).toBe(true);
      if (await control.isVisible()) await control.click({ trial: true });
    }
    await page.locator('#themeToggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.locator('#tabBar .tab').filter({ hasText: 'other.md' }).click();
    await expect(page.locator('#content h1')).toHaveText('Other');
    await open('/?path=doc.md&view=present');
    await expect(page.locator('body')).toHaveClass(/present-mode/);
    await expect(page.locator('.toolbar')).toBeHidden();
    expect.soft(await page.evaluate(() => document.elementFromPoint(4, 4).closest('.markdown-body') === null)).toBe(true);

    await open(popoutUrl('doc.md', { kind: 'section', h: [[1, 'Document']] }));
    await seedFiles(dir, { 'doc.md': front + '# Replacement\n' });
    const warning = page.locator('#popoutWarning');
    await expect(warning).toHaveClass(/on/);
    expect.soft(await warning.isVisible(), 'pop-out warning').toBe(true);
    await warning.click();
    expect(imports).toEqual([]);
  } finally {
    await server.stop();
    await removeFixtureDir(dir);
  }
});

test('a fixed body cannot cover the toolbar; wide tables still scroll to their last cell', async ({ page }) => {
  const dir = await makeFixtureDir('mdv-e2e-css-body-');
  const wide = '<table style="min-width:1600px"><tr><td>Left</td><td id="right">Right</td></tr></table>';
  await seedFiles(dir, {
    'fixed.md': front + '# Document',
    'view.css': 'body{position:fixed!important;inset:0;z-index:9999;background:white}',
    'wide.md': wide,
  });
  const server = await startServer(dir);
  try {
    await page.goto(server.baseURL + '/?path=fixed.md');
    await expect(page.locator('#doc-style-css')).toHaveCount(1);
    expect.soft(await page.locator('#themeToggle').evaluate(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    }), 'fixed body').toBe(true);
    await page.goto(server.baseURL + '/?path=wide.md');
    await page.locator('#right').scrollIntoViewIfNeeded();
    expect(await page.locator('#right').evaluate(el => {
      el.scrollIntoView({ inline: 'end' });
      const { right, top, height } = el.getBoundingClientRect();
      return document.elementFromPoint(right - 8, top + height / 2) === el;
    }), 'last column').toBe(true);
  } finally {
    await server.stop();
    await removeFixtureDir(dir);
  }
});
