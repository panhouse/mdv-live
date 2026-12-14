/**
 * 0.6.41: Carbon's last review of the screens before 0.7.0 (2026-12-14),
 * the items that are not the browser's (tests/e2e/32-carbon-screen.spec.js
 * has the rest).
 *
 * Guards:
 * 5. a box diagram (box drawing after the text on a line — `│ API │ ──▶ │ DB │`)
 *    is not a tree: it is never wrapped (its frame rows have no text to wrap,
 *    and were cut on the right with no sideways scroll)
 * 6. a file whose name macOS stores decomposed (NFD: Finder, a browser's
 *    save, Slack) and `mdv show` watches composed (NFC) still follows the
 *    edits — red before: the watcher's NFD path never matched the window's
 *    NFC watch, so no file_update was sent
 * 7. `mdv show <Marp deck> --heading … --popout` fails (USAGE) instead of
 *    answering shown:true over a pop-out with no slide style and only one
 *    slide of the section
 * 3 (the window before 接続先が変わりました appears, up to 3s): a write that
 *    names another server (X-Mdv-Server, the id the window learned first)
 *    changes nothing and answers 409 SERVER_CHANGED — red before: the
 *    save wrote A's text over B's file of the same name
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

import { startTestServer } from './helpers/server.js';
import { isTreeText } from '../src/static/lib/codeFit.js';
import { runShow } from '../src/cli/show.js';

describe('5. a box diagram is not wrapped as a tree', () => {
  it('a diagram with box drawing after the text is not a tree; a tree still is', () => {
    const diagram = [
      '┌──────────────┐     ┌──────────────┐',
      '│ クライアント │ ──▶ │ API サーバー │',
      '└──────────────┘     └──────────────┘',
    ].join('\n');
    assert.strictEqual(isTreeText(diagram), false);
    assert.strictEqual(isTreeText('問い\n├── 答え\n│   └── 理由\n└── 次'), true);
  });
});

// 0.6.45: macOS only — elsewhere NFC and NFD are two files (tests/test-pre-070-last.js 1)
describe('6. an NFD file name follows its edits in a window that watches it as NFC', { skip: process.platform !== 'darwin' }, () => {
  const NAME = 'データ.md';
  let ctx;
  before(async () => {
    ctx = await startTestServer({ files: { [NAME.normalize('NFD')]: '# 初版\n\n古い内容\n' } });
  });
  after(async () => { await ctx.stop(); });

  it('file_update reaches the window, with the path the window asked for', async () => {
    const ws = new WebSocket(`ws://localhost:${ctx.port}`);
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    const updates = [];
    ws.on('message', (m) => {
      const msg = JSON.parse(m.toString());
      if (msg.type === 'file_update') updates.push(msg);
    });
    ws.send(JSON.stringify({ type: 'watch', path: NAME.normalize('NFC') }));
    await new Promise((r) => setTimeout(r, 300));
    await fs.writeFile(path.join(ctx.rootDir, NAME.normalize('NFD')), '# 改訂版\n\n新しい内容\n');
    const deadline = Date.now() + 8000;
    while (!updates.length && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
    ws.close();
    assert.ok(updates.length, 'no file_update for the NFD file');
    assert.match(updates[0].content, /改訂版/);
    assert.strictEqual(updates[0].path, NAME.normalize('NFC'));
  });
});

describe('3. a write that names another server changes nothing', () => {
  let ctx;
  before(async () => {
    ctx = await startTestServer({ files: { 'doc.md': '# B社の極秘原稿\n' } });
  });
  after(async () => { await ctx.stop(); });

  const headers = (id) => ({ 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin', 'X-Mdv-Server': id });
  const read = () => fs.readFile(path.join(ctx.rootDir, 'doc.md'), 'utf-8');

  it('save / delete / mkdir / move with another server id: 409, nothing on disk changes', async () => {
    const other = 'another-folder-id';
    const tries = [
      fetch(`${ctx.baseUrl}/api/file`, { method: 'POST', headers: headers(other), body: JSON.stringify({ path: 'doc.md', content: '# A社の原稿\n' }) }),
      fetch(`${ctx.baseUrl}/api/file?path=doc.md`, { method: 'DELETE', headers: headers(other) }),
      fetch(`${ctx.baseUrl}/api/mkdir`, { method: 'POST', headers: headers(other), body: JSON.stringify({ path: 'newdir' }) }),
      fetch(`${ctx.baseUrl}/api/move`, { method: 'POST', headers: headers(other), body: JSON.stringify({ source: 'doc.md', destination: 'moved.md' }) }),
    ];
    for (const res of await Promise.all(tries)) {
      assert.strictEqual(res.status, 409);
      assert.strictEqual((await res.json()).code, 'SERVER_CHANGED');
    }
    assert.strictEqual(await read(), '# B社の極秘原稿\n');
    assert.deepStrictEqual((await fs.readdir(ctx.rootDir)).sort(), ['doc.md']);
  });

  it('the same server id (and no id: the CLI, an older window) still saves; reads ignore it', async () => {
    const info = await (await fetch(`${ctx.baseUrl}/api/info`)).json();
    const res = await fetch(`${ctx.baseUrl}/api/file`, { method: 'POST', headers: headers(info.serverId), body: JSON.stringify({ path: 'doc.md', content: '# B 直した\n' }) });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(await read(), '# B 直した\n');
    const read2 = await fetch(`${ctx.baseUrl}/api/file?path=doc.md`, { headers: { 'X-Mdv-Server': 'another-folder-id' } });
    assert.strictEqual(read2.status, 200);
  });
});

describe('7. mdv show --heading --popout on a Marp deck', () => {
  let dir;
  before(async () => {
    dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-carbon-')));
  });
  after(async () => { await fs.rm(dir, { recursive: true, force: true }); });

  async function show(file, values) {
    const lines = [];
    const code = await runShow({ values: { json: true, ...values }, positionals: [file] }, {
      write: (l) => lines.push(l),
      home: dir,
      discoverServers: async () => [],
      startServer: async (root) => ({ port: 9003, root, version: 't', started: true, serverId: 'id' }),
      fetchJson: async () => { throw new Error('no window may be asked'); },
      openUrl: async () => { throw new Error('no window may be opened'); },
    });
    return { code, out: JSON.parse(lines[0]) };
  }

  it('fails with USAGE (nothing opened) and says to use --open', async () => {
    const deck = path.join(dir, 'slide.md');
    await fs.writeFile(deck, '---\nmarp: true\n---\n# 表紙\n---\n## 料金プラン\n- 月額 50 万円\n---\n- 初期費用 100 万円\n');
    const r = await show(deck, { heading: '料金プラン', popout: true, 'url-only': true });
    assert.strictEqual(r.code, 1);
    assert.strictEqual(r.out.code, 'USAGE');
    assert.match(r.out.error, /--open/);
  });

  it('an ordinary md still pops out', async () => {
    const doc = path.join(dir, 'doc.md');
    await fs.writeFile(doc, '# 表紙\n\n## 料金プラン\n\n- 月額 50 万円\n');
    const r = await show(doc, { heading: '料金プラン', popout: true, 'url-only': true });
    assert.strictEqual(r.code, 0);
    assert.strictEqual(r.out.view, 'popout');
  });
});
