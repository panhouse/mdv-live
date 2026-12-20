/**
 * 0.6.33 (Astra 2026-12-14 機能.md 項8): an open window keeps following its
 * style after the front matter switched to another CSS, after the CSS in
 * use was deleted and put back, and when the preset folder is made after
 * the server started, and (Carbon 機能 ④) when the CSS is a symlink inside
 * the project and its target is edited. Red before: the watched set was the CSS chosen when
 * the file was opened (the .md itself was not watched), a deleted CSS fell
 * out of the set, only preset folders that existed were watched, and a
 * symlinked CSS was watched by its link path only.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

import { startTestServer } from './helpers/server.js';
import { link } from './helpers/links.js';
import { runStyle } from '../src/cli/style.js';

const QUIET_MS = 700;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe('style watcher follows the CSS the file names now', () => {
  let srv;
  let later;
  const oldStylesDir = process.env.MDV_STYLES_DIR;
  const clients = [];

  before(async () => {
    later = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-follow-')), 'not-yet', 'styles');
    process.env.MDV_STYLES_DIR = later; // does not exist when the server starts
    srv = await startTestServer({
      files: {
        '.git/': null,
        'doc.md': '---\ncss: ./red.css\n---\n# 公開\n',
        'red.css': 'h1{color:red}\n',
        'blue.css': 'h1{color:blue}\n',
        'gone.md': '---\ncss: ./gone.css\n---\n# 消える\n',
        'gone.css': 'h1{color:red}\n',
        'named.md': '---\ncss: later-made\n---\n# 後で\n',
        'linked.md': '# リンク\n',
        'src/brand.css': 'h1{color:red}\n',
        'styles/': null,
      },
    });
  });

  after(async () => {
    clients.forEach((c) => c.ws.close());
    await srv.stop();
    await fs.rm(path.dirname(path.dirname(later)), { recursive: true, force: true });
    if (oldStylesDir === undefined) delete process.env.MDV_STYLES_DIR;
    else process.env.MDV_STYLES_DIR = oldStylesDir;
  });

  async function open(file) {
    const ws = new WebSocket(`ws://localhost:${srv.port}`);
    await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });
    const client = { ws, got: [] };
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (msg.type === 'doc_style') client.got.push(msg);
    });
    ws.send(JSON.stringify({ type: 'watch', path: file }));
    clients.push(client);
    return client;
  }

  async function waitFor(client, count, what, timeoutMs = 5000) {
    const deadline = Date.now() + timeoutMs;
    while (client.got.length < count) {
      if (Date.now() > deadline) assert.fail(`${what}: expected ${count} doc_style message(s), got ${client.got.length}`);
      await sleep(50);
    }
  }

  it('front matter switched red → blue: an edit of blue.css reaches the window', async () => {
    const w = await open('doc.md');
    await sleep(QUIET_MS);
    await fs.writeFile(path.join(srv.rootDir, 'doc.md'), '---\ncss: ./blue.css\n---\n# 公開\n');
    await waitFor(w, 1, 'switched to blue');
    await sleep(QUIET_MS);
    await fs.writeFile(path.join(srv.rootDir, 'blue.css'), 'h1{color:green}\n');
    await waitFor(w, 2, 'blue.css edited');
  });

  it('the CSS in use deleted and put back: the window hears both', async () => {
    const w = await open('gone.md');
    await sleep(QUIET_MS);
    await fs.rm(path.join(srv.rootDir, 'gone.css'));
    await waitFor(w, 1, 'deleted');
    await sleep(QUIET_MS * 3); // the watched set has been re-made without it
    await fs.writeFile(path.join(srv.rootDir, 'gone.css'), 'h1{color:teal}\n');
    await waitFor(w, 2, 'put back');
  });

  it('the preset folder made after the server started is watched', async () => {
    const w = await open('named.md');
    await sleep(QUIET_MS);
    await fs.mkdir(later, { recursive: true });
    await sleep(QUIET_MS * 2);
    await fs.writeFile(path.join(later, 'later-made.css'), 'h1{color:olive}\n');
    await waitFor(w, 1, 'preset made later');
  });

  it('a symlinked CSS in the project: an edit of its target reaches the window', async (t) => {
    if (!await link(t, '../src/brand.css', path.join(srv.rootDir, 'styles', 'brand.css'))) return;
    // as in the report: `mdv style linked.md styles/brand.css` (remembered in .mdv/state.json)
    const code = await runStyle({ values: { json: true }, positionals: [path.join(srv.rootDir, 'linked.md'), path.join(srv.rootDir, 'styles', 'brand.css')] }, { write: () => {} });
    assert.strictEqual(code, 0);
    const w = await open('linked.md');
    await sleep(QUIET_MS);
    await fs.writeFile(path.join(srv.rootDir, 'src', 'brand.css'), 'h1{color:blue}\n');
    await waitFor(w, 1, 'symlink target edited');
  });
});
