/**
 * 0.6.33: the screens shown to the other side stay on the document they
 * were opened on (Astra 2026-12-14 機能.md 項1・項2・項8).
 * - Every WebSocket connection is told which server it reached
 *   ({type:'server', id}): the id is the served folder's fingerprint — the
 *   same folder restarted keeps it, another folder on the same port does
 *   not (the windows then stop instead of loading that folder's file of the
 *   same name). Red if no id is sent, or if it is per-process random.
 * - lib/linkGuard.js: a link to this server (relative, `/…`, or an
 *   absolute http://localhost:<port>/…) is "same-server" (stopped on the
 *   shared screens); another host is "external" (a new tab).
 * - lib/scopeCss.js: a style's `html {}` reaches the document box (the
 *   contract's Mincho), like `body {}` / `:root {}` always did.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

import { createMdvServer } from '../src/server.js';
import { classifyLink } from '../src/static/lib/linkGuard.js';
import { createServerIdentity } from '../src/static/lib/serverIdentity.js';
import { scopeCss, DOC_SCOPE } from '../src/static/lib/scopeCss.js';

async function firstMessage(port) {
  const ws = new WebSocket(`ws://localhost:${port}`);
  try {
    return await new Promise((resolve, reject) => {
      ws.once('message', (d) => resolve(JSON.parse(d.toString())));
      ws.once('error', reject);
    });
  } finally {
    ws.close();
  }
}

async function boot(rootDir) {
  const mdv = createMdvServer({ rootDir, port: 0 });
  const { port } = await mdv.start();
  return { mdv, port };
}

describe('server identity', () => {
  it('the first message names the server: same folder → same id, another folder → another id', async () => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-identity-'));
    const a = path.join(base, 'A');
    const b = path.join(base, 'B');
    await fs.mkdir(a);
    await fs.mkdir(b);
    try {
      const s1 = await boot(a);
      const m1 = await firstMessage(s1.port);
      const info = await (await fetch(`http://localhost:${s1.port}/api/info`)).json();
      await s1.mdv.stop();
      const s2 = await boot(a);
      const m2 = await firstMessage(s2.port);
      await s2.mdv.stop();
      const s3 = await boot(b);
      const m3 = await firstMessage(s3.port);
      await s3.mdv.stop();

      assert.strictEqual(m1.type, 'server');
      assert.match(m1.id, /^[0-9a-f]{16,}$/);
      assert.strictEqual(info.serverId, m1.id, '/api/info says the same id');
      assert.strictEqual(m2.id, m1.id, 'the same folder restarted keeps its id');
      assert.notStrictEqual(m3.id, m1.id, 'another folder has another id');
    } finally {
      await fs.rm(base, { recursive: true, force: true });
    }
  });

  it('stop() returns while a window is still connected', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-identity-stop-'));
    const s = await boot(dir);
    const ws = new WebSocket(`ws://localhost:${s.port}`);
    await new Promise((r) => ws.once('open', r));
    const done = await Promise.race([s.mdv.stop().then(() => 'stopped'), new Promise((r) => setTimeout(() => r('hung'), 3000))]);
    ws.terminate();
    await fs.rm(dir, { recursive: true, force: true });
    assert.strictEqual(done, 'stopped');
  });

  it('the window keeps the first id and says "changed" for another', () => {
    const id = createServerIdentity();
    assert.strictEqual(id.learn('aaa'), 'first');
    assert.strictEqual(id.learn('aaa'), 'same');
    assert.strictEqual(id.learn('bbb'), 'changed');
    assert.strictEqual(id.learn('aaa'), 'same', 'the remembered id does not move');
  });
});

describe('links on the shared screens', () => {
  const page = 'http://localhost:8738/?path=A/doc.md&view=present';
  it('same server: relative, /…, absolute localhost/127.0.0.1 (any port), ?query', () => {
    for (const href of ['/B/doc.md', 'B/doc.md', '../B/doc.md', '?path=B/doc.md', 'http://localhost:8738/B/doc.md',
      'http://127.0.0.1:8738/B/doc.md', 'http://localhost:8643/', '//localhost:8738/B/doc.md', 'HTTP://LOCALHOST:8738/x']) {
      assert.strictEqual(classifyLink(href, page), 'same-server', href);
    }
  });
  it('another host opens in a new tab; #anchors and mailto stay as they are', () => {
    assert.strictEqual(classifyLink('https://example.com/a', page), 'external');
    assert.strictEqual(classifyLink('http://example.com/', page), 'external');
    assert.strictEqual(classifyLink('#節', page), 'anchor');
    assert.strictEqual(classifyLink('mailto:a@example.com', page), 'mail');
    assert.strictEqual(classifyLink('javascript:alert(1)', page), 'blocked');
  });
});

describe('scopeCss: html {} reaches the document box', () => {
  it('html / :root / body and selectors that start with them', () => {
    assert.strictEqual(scopeCss('html { font-family: serif; }').trim(), `${DOC_SCOPE} { font-family: serif; }`);
    assert.strictEqual(scopeCss('html body h1 { x: 1 }').trim(), `${DOC_SCOPE} h1 { x: 1 }`);
    assert.strictEqual(scopeCss('body > p { x: 1 }').trim(), `${DOC_SCOPE} > p { x: 1 }`);
    assert.strictEqual(scopeCss(':root, h2 { x: 1 }').trim(), `${DOC_SCOPE}, ${DOC_SCOPE} h2 { x: 1 }`);
    assert.strictEqual(scopeCss('.htmlish { x: 1 }').trim(), `${DOC_SCOPE} .htmlish { x: 1 }`);
  });
});
