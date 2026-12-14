import { test, expect } from '@playwright/test';
import { findFreePort, makeFixtureDir, seedFiles, removeFixtureDir } from './helpers.js';
import { createMdvServer } from '../../src/server.js';
import { blockAnchor, popoutUrl, sectionAnchor } from '../../src/static/lib/blockPopout.js';
import { resolveBlock, resolveHeading } from '../../src/cli/show.js';

// 0.6.40: a document with an HTML heading (a proposal's cover block
// `<div class="cover"><h1>提案書</h1></div>`) — the URL `mdv show --heading 背景
// --popout [--block] --url-only` builds must open that section / block. The
// CLI's heading path left the HTML <h1> out while the page counts it, and the
// page said 「見出し「背景」が見つかりません」.

const DOC = '<div class="cover"><h1>提案書</h1></div>\n\n## 背景\n\n本文です。\n\n```\nコードの中身\n```\n\n## 次\n\n別の節\n';

let dir;
test.beforeAll(async () => {
  dir = await makeFixtureDir('mdv-e2e-htmlh-');
  await seedFiles(dir, { 'doc.md': DOC });
});
test.afterAll(async () => {
  await removeFixtureDir(dir);
});

test('the CLI pop-out URL of a section / block under an HTML <h1> shows it', async ({ page }) => {
  const port = await findFreePort();
  const server = createMdvServer({ rootDir: dir, port, depth: 3 });
  await server.start();
  try {
    const heading = resolveHeading(DOC, '背景');
    await page.goto(`http://localhost:${port}` + popoutUrl('doc.md', sectionAnchor(heading)));
    await expect(page.locator('#popoutBody')).toContainText('本文です。');
    await expect(page.locator('#popoutBody')).not.toContainText('別の節');

    const block = resolveBlock(DOC, heading, '');
    await page.goto(`http://localhost:${port}` + popoutUrl('doc.md', blockAnchor(block)));
    await expect(page.locator('#popoutBody')).toContainText('コードの中身');
  } finally {
    await server.stop();
  }
});
