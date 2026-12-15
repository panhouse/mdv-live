/**
 * 0.7.4 (A9): the watcher's ignore rules were regexes over the full path
 * (/build/, /dist/, /(^|[/\\])\../ ...), so a root whose own path held one
 * of those words — ~/.claude/..., a folder under build/ — ignored every file
 * in it, and a file whose name merely contained one (building.md) was never
 * reported; the server still said watching. The rules now come from the
 * tree's one list and apply to the path relative to the root, name by name.
 *
 * Red before: no file_update at all (the root's path holds `.cache` and
 * `build`); with that alone fixed, still none for building.md.
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

import { createMdvServer } from '../src/server.js';

const FILES = ['a.md', 'building.md', 'dist/a.md', '.git/x.md'];

describe('watcher — ignore rules apply below the root only, name by name', () => {
  let top;
  let dir;
  let mdv;

  before(async () => {
    top = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-a9-')));
    dir = path.join(top, '.cache', 'build', 'proj');
    for (const f of FILES) {
      await fs.mkdir(path.dirname(path.join(dir, f)), { recursive: true });
      await fs.writeFile(path.join(dir, f), 'v1\n');
    }
    mdv = createMdvServer({ rootDir: dir, port: 0 });
    await mdv.start();
    await mdv.watching;
  });

  after(async () => {
    await mdv?.stop();
    await fs.rm(top, { recursive: true, force: true });
  });

  it('a.md and building.md reach a window; dist/ and .git/ do not', async () => {
    // a window watches one file — one socket per file
    const port = mdv.server.address().port;
    const updated = new Set();
    const sockets = [];
    for (const f of FILES) {
      const ws = new WebSocket(`ws://127.0.0.1:${port}`);
      ws.on('message', (d) => {
        const m = JSON.parse(d.toString());
        if (m.type === 'file_update') updated.add(m.path);
      });
      await new Promise((r) => ws.once('open', r));
      ws.send(JSON.stringify({ type: 'watch', path: f }));
      sockets.push(ws);
    }
    await new Promise((r) => setTimeout(r, 800));
    for (const f of FILES) await fs.writeFile(path.join(dir, f), 'v2\n');
    const deadline = Date.now() + 8000;
    while (!(updated.has('a.md') && updated.has('building.md')) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
    }
    // a little longer, so an ignored file's (wrong) update would have come
    await new Promise((r) => setTimeout(r, 1000));
    for (const ws of sockets) ws.close();
    assert.deepStrictEqual([...updated].sort(), ['a.md', 'building.md']);
  });
});
