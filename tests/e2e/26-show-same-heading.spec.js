import { test, expect } from '@playwright/test';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { makeFixtureDir, seedFiles, startServer, removeFixtureDir } from './helpers.js';
import { runShow } from '../../src/cli/show.js';

// 0.8.0 (C3): the heading path a HEADING_AMBIGUOUS answer offers
// (`B > 概要`) works for --open and the URL-only form, in a real browser:
// the window scrolls to B's 概要, not to the first 概要 (A's).
// Red without the fix: --open answers HEADING_AMBIGUOUS again, and the URL
// lands on A's heading.

test.describe.configure({ mode: 'serial' });

let fixtureDir;
let server;
const FILE = 'doc.md';
const filler = Array.from({ length: 80 }, (_, i) => `段落 ${i + 1}。`).join('\n\n');
const DOC = ['# A', '', '## 概要', '', 'Aの概要。', '', filler, '', '# B', '', '## 概要', '', 'Bの概要。', '', filler, ''].join('\n');

test.beforeAll(async () => {
  fixtureDir = await makeFixtureDir('mdv-e2e-same-heading-');
  await seedFiles(fixtureDir, { [FILE]: DOC });
  server = await startServer(fixtureDir);
});

test.afterAll(async () => {
  await server.stop();
  await removeFixtureDir(fixtureDir);
});

async function show(values, extra = {}) {
  const lines = [];
  const code = await runShow({ values: { json: true, ...values }, positionals: [path.join(fixtureDir, FILE)] }, {
    write: (l) => lines.push(l),
    discoverServers: async () => [{ port: server.port, root: (await realpath(fixtureDir)).normalize('NFC'), version: '9.9.9', features: ['show-reply', 'heading-index'] }],
    ...extra,
  });
  return { code, out: JSON.parse(lines[0]) };
}

test('--open --heading "B > 概要" scrolls the window to B\'s 概要', async ({ page }) => {
  const r = await show({ open: true, heading: 'B > 概要' }, { openUrl: async (u) => { await page.goto(u); }, openWaitMs: 10_000 });
  expect(r.code).toBe(0);
  expect(r.out).toMatchObject({ ok: true, status: 'shown', shown: true, view: 'main' });
  const h2 = page.locator('#content h2');
  await expect(h2).toHaveCount(2);
  await expect(h2.nth(1)).toBeInViewport();
  await expect(h2.nth(0)).not.toBeInViewport();
});

test('--url-only --heading "B > 概要": the URL, opened, lands on B\'s 概要', async ({ page }) => {
  const r = await show({ 'url-only': true, heading: 'B > 概要' });
  expect(r.code).toBe(0);
  expect(r.out).toMatchObject({ ok: true, status: 'url', shown: false, view: 'main' });
  await page.goto(r.out.url);
  const h2 = page.locator('#content h2');
  await expect(h2).toHaveCount(2);
  await expect(h2.nth(1)).toBeInViewport();
  await expect(h2.nth(0)).not.toBeInViewport();
});
