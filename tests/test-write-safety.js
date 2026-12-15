/**
 * 0.7.4: the write routes refuse what silently destroys data.
 *
 * A1 — DELETE /api/file?path=. (also ./ and the move source/destination .)
 *      answered success and removed the open folder itself.
 * A5 — POST /api/move and /api/upload replaced a file already at the
 *      destination name.
 * A3 — POST /api/file wrote text over an existing PDF / Office / other
 *      binary file.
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

describe('A5: a move or upload never replaces an existing file', () => {
  let ctx;
  before(async () => {
    ctx = await startTestServer({
      files: { 'src.md': 'SOURCE\n', 'dest.md': 'DEST\n', 'dir/dest.md': 'IN DIR\n', 'up.txt': 'ORIGINAL\n' },
    });
  });
  after(async () => {
    await ctx.stop();
  });
  const read = (p) => fs.readFile(path.join(ctx.rootDir, p), 'utf-8');
  const move = (source, destination) => fetch(`${ctx.baseUrl}/api/move`, {
    method: 'POST',
    headers: JSON_SAME_ORIGIN,
    body: JSON.stringify({ source, destination }),
  });
  const upload = (dir, name, text) => {
    const form = new FormData();
    form.append('path', dir);
    form.append('files', new Blob([text], { type: 'text/plain' }), name);
    return fetch(`${ctx.baseUrl}/api/upload`, {
      method: 'POST',
      headers: { Origin: ctx.baseUrl, Host: `localhost:${ctx.port}` },
      body: form,
    });
  };

  it('move onto an existing file is refused and both stay as they were', async () => {
    for (const dest of ['dest.md', 'dir/dest.md']) {
      const res = await move('src.md', dest);
      assert.strictEqual(res.status, 409, dest);
      assert.strictEqual((await res.json()).code, 'ALREADY_EXISTS');
    }
    assert.strictEqual(await read('src.md'), 'SOURCE\n');
    assert.strictEqual(await read('dest.md'), 'DEST\n');
    assert.strictEqual(await read('dir/dest.md'), 'IN DIR\n');
  });

  it('upload of a name that exists is refused and the file stays', async () => {
    const res = await upload('', 'up.txt', 'REPLACED');
    assert.strictEqual(res.status, 409);
    assert.strictEqual((await res.json()).code, 'ALREADY_EXISTS');
    assert.strictEqual(await read('up.txt'), 'ORIGINAL\n');
  });

  it('move and upload to a free name still work (control)', async () => {
    assert.strictEqual((await move('src.md', 'free.md')).status, 200);
    assert.strictEqual(await read('free.md'), 'SOURCE\n');
    assert.strictEqual((await upload('dir', 'new.txt', 'NEW')).status, 200);
    assert.strictEqual(await read('dir/new.txt'), 'NEW');
  });

  it('a rename that only changes letter case still works', async () => {
    await fs.writeFile(path.join(ctx.rootDir, 'case.md'), 'CASE\n');
    assert.strictEqual((await move('case.md', 'Case.md')).status, 200);
    const names = await fs.readdir(ctx.rootDir);
    assert.ok(names.includes('Case.md'), names.join(','));
  });
});

describe('A3: text is never saved over an existing binary file', () => {
  const PDF = Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n1 0 obj\0<<>>\n', 'latin1');
  const XLSX = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00]);
  const BLOB = Buffer.from([0x53, 0x51, 0x4c, 0x00, 0x01, 0x02, 0x00, 0xff]);
  let ctx;
  before(async () => {
    ctx = await startTestServer({
      files: { 'doc.pdf': PDF, 'book.xlsx': XLSX, 'data.db': BLOB, 'a.md': 'old\n', 'NOTES': 'old\n' },
    });
  });
  after(async () => {
    await ctx.stop();
  });
  const save = (p, content) => fetch(`${ctx.baseUrl}/api/file`, {
    method: 'POST',
    headers: JSON_SAME_ORIGIN,
    body: JSON.stringify({ path: p, content }),
  });

  for (const [name, bytes] of [['doc.pdf', PDF], ['book.xlsx', XLSX], ['data.db', BLOB]]) {
    it(`saving text to ${name} is refused and its bytes stay`, async () => {
      const res = await save(name, 'text');
      assert.ok(res.status >= 400 && res.status < 500, `status ${res.status}`);
      assert.strictEqual((await res.json()).code, 'NOT_TEXT_FILE');
      assert.ok((await fs.readFile(path.join(ctx.rootDir, name))).equals(bytes));
    });
  }

  it('a .md, an extensionless text file and a new .md are still saved (control)', async () => {
    for (const name of ['a.md', 'NOTES', 'new.md']) {
      const res = await save(name, 'new\n');
      assert.strictEqual(res.status, 200, name);
      assert.strictEqual(await fs.readFile(path.join(ctx.rootDir, name), 'utf-8'), 'new\n');
    }
  });
});

// Astra's review of A3: a file the server may write but not read (chmod
// 200) could not be saved at all (500 READ_FAILED from the NUL check). When
// the bytes cannot be read, the name's type alone decides.
describe('A3: a write-only file is judged by its name', () => {
  const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  let ctx;
  before(async () => {
    ctx = await startTestServer({ files: { 'w.md': 'old\n', 'w.pdf': Buffer.from('%PDF-1.4\n') } });
    await fs.chmod(path.join(ctx.rootDir, 'w.md'), 0o200);
    await fs.chmod(path.join(ctx.rootDir, 'w.pdf'), 0o200);
  });
  after(async () => {
    await fs.chmod(path.join(ctx.rootDir, 'w.md'), 0o644).catch(() => {});
    await fs.chmod(path.join(ctx.rootDir, 'w.pdf'), 0o644).catch(() => {});
    await ctx.stop();
  });
  const save = (p, content) => fetch(`${ctx.baseUrl}/api/file`, {
    method: 'POST',
    headers: JSON_SAME_ORIGIN,
    body: JSON.stringify({ path: p, content }),
  });

  it('a write-only .md is saved; a write-only .pdf is refused', { skip: isRoot ? 'running as root' : false }, async () => {
    const md = await save('w.md', 'new\n');
    assert.strictEqual(md.status, 200, JSON.stringify(await md.json()));
    const pdf = await save('w.pdf', 'text');
    assert.strictEqual((await pdf.json()).code, 'NOT_TEXT_FILE');
    await fs.chmod(path.join(ctx.rootDir, 'w.md'), 0o644);
    assert.strictEqual(await fs.readFile(path.join(ctx.rootDir, 'w.md'), 'utf-8'), 'new\n');
  });
});
