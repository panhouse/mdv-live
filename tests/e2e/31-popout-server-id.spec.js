import { test, expect } from '@playwright/test';
import { findFreePort, makeFixtureDir, seedFiles, removeFixtureDir } from './helpers.js';
import { createMdvServer } from '../../src/server.js';
import { popoutUrl } from '../../src/static/lib/blockPopout.js';

// 0.6.37: a pop-out URL returned by `mdv show --popout --url-only` (it
// carries the id of the server it was made for, `sid`) opened LATER —
// first load or reload — on the same port now served by another folder's
// mdv must stop with 「接続先が変わりました」, never show that folder's file
// of the same name. Its own server still shows it, reloads included.

let dirA;
let dirB;
test.beforeAll(async () => {
  dirA = await makeFixtureDir('mdv-e2e-sidA-');
  dirB = await makeFixtureDir('mdv-e2e-sidB-');
  await seedFiles(dirA, { 'doc.md': '# 資料\n\nAの本文\n' });
  await seedFiles(dirB, { 'doc.md': '# 資料\n\nBの本文\n' });
});
test.afterAll(async () => {
  await removeFixtureDir(dirA);
  await removeFixtureDir(dirB);
});

test('a pop-out URL made for one folder\'s server stops on another folder\'s server on that port', async ({ page }) => {
  const port = await findFreePort();
  const a = createMdvServer({ rootDir: dirA, port, depth: 3 });
  await a.start();
  const sid = (await (await fetch(`http://localhost:${port}/api/info`)).json()).serverId;
  const url = `http://localhost:${port}` + popoutUrl('doc.md', { kind: 'section', h: [[1, '資料']] }, sid);

  await page.goto(url);
  await expect(page.locator('#popoutBody')).toContainText('Aの本文');
  // the URL keeps its sid after the page rewrites it
  expect.soft(new URL(page.url()).searchParams.get('sid')).toBe(sid);
  await page.reload();
  await expect(page.locator('#popoutBody')).toContainText('Aの本文');
  await page.close();
  await a.stop();

  const b = createMdvServer({ rootDir: dirB, port, depth: 3 });
  await b.start();
  try {
    const later = await page.context().newPage();
    await later.goto(url);
    await expect(later.locator('#popoutWarning')).toHaveText('接続先が変わりました');
    await later.waitForTimeout(500);
    await expect(later.locator('#popoutBody')).not.toContainText('Bの本文');
    await later.reload();
    await expect(later.locator('#popoutWarning')).toHaveText('接続先が変わりました');
    await later.waitForTimeout(500);
    await expect(later.locator('#popoutBody')).not.toContainText('Bの本文');
  } finally {
    await b.stop();
  }
});
