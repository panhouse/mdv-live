/**
 * 0.7.5: `mdv --depth 0` watches only the top level.
 *
 * `parseInt(values.depth) || config.depth || DEFAULT_DEPTH` turned 0 into
 * the default (3), so a folder's subfolders were watched anyway.
 *
 * Red without the fix: a change one folder down still reaches the
 * files_changed feed.
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { createServer as createNetServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const bin = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'mdv.js');

function freePort() {
  return new Promise((resolve) => {
    const s = createNetServer();
    s.listen(0, () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

describe('mdv --depth 0', () => {
  let dir;
  let child;
  let baseUrl;

  before(async () => {
    dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-depth-zero-')));
    await fs.mkdir(path.join(dir, 'sub'));
    await fs.writeFile(path.join(dir, 'top.md'), '# top\n');
    await fs.writeFile(path.join(dir, 'sub', 'deep.md'), '# deep\n');
    const port = await freePort();
    child = spawn(process.execPath, [bin, '--depth', '0', '--no-browser', '-p', String(port), dir], { stdio: ['ignore', 'pipe', 'pipe'] });
    baseUrl = await new Promise((resolve, reject) => {
      let out = '';
      const t = setTimeout(() => reject(new Error(`server did not start: ${out}`)), 15000);
      child.stdout.on('data', (d) => {
        out += d;
        const m = out.match(/Server running at: (http:\/\/\S+)/);
        if (m) { clearTimeout(t); resolve(new URL(m[1]).origin); }
      });
    });
    // wait until the watcher is ready
    for (let i = 0; i < 100; i++) {
      const info = await fetch(`${baseUrl}/api/info`).then((r) => r.json()).catch(() => ({}));
      if (info.watching) break;
      await new Promise((r) => setTimeout(r, 50));
    }
  });

  after(async () => {
    if (child && child.exitCode === null) {
      child.kill('SIGTERM');
      await new Promise((r) => child.once('exit', r));
    }
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('a change one folder down is not watched; one at the top is', async () => {
    const ws = new WebSocket(baseUrl.replace(/^http/, 'ws'));
    const fed = [];
    ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      if (m.type === 'files_changed') fed.push(...m.items.map((i) => i.path));
    });
    await new Promise((r) => ws.once('open', r));
    await fs.writeFile(path.join(dir, 'sub', 'deep.md'), '# deep v2\n');
    await new Promise((r) => setTimeout(r, 300));
    await fs.writeFile(path.join(dir, 'top.md'), '# top v2\n');
    for (let i = 0; i < 100 && !fed.includes('top.md'); i++) await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, 500));
    ws.close();
    assert.ok(fed.includes('top.md'), 'the top-level change arrives');
    assert.ok(!fed.includes('sub/deep.md'), `sub/deep.md was watched: ${fed.join(', ')}`);
  });
});
