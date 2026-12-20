/**
 * Started in the home folder, mdv watched 3 levels down: ~/Library's sockets
 * printed an error with a stack each, then the watcher ran out of files
 * (EMFILE). Now the home folder is watched at depth 0, and a file a window
 * has open is watched even when it sits deeper than `depth`; sockets and
 * other non-files are skipped.
 *
 * Red without the fix: with depth 0 the deep open file never produces a
 * file_update (only the top level is watched), and the socket in the root
 * makes the watcher report an error.
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

import { createMdvServer } from '../src/server.js';

// Node on Windows listens on named pipes (\\.\pipe\...) only: a socket file
// cannot be made in a folder there (listen answers EACCES).
const NO_SOCKET_FILE = process.platform === 'win32'
  ? 'Windows: Node cannot make a socket file in a folder (named pipes only)' : false;

describe('watcher — depth 0 still follows the open file, skips sockets', () => {
  let dir;
  let mdv;
  let sock;
  const errors = [];
  const origError = console.error;

  before(async () => {
    dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-depth0-')));
    await fs.mkdir(path.join(dir, 'a', 'b', 'c'), { recursive: true });
    await fs.writeFile(path.join(dir, 'a', 'b', 'c', 'deep.md'), '# v1\n');
    // a unix socket in the watched root, like ~/Library/.../SingletonSocket
    if (!NO_SOCKET_FILE) {
      sock = net.createServer().listen(path.join(dir, 's.sock'));
      await new Promise((resolve, reject) => { sock.once('listening', resolve); sock.once('error', reject); });
    }
    console.error = (...args) => { errors.push(args.join(' ')); };
    mdv = createMdvServer({ rootDir: dir, port: 0, depth: 0 });
    await mdv.start();
    await mdv.watching;
  });

  after(async () => {
    console.error = origError;
    await mdv?.stop();
    if (sock) await new Promise((r) => sock.close(r));
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('a deep file a window watches reaches it as file_update', async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${mdv.server.address().port}`);
    const got = new Promise((resolve) => ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      if (m.type === 'file_update') resolve(m);
    }));
    await new Promise((r) => ws.once('open', r));
    ws.send(JSON.stringify({ type: 'watch', path: 'a/b/c/deep.md' }));
    await new Promise((r) => setTimeout(r, 800));
    await fs.writeFile(path.join(dir, 'a', 'b', 'c', 'deep.md'), '# v2\n');
    const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('no file_update for the deep open file')), 8000));
    const m = await Promise.race([got, timeout]);
    assert.strictEqual(m.path, 'a/b/c/deep.md');
    ws.close();
  });

  it('the socket in the root does not make the watcher report an error', { skip: NO_SOCKET_FILE }, () => {
    assert.deepStrictEqual(errors.filter((e) => e.includes('Watcher error')), []);
  });
});
