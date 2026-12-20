/**
 * 0.6.34 safety fixes (review of 0.6.29, still red on 0.6.32). Each test
 * is a reproduction from the review; it fails on 0.6.32.
 *
 *  ①  `mdv style <link to another project>/doc.md <style>` wrote the other
 *     project's .mdv/state.json
 *  ②  pdfOptions in mdv.config.json / pdf-options: in the front matter had
 *     no project-boundary check (another customer's header/footer)
 *  ③  `mdv style <md> --unset|<style>` failed AND changed .mdv/state.json
 *  ⑤  undecided: `mdv style` answered `candidates` (agent.md: styleCandidates);
 *     a candidate as listed could not be chosen with `mdv style`
 *  ⑥  an unreadable styles/ folder threw out of resolveAutoStyle (server route, watcher)
 *  port  a listen the sandbox refused (EPERM/EACCES) said "no free port"
 */

import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { resolveAutoStyle } from '../src/styles/autoStyle.js';
import { runStyle } from '../src/cli/style.js';
import { runShow } from '../src/cli/show.js';
import * as registry from '../src/cli/registry.js';
import { createMdvServer } from '../src/server.js';
import { link } from './helpers/links.js';

describe('0.6.34 safety fixes', () => {
  let home;
  let presets;
  let projects;
  const oldStylesDir = process.env.MDV_STYLES_DIR;
  const exists = (p) => fs.access(p).then(() => true, () => false);
  const readJson = async (p) => JSON.parse(await fs.readFile(p, 'utf-8'));

  async function style(positionals, values = {}) {
    const lines = [];
    const code = await runStyle({ values: { json: true, ...values }, positionals }, { write: (l) => lines.push(l), home });
    assert.strictEqual(lines.length, 1, 'exactly one JSON line');
    return { code, out: JSON.parse(lines[0]) };
  }

  before(async () => {
    home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-safety2-')));
    presets = path.join(home, 'presets');
    projects = path.join(home, 'projects');
    process.env.MDV_STYLES_DIR = presets;
  });
  after(async () => {
    if (oldStylesDir === undefined) delete process.env.MDV_STYLES_DIR;
    else process.env.MDV_STYLES_DIR = oldStylesDir;
    await fs.chmod(path.join(projects, 'A', 'styles'), 0o755).catch(() => {});
    await fs.rm(home, { recursive: true, force: true });
  });
  beforeEach(async () => {
    await fs.chmod(path.join(projects, 'A', 'styles'), 0o755).catch(() => {});
    await fs.rm(projects, { recursive: true, force: true });
    await fs.rm(presets, { recursive: true, force: true });
    await fs.mkdir(presets, { recursive: true });
    await fs.writeFile(path.join(presets, 'red.css'), 'h1{color:red}\n');
    await fs.writeFile(path.join(presets, 'blue.css'), 'h1{color:blue}\n');
    await fs.mkdir(path.join(projects, 'A'), { recursive: true });
    await fs.mkdir(path.join(projects, 'B'), { recursive: true });
    await fs.writeFile(path.join(projects, 'A', 'doc.md'), '# A社向け\n');
    await fs.writeFile(path.join(projects, 'B', 'doc.md'), '# B社の非公開資料\n');
  });

  it('①: a project reached through a link is refused; the linked project\'s state.json is not written', async (t) => {
    if (!await link(t, path.join(projects, 'B'), path.join(projects, 'A_link'))) return;
    const viaLink = path.join(projects, 'A_link', 'doc.md');
    const r = await style([viaLink, 'red']);
    assert.strictEqual(r.code, 1);
    assert.strictEqual(r.out.code, 'OUTSIDE_PROJECT');
    assert.strictEqual(await exists(path.join(projects, 'B', '.mdv', 'state.json')), false);

    // --unset through the link does not touch it either
    assert.strictEqual((await style([path.join(projects, 'B', 'doc.md'), 'blue'])).out.ok, true);
    const u = await style([viaLink], { unset: true });
    assert.strictEqual(u.out.code, 'OUTSIDE_PROJECT');
    assert.deepStrictEqual(await readJson(path.join(projects, 'B', '.mdv', 'state.json')), { styles: { 'doc.md': 'blue' } });
  });

  it('②: pdfOptions / pdf-options: outside the project is refused (never returned)', async () => {
    await fs.writeFile(path.join(projects, 'A', 'pdf-options.json'), '{"displayHeaderFooter":true}\n');
    const md = path.join(projects, 'B', 'doc.md');
    const content = '# B\n';
    await fs.writeFile(path.join(projects, 'B', 'mdv.config.json'), '{"css":"default","pdfOptions":"../A/pdf-options.json"}\n');
    const a = resolveAutoStyle(md, content, { home });
    assert.ok(a.error, 'config pdfOptions outside the project is an error');
    assert.strictEqual(a.pdfOptions, null);
    assert.strictEqual((await style([md])).out.ok, false);

    // pdfOptions without css
    await fs.writeFile(path.join(projects, 'B', 'mdv.config.json'), '{"pdfOptions":"../A/pdf-options.json"}\n');
    const b = resolveAutoStyle(md, content, { home });
    assert.ok(b.error);
    assert.strictEqual(b.pdfOptions, null);

    // front matter
    await fs.rm(path.join(projects, 'B', 'mdv.config.json'));
    const fm = '---\ncss: default\npdf-options: ../A/pdf-options.json\n---\n# B\n';
    const c = resolveAutoStyle(md, fm, { home });
    assert.ok(c.error);
    assert.strictEqual(c.pdfOptions, null);

    // inside the project still works
    await fs.writeFile(path.join(projects, 'B', 'pdf.json'), '{}\n');
    const d = resolveAutoStyle(md, '---\ncss: default\npdf-options: pdf.json\n---\n# B\n', { home });
    assert.strictEqual(d.error, undefined);
    assert.strictEqual(d.pdfOptions, path.join(projects, 'B', 'pdf.json'));
  });

  it('③: `mdv style <md> --unset` that fails keeps .mdv/state.json as it was', async () => {
    const md = path.join(projects, 'A', 'doc.md');
    const state = path.join(projects, 'A', '.mdv', 'state.json');
    assert.strictEqual((await style([md, 'red'])).out.ok, true);
    await fs.writeFile(path.join(projects, 'A', 'mdv.config.json'), '{');
    const r = await style([md], { unset: true });
    assert.strictEqual(r.code, 1);
    assert.strictEqual(r.out.code, 'CONFIG_INVALID');
    assert.deepStrictEqual(await readJson(state), { styles: { 'doc.md': 'red' } });
  });

  it('③: `mdv style <md> <style>` that fails keeps .mdv/state.json as it was', async () => {
    const md = path.join(projects, 'A', 'doc.md');
    const state = path.join(projects, 'A', '.mdv', 'state.json');
    assert.strictEqual((await style([md, 'red'])).out.ok, true);
    await fs.writeFile(md, '---\ncss: missing\n---\n# A\n');
    const r = await style([md, 'blue']);
    assert.strictEqual(r.code, 1);
    assert.strictEqual(r.out.ok, false);
    assert.deepStrictEqual(await readJson(state), { styles: { 'doc.md': 'red' } });
  });

  it('⑤: undecided answers styleCandidates (as agent.md says) and a candidate as listed can be chosen', async () => {
    await fs.mkdir(path.join(projects, 'A', 'styles'));
    await fs.writeFile(path.join(projects, 'A', 'styles', 'proposal.css'), 'h1{color:green}\n');
    const md = path.join(projects, 'A', 'doc.md');
    const r = await style([md]);
    assert.strictEqual(r.out.styleReason, 'undecided');
    assert.deepStrictEqual(r.out.styleCandidates, [path.join(projects, 'A', 'styles', 'proposal.css')]);
    const set = await style([md, r.out.styleCandidates[0]]);
    assert.strictEqual(set.code, 0);
    assert.strictEqual(set.out.effective, true);
    assert.strictEqual(set.out.styleReason, 'remembered');
  });

  it('⑤: a Marp deck is never undecided (it wears its own theme; mdv pdf must not refuse it)', async () => {
    await fs.mkdir(path.join(projects, 'A', 'styles'));
    await fs.writeFile(path.join(projects, 'A', 'styles', 'proposal.css'), 'h1{color:green}\n');
    const md = path.join(projects, 'A', 'deck.md');
    const deck = '---\nmarp: true\n---\n# 1枚目\n';
    await fs.writeFile(md, deck);
    assert.notStrictEqual(resolveAutoStyle(md, deck, { home }).source, 'undecided');
    const r = await style([md]);
    assert.strictEqual(r.out.ok, true);
    assert.strictEqual(r.out.marp, true);
    assert.notStrictEqual(r.out.styleReason, 'undecided');
  });

  it('⑥: an unreadable styles/ folder is an answer, not a throw; the server keeps running', {
    skip: process.getuid && process.getuid() === 0 ? 'running as root: the folder stays readable'
      : process.platform === 'win32' ? 'Windows: chmod cannot take the read right away, the folder stays readable' : false,
  }, async () => {
    const stylesDir = path.join(projects, 'A', 'styles');
    await fs.mkdir(stylesDir);
    await fs.chmod(stylesDir, 0o000);
    const md = path.join(projects, 'A', 'doc.md');
    const picked = resolveAutoStyle(md, '# A\n', { home });
    assert.strictEqual(picked.code, 'STYLES_UNREADABLE');
    assert.strictEqual((await style([md])).out.code, 'STYLES_UNREADABLE');

    const server = createMdvServer({ rootDir: path.join(projects, 'A'), port: 0 });
    const { port } = await server.start();
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/doc-style?path=doc.md`);
      const body = await res.json();
      assert.strictEqual(body.ok, false);
      assert.strictEqual((await fetch(`http://127.0.0.1:${port}/api/info`)).status, 200);
    } finally {
      await server.stop();
    }
  });

  it('port: a port in use is EADDRINUSE (not a refused listen)', async () => {
    const srv = net.createServer();
    await new Promise((r) => srv.listen(0, r));
    try {
      assert.strictEqual(await registry.portStatus(srv.address().port), 'EADDRINUSE');
    } finally {
      await new Promise((r) => srv.close(r));
    }
  });

  it('port: a listen the sandbox refuses (EPERM) is SERVER_START_DENIED, not "no free port"', async () => {
    const lines = [];
    const code = await runShow({ values: { json: true }, positionals: [path.join(projects, 'A', 'doc.md')] }, {
      home,
      write: (l) => lines.push(l),
      discoverServers: async () => [],
      probePort: async () => 'EPERM',
    });
    const out = JSON.parse(lines[0]);
    assert.strictEqual(code, 1);
    assert.strictEqual(out.code, 'SERVER_START_DENIED');
    assert.match(out.error, /sandbox/i);
  });
});
