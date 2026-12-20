/**
 * The document PDF's page server stays on this computer and inside the
 * md's folder.
 *
 * Until 0.8.3 the PDF came from md-to-pdf, whose file server listened on
 * every network interface (`*:<port>`) while the PDF was made, serving the
 * whole folder of the md to anyone on the network. The own renderer
 * (src/services/pdf.js) listens on 127.0.0.1 only and serves the folder's
 * own files, never one outside it.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { link } from './helpers/links.js';

const PDF_TEST_TIMEOUT_MS = 60000;

function noLsof() {
  if (process.platform === 'win32') return 'Windows has no lsof to list the listening ports';
  try {
    execFileSync('lsof', ['-v'], { stdio: 'ignore' });
    return false;
  } catch (err) {
    return err.code === 'ENOENT' && 'lsof is not installed';
  }
}

/** This process and every process below it (Chrome and its helpers). */
function ownProcessTree() {
  const rows = execFileSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf-8' })
    .trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number));
  const tree = new Set([process.pid]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [pid, ppid] of rows) {
      if (tree.has(ppid) && !tree.has(pid)) { tree.add(pid); grew = true; }
    }
  }
  return [...tree];
}

/** Listening TCP addresses ("127.0.0.1:53012", "*:50943", "[::1]:…") of this process tree. */
function listeners() {
  let out;
  try {
    out = execFileSync('lsof', ['-nP', '-a', '-iTCP', '-sTCP:LISTEN', '-p', ownProcessTree().join(',')], { encoding: 'utf-8' });
  } catch (err) {
    if (err.status !== 1) throw err; // 1 = nothing found
    out = err.stdout || '';
  }
  return out.split('\n').slice(1).filter(Boolean).map((line) => line.trim().split(/\s+/).at(-2));
}

const isLocal = (addr) => addr.startsWith('127.0.0.1:') || addr.startsWith('[::1]:');

function get(origin, rawPath) {
  // http.request keeps "/../" as written (fetch would normalize it away)
  return new Promise((resolve, reject) => {
    const req = http.request(`${origin}/`, { path: rawPath }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf-8') }));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('document PDF: the page server is local-only', () => {
  it('making a PDF adds no listener outside this computer', { timeout: PDF_TEST_TIMEOUT_MS, skip: noLsof() }, async () => {
    const { exportMarkdownPdf } = await import('../src/services/pdf.js');
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-listen-'));
    try {
      const md = path.join(dir, 'doc.md');
      await fs.writeFile(md, '# Listen check\n\n' + 'text\n\n'.repeat(200));
      const before = new Set(listeners());
      const seen = new Set();
      let done = false;
      const job = exportMarkdownPdf(md, path.join(dir, 'doc.pdf')).finally(() => { done = true; });
      while (!done) {
        for (const addr of listeners()) if (!before.has(addr)) seen.add(addr);
        await new Promise((r) => setTimeout(r, 50));
      }
      await job;
      assert.ok(seen.size > 0, 'the check must see the PDF being made (no new listener was seen at all)');
      const open = [...seen].filter((addr) => !isLocal(addr));
      assert.deepStrictEqual(open, [], `listening beyond this computer while the PDF was made: ${open.join(', ')}`);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('serves the document and the folder\'s files, nothing outside the folder', async (t) => {
    const { serveDocument } = await import('../src/services/pdf.js');
    const top = await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-serve-'));
    const dir = path.join(top, 'doc');
    await fs.mkdir(path.join(dir, 'img'), { recursive: true });
    await fs.writeFile(path.join(dir, 'img', 'a.png'), 'PNGDATA');
    await fs.writeFile(path.join(top, 'secret.txt'), 'SECRET-OUTSIDE');
    // a folder inside that leads out (a junction on Windows without the link right)
    if (!await link(t, top, path.join(dir, 'out'))) return;
    const server = await serveDocument('<p>DOC</p>', dir);
    try {
      assert.match(server.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
      assert.strictEqual((await get(server.origin, '/')).body, '<p>DOC</p>');
      const img = await get(server.origin, '/img/a.png');
      assert.strictEqual(img.status, 200);
      assert.strictEqual(img.body, 'PNGDATA');
      const outside = ['/../secret.txt', '/%2e%2e/secret.txt', '/img/%2e%2e/%2e%2e/secret.txt', '/..%2fsecret.txt', `/${encodeURIComponent(path.join(top, 'secret.txt'))}`];
      outside.push('/out/secret.txt');
      for (const p of outside) {
        const res = await get(server.origin, p);
        assert.ok(res.status >= 400, `${p} answered ${res.status}`);
        assert.ok(!res.body.includes('SECRET-OUTSIDE'), `${p} leaked a file outside the folder`);
      }
    } finally {
      await server.close();
      await fs.rm(top, { recursive: true, force: true });
    }
  });
});
