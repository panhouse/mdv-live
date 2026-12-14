/**
 * 0.6.43: `mdv show` that STARTS a server returns only once that server's
 * file watcher has finished its first scan (/api/info `watching`), so an
 * agent's edit right after `mdv show` reaches the screen. Before, show
 * returned as soon as the server answered; a write before the scan reached
 * the file was never reported (not late — lost).
 *
 * Red without the fix: show returns while the scan of the many folders is
 * still running, the write right after it never produces a file_update.
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

import { runShow } from '../src/cli/show.js';

const FOLDERS = 200;
const FILES_PER_FOLDER = 100;

describe('mdv show — a started server is watching before show returns', () => {
  let dir;
  let pid = null;

  before(async () => {
    dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-show-ready-')));
    // enough files that the watcher's first scan takes longer than the
    // server takes to answer /api/info
    for (let i = 0; i < FOLDERS; i++) {
      const sub = path.join(dir, `d${String(i).padStart(2, '0')}`, 'x');
      await fs.mkdir(sub, { recursive: true });
      await Promise.all(Array.from({ length: FILES_PER_FOLDER }, (_, j) => fs.writeFile(path.join(sub, `f${j}.md`), `# ${i}-${j}\n`)));
    }
    await fs.mkdir(path.join(dir, 'zz', 'deep'), { recursive: true });
    await fs.writeFile(path.join(dir, 'zz', 'deep', 'live.md'), '# live\n\nv1\n');
  });

  after(async () => {
    if (pid) { try { process.kill(pid); } catch { /* already gone */ } }
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('an edit written right after show (started a server) reaches the window as file_update', async () => {
    const out = [];
    const code = await runShow(
      { values: { json: true, root: dir }, positionals: [path.join(dir, 'zz', 'deep', 'live.md')] },
      { discoverServers: async () => [], write: (s) => out.push(s) },
    );
    assert.strictEqual(code, 0, out.join(''));
    const result = JSON.parse(out.join(''));
    pid = result.server.pid;
    assert.strictEqual(result.server.started, true);
    assert.strictEqual(result.watchReady, true);

    const ws = new WebSocket(`ws://127.0.0.1:${result.server.port}`);
    const messages = [];
    ws.on('message', (data) => { try { messages.push(JSON.parse(data.toString())); } catch { /* not JSON */ } });
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    ws.send(JSON.stringify({ type: 'watch', path: 'zz/deep/live.md' }));
    await fs.writeFile(path.join(dir, 'zz', 'deep', 'live.md'), '# live\n\nv2\n');
    try {
      // wait for the value, not a time: the budget only bounds a lost event
      const deadline = Date.now() + 8000;
      let hit = null;
      while (!hit && Date.now() < deadline) {
        hit = messages.find((m) => m.type === 'file_update' && m.path === 'zz/deep/live.md');
        if (!hit) await new Promise((r) => setTimeout(r, 20));
      }
      assert.ok(hit, 'the edit right after mdv show never reached the window');
      assert.match(hit.raw, /v2/);
    } finally {
      ws.close();
    }
  });
});
