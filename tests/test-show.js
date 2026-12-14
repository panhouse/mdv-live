/**
 * 0.6.18 `mdv show` / `mdv pdf` (agent-friendly display & PDF).
 *
 * Guards:
 * - POST /api/show is Origin/Host-guarded, path-validated, and reports how
 *   many MAIN viewer windows got it (pop-outs never count) — the CLI opens
 *   a browser only when that is 0.
 * - the CLI reuses the server whose root contains the file (deepest wins)
 *   and never starts a second one for it.
 * - the automatic CSS choice (front matter > mdv.config.json > a styles/
 *   folder with exactly one CSS > default) never guesses between several.
 * - `mdv show` / `mdv pdf` with no args still view a folder of that name.
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

import { startTestServer } from './helpers/server.js';
import { buildUrl, isInside, pickServer, runShow } from '../src/cli/show.js';
import { commands, defaultCommand, resolveCommand } from '../src/cli/registry.js';
import { readFrontMatter, resolveAutoStyle } from '../src/styles/autoStyle.js';

describe('POST /api/show', () => {
  let ctx;
  before(async () => {
    ctx = await startTestServer({ files: { 'a.md': '# A\n\n## 話の筋\n', 'dir/b.md': '# B\n' } });
  });
  after(async () => { await ctx.stop(); });

  const post = (body, headers = { 'Sec-Fetch-Site': 'same-origin' }) => fetch(`${ctx.baseUrl}/api/show`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

  async function connect(hello) {
    const ws = new WebSocket(`ws://localhost:${ctx.port}/ws`);
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    const messages = [];
    ws.on('message', (m) => messages.push(JSON.parse(m.toString())));
    if (hello) ws.send(JSON.stringify({ type: 'hello', role: 'viewer' }));
    await new Promise((r) => setTimeout(r, 50));
    return { ws, messages };
  }

  it('rejects a cross-site request (it makes open windows navigate)', async () => {
    const res = await post({ path: 'a.md' }, { Origin: 'http://evil.example' });
    assert.strictEqual(res.status, 403);
  });

  it('rejects traversal and missing files', async () => {
    assert.strictEqual((await post({ path: '../etc/passwd' })).status, 403);
    assert.strictEqual((await post({ path: 'nope.md' })).status, 404);
    assert.strictEqual((await post({})).status, 400);
  });

  it('delivers only to main viewer windows; a pop-out (no hello) neither receives nor counts', async () => {
    assert.strictEqual((await (await post({ path: 'a.md' })).json()).delivered, 0);
    const popout = await connect(false);
    const viewer = await connect(true);
    const res = await post({ path: 'dir/b.md', heading: '話の筋' });
    const body = await res.json();
    assert.strictEqual(res.status, 200);
    assert.strictEqual(body.delivered, 1);
    await new Promise((r) => setTimeout(r, 50));
    assert.deepStrictEqual(viewer.messages.filter((m) => m.type === 'show'), [{ type: 'show', path: 'dir/b.md', heading: '話の筋' }]);
    assert.strictEqual(popout.messages.filter((m) => m.type === 'show').length, 0);
    popout.ws.close();
    viewer.ws.close();
  });
});

describe('mdv show (CLI)', () => {
  let dir;
  before(async () => {
    dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-show-cli-')));
    await fs.mkdir(path.join(dir, 'proj', 'sub'), { recursive: true });
    await fs.writeFile(path.join(dir, 'proj', 'sub', 'x.md'), '# X\n');
  });
  after(async () => { await fs.rm(dir, { recursive: true, force: true }); });

  it('isInside / pickServer: the deepest root containing the file wins; siblings with a shared prefix do not match', () => {
    assert.strictEqual(isInside('/a/proj', '/a/proj/x.md'), true);
    assert.strictEqual(isInside('/a/proj', '/a/project2/x.md'), false);
    const servers = [{ port: 1, root: '/a' }, { port: 2, root: '/a/proj' }, { port: 3, root: '/a/projX' }];
    assert.strictEqual(pickServer(servers, '/a/proj/sub/x.md').port, 2);
    assert.strictEqual(pickServer(servers, '/b/x.md'), null);
  });

  it('buildUrl carries path and heading', () => {
    assert.strictEqual(buildUrl(8642, 'sub/x.md', '話'), 'http://localhost:8642/?path=sub%2Fx.md&heading=%E8%A9%B1');
  });

  it('reuses a running server, sends /api/show, and does not open a browser when a window got it', async () => {
    const lines = [];
    let started = false;
    let opened = null;
    let posted = null;
    const code = await runShow({ values: { json: true, heading: 'X' }, positionals: [path.join(dir, 'proj', 'sub', 'x.md')] }, {
      write: (l) => lines.push(l),
      discoverServers: async () => [{ port: 9001, root: path.join(dir, 'proj'), version: 't' }],
      startServer: async () => { started = true; },
      fetchJson: async (url, init) => { posted = { url, body: JSON.parse(init.body) }; return { status: 200, body: { ok: true, delivered: 1 } }; },
      openUrl: async (u) => { opened = u; },
    });
    assert.strictEqual(code, 0);
    assert.strictEqual(started, false);
    assert.strictEqual(opened, null);
    assert.deepStrictEqual(posted, { url: 'http://127.0.0.1:9001/api/show', body: { path: 'sub/x.md', heading: 'X' } });
    const result = JSON.parse(lines[0]);
    assert.strictEqual(result.window, 'existing');
    assert.strictEqual(result.server.started, false);
    assert.strictEqual(result.url, 'http://localhost:9001/?path=sub%2Fx.md&heading=X');
  });

  it('starts a server rooted at the file folder when none contains it, and opens the URL when no window got it', async () => {
    const lines = [];
    let startedRoot = null;
    let opened = null;
    const code = await runShow({ values: {}, positionals: [path.join(dir, 'proj', 'sub', 'x.md')] }, {
      write: (l) => lines.push(l),
      discoverServers: async () => [{ port: 9001, root: path.join(dir, 'other'), version: 't' }],
      startServer: async (root) => { startedRoot = root; return { port: 9002, root, version: 't', started: true, pid: 1 }; },
      fetchJson: async () => ({ status: 404, body: null }), // an old server without /api/show
      openUrl: async (u) => { opened = u; },
    });
    assert.strictEqual(code, 0);
    assert.strictEqual(startedRoot, path.join(dir, 'proj', 'sub'));
    assert.strictEqual(opened, 'http://localhost:9002/?path=x.md');
    assert.match(lines[0], /^SHOWN http:\/\/localhost:9002\/\?path=x\.md window=opened server=9002 \(started\)/);
  });

  it('a missing file is exit 1 with a JSON error, nothing started', async () => {
    const lines = [];
    const code = await runShow({ values: { json: true }, positionals: [path.join(dir, 'nope.md')] }, {
      write: (l) => lines.push(l),
      discoverServers: async () => { throw new Error('should not probe'); },
    });
    assert.strictEqual(code, 1);
    assert.strictEqual(JSON.parse(lines[0]).ok, false);
  });
});

describe('automatic CSS choice (mdv pdf / mdv show --json)', () => {
  let dir;
  before(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-autostyle-'));
    // one/: a styles folder with exactly one CSS + its pdf-options
    await fs.mkdir(path.join(dir, 'one', 'styles'), { recursive: true });
    await fs.mkdir(path.join(dir, 'one', 'deep', 'er'), { recursive: true });
    await fs.writeFile(path.join(dir, 'one', 'styles', 'report.css'), 'body{}');
    await fs.writeFile(path.join(dir, 'one', 'styles', 'pdf-options.json'), '{}');
    // two/: a styles folder with two CSS files
    await fs.mkdir(path.join(dir, 'two', 'styles'), { recursive: true });
    await fs.writeFile(path.join(dir, 'two', 'styles', 'a.css'), 'body{}');
    await fs.writeFile(path.join(dir, 'two', 'styles', 'b.css'), 'body{}');
    // cfg/: mdv.config.json beats a styles folder
    await fs.mkdir(path.join(dir, 'cfg', 'styles'), { recursive: true });
    await fs.writeFile(path.join(dir, 'cfg', 'styles', 'only.css'), 'body{}');
    await fs.writeFile(path.join(dir, 'cfg', 'mine.css'), 'body{}');
    await fs.writeFile(path.join(dir, 'cfg', 'mdv.config.json'), '{"css":"mine.css"}');
  });
  after(async () => { await fs.rm(dir, { recursive: true, force: true }); });

  const md = (...p) => path.join(dir, ...p);
  // stopAt = the project (server root) — the search never leaves it.
  // (a getter: `dir` is only set once before() has run)
  const fakePreset = { findPreset: (n) => (n === 'onepager' ? { css: '/p/onepager.css', pdfOptions: '/p/pdf-options-onepager.json' } : null) };
  const opts = () => ({ stopAt: dir, ...fakePreset });

  it('reads flat front matter keys (quotes stripped) and nothing without a front matter block', () => {
    assert.deepStrictEqual(readFrontMatter('---\ncss: "x.css"\ntitle: t\n---\n# h'), { css: 'x.css', title: 't' });
    assert.deepStrictEqual(readFrontMatter('# no front matter\ncss: x'), {});
  });

  it('front matter css: a preset name brings its pair; a missing file is an error, not a silent default', () => {
    assert.deepStrictEqual(resolveAutoStyle(md('one', 'a.md'), '---\ncss: onepager\n---\n', opts()),
      { css: '/p/onepager.css', pdfOptions: '/p/pdf-options-onepager.json', source: 'front-matter' });
    const r = resolveAutoStyle(md('one', 'a.md'), '---\ncss: ./missing.css\n---\n', opts());
    assert.strictEqual(r.css, null);
    assert.match(r.error, /not found/);
  });

  it('the nearest styles/ folder with exactly one CSS is used, from any depth below it', () => {
    const r = resolveAutoStyle(md('one', 'deep', 'er', 'x.md'), '# x', opts());
    assert.strictEqual(r.source, 'styles-folder');
    assert.strictEqual(r.css, md('one', 'styles', 'report.css'));
    assert.strictEqual(r.pdfOptions, md('one', 'styles', 'pdf-options.json'));
  });

  it('never looks above the project: a styles/ folder outside it is not used', () => {
    const r = resolveAutoStyle(md('one', 'deep', 'er', 'x.md'), '# x', { ...opts(), stopAt: md('one', 'deep') });
    assert.strictEqual(r.source, 'default');
    assert.strictEqual(r.css, null);
  });

  it('several CSS files: nothing is guessed, candidates are listed', () => {
    const r = resolveAutoStyle(md('two', 'x.md'), '# x', opts());
    assert.strictEqual(r.css, null);
    assert.strictEqual(r.source, 'default');
    assert.deepStrictEqual(r.candidates, [md('two', 'styles', 'a.css'), md('two', 'styles', 'b.css')]);
  });

  it('mdv.config.json beats a styles folder', () => {
    const r = resolveAutoStyle(md('cfg', 'x.md'), '# x', opts());
    assert.strictEqual(r.source, 'mdv.config.json');
    assert.strictEqual(r.css, md('cfg', 'mine.css'));
  });
});

describe('subcommand names do not steal a folder of the same name', () => {
  it('`mdv show` / `mdv pdf` alone view an existing path of that name; with a file they are the subcommand', () => {
    const exists = (p) => p === 'show' || p === 'pdf';
    assert.strictEqual(resolveCommand(['show'], { exists }).command, defaultCommand);
    assert.strictEqual(resolveCommand(['pdf'], { exists }).command, defaultCommand);
    assert.strictEqual(resolveCommand(['show', 'a.md'], { exists }).command, commands.show);
    assert.strictEqual(resolveCommand(['pdf', 'a.md'], { exists }).command, commands.pdf);
    assert.strictEqual(resolveCommand(['show'], { exists: () => false }).command, commands.show);
  });
});
