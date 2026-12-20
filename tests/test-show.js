/**
 * 0.6.18 `mdv show` / `mdv pdf` (agent-friendly display & PDF).
 *
 * Guards:
 * - POST /api/show is Origin/Host-guarded, path-validated, goes to ONE
 *   window (the most recently active main window, or the pop-out with the
 *   key) and is "shown" only on that window's own answer.
 * - the CLI: no --open = screen untouched; headings resolved first
 *   (ambiguous / missing = exit 1 + candidates); --style is remembered;
 *   a new server is rooted at the project folder.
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
import { buildUrl, isInside, pickServer, prepareShowArgv, runShow } from '../src/cli/show.js';
import { commands, defaultCommand, resolveCommand } from '../src/cli/registry.js';
import { readFrontMatter, resolveAutoStyle } from '../src/styles/autoStyle.js';
import { readRememberedStyle } from '../src/styles/rememberStyle.js';
import { matchFrontMatter } from '../src/rendering/frontMatter.js';
import { renderMarkdown } from '../src/rendering/markdown.js';
import { link } from './helpers/links.js';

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

  /** A fake window: says hello, answers show / popout_focus with `reply`. */
  async function connect(hello, reply = { ok: true }) {
    const ws = new WebSocket(`ws://localhost:${ctx.port}/ws`);
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    const messages = [];
    ws.on('message', (m) => {
      const msg = JSON.parse(m.toString());
      messages.push(msg);
      if (msg.type === 'show' || msg.type === 'popout_focus') {
        ws.send(JSON.stringify({ type: 'show_result', requestId: msg.requestId, ...reply }));
      }
    });
    if (hello) ws.send(JSON.stringify({ type: 'hello', ...hello }));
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

  it('NO_WINDOW when no window is open (nothing is "shown" without a window answering)', async () => {
    const res = await post({ path: 'a.md' });
    assert.strictEqual(res.status, 409);
    assert.strictEqual((await res.json()).code, 'NO_WINDOW');
  });

  it('goes to the ONE most recently active main window, never a pop-out, and answers with that window\'s reply', async () => {
    const older = await connect({ role: 'viewer', present: true });
    const newer = await connect({ role: 'viewer', present: true });
    const popout = await connect({ role: 'popout', key: 'k', status: 'ok' });
    older.ws.send(JSON.stringify({ type: 'active' })); // older is now the latest-used window
    await new Promise((r) => setTimeout(r, 30));
    const res = await post({ path: 'dir/b.md', heading: '話の筋' });
    const body = await res.json();
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(body, { ok: true, status: 'shown', view: 'main', path: 'dir/b.md' });
    assert.strictEqual(older.messages.filter((m) => m.type === 'show').length, 1);
    assert.strictEqual(newer.messages.filter((m) => m.type === 'show').length, 0);
    assert.strictEqual(popout.messages.filter((m) => m.type === 'show').length, 0);
    for (const c of [older, newer, popout]) c.ws.close();
  });

  it('never uses an ordinary window (file list and other tabs on it) — NO_WINDOW, so the CLI opens a present one', async () => {
    const ordinary = await connect({ role: 'viewer' });
    const res = await post({ path: 'a.md' });
    assert.strictEqual(res.status, 409);
    assert.strictEqual((await res.json()).code, 'NO_WINDOW');
    assert.strictEqual(ordinary.messages.filter((m) => m.type === 'show').length, 0);
    ordinary.ws.close();
  });

  it('a window that cannot find the heading makes it an error, not "shown"', async () => {
    const viewer = await connect({ role: 'viewer', present: true }, { ok: false, code: 'HEADING_NOT_FOUND', error: 'no' });
    const res = await post({ path: 'a.md', heading: '無い' });
    assert.strictEqual(res.status, 404);
    assert.strictEqual((await res.json()).code, 'HEADING_NOT_FOUND');
    viewer.ws.close();
  });

  it('pop-out: waits for the window with that key to connect and render; a part it cannot find is PART_NOT_FOUND', async () => {
    assert.strictEqual((await post({ path: 'a.md', popout: { key: 'K1' } })).status, 409);
    const pending = post({ path: 'a.md', popout: { key: 'K1' }, waitMs: 3000 });
    await new Promise((r) => setTimeout(r, 100));
    const win = await connect({ role: 'popout', key: 'K1', status: 'ok' });
    const res = await pending;
    assert.strictEqual(res.status, 200);
    assert.strictEqual((await res.json()).view, 'popout');
    assert.strictEqual(win.messages.filter((m) => m.type === 'popout_focus').length, 1);
    win.ws.close();

    const lost = await connect({ role: 'popout', key: 'K2', status: 'missing', reason: 'gone' }, { ok: false, code: 'PART_NOT_FOUND', error: 'gone' });
    const res2 = await post({ path: 'a.md', popout: { key: 'K2' } });
    assert.strictEqual(res2.status, 409);
    assert.strictEqual((await res2.json()).code, 'PART_NOT_FOUND');
    lost.ws.close();
  });
});

describe('GET /api/doc-style (the screen uses the same CSS as mdv pdf)', () => {
  let ctx;
  before(async () => {
    ctx = await startTestServer({
      files: {
        'chosen.md': '---\ncss: ./look.css\n---\n# A\n',
        'look.css': 'h1 { color: rgb(1, 2, 3); }',
        'plain.md': '# B\n',
        'sub/open.md': '# C\n',
        'sub/styles/x.css': 'h1{}',
        'evil.md': '---\ncss: ./secret.txt\n---\n# D\n',
        'secret.txt': 'secret',
      },
    });
  });
  after(async () => { await ctx.stop(); });
  const get = (p) => fetch(`${ctx.baseUrl}/api/doc-style?path=${encodeURIComponent(p)}`);

  it('a front matter css: comes back as CSS text; nothing chosen = built-in (no CSS)', async () => {
    const chosen = await (await get('chosen.md')).json();
    assert.strictEqual(chosen.source, 'front-matter');
    assert.match(chosen.cssText, /rgb\(1, 2, 3\)/);
    const plain = await (await get('plain.md')).json();
    assert.strictEqual(plain.cssText, null);
  });

  it('a styles/ folder is not applied by itself (STYLE_UNDECIDED + candidates); a non-.css file is never read; traversal is denied', async () => {
    const open = await get('sub/open.md');
    assert.strictEqual(open.status, 409);
    const body = await open.json();
    assert.strictEqual(body.code, 'STYLE_UNDECIDED');
    assert.strictEqual(body.candidates.length, 1);
    const evil = await get('evil.md');
    assert.strictEqual(evil.status, 404);
    assert.doesNotMatch(await evil.text(), /secret$/m);
    assert.strictEqual((await get('../x.md')).status, 403);
  });
});

describe('mdv show (CLI)', () => {
  let dir;
  let stylesDir;
  const oldStylesDir = process.env.MDV_STYLES_DIR;
  const doc = '# 長い資料\n\n## 第2回（12/7）話の筋\n\n本文\n\n## 第3回（12/14）話の筋\n\n```\n木\n```\n';
  before(async () => {
    dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-show-cli-')));
    await fs.mkdir(path.join(dir, 'projects', '064_x', 'sub'), { recursive: true });
    await fs.writeFile(path.join(dir, 'projects', '064_x', 'sub', 'x.md'), doc);
    stylesDir = path.join(dir, 'presets');
    await fs.mkdir(stylesDir);
    await fs.writeFile(path.join(stylesDir, 'report.css'), 'h1{}');
    await fs.writeFile(path.join(stylesDir, 'styles.json'), JSON.stringify({ report: { label: '提案書', aliases: ['報告書'], for: 'proposals' } }));
    process.env.MDV_STYLES_DIR = stylesDir;
  });
  after(async () => {
    if (oldStylesDir === undefined) delete process.env.MDV_STYLES_DIR;
    else process.env.MDV_STYLES_DIR = oldStylesDir;
    await fs.rm(dir, { recursive: true, force: true });
  });
  const file = () => path.join(dir, 'projects', '064_x', 'sub', 'x.md');
  const server = () => ({ port: 9001, root: path.join(dir, 'projects', '064_x'), version: '9.9.9', features: ['show-reply'] });

  /** runShow with fakes; `replies` = what successive POST /api/show calls answer. */
  async function run(values, replies = []) {
    const lines = [];
    const posts = [];
    const opened = [];
    let startedRoot = null;
    const code = await runShow({ values: { json: true, ...values }, positionals: [file()] }, {
      write: (l) => lines.push(l),
      home: dir,
      openWaitMs: 1000,
      discoverServers: async () => [server()],
      startServer: async (root) => { startedRoot = root; return { port: 9002, root, version: 't', started: true }; },
      fetchJson: async (url, init) => {
        posts.push(JSON.parse(init.body));
        const r = replies.shift() || { ok: true };
        return { status: r.ok ? 200 : 409, body: r };
      },
      openUrl: async (u, o) => { opened.push({ u, ...o }); },
    });
    return { code, out: JSON.parse(lines[0]), posts, opened, startedRoot };
  }

  it('isInside / pickServer: deepest root wins; a server that cannot answer show requests is never reused', () => {
    assert.strictEqual(isInside('/a/proj', '/a/proj/x.md'), true);
    assert.strictEqual(isInside('/a/proj', '/a/project2/x.md'), false);
    const f = ['show-reply'];
    const v = '0.6.19';
    const servers = [{ port: 1, root: '/a', version: v, features: f }, { port: 2, root: '/a/proj', version: v, features: f }, { port: 3, root: '/a/projX', version: v, features: f }];
    assert.strictEqual(pickServer(servers, '/a/proj/sub/x.md').port, 2);
    assert.strictEqual(pickServer(servers, '/b/x.md'), null);
    assert.strictEqual(pickServer([{ port: 4, root: '/a/proj', version: '0.6.17' }], '/a/proj/x.md'), null);
    // review 2026-12-14 #9: an 0.6.18 server also says show-reply but has no present window
    assert.strictEqual(pickServer([{ port: 5, root: '/a/proj', version: '0.6.18', features: f }], '/a/proj/x.md'), null);
    assert.strictEqual(pickServer([{ port: 6, root: '/a/proj', version: '0.6.20', features: f }], '/a/proj/x.md').port, 6);
    assert.strictEqual(pickServer([{ port: 7, root: '/a/proj', version: '0.10.0', features: f }], '/a/proj/x.md').port, 7);
  });

  it('buildUrl opens the present view and carries the heading', () => {
    assert.strictEqual(buildUrl(8642, 'sub/x.md', '話'), 'http://localhost:8642/?path=sub%2Fx.md&view=present&heading=%E8%A9%B1');
  });

  it('without --open nothing on screen changes: status ready, no request, no browser', async () => {
    const r = await run({});
    assert.strictEqual(r.code, 0);
    assert.strictEqual(r.out.status, 'ready');
    assert.strictEqual(r.posts.length, 0);
    assert.strictEqual(r.opened.length, 0);
  });

  it('--open with a window: one request, "shown" on its answer, no browser opened', async () => {
    const r = await run({ open: true, heading: '第3回' });
    assert.strictEqual(r.code, 0);
    assert.strictEqual(r.out.status, 'shown');
    assert.strictEqual(r.out.window, 'existing');
    assert.deepStrictEqual(r.posts, [{ path: 'sub/x.md', heading: '第3回（12/14）話の筋', slide: 0, waitMs: 0 }]);
    assert.strictEqual(r.opened.length, 0);
  });

  it('--open with no window: opens the URL in the background and waits for that window', async () => {
    const r = await run({ open: true }, [{ ok: false, code: 'NO_WINDOW' }, { ok: true }]);
    assert.strictEqual(r.code, 0);
    assert.strictEqual(r.out.window, 'opened');
    assert.strictEqual(r.opened.length, 1);
    assert.strictEqual(r.posts[1].waitMs, 1000);
  });

  it('a window that never answers is exit 1 with its code (never a false "shown")', async () => {
    const r = await run({ open: true }, [{ ok: false, code: 'NO_WINDOW' }, { ok: false, code: 'NO_WINDOW', error: 'none' }]);
    assert.strictEqual(r.code, 1);
    assert.strictEqual(r.out.code, 'NO_WINDOW');
  });

  it('--popout: the section window is reused when open; otherwise opened once as an app window', async () => {
    const reused = await run({ popout: true, heading: '第3回（12/14）話の筋' });
    assert.strictEqual(reused.out.view, 'popout');
    assert.strictEqual(reused.out.window, 'existing');
    assert.strictEqual(reused.opened.length, 0);
    assert.match(reused.posts[0].popout.key, /^sub\/x\.md\u0000/);
    const fresh = await run({ popout: true, heading: '第3回' }, [{ ok: false, code: 'NO_WINDOW' }, { ok: true }]);
    assert.strictEqual(fresh.opened.length, 1);
    assert.match(fresh.opened[0].u, /^http:\/\/localhost:9001\/static\/popout\.html\?/);
  });

  it('0.6.36 --popout --url-only: no window opened, none asked — only the pop-out\'s URL (status "url", shown:false)', async () => {
    const r = await run({ popout: true, 'url-only': true, heading: '第3回' });
    assert.strictEqual(r.code, 0);
    assert.strictEqual(r.posts.length, 0);
    assert.strictEqual(r.opened.length, 0);
    assert.deepStrictEqual({ status: r.out.status, shown: r.out.shown, view: r.out.view }, { status: 'url', shown: false, view: 'popout' });
    // the same URL --popout opens (the pop-out page, its guards included)
    const opened = await run({ popout: true, heading: '第3回' }, [{ ok: false, code: 'NO_WINDOW' }, { ok: true }]);
    assert.strictEqual(r.out.url, opened.opened[0].u);
    const blk = await run({ popout: true, 'url-only': true, heading: '第3回', block: '' });
    assert.strictEqual(JSON.parse(new URL(blk.out.url).searchParams.get('a')).kind, 'block');
    assert.strictEqual(blk.out.block.index, 1);
    assert.strictEqual(blk.posts.length + blk.opened.length, 0);
  });

  it('0.8.0 --url-only without --popout: the main URL, nothing touched (it was a usage error)', async () => {
    for (const values of [{ 'url-only': true }, { 'url-only': true, open: true }]) {
      const r = await run(values);
      assert.strictEqual(r.code, 0);
      assert.strictEqual(r.out.status, 'url');
      assert.strictEqual(r.posts.length + r.opened.length, 0);
    }
  });

  it('headings: several partial matches = HEADING_AMBIGUOUS with candidates; none = HEADING_NOT_FOUND; nothing is touched', async () => {
    const amb = await run({ open: true, heading: '話の筋' });
    assert.strictEqual(amb.code, 1);
    assert.strictEqual(amb.out.code, 'HEADING_AMBIGUOUS');
    assert.deepStrictEqual(amb.out.candidates, ['第2回（12/7）話の筋', '第3回（12/14）話の筋']);
    assert.strictEqual(amb.posts.length, 0);
    const none = await run({ open: true, heading: '存在しない' });
    assert.strictEqual(none.out.code, 'HEADING_NOT_FOUND');
  });

  it('--style by label is remembered in the project\'s .mdv/state.json — the .md is never written; the next call reports it as remembered', async () => {
    const r = await run({ style: '提案書' });
    assert.strictEqual(r.out.style, 'report');
    assert.strictEqual(r.out.styleReason, 'option');
    assert.strictEqual(await fs.readFile(file(), 'utf-8'), doc); // an agent's next Edit still matches
    const state = JSON.parse(await fs.readFile(path.join(dir, 'projects', '064_x', '.mdv', 'state.json'), 'utf-8'));
    assert.deepStrictEqual(state.styles, { 'sub/x.md': 'report' });
    assert.deepStrictEqual(readRememberedStyle(file(), { home: dir }).value, 'report');
    const again = await run({});
    assert.strictEqual(again.out.styleReason, 'remembered');
    assert.strictEqual(again.out.style, 'report');
    const bad = await run({ style: '存在しない体裁' });
    assert.strictEqual(bad.out.code, 'STYLE_NOT_FOUND');
    // what to choose from: name, the word people use, what it is for
    assert.ok(bad.out.styles.some((s) => s.name === 'report' && s.label === '提案書' && s.for === 'proposals'));
    assert.ok(bad.out.styles.some((s) => s.name === 'default'));
    await fs.rm(path.join(dir, 'projects', '064_x', '.mdv'), { recursive: true, force: true });
  });

  it('the JSON says shown:false without --open and shown:true only on the window\'s answer', async () => {
    assert.strictEqual((await run({})).out.shown, false);
    assert.strictEqual((await run({ open: true }, [{ ok: true }])).out.shown, true);
  });

  it('--popout --block: the n-th code block of the section (bare --block = 1); out of range = BLOCK_NOT_FOUND with candidates', async () => {
    const r = await run({ popout: true, heading: '第3回', block: '' });
    assert.strictEqual(r.code, 0);
    assert.strictEqual(r.out.block.index, 1);
    const anchor = JSON.parse(new URL(r.out.url).searchParams.get('a'));
    assert.deepStrictEqual({ kind: anchor.kind, b: anchor.b, f: anchor.f }, { kind: 'block', b: 0, f: '木' });
    assert.strictEqual(r.posts[0].popout.key.includes('"block"'), true);
    const none = await run({ popout: true, heading: '第3回', block: '2' });
    assert.strictEqual(none.out.code, 'BLOCK_NOT_FOUND');
    assert.deepStrictEqual(prepareShowArgv(['a.md', '--block', '--popout']), ['a.md', '--block=', '--popout']);
    assert.deepStrictEqual(prepareShowArgv(['a.md', '--block', '2']), ['a.md', '--block', '2']);
  });

  it('a new server is rooted at the project folder (~/projects/<x>), not the file folder', async () => {
    const lines = [];
    let startedRoot = null;
    await runShow({ values: { json: true }, positionals: [file()] }, {
      write: (l) => lines.push(l),
      home: dir,
      discoverServers: async () => [],
      startServer: async (root) => { startedRoot = root; return { port: 9002, root, version: 't', started: true }; },
    });
    assert.strictEqual(startedRoot, path.join(dir, 'projects', '064_x'));
    assert.strictEqual(JSON.parse(lines[0]).path, 'sub/x.md');
  });

  it('a missing file is exit 1 with a JSON error, nothing started', async () => {
    const lines = [];
    const code = await runShow({ values: { json: true }, positionals: [path.join(dir, 'nope.md')] }, {
      write: (l) => lines.push(l),
      discoverServers: async () => { throw new Error('should not probe'); },
    });
    assert.strictEqual(code, 1);
    assert.strictEqual(JSON.parse(lines[0]).code, 'NOT_FOUND');
  });
});

describe('front matter = only a top block that reads as YAML (rendering/frontMatter.js)', () => {
  it('a table between two horizontal rules at the top is content and stays on screen', () => {
    const body = '---\n# 料金表\n\n|商品|金額|\n|---|---|\n|A|100円|\n\n---\n\n# 補足\n';
    assert.strictEqual(matchFrontMatter(body), null);
    const html = renderMarkdown(body);
    assert.match(html, /100円/);
    assert.match(html, /料金表/);
  });
  it('settings stay hidden (css:, comments, lists, indented values)', () => {
    assert.ok(matchFrontMatter('---\ncss: report\n# note\ntags:\n  - a\n---\n# A\n'));
    assert.doesNotMatch(renderMarkdown('---\ncss: report\ntitle: 秘密の題\n---\n# A\n'), /秘密の題/);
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
  const opts = () => ({ stopAt: dir, presetDirs: ['/p'], ...fakePreset });

  it('reads flat front matter keys (quotes stripped) and nothing without a front matter block', () => {
    assert.deepStrictEqual(readFrontMatter('---\ncss: "x.css"\ntitle: t\n---\n# h'), { css: 'x.css', title: 't' });
    assert.deepStrictEqual(readFrontMatter('# no front matter\ncss: x'), {});
  });

  it('front matter css: a preset name brings its pair; a missing file is an error, not a silent default', () => {
    assert.deepStrictEqual(resolveAutoStyle(md('one', 'a.md'), '---\ncss: onepager\n---\n', opts()),
      { css: '/p/onepager.css', pdfOptions: '/p/pdf-options-onepager.json', source: 'front-matter', name: 'onepager' });
    const r = resolveAutoStyle(md('one', 'a.md'), '---\ncss: ./missing.css\n---\n', opts());
    assert.strictEqual(r.css, null);
    assert.match(r.error, /not found/);
  });

  it('a project styles/ CSS is never applied implicitly: nothing named -> undecided + candidates (mdv pdf refuses)', () => {
    const r = resolveAutoStyle(md('one', 'deep', 'er', 'x.md'), '# x', opts());
    assert.strictEqual(r.source, 'undecided');
    assert.strictEqual(r.css, null);
    assert.deepStrictEqual(r.candidates, [md('one', 'styles', 'report.css')]);
  });

  it('never looks above the project: a styles/ folder outside it is not used', () => {
    const r = resolveAutoStyle(md('one', 'deep', 'er', 'x.md'), '# x', { ...opts(), stopAt: md('one', 'deep') });
    assert.strictEqual(r.source, 'default');
    assert.strictEqual(r.css, null);
  });

  it('several CSS files: nothing is guessed, candidates are listed', () => {
    const r = resolveAutoStyle(md('two', 'x.md'), '# x', opts());
    assert.strictEqual(r.css, null);
    assert.strictEqual(r.source, 'undecided');
    assert.deepStrictEqual(r.candidates, [md('two', 'styles', 'a.css'), md('two', 'styles', 'b.css')]);
  });

  it('a CSS whose real path is outside the project and the preset folders is never used (symlink, ../..)', async (t) => {
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-outside-'));
    await fs.writeFile(path.join(outside, 'leak.css'), 'h1::before{content:"A社"}');
    if (!await link(t, path.join(outside, 'leak.css'), md('one', 'link.css'))) return;
    const viaLink = resolveAutoStyle(md('one', 'a.md'), '---\ncss: ./link.css\n---\n', opts());
    assert.strictEqual(viaLink.css, null);
    assert.match(viaLink.error, /outside the project/);
    await fs.rm(md('one', 'link.css'));
    await fs.rm(outside, { recursive: true, force: true });
  });

  it('mdv.config.json beats a styles folder', () => {
    const r = resolveAutoStyle(md('cfg', 'x.md'), '# x', opts());
    assert.strictEqual(r.source, 'mdv.config.json');
    assert.strictEqual(r.css, md('cfg', 'mine.css'));
  });

  it('a style chosen with --style (remembered) beats mdv.config.json', async () => {
    await fs.writeFile(md('cfg', 'other.css'), 'h1{color:blue}');
    await fs.mkdir(md('cfg', '.mdv'), { recursive: true });
    await fs.writeFile(md('cfg', '.mdv', 'state.json'), JSON.stringify({ styles: { 'x.md': 'other.css' } }));
    const r = resolveAutoStyle(md('cfg', 'x.md'), '# x', opts());
    assert.strictEqual(r.source, 'remembered');
    assert.strictEqual(r.css, md('cfg', 'other.css'));
    await fs.rm(md('cfg', '.mdv'), { recursive: true, force: true });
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
