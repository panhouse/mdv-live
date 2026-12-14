import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { makeFixtureDir, seedFiles, findFreePort, removeFixtureDir } from './helpers.js';
import { createMdvServer } from '../../src/server.js';
import { popoutUrl } from '../../src/static/lib/blockPopout.js';

// 0.6.41: Carbon's last review of the screens before 0.7.0 (2026-12-14),
// each item replayed as written (tests/test-carbon-screen.js has the rest).
// 1. a Mermaid `click N "/B/secret.md"` link (an SVG <a xlink:href>, no
//    href attribute) does not take the present window or a pop-out to
//    another file — red before: linkGuard only looked at a[href]
// 2. the present window never opens the Presenter View (button or P) — red
//    before: the button and P opened presenter.html with the speaker notes
// 3. an ordinary window after 接続先が変わりました writes nothing (⌘E
//    autosave), opens nothing from the sidebar, and its toolbar is not
//    under the notice — red before: A's text overwrote B/doc.md, other.md
//    came from B, the notice covered the toolbar. A save in the seconds
//    before the notice is refused by the server (409, the window's server
//    id) and brings the notice (tests/test-carbon-screen.js is its red test)
// 5. a wide box diagram on the present window is not cut on the right:
//    whole, or scrollable sideways — red before: wrapped as a tree, its frame
//    rows (no text) cut at 46em with overflow hidden

test.describe.configure({ mode: 'serial' });

const running = [];
const dirs = [];
async function serve(rootDir, port) {
  const mdv = createMdvServer({ rootDir, port, depth: 3 });
  await mdv.start();
  running.push(mdv);
  return mdv;
}
async function stop(mdv) {
  await mdv.stop();
  running.splice(running.indexOf(mdv), 1);
}
async function fixture(prefix, files) {
  const dir = await makeFixtureDir(prefix);
  dirs.push(dir);
  await seedFiles(dir, files);
  return dir;
}

test.afterAll(async () => {
  for (const mdv of [...running]) await mdv.stop();
  for (const d of dirs) await removeFixtureDir(d);
});

// ---- 1 ----------------------------------------------------------------------

const MERMAID_DOC = [
  '# A社提案', '',
  '```mermaid', 'flowchart LR', '  N1[関連資料]', '  click N1 "/B/secret.md"', '```', '',
].join('\n');

async function clickDiagramLink(page, partSel) {
  const node = page.locator(`${partSel} svg a`).first();
  await expect(node).toBeVisible({ timeout: 10_000 });
  const before = page.url();
  await node.click();
  await page.waitForTimeout(500);
  expect(page.url()).toBe(before);
  await expect(page.locator('body')).not.toContainText('B社の極秘資料');
}

test('1 present: a Mermaid click link does not leave the document', async ({ page }) => {
  const dir = await fixture('mdv-e2e-carbon-1p-', { 'A/doc.md': MERMAID_DOC, 'B/secret.md': '# B社の極秘資料\n' });
  const port = await findFreePort();
  const s = await serve(dir, port);
  await page.goto(`http://localhost:${port}/?path=A/doc.md&view=present`);
  await clickDiagramLink(page, '#content');
  await stop(s);
});

test('1 pop-out: a Mermaid click link does not leave the part', async ({ page }) => {
  const dir = await fixture('mdv-e2e-carbon-1o-', { 'A/doc.md': MERMAID_DOC, 'B/secret.md': '# B社の極秘資料\n' });
  const port = await findFreePort();
  const s = await serve(dir, port);
  await page.goto(`http://localhost:${port}` + popoutUrl('A/doc.md', { kind: 'section', h: [[1, 'A社提案']] }));
  await clickDiagramLink(page, '#popoutScale');
  await stop(s);
});

// ---- 2 ----------------------------------------------------------------------

test('2 present: a Marp deck has no Presenter View (no button, P does nothing, no notes)', async ({ page }) => {
  const dir = await fixture('mdv-e2e-carbon-2-', {
    'deck.md': '---\nmarp: true\n---\n# ご提案スライド\n<!-- 内部原価300万円・客先には非公開 -->\n',
  });
  const port = await findFreePort();
  const s = await serve(dir, port);
  await page.goto(`http://localhost:${port}/?path=deck.md&view=present`);
  await expect(page.locator('#content .marpit')).toBeVisible();
  await expect(page.locator('.marp-nav')).toHaveCount(1);
  await expect(page.locator('.marp-presenter-btn')).toHaveCount(0);
  const opened = [];
  page.context().on('page', (p) => opened.push(p.url()));
  await page.locator('#content .marpit').click();
  await page.keyboard.press('p');
  await page.keyboard.press('P');
  await page.waitForTimeout(800);
  expect(opened).toEqual([]);
  await expect(page.locator('body')).not.toContainText('内部原価');
  await stop(s);
});

// ---- 3 ----------------------------------------------------------------------

test('3 ordinary window: after 接続先が変わりました nothing is written or opened, the toolbar can be clicked', async ({ page }) => {
  const dirA = await fixture('mdv-e2e-carbon-3A-', { 'doc.md': '# A社の原稿\n', 'other.md': '# A社の別資料\n' });
  const dirB = await fixture('mdv-e2e-carbon-3B-', { 'doc.md': '# B社の極秘原稿\n', 'other.md': '# B社の極秘別資料\n' });
  const port = await findFreePort();
  const a = await serve(dirA, port);
  await page.goto(`http://localhost:${port}/?path=doc.md`);
  await expect(page.locator('#content h1')).toHaveText('A社の原稿');
  await stop(a);
  const b = await serve(dirB, port);
  await expect(page.locator('#serverChangedNotice')).toBeVisible({ timeout: 10_000 });

  // the toolbar is not under the notice: what is at the theme button's centre is the button
  const onTop = await page.locator('#themeToggle').evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!hit && (hit === el || el.contains(hit));
  });
  expect(onTop).toBe(true);

  // ⌘E, type, wait past the autosave, ⌘E again: B/doc.md is untouched
  await page.keyboard.press('ControlOrMeta+e');
  const textarea = page.locator('#editorTextarea');
  await expect(textarea).toBeVisible();
  await textarea.focus();
  await page.keyboard.press('End');
  await page.keyboard.type('x');
  await page.waitForTimeout(2500);
  await page.keyboard.press('ControlOrMeta+e');
  await page.waitForTimeout(800);
  expect(await readFile(path.join(dirB, 'doc.md'), 'utf-8')).toBe('# B社の極秘原稿\n');

  // the sidebar's other.md does not bring B's file
  const item = page.locator('.tree-item[data-path="other.md"] [data-action="open"]');
  await expect(item).toHaveCount(1);
  await item.click();
  await page.waitForTimeout(800);
  await expect(page.locator('body')).not.toContainText('B社');
  await stop(b);
});

test('3 ordinary window: a save in the seconds before the notice writes nothing and brings the notice', async ({ page }) => {
  const dirA = await fixture('mdv-e2e-carbon-3eA-', { 'doc.md': '# A社の原稿\n' });
  const dirB = await fixture('mdv-e2e-carbon-3eB-', { 'doc.md': '# B社の極秘原稿\n' });
  const port = await findFreePort();
  const a = await serve(dirA, port);
  await page.goto(`http://localhost:${port}/?path=doc.md`);
  await expect(page.locator('#content h1')).toHaveText('A社の原稿');
  await page.keyboard.press('ControlOrMeta+e');
  await expect(page.locator('#editorTextarea')).toBeVisible();
  await stop(a);
  const b = await serve(dirB, port);
  // at once — the socket tries again only after 3s
  await page.locator('#editorTextarea').fill('# A社の原稿\n\n追記\n');
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page.locator('#serverChangedNotice')).toBeVisible({ timeout: 10_000 });
  expect(await readFile(path.join(dirB, 'doc.md'), 'utf-8')).toBe('# B社の極秘原稿\n');
  await stop(b);
});

// ---- 5 ----------------------------------------------------------------------

const DIAGRAM = [
  '┌──────────────┐     ┌──────────────┐     ┌──────────────┐     ┌──────────────┐     ┌──────────────────┐',
  '│ クライアント │ ──▶ │ API サーバー │ ──▶ │ 認証基盤     │ ──▶ │ 推論エンジン │ ──▶ │ 基幹データベース │',
  '└──────────────┘     └──────────────┘     └──────────────┘     └──────────────┘     └──────────────────┘',
].join('\n');

test('5 present at 1440px: a wide box diagram is whole or scrolls sideways — never cut', async ({ page }) => {
  const dir = await fixture('mdv-e2e-carbon-5-', {
    'doc.md': ['---', 'css: look.css', '---', '', '# 構成図', '', '```', DIAGRAM, '```', ''].join('\n'),
    'look.css': 'h1 { color: rgb(1, 2, 3); }\n',
  });
  const port = await findFreePort();
  const s = await serve(dir, port);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`http://localhost:${port}/?path=doc.md&view=present`);
  await expect(page.locator('#content h1')).toHaveCSS('color', 'rgb(1, 2, 3)');
  const pre = page.locator('#content pre');
  await expect(pre).toContainText('基幹データベース');
  await page.waitForTimeout(300); // the fit frames
  const m = await pre.evaluate((el) => {
    const code = el.querySelector('code') || el;
    const r = document.createRange();
    r.selectNodeContents(code);
    const box = el.getBoundingClientRect();
    const inner = box.right - parseFloat(getComputedStyle(el).paddingRight);
    return {
      textRight: r.getBoundingClientRect().right,
      inner,
      overflowX: getComputedStyle(el).overflowX,
      scrollable: el.scrollWidth - el.clientWidth,
    };
  });
  const fits = m.textRight <= m.inner + 1;
  const scrolls = ['auto', 'scroll'].includes(m.overflowX) && m.scrollable > 0;
  expect(fits || scrolls, JSON.stringify(m)).toBe(true);
  await stop(s);
});
