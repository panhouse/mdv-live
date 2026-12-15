/**
 * 0.7.5: a file no window has open is not rendered when it changes.
 *
 * Rendering every changed file in the folder (a 300KB md saved 80 times, a
 * rewritten binary) cost memory and CPU for a result nobody receives. The
 * unread feed and the change journal still get the raw text and its etag,
 * and a file a window does watch still gets its file_update.
 *
 * Red without the fix: the unwatched change still reaches
 * broadcastFileUpdate with rendered content.
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { setupWatcher } from '../src/watcher.js';
import { makeEtag } from '../src/utils/etag.js';

function fakeWss(watchedPaths) {
  const wss = new EventEmitter();
  wss.updates = [];
  wss.broadcasts = [];
  wss.isWatched = (p) => watchedPaths.has(p);
  wss.broadcastFileUpdate = (p, msg) => { wss.updates.push({ p, msg }); };
  wss.broadcast = (msg) => { wss.broadcasts.push(msg); };
  wss.clients = new Set();
  return wss;
}

async function waitFor(fn, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return false;
}

describe('watcher — unwatched files are not rendered', () => {
  let dir;
  let watcher;
  let wss;
  const recorded = [];

  before(async () => {
    dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-unwatched-')));
    await fs.writeFile(path.join(dir, 'open.md'), '# open v1\n');
    await fs.writeFile(path.join(dir, 'closed.md'), '# closed v1\n');
    wss = fakeWss(new Set(['open.md']));
    const journal = { record: (p, c) => { recorded.push({ p, c }); return makeEtag(c); } };
    watcher = setupWatcher(dir, wss, { depth: 1, journal });
    await new Promise((r) => watcher.once('ready', r));
  });

  after(async () => {
    await watcher?.close();
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('a change to an unwatched md is journaled and fed to the badges, but not rendered', async () => {
    const text = '# closed v2\n';
    await fs.writeFile(path.join(dir, 'closed.md'), text);
    const fed = await waitFor(() => wss.broadcasts.some((m) =>
      m.type === 'files_changed' && m.items.some((i) => i.path === 'closed.md' && i.etag === makeEtag(text))));
    assert.ok(fed, 'files_changed carries the new etag');
    assert.ok(recorded.some((r) => r.p === 'closed.md' && r.c === text), 'journal got the raw text');
    assert.deepStrictEqual(wss.updates.filter((u) => u.p === 'closed.md'), []);
  });

  it('a change to a watched md still sends file_update', async () => {
    const text = '# open v2\n';
    await fs.writeFile(path.join(dir, 'open.md'), text);
    const got = await waitFor(() => wss.updates.some((u) => u.p === 'open.md' && u.msg.raw === text));
    assert.ok(got, 'file_update for the open file');
    const u = wss.updates.find((x) => x.p === 'open.md' && x.msg.raw === text);
    assert.strictEqual(u.msg.etag, makeEtag(text));
    assert.match(u.msg.content, /open v2/);
  });
});
