import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { makeFixtureDir, seedFiles, startServer, removeFixtureDir } from './helpers.js';

// 0.6.18: a code block, or a heading's section, can be popped out into its
// own window that follows the file. Guards: (1) the window shows THAT part
// (numbering shared via lib/blockPopout.js — a mermaid block before it
// still counts), (2) it follows a disk rewrite, (3) a mermaid block gets no
// button, (4) a section stops at the next heading of the same level.

// Both tests rewrite the same fixture file -> run them one after the other.
test.describe.configure({ mode: 'serial' });

let fixtureDir;
let server;
const FILE = 'tree.md';
const body = (extra) => [
  '# Tree', '',
  '```mermaid', 'graph TD; A-->B;', '```', '',
  '## 話の筋', '',
  '```', '問い', '├── 答え', extra, '└── やり方', '```', '',
  '### 補足', '', '補足の段落。', '',
  '## 次の節', '',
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

async function openFile(page) {
  await page.goto(server.baseURL + '/');
  await page.locator(`.tree-item[data-path="${FILE}"] [data-action="open"]`).click();
  await expect(page.locator('#content .mermaid svg')).toHaveCount(1, { timeout: 10_000 });
}

test('block popout: opens only that block in a new window and follows file changes', async ({ page, context }) => {
  await openFile(page);

  // mermaid block -> no button; the two code blocks -> one each.
  const buttons = page.locator('#content .block-popout-btn');
  await expect(buttons).toHaveCount(2);

  const treeWrap = page.locator('#content .pre-popout-wrap', { hasText: '問い' });
  await treeWrap.hover();
  const [popout] = await Promise.all([
    context.waitForEvent('page'),
    treeWrap.locator('.block-popout-btn').click()
  ]);
  const pre = popout.locator('#popoutBody pre');
  await expect(pre).toContainText('理由1');
  await expect(popout.locator('#popoutBody pre')).toHaveCount(1);
  await expect(popout.locator('#popoutBody')).not.toContainText('console.log');

  await writeFile(path.join(fixtureDir, FILE), body('├── 理由2'));
  await expect(pre).toContainText('理由2', { timeout: 10_000 });
  await expect(pre).not.toContainText('理由1');

  // An AI adds front matter + an intro paragraph + a new code block ABOVE
  // everything: the pop-out must keep showing the tree (anchored by its
  // heading, not by "N-th block of the document").
  await writeFile(path.join(fixtureDir, FILE),
    '---\ncss: report\n---\n\n概要の段落。\n\n```\n新しい箱\n```\n\n' + body('├── 理由4'));
  await expect(pre).toContainText('理由4', { timeout: 10_000 });
  await expect(popout.locator('#popoutBody')).not.toContainText('新しい箱');
  await expect(popout.locator('#popoutBody')).not.toContainText('css: report');

  // The heading disappears -> keep the last view and say so (never another part).
  await writeFile(path.join(fixtureDir, FILE), body('├── 理由5').replace('## 話の筋', '## 別の見出し'));
  await expect(popout.locator('#popoutWarning')).toBeVisible({ timeout: 10_000 });
  await expect(pre).toContainText('理由4');
  await writeFile(path.join(fixtureDir, FILE), body('├── 理由1'));
});

test('section popout: a heading opens its section (down to the next same-level heading) and follows changes', async ({ page, context }) => {
  await openFile(page);

  const heading = page.locator('#content h2', { hasText: '話の筋' });
  await heading.hover();
  const [popout] = await Promise.all([
    context.waitForEvent('page'),
    heading.locator('.section-popout-btn').click()
  ]);
  const popBody = popout.locator('#popoutBody');
  await expect(popBody.locator('h2')).toHaveText('話の筋');
  await expect(popBody).toContainText('理由1');
  await expect(popBody).toContainText('補足の段落。'); // h3 inside the h2 section stays
  await expect(popBody).not.toContainText('次の節');   // the next h2 ends it
  await expect(popBody).not.toContainText('console.log');

  await writeFile(path.join(fixtureDir, FILE), body('├── 理由3'));
  await expect(popBody).toContainText('理由3', { timeout: 10_000 });
});
