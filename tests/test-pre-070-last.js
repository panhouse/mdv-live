/**
 * 0.6.45: the last review before 0.7.0 (Astra, 2026-12-14) — each back to
 * what the published version did, or the new step taken out.
 *
 * Guards:
 * 1. a watched path is matched across NFC/NFD only where the file system
 *    makes them one name (macOS). Elsewhere `ガ社/議事録.md` and
 *    `ガ社/議事録.md` are two files — red before: the second one's
 *    text was sent to the window that shows the first
 * 2. a started server whose port is taken over by another server while show
 *    waits for the watcher: show fails (SERVER_CHANGED) — red before: the
 *    other server's watching:true was taken and shown:true was answered
 * 3. `mdv pdf --style X --pdf-options <another project's file>` refused
 *    (OUTSIDE_PROJECT) leaves .mdv/state.json as it was — red before: X
 *    was remembered first
 * 4. a file below the watch depth gets watchReady:false (watchReason
 *    "depth") — red before: watchReady:true over a file nothing watches
 * 5. an <h1> inside an attribute value is not a heading — red before: the
 *    code block under `# 仕様` was BLOCK_NOT_FOUND
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { setupWebSocket } from '../src/websocket.js';
import { runShow, waitWatching } from '../src/cli/show.js';
import { runStyle } from '../src/cli/style.js';
import { extractBlocks } from '../src/rendering/headings.js';

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'mdv.js');

function onPlatform(platform, fn) {
  const saved = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: platform });
  try { return fn(); } finally { Object.defineProperty(process, 'platform', saved); }
}

describe('1. NFC/NFD are one name only on macOS', () => {
  let server;
  let wss;
  before(() => {
    server = http.createServer();
    wss = setupWebSocket(server);
    wss.clientWatches.set({}, new Set(['ガ社/議事録.md']));
  });
  after(async () => { await new Promise((r) => wss.close(r)); });

  it('elsewhere only the exact path is watched', () => {
    assert.strictEqual(onPlatform('linux', () => wss.isWatched('ガ社/議事録.md')), false);
    assert.strictEqual(onPlatform('linux', () => wss.isWatched('ガ社/議事録.md')), true);
  });
  it('on macOS the other form is the same file', () => {
    assert.strictEqual(onPlatform('darwin', () => wss.isWatched('ガ社/議事録.md')), true);
  });
});

describe('2. the port changes server while show waits for the watcher', () => {
  it('waitWatching fails with SERVER_CHANGED instead of taking the other server', async () => {
    let n = 0;
    const fetcher = async () => ({ status: 200, body: n++ < 1 ? { serverId: 'A', watching: false } : { serverId: 'B', watching: true } });
    await assert.rejects(waitWatching(9999, 'A', fetcher), (e) => e.code === 'SERVER_CHANGED');
  });
  it('the same server still answers true', async () => {
    const fetcher = async () => ({ status: 200, body: { serverId: 'A', watching: true } });
    assert.strictEqual(await waitWatching(9999, 'A', fetcher), true);
  });
});

describe('3 and 4 (files)', () => {
  let dir;
  let home;
  before(async () => {
    dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-last-')));
    home = path.join(dir, 'home');
    await fs.mkdir(path.join(home, 'projects', 'A', 'styles'), { recursive: true });
    await fs.mkdir(path.join(home, 'projects', 'B'), { recursive: true });
    await fs.mkdir(path.join(dir, 'presets'));
  });
  after(async () => { await fs.rm(dir, { recursive: true, force: true }); });

  it('3. a refused --pdf-options leaves the remembered style', async () => {
    const A = path.join(home, 'projects', 'A');
    const B = path.join(home, 'projects', 'B');
    await fs.writeFile(path.join(A, 'styles', 'report.css'), 'body{}\n');
    await fs.writeFile(path.join(A, 'doc.md'), '# A\n');
    await fs.writeFile(path.join(B, 'options.json'), '{"headerTemplate":"B"}');
    const lines = [];
    const code = await runStyle({ values: { json: true }, positionals: [path.join(A, 'doc.md'), path.join(A, 'styles', 'report.css')] }, { write: (l) => lines.push(l), home });
    assert.strictEqual(code, 0, lines.join(''));
    const state = path.join(A, '.mdv', 'state.json');
    const beforeState = await fs.readFile(state, 'utf-8');

    const r = spawnSync(process.execPath, [BIN, 'pdf', path.join(A, 'doc.md'), '--style', 'default', '--pdf-options', path.join(B, 'options.json'), '--json'], {
      env: { ...process.env, HOME: home, USERPROFILE: home, MDV_STYLES_DIR: path.join(dir, 'presets') }, // USERPROFILE: the home on Windows
      encoding: 'utf-8',
      timeout: 60000,
    });
    const out = JSON.parse(r.stdout.trim().split('\n').pop());
    assert.strictEqual(out.code, 'OUTSIDE_PROJECT');
    assert.strictEqual(await fs.readFile(state, 'utf-8'), beforeState, 'state.json was changed');
  });

  async function show(rel, depth) {
    const root = path.join(dir, 'p4');
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await fs.writeFile(path.join(root, rel), '# x\n');
    const lines = [];
    const code = await runShow({ values: { json: true, root }, positionals: [path.join(root, rel)] }, {
      write: (l) => lines.push(l),
      home,
      discoverServers: async () => [],
      startServer: async (r) => ({ port: 9003, root: r, version: 't', started: true, serverId: 'id', watchReady: true, depth }),
    });
    assert.strictEqual(code, 0, lines.join(''));
    return JSON.parse(lines[0]);
  }

  it('4. a file below the watch depth is not watchReady', async () => {
    const out = await show('docs/archive/README.md', 1);
    assert.strictEqual(out.watchReady, false);
    assert.strictEqual(out.watchReason, 'depth');
  });
  it('4. a file within the depth still is', async () => {
    const out = await show('docs/x.md', 1);
    assert.strictEqual(out.watchReady, true);
    assert.strictEqual('watchReason' in out, false);
  });
});

describe('5. an <h1> in an attribute is not a heading', () => {
  it('the code block stays under # 仕様', () => {
    const md = '# 仕様\n\n<div title="<h1>例</h1>">タグの例</div>\n\n```\nabc\n```\n';
    const blocks = extractBlocks(md);
    assert.strictEqual(blocks.length, 1);
    assert.deepStrictEqual(blocks[0].path, [[1, '仕様']]);
  });
  it('a cover <div><h1>…</h1></div> still counts', () => {
    const blocks = extractBlocks('<div><h1>表紙</h1></div>\n\n## 本文\n\n```\nabc\n```\n');
    assert.deepStrictEqual(blocks[0].path, [[1, '表紙'], [2, '本文']]);
  });
});
