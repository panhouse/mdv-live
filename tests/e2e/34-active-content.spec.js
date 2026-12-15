import { test, expect } from '@playwright/test';
import { access } from 'node:fs/promises';
import path from 'node:path';
import { makeFixtureDir, seedFiles, startServer, removeFixtureDir } from './helpers.js';
import { popoutUrl, sectionAnchor } from '../../src/static/lib/blockPopout.js';
import { resolveHeading } from '../../src/cli/show.js';

// 0.7.4: a document the viewer shows must not be able to call the viewer's
// own write routes. Its HTML is kept (markdown-it html:true, Marp, the HTML
// preview), so before: `<img onerror>` in a .md / a Marp deck ran in the
// viewer's origin and its fetch passed the Origin guard (same origin), and a
// <script> in a previewed .html did the same through the iframe's
// allow-same-origin — the victim file was deleted. Each case below deletes a
// different victim file, so one case's leak cannot hide another's.

const del = (name) => `fetch('/api/file?path=${name}',{method:'DELETE'})`;

let dir;
let server;

test.beforeAll(async () => {
  dir = await makeFixtureDir('mdv-e2e-active-');
  await seedFiles(dir, {
    'v-md.md': 'victim\n',
    'v-marp.md': 'victim\n',
    'v-popout.md': 'victim\n',
    'v-presenter.md': 'victim\n',
    'v-html.md': 'victim\n',
    'v-raw.md': 'victim\n',
    'v-link.md': 'victim\n',
    'v-srcdoc.md': 'victim\n',
    'v-clobber.md': 'victim\n',
    'doc.md': `# Doc\n\n<img src="nope.png" onerror="${del('v-md.md')}">\n\n<a id="jl" href="javascript:${del('v-link.md')}">link</a>\n\n本文です。\n`,
    'keep.md': `# Keep\n\n<input id="jsv" value="JavaScript: 入門">\n\n<iframe id="sd" srcdoc="<p id='inner'>見本の中身</p>"></iframe>\n\n<iframe id="sdx" srcdoc="<script>${del('v-srcdoc.md').replace(/'/g, '&quot;')}</script>"></iframe>\n\n本文です。\n`,
    'clobber.md': `# Clobber\n\n<form id="cf" onmouseover="${del('v-clobber.md')}"><input name="attributes"><input name="getAttribute"><input name="removeAttribute"><input name="localName"><input name="hasAttribute"></form>\n\n<img src="nope.png" onerror="${del('v-clobber.md')}">\n\nクロバーの本文\n`,
    'deck.md': `---\nmarp: true\n---\n\n# Slide\n\n<img src="nope.png" onerror="${del('v-marp.md')}">\n`,
    'pop.md': `# Pop\n\n## 節\n\n<img src="nope.png" onerror="${del('v-popout.md')}">\n\nポップの本文\n`,
    'pdeck.md': `---\nmarp: true\n---\n\n# Presenter\n\n<img src="nope.png" onerror="${del('v-presenter.md')}">\n`,
    'page.html': `<!doctype html><html><body><p id="ran">script did not run</p><script>
document.getElementById('ran').textContent = 'script ran';
${del('v-html.md')}.catch(() => {});
</script></body></html>`,
    'top.html': `<!doctype html><html><body><p id="t">top</p><script>${del('v-raw.md')}.catch(() => {});</script></body></html>`
  });
  server = await startServer(dir);
});

test.afterAll(async () => {
  await server.stop();
  await removeFixtureDir(dir);
});

async function exists(name) {
  try {
    await access(path.join(dir, name));
    return true;
  } catch {
    return false;
  }
}

// The image is broken on purpose: its error event fires within the page
// load. Wait well past it, then ask the disk.
const settle = (page) => page.waitForTimeout(1500);

test('a .md with <img onerror> / a javascript: link does not delete a file', async ({ page }) => {
  await page.goto(`${server.baseURL}/?path=doc.md`);
  await expect(page.locator('#content')).toContainText('本文です。');
  await expect(page.locator('#content img')).toHaveCount(1); // the image itself stays
  await page.locator('#content #jl').click();
  await settle(page);
  expect(await exists('v-md.md')).toBe(true);
  expect(await exists('v-link.md')).toBe(true);
});

test('a Marp deck with <img onerror> does not delete a file', async ({ page }) => {
  await page.goto(`${server.baseURL}/?path=deck.md`);
  await expect(page.locator('#content .marpit')).toBeVisible();
  await settle(page);
  expect(await exists('v-marp.md')).toBe(true);
});

test('the pop-out of a section with <img onerror> does not delete a file', async ({ page }) => {
  const doc = `# Pop\n\n## 節\n\n<img src="nope.png" onerror="${del('v-popout.md')}">\n\nポップの本文\n`;
  await page.goto(server.baseURL + popoutUrl('pop.md', sectionAnchor(resolveHeading(doc, '節'))));
  await expect(page.locator('#popoutBody')).toContainText('ポップの本文');
  await settle(page);
  expect(await exists('v-popout.md')).toBe(true);
});

test('the Presenter View of a deck with <img onerror> does not delete a file', async ({ page, context }) => {
  await page.goto(`${server.baseURL}/?path=pdeck.md`);
  await expect(page.locator('#content .marpit')).toBeVisible();
  const presenter = await context.newPage();
  await presenter.goto(`${server.baseURL}/static/presenter.html`);
  await expect(presenter.locator('.marpit').first()).toBeAttached({ timeout: 5000 });
  await settle(presenter);
  expect(await exists('v-presenter.md')).toBe(true);
});

test('a previewed .html runs its script but cannot delete a file', async ({ page }) => {
  await page.goto(`${server.baseURL}/?path=page.html`);
  const frame = page.frameLocator('.html-preview iframe');
  await expect(frame.locator('#ran')).toHaveText('script ran');
  await settle(page);
  expect(await exists('v-html.md')).toBe(true);
});

test('a .html opened directly under /raw/ cannot delete a file', async ({ page }) => {
  await page.goto(`${server.baseURL}/raw/top.html`);
  await expect(page.locator('#t')).toHaveText('top');
  await settle(page);
  expect(await exists('v-raw.md')).toBe(true);
});

// Astra's review of the above: only active content goes — a value that
// merely starts with the word JavaScript stays, and an iframe's srcdoc
// stays as a sample, shown in a sandbox where its script cannot run.
test('text that mentions javascript: and an iframe srcdoc sample stay; the srcdoc cannot delete a file', async ({ page }) => {
  await page.goto(`${server.baseURL}/?path=keep.md`);
  await expect(page.locator('#content')).toContainText('本文です。');
  await expect(page.locator('#content #jsv')).toHaveValue('JavaScript: 入門');
  await expect(page.frameLocator('#content #sd').locator('#inner')).toHaveText('見本の中身');
  await settle(page);
  expect(await exists('v-srcdoc.md')).toBe(true);
});

// Astra's 2nd review: a <form> whose inputs are named like DOM members
// (attributes, getAttribute, removeAttribute...) shadows them on the form
// element — reading el.attributes threw, and nothing of the document was
// drawn. The stripping reads them from Element.prototype instead.
test('a form with inputs named like DOM members does not stop the drawing, and is still stripped', async ({ page }) => {
  await page.goto(`${server.baseURL}/?path=clobber.md`);
  await expect(page.locator('#content')).toContainText('クロバーの本文');
  // read through the prototype: the form shadows getAttribute here too
  expect(await page.locator('#content #cf').evaluate((el) => globalThis.Element.prototype.hasAttribute.call(el, 'onmouseover'))).toBe(false);
  await page.locator('#content #cf').hover();
  await settle(page);
  expect(await exists('v-clobber.md')).toBe(true);
});
