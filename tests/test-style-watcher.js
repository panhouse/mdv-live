/**
 * 0.6.29: an open window follows a style change at once
 * (src/styleWatcher.js). Guards:
 * - `mdv style <md> 提案書` (.mdv/state.json, a dotfile the main watcher
 *   ignores) reaches the windows of THAT file as {type:'doc_style'} — not
 *   the windows of another file;
 * - editing the preset CSS (MDV_STYLES_DIR, outside the served folder)
 *   reaches the windows of files that use it, not the others;
 * - mdv.config.json and a project CSS it names do the same;
 * - `--unset` is a change too; a preset made after the fact is seen.
 * Breaks red if the watcher is not wired (no message), if it broadcasts to
 * every client, or if it watches only the served folder.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

import { startTestServer } from './helpers/server.js';
import { runStyle } from '../src/cli/style.js';

const QUIET_MS = 700; // > STYLE_WATCH_DEBOUNCE_MS + one check, for "nothing arrived"
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe('style watcher: open windows follow a style change', () => {
  let srv;
  let presets;
  const oldStylesDir = process.env.MDV_STYLES_DIR;
  const clients = [];

  before(async () => {
    presets = await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-style-watch-presets-'));
    await fs.writeFile(path.join(presets, 'report.css'), 'h1{color:red}\n');
    await fs.writeFile(path.join(presets, 'styles.json'), JSON.stringify({ report: { label: '提案書' } }));
    process.env.MDV_STYLES_DIR = presets;
    srv = await startTestServer({
      files: {
        '.git/': null, // the served folder is the project (.mdv/state.json lives here)
        'a.md': '# A\n',
        'b.md': '# B\n',
        'styles/mine.css': 'h1{color:blue}\n',
      },
    });
  });

  after(async () => {
    clients.forEach((c) => c.ws.close());
    await srv.stop();
    await fs.rm(presets, { recursive: true, force: true });
    if (oldStylesDir === undefined) delete process.env.MDV_STYLES_DIR;
    else process.env.MDV_STYLES_DIR = oldStylesDir;
  });

  /** A window watching `file`; `got` collects the doc_style messages it receives. */
  async function open(file) {
    const ws = new WebSocket(`ws://localhost:${srv.port}`);
    await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });
    const client = { ws, got: [] };
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (msg.type === 'doc_style') client.got.push(msg);
    });
    ws.send(JSON.stringify({ type: 'watch', path: file }));
    clients.push(client);
    return client;
  }

  async function waitFor(client, count, timeoutMs = 4000) {
    const deadline = Date.now() + timeoutMs;
    while (client.got.length < count) {
      if (Date.now() > deadline) assert.fail(`expected ${count} doc_style message(s), got ${client.got.length}`);
      await sleep(50);
    }
  }

  async function style(file, values, positionals) {
    const code = await runStyle({ values: { json: true, ...values }, positionals: [path.join(srv.rootDir, file), ...positionals] }, { write: () => {} });
    assert.strictEqual(code, 0);
  }

  it('reaches only the windows of the file whose style changed', async () => {
    const a = await open('a.md');
    const b = await open('b.md');
    await sleep(QUIET_MS); // both baselines learned

    // 1. mdv style a.md 提案書 — .mdv does not exist yet
    await style('a.md', {}, ['提案書']);
    await waitFor(a, 1);
    assert.deepStrictEqual(a.got[0], { type: 'doc_style', path: 'a.md' });
    await sleep(QUIET_MS);
    assert.strictEqual(b.got.length, 0, 'b.md did not change: no message');

    // 2. the preset CSS is edited (outside the served folder)
    await fs.writeFile(path.join(presets, 'report.css'), 'h1{color:green}\n');
    await waitFor(a, 2);
    await sleep(QUIET_MS);
    assert.strictEqual(b.got.length, 0, 'b.md does not use the preset');

    // 3. mdv.config.json names a project CSS — b.md (no own style) changes, a.md (remembered) not
    await fs.writeFile(path.join(srv.rootDir, 'mdv.config.json'), JSON.stringify({ css: 'styles/mine.css' }));
    await waitFor(b, 1);
    await sleep(QUIET_MS);
    assert.strictEqual(a.got.length, 2, 'a.md keeps its remembered style');

    // 4. that project CSS is edited
    await fs.writeFile(path.join(srv.rootDir, 'styles/mine.css'), 'h1{color:navy}\n');
    await waitFor(b, 2);

    // 5. mdv style a.md --unset → a.md falls back to mdv.config.json
    await style('a.md', { unset: true }, []);
    await waitFor(a, 3);
    await sleep(QUIET_MS);
    assert.strictEqual(b.got.length, 2);

    // 6. a style that does not exist yet, then made (`mdv styles new`): the
    //    preset folder itself is watched, not only the CSS in use
    await fs.writeFile(path.join(srv.rootDir, 'mdv.config.json'), JSON.stringify({ css: 'later' }));
    await waitFor(b, 3); // now STYLE_NOT_FOUND
    await sleep(QUIET_MS);
    await fs.writeFile(path.join(presets, 'later.css'), 'h1{color:olive}\n');
    await waitFor(b, 4);
  });
});
