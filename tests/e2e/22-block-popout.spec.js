import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { makeFixtureDir, seedFiles, startServer, removeFixtureDir } from './helpers.js';

// 0.6.18: a code block can be popped out into its own window that follows
// the file. Guards: (1) the window shows THAT block (numbering shared via
// lib/blockPopout.js — a mermaid block before it still counts), (2) it
// follows a disk rewrite, (3) a mermaid block gets no button.

let fixtureDir;
let server;
const FILE = 'tree.md';
const body = (extra) => [
  '# Tree', '',
  '```mermaid', 'graph TD; A-->B;', '```', '',
  '```', '問い', '├── 答え', extra, '└── やり方', '```', '',
  '```js', "console.log('x');", '```', ''
].join('\n');

test.beforeAll(async () => {
  fixtureDir = await makeFixtureDir('mdv-e2e-popout-');
  await seedFiles(fixtureDir, { [FILE]: body('├── 理由1') });
  server = await startServer(fixtureDir);
});

test.afterAll(async () => {
  await server.stop();
  await removeFixtureDir(fixtureDir);
});

test('block popout: opens only that block in a new window and follows file changes', async ({ page, context }) => {
  await page.goto(server.baseURL + '/');
  await page.locator(`.tree-item[data-path="${FILE}"] [data-action="open"]`).click();
  await expect(page.locator('#content .mermaid svg')).toHaveCount(1, { timeout: 10_000 });

  // mermaid block -> no button; the two code blocks -> one each.
  const buttons = page.locator('#content .block-popout-btn');
  await expect(buttons).toHaveCount(2);
  await expect(buttons.first()).toHaveAttribute('data-block', '1');

  const treeWrap = page.locator('#content .pre-popout-wrap', { hasText: '問い' });
  await treeWrap.hover();
  const [popout] = await Promise.all([
    context.waitForEvent('page'),
    treeWrap.locator('.block-popout-btn').click()
  ]);
  const pre = popout.locator('#popoutBody pre');
  await expect(pre).toContainText('理由1');
  await expect(popout.locator('#popoutBody pre')).toHaveCount(1);
  await expect(popout.locator('#popoutBody')).not.toContainText("console.log");

  await writeFile(path.join(fixtureDir, FILE), body('├── 理由2'));
  await expect(pre).toContainText('理由2', { timeout: 10_000 });
  await expect(pre).not.toContainText('理由1');
});
