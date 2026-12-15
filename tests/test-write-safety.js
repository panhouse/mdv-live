/**
 * 0.7.4: the write routes refuse what silently destroys data.
 *
 * A1 — DELETE /api/file?path=. (also ./ and the move source/destination .)
 *      answered success and removed the open folder itself.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs/promises';
import path from 'node:path';

import { startTestServer } from './helpers/server.js';

const SAME_ORIGIN = { 'Sec-Fetch-Site': 'same-origin' };
const JSON_SAME_ORIGIN = { 'Content-Type': 'application/json', ...SAME_ORIGIN };

async function exists(p) {
  return fs.access(p).then(() => true).catch(() => false);
}

describe('A1: the open folder itself is never deleted or moved', () => {
  let ctx;
  before(async () => {
    ctx = await startTestServer({ files: { 'keep.md': 'keep\n', 'sub/a.md': 'a\n' } });
  });
  after(async () => {
    await ctx.stop();
  });

  for (const root of ['.', './', './/', 'sub/..']) {
    it(`DELETE path=${JSON.stringify(root)} is refused and nothing goes`, async () => {
      const res = await fetch(`${ctx.baseUrl}/api/file?path=${encodeURIComponent(root)}`, {
        method: 'DELETE',
        headers: SAME_ORIGIN,
      });
      assert.ok(res.status >= 400 && res.status < 500, `status ${res.status}`);
      assert.strictEqual((await res.json()).ok, false);
      assert.ok(await exists(path.join(ctx.rootDir, 'keep.md')));
    });
  }

  it('move with the folder itself as source is refused', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/move`, {
      method: 'POST',
      headers: JSON_SAME_ORIGIN,
      body: JSON.stringify({ source: '.', destination: 'sub/moved' }),
    });
    assert.ok(res.status >= 400 && res.status < 500, `status ${res.status}`);
    assert.ok(await exists(path.join(ctx.rootDir, 'keep.md')));
  });

  it('move onto the folder itself is refused', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/move`, {
      method: 'POST',
      headers: JSON_SAME_ORIGIN,
      body: JSON.stringify({ source: 'sub', destination: './' }),
    });
    assert.ok(res.status >= 400 && res.status < 500, `status ${res.status}`);
    assert.ok(await exists(path.join(ctx.rootDir, 'sub', 'a.md')));
  });

  it('a file and a sub-folder are still deleted (control)', async () => {
    await fs.writeFile(path.join(ctx.rootDir, 'gone.md'), 'x');
    await fs.mkdir(path.join(ctx.rootDir, 'gonedir'));
    for (const p of ['gone.md', 'gonedir']) {
      const res = await fetch(`${ctx.baseUrl}/api/file?path=${p}`, { method: 'DELETE', headers: SAME_ORIGIN });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(await exists(path.join(ctx.rootDir, p)), false);
    }
  });
});
