import { test, expect } from '@playwright/test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { makeFixtureDir, seedFiles, startServer, removeFixtureDir } from './helpers.js';
import { runStyle } from '../../src/cli/style.js';
import { popoutUrl } from '../../src/static/lib/blockPopout.js';

// 0.6.29: the open screen follows a style change at once
// (src/styleWatcher.js → {type:'doc_style'}). Guards: with an ordinary
// window, the present window (?view=present) and a pop-out open,
// (a) `mdv style doc.md 提案書` re-colours the heading in all three within
//     seconds, without redrawing the document (scroll position kept);
// (b) editing the preset CSS re-colours them again;
// (c) a window on another file keeps its style.
// Red without the watcher: the windows keep the old colour until reloaded.

test.describe.configure({ mode: 'serial' });

let fixtureDir;
let presets;
let server;
const oldStylesDir = process.env.MDV_STYLES_DIR;
const FILE = 'doc.md';
const long = Array.from({ length: 80 }, (_, i) => `段落 ${i + 1}。`).join('\n\n');

test.beforeAll(async () => {
  presets = await mkdtemp(path.join(tmpdir(), 'mdv-e2e-style-follow-presets-'));
  await writeFile(path.join(presets, 'report.css'), 'h1 { color: rgb(200, 0, 0); }\n');
  await writeFile(path.join(presets, 'styles.json'), JSON.stringify({ report: { label: '提案書' } }));
  process.env.MDV_STYLES_DIR = presets;
  fixtureDir = await makeFixtureDir('mdv-e2e-style-follow-');
  await seedFiles(fixtureDir, {
    '.git/HEAD': 'ref: refs/heads/main\n', // the served folder is the project
    [FILE]: `# 提案\n\n${long}\n`,
    'other.md': `# 別\n\n${long}\n`,
  });
  server = await startServer(fixtureDir);
});

test.afterAll(async () => {
  await server.stop();
  await removeFixtureDir(fixtureDir);
  await rm(presets, { recursive: true, force: true });
  if (oldStylesDir === undefined) delete process.env.MDV_STYLES_DIR;
  else process.env.MDV_STYLES_DIR = oldStylesDir;
});

const color = (page, sel) => page.locator(sel).evaluate((h) => getComputedStyle(h).color);

test('a style change reaches the open windows of that file only, without redrawing it', async ({ context }) => {
  const normal = await context.newPage();
  await normal.goto(`${server.baseURL}/?path=${FILE}`);
  const present = await context.newPage();
  await present.goto(`${server.baseURL}/?path=${FILE}&view=present`);
  const popout = await context.newPage();
  await popout.goto(server.baseURL + popoutUrl(FILE, { kind: 'section', h: [[1, '提案']] }));
  const other = await context.newPage();
  await other.goto(`${server.baseURL}/?path=other.md`);

  await expect(normal.locator('#content h1')).toHaveText('提案');
  await expect(present.locator('#content h1')).toHaveText('提案');
  await expect(popout.locator('#popoutBody h1')).toHaveText('提案');
  await expect(other.locator('#content h1')).toHaveText('別');
  const before = await color(normal, '#content h1');
  const otherBefore = await color(other, '#content h1');
  expect(before).not.toBe('rgb(200, 0, 0)');

  // scrolled down; a redraw of the document would lose this
  for (const page of [normal, present]) {
    await page.locator('#content').evaluate((el) => { el.scrollTop = 600; });
    await expect.poll(() => page.locator('#content').evaluate((el) => el.scrollTop)).toBe(600);
    await page.locator('#content p').first().evaluate((p) => { p.dataset.sameNode = '1'; });
  }
  await new Promise((r) => setTimeout(r, 700)); // the server has learned what is open

  // (a) mdv style doc.md 提案書
  const code = await runStyle({ values: { json: true }, positionals: [path.join(fixtureDir, FILE), '提案書'] }, { write: () => {} });
  expect(code).toBe(0);
  await expect(normal.locator('#content h1')).toHaveCSS('color', 'rgb(200, 0, 0)', { timeout: 4000 });
  await expect(present.locator('#content h1')).toHaveCSS('color', 'rgb(200, 0, 0)', { timeout: 4000 });
  await expect(popout.locator('#popoutBody h1')).toHaveCSS('color', 'rgb(200, 0, 0)', { timeout: 4000 });
  for (const page of [normal, present]) {
    // 0.6.30: kept by element (lib/scrollAnchor.js) — the present window
    // drops the viewer's 1px h1 underline once a style is on, so ±2px
    expect(Math.abs(await page.locator('#content').evaluate((el) => el.scrollTop) - 600)).toBeLessThanOrEqual(2);
    await expect(page.locator('#content p[data-same-node="1"]')).toHaveCount(1); // not redrawn
  }

  // (b) the preset CSS is edited
  await writeFile(path.join(presets, 'report.css'), 'h1 { color: rgb(0, 0, 210); }\n');
  await expect(normal.locator('#content h1')).toHaveCSS('color', 'rgb(0, 0, 210)', { timeout: 4000 });
  await expect(present.locator('#content h1')).toHaveCSS('color', 'rgb(0, 0, 210)', { timeout: 4000 });
  await expect(popout.locator('#popoutBody h1')).toHaveCSS('color', 'rgb(0, 0, 210)', { timeout: 4000 });
  expect(Math.abs(await present.locator('#content').evaluate((el) => el.scrollTop) - 600)).toBeLessThanOrEqual(2);

  // (c) the window on another file is untouched
  expect(await color(other, '#content h1')).toBe(otherBefore);
});
