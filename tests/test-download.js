/**
 * Tests for Download API
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startTestServer } from './helpers/server.js';

// Minimal valid 1x1 PNG image (67 bytes)
const MINIMAL_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41,
  0x54, 0x08, 0xd7, 0x63, 0xf8, 0xff, 0xff, 0x3f,
  0x00, 0x05, 0xfe, 0x02, 0xfe, 0xdc, 0xcc, 0x59,
  0xe7, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

describe('Download API', () => {
  let ctx;

  before(async () => {
    ctx = await startTestServer({
      files: {
        'test.txt': 'test content',
        'test.md': '# Markdown',
        'test.png': MINIMAL_PNG,
      },
    });
  });

  after(async () => {
    if (ctx) {
      await ctx.stop();
    }
  });

  describe('GET /api/download', () => {
    it('should download text file', async () => {
      const response = await fetch(`${ctx.baseUrl}/api/download?path=test.txt`);
      assert.strictEqual(response.status, 200);

      const content = await response.text();
      assert.strictEqual(content, 'test content');
    });

    it('should download markdown file', async () => {
      const response = await fetch(`${ctx.baseUrl}/api/download?path=test.md`);
      assert.strictEqual(response.status, 200);

      const content = await response.text();
      assert.strictEqual(content, '# Markdown');
    });

    it('should download binary file (image)', async () => {
      const response = await fetch(`${ctx.baseUrl}/api/download?path=test.png`);
      assert.strictEqual(response.status, 200);

      const buffer = await response.arrayBuffer();
      assert.ok(buffer.byteLength > 0);
    });

    it('should return 404 for non-existent file', async () => {
      const response = await fetch(`${ctx.baseUrl}/api/download?path=nonexistent.txt`);
      assert.strictEqual(response.status, 404);
    });

    it('should return 400 without path parameter', async () => {
      const response = await fetch(`${ctx.baseUrl}/api/download`);
      assert.strictEqual(response.status, 400);
    });
  });

  describe('Binary File Handling', () => {
    it('should return image info for image files', async () => {
      const response = await fetch(`${ctx.baseUrl}/api/file?path=test.png`);
      assert.strictEqual(response.status, 200);

      const data = await response.json();
      assert.strictEqual(data.fileType, 'image');
      assert.ok(data.imageUrl || data.downloadUrl);
    });
  });
});

// 0.7.4 (A7): a ranged download of a file the server cannot read used to
// end the whole server — the read stream's error had no listener (Range
// path only; sendFile handles its own). The server runs in a child process
// here, as `mdv` does (in this process the test runner would catch the
// crash). Now the request gets an error answer and the server goes on.
describe('Download API: a read error does not stop the server', () => {
  const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  let dir;
  let child;
  let base;

  before(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-test-a7-'));
    await fs.writeFile(path.join(dir, 'locked.mp4'), Buffer.alloc(64, 1));
    await fs.chmod(path.join(dir, 'locked.mp4'), 0o000);
    const serverUrl = new URL('../src/server.js', import.meta.url).href;
    const script = `
      import { createMdvServer } from ${JSON.stringify(serverUrl)};
      const s = createMdvServer({ rootDir: process.argv[1], port: 0 });
      s.server.once('listening', () => console.log('PORT=' + s.server.address().port));
      await s.start();
    `;
    child = spawn(process.execPath, ['--input-type=module', '-e', script, dir], { stdio: ['ignore', 'pipe', 'inherit'] });
    base = await new Promise((resolve, reject) => {
      let out = '';
      child.stdout.on('data', (d) => {
        out += d;
        const m = /PORT=(\d+)/.exec(out);
        if (m) resolve(`http://localhost:${m[1]}`);
      });
      child.once('exit', (code) => reject(new Error(`server exited ${code}`)));
    });
  });

  after(async () => {
    if (child && child.exitCode === null) child.kill();
    await fs.chmod(path.join(dir, 'locked.mp4'), 0o644).catch(() => {});
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('a Range request on an unreadable file answers an error and the server still answers', {
    skip: isRoot ? 'running as root: the file stays readable'
      : process.platform === 'win32' ? 'Windows: chmod cannot take the read right away, the file stays readable' : false,
  }, async () => {
    const res = await fetch(`${base}/api/download?path=locked.mp4`, {
      headers: { Range: 'bytes=0-9' },
      signal: AbortSignal.timeout(3000),
    }).catch((err) => err);
    assert.ok(!(res instanceof Error), `request failed: ${res && res.message}`);
    assert.ok(res.status >= 400, `status ${res.status}`);
    await new Promise((r) => setTimeout(r, 200));
    assert.strictEqual(child.exitCode, null, 'the server process exited');
    const info = await fetch(`${base}/api/info`, { signal: AbortSignal.timeout(3000) });
    assert.strictEqual(info.status, 200);
  });
});
