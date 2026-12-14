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

describe('6. an NFD file name follows its edits in a window that watches it as NFC', () => {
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
