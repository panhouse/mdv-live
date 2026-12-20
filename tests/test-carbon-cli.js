/**
 * 0.6.40: Carbon's CLI / server review before 0.7.0 (each hole replayed as found).
 *
 * Guards:
 * 1. a second `mdv <folder> --no-browser -p <port>` while a server holds
 *    127.0.0.1:<port> moves to the next port (the free-port probe listened
 *    on [::] — free on macOS — and the server then died on EADDRINUSE)
 * 2. a PDF options file paired with a project CSS that links into another
 *    project, and `mdv pdf --pdf-options <another project's file>`, are refused
 * 3. a .md reached through a link inside project A into project B: `mdv
 *    style` / `mdv show` / `mdv pdf` refuse it (OUTSIDE_PROJECT) — no server
 *    for B, B's PDF is not overwritten
 * 4. a sub folder under a link into another project: `mdv style` / `mdv pdf
 *    --style` write nothing there (OUTSIDE_PROJECT)
 * 5. ~/projects itself a link: `mdv style <folder>` works, and the style
 *    `mdv style <md>` chose is the one `mdv show` uses
 * 6. HTML headings (<h1> in a cover block): the CLI's heading path is the one
 *    the pop-out page builds from the DOM (tests/e2e/33-html-heading-popout.spec.js
 *    opens the URL)
 */

import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createMdvServer } from '../src/server.js';
import { portStatus } from '../src/cli/registry.js';
import { runShow } from '../src/cli/show.js';
import { runStyle } from '../src/cli/style.js';
import { pdfStyleFor } from '../src/cli/convert.js';
import { extractBlocks, extractHeadings } from '../src/rendering/headings.js';
import { link } from './helpers/links.js';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(REPO, 'bin', 'mdv.js');

async function freePort() {
  const srv = net.createServer();
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  await new Promise((r) => srv.close(r));
  return port;
}

describe('0.6.40 Carbon CLI review', () => {
  let dir;
  let home;
  let presets;
  const oldStylesDir = process.env.MDV_STYLES_DIR;
  const exists = (p) => fs.access(p).then(() => true, () => false);

  before(async () => {
    dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-carbon-')));
    presets = path.join(dir, 'presets');
    process.env.MDV_STYLES_DIR = presets;
  });
  after(async () => {
    if (oldStylesDir === undefined) delete process.env.MDV_STYLES_DIR;
    else process.env.MDV_STYLES_DIR = oldStylesDir;
    await fs.rm(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    await fs.rm(path.join(dir, 'w'), { recursive: true, force: true });
    home = path.join(dir, 'w', 'home');
    await fs.mkdir(path.join(home, 'projects'), { recursive: true });
    await fs.rm(presets, { recursive: true, force: true });
    await fs.mkdir(presets);
  });

  async function style(positionals, values = {}) {
    const lines = [];
    const code = await runStyle({ values: { json: true, ...values }, positionals }, { write: (l) => lines.push(l), home });
    return { code, out: JSON.parse(lines[0]) };
  }
  async function show(file, values = {}) {
    const lines = [];
    const started = [];
    const code = await runShow({ values: { json: true, ...values }, positionals: [file] }, {
      write: (l) => lines.push(l),
      home,
      discoverServers: async () => [],
      startServer: async (root) => { started.push(root); return { port: 9002, root, version: 't', started: true, serverId: 'id' }; },
      fetchJson: async () => { throw new Error('no window may be asked'); },
      openUrl: async () => { throw new Error('no window may be opened'); },
    });
    return { code, out: JSON.parse(lines[0]), started };
  }
  function cli(args) {
    const r = spawnSync(process.execPath, [BIN, ...args], {
      env: { ...process.env, HOME: home, USERPROFILE: home, MDV_STYLES_DIR: presets }, // USERPROFILE: the home on Windows
      encoding: 'utf-8',
      timeout: 60000,
    });
    const line = (r.stdout || '').trim().split('\n').pop();
    return { status: r.status, out: line ? JSON.parse(line) : null };
  }

  it('1. the free-port probe sees a server on 127.0.0.1 (mdv binds there), and a 2nd viewer moves on', async () => {
    const port = await freePort();
    const taken = net.createServer();
    await new Promise((r) => taken.listen(port, '127.0.0.1', r));
    try {
      assert.strictEqual(await portStatus(port), 'EADDRINUSE');
    } finally {
      await new Promise((r) => taken.close(r));
    }

    const a = path.join(dir, 'w', 'A');
    const b = path.join(dir, 'w', 'B');
    await fs.mkdir(a, { recursive: true });
    await fs.mkdir(b, { recursive: true });
    const first = createMdvServer({ rootDir: a, port, depth: 1 });
    await first.start();
    const child = spawn(process.execPath, [BIN, b, '--no-browser', '-p', String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let exited = null;
    child.on('exit', (code) => { exited = code; });
    try {
      let root = null;
      for (let i = 0; i < 50 && exited === null && !root; i++) {
        await new Promise((r) => setTimeout(r, 200));
        for (let p = port + 1; p <= port + 5 && !root; p++) {
          try {
            const info = await (await fetch(`http://127.0.0.1:${p}/api/info`)).json();
            if (await fs.realpath(info.rootPath) === b) root = info.rootPath;
          } catch { /* not up */ }
        }
      }
      assert.strictEqual(exited, null, 'the second viewer must not crash');
      assert.ok(root, 'the second viewer came up on a later port');
    } finally {
      child.kill();
      await first.stop();
    }
  });

  it('2. a paired pdf-options link into another project, and mdv pdf --pdf-options from another project, are refused', async (t) => {
    const A = path.join(home, 'projects', 'A');
    const B = path.join(home, 'projects', 'B');
    await fs.mkdir(path.join(A, 'styles'), { recursive: true });
    await fs.mkdir(B, { recursive: true });
    await fs.writeFile(path.join(A, 'styles', 'report.css'), 'body{}\n');
    await fs.writeFile(path.join(A, 'doc.md'), '# A\n');
    await fs.writeFile(path.join(B, 'pdf-options.json'), '{"headerTemplate":"B"}');
    if (!await link(t, path.join(B, 'pdf-options.json'), path.join(A, 'styles', 'pdf-options-report.json'))) return;

    const r = await style([path.join(A, 'doc.md'), path.join(A, 'styles', 'report.css')]);
    assert.strictEqual(r.code, 1);
    assert.strictEqual(r.out.ok, false);
    assert.match(r.out.error, /pdf-options outside the project/);
    assert.strictEqual(await exists(path.join(A, '.mdv', 'state.json')), false, 'nothing remembered');

    await fs.unlink(path.join(A, 'styles', 'pdf-options-report.json'));
    const out = path.join(dir, 'w', 'out.pdf');
    const p = cli(['pdf', path.join(A, 'doc.md'), '--style', 'default', '--pdf-options', path.join(B, 'pdf-options.json'), '-o', out, '--json']);
    assert.notStrictEqual(p.status, 0);
    assert.strictEqual(p.out.code, 'OUTSIDE_PROJECT');
    assert.strictEqual(await exists(out), false);
  });

  it('3. a .md reached through a link from project A into project B: style / show / pdf refuse it', async (t) => {
    const A = path.join(home, 'projects', 'A');
    const B = path.join(home, 'projects', 'B');
    await fs.mkdir(A, { recursive: true });
    await fs.mkdir(path.join(B, 'styles'), { recursive: true });
    await fs.writeFile(path.join(B, 'styles', 'b.css'), 'h1{color:red}\n');
    await fs.writeFile(path.join(B, 'mdv.config.json'), '{"css":"styles/b.css"}');
    await fs.writeFile(path.join(B, 'doc.md'), '# 原稿\n');
    await fs.writeFile(path.join(B, 'doc.pdf'), 'EXISTING_B_PDF');
    if (!await link(t, B, path.join(A, 'link_B'))) return;
    const doc = path.join(A, 'link_B', 'doc.md');

    const s = await style([doc, 'default']);
    assert.strictEqual(s.out.code, 'OUTSIDE_PROJECT');
    assert.strictEqual(await exists(path.join(A, '.mdv')), false);

    const sh = await show(doc);
    assert.strictEqual(sh.code, 1);
    assert.strictEqual(sh.out.code, 'OUTSIDE_PROJECT');
    assert.deepStrictEqual(sh.started, [], 'no server is started for project B');

    const p = cli(['pdf', doc, '--json']);
    assert.notStrictEqual(p.status, 0);
    assert.strictEqual(p.out.code, 'OUTSIDE_PROJECT');
    assert.strictEqual(await fs.readFile(path.join(B, 'doc.pdf'), 'utf-8'), 'EXISTING_B_PDF');
  });

  it('4. a sub folder under a link into another project: mdv style / mdv pdf --style write nothing there', async (t) => {
    const B = path.join(home, 'projects', 'B');
    await fs.mkdir(path.join(B, 'sub'), { recursive: true });
    await fs.writeFile(path.join(B, 'sub', 'doc.md'), '# B社原稿\n');
    const viaLink = path.join(dir, 'w', 'B_link');
    if (!await link(t, B, viaLink)) return;
    const doc = path.join(viaLink, 'sub', 'doc.md');

    const s = await style([doc, 'default']);
    assert.strictEqual(s.out.code, 'OUTSIDE_PROJECT');
    const p = await pdfStyleFor(doc, 'default', { home });
    assert.strictEqual(p.ok, false);
    assert.strictEqual(p.code, 'OUTSIDE_PROJECT');
    assert.strictEqual(await exists(path.join(B, 'sub', '.mdv')), false);
    assert.strictEqual(await exists(path.join(B, '.mdv')), false);
  });

  it('5. ~/projects is a link: mdv style <folder> works, and show uses the style mdv style chose', async (t) => {
    const real = path.join(dir, 'w', 'real_projects');
    await fs.rm(path.join(home, 'projects'), { recursive: true });
    await fs.mkdir(path.join(real, 'A', 'sub'), { recursive: true });
    await fs.mkdir(path.join(real, 'A', 'styles'), { recursive: true });
    if (!await link(t, real, path.join(home, 'projects'))) return;
    const A = path.join(home, 'projects', 'A');
    await fs.writeFile(path.join(A, 'styles', 'a.css'), 'h1{color:blue}\n');
    await fs.writeFile(path.join(A, 'sub', 'doc.md'), '# 提案\n');

    const f = await style([A, 'default']);
    assert.strictEqual(f.code, 0, JSON.stringify(f.out));
    assert.strictEqual(f.out.ok, true);

    const m = await style([path.join(A, 'sub', 'doc.md'), path.join(A, 'styles', 'a.css')]);
    assert.strictEqual(m.out.style, 'a');
    const sh = await show(path.join(A, 'sub', 'doc.md'));
    assert.strictEqual(sh.code, 0, JSON.stringify(sh.out));
    assert.deepStrictEqual(sh.started, [path.join(real, 'A')], 'the server is rooted at the project, not its sub folder');
    assert.strictEqual(sh.out.style, 'a');
    assert.strictEqual(sh.out.styleReason, 'remembered');
  });

  it('6. HTML headings are in the CLI heading path (the pop-out page counts every <h1>..<h6>)', () => {
    const md = '<div class="cover"><h1>提案書</h1></div>\n\n## 背景\n\n本文です。\n\n```\ncode\n```\n';
    const hs = extractHeadings(md);
    // the HTML <h1> is not a --heading candidate, but it is in the path
    assert.deepStrictEqual(hs.map((h) => h.path), [[[1, '提案書'], [2, '背景']]]);
    assert.deepStrictEqual(extractBlocks(md).map((b) => b.path), [[[1, '提案書'], [2, '背景']]]);
    // text = the DOM's textContent: tags dropped, entities decoded; a commented-out heading is not one
    assert.deepStrictEqual(extractHeadings('<h2 class="x">A &amp; <b>B</b></h2>\n\n<!-- <h3>消した</h3> -->\n\n### C\n').map((h) => h.path),
      [[[2, 'A & B'], [3, 'C']]]);
  });
});
