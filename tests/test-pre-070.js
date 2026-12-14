/**
 * 0.6.37: the last review before 0.7.0 (six holes, each replayed as found).
 *
 * Guards:
 * 1. a pop-out URL from `mdv show --popout --url-only` names the server it
 *    was made for (sid) — opened later on another folder's server it stops
 *    (tests/e2e/31-popout-server-id.spec.js shows the page side)
 * 2. `mdv style <folder> --unset` that fails writes nothing (the child's
 *    mdv.config.json is kept)
 * 3. `mdv show --style` through a linked project folder writes nothing
 *    into the other project (OUTSIDE_PROJECT, like `mdv style`)
 * 4. a style that fails on a broken styles.json (CATALOG_INVALID) leaves
 *    .mdv/state.json untouched
 * 5. a code block under a heading that is not unique cannot be addressed
 *    by a pop-out URL — the CLI fails instead of returning a dead URL
 * 6. docs/agent.md's NO_WINDOW advice, followed literally, works
 */

import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { runShow, prepareShowArgv, SHOW_OPTIONS } from '../src/cli/show.js';
import { runStyle } from '../src/cli/style.js';
import { parsePopoutQuery } from '../src/static/lib/blockPopout.js';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('0.6.37 pre-0.7.0 review', () => {
  let dir;
  let presets;
  let project;
  const oldStylesDir = process.env.MDV_STYLES_DIR;
  const exists = (p) => fs.access(p).then(() => true, () => false);

  before(async () => {
    dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-pre070-')));
    presets = path.join(dir, 'presets');
    process.env.MDV_STYLES_DIR = presets;
  });
  after(async () => {
    if (oldStylesDir === undefined) delete process.env.MDV_STYLES_DIR;
    else process.env.MDV_STYLES_DIR = oldStylesDir;
    await fs.rm(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    await fs.rm(path.join(dir, 'projects'), { recursive: true, force: true });
    await fs.rm(presets, { recursive: true, force: true });
    await fs.mkdir(presets);
    await fs.writeFile(path.join(presets, 'report.css'), 'h1{}\n');
    await fs.writeFile(path.join(presets, 'styles.json'), JSON.stringify({ report: { label: '提案書' } }));
    project = path.join(dir, 'projects', 'A');
    await fs.mkdir(project, { recursive: true });
  });

  async function style(positionals, values = {}) {
    const lines = [];
    const code = await runStyle({ values: { json: true, ...values }, positionals }, { write: (l) => lines.push(l), home: dir });
    return { code, out: JSON.parse(lines[0]) };
  }
  async function show(file, values = {}, server = null) {
    const lines = [];
    const code = await runShow({ values: { json: true, ...values }, positionals: [file] }, {
      write: (l) => lines.push(l),
      home: dir,
      discoverServers: async () => (server ? [server] : []),
      startServer: async (root) => ({ port: 9002, root, version: 't', started: true, serverId: 'started-id' }),
      fetchJson: async () => { throw new Error('no window may be asked'); },
      openUrl: async () => { throw new Error('no window may be opened'); },
    });
    return { code, out: JSON.parse(lines[0]) };
  }

  it('1. the --url-only pop-out URL carries the id of the server it was made for', async () => {
    await fs.writeFile(path.join(project, 'doc.md'), '# 資料\n\nA の本文\n');
    const server = { port: 9001, root: project, version: '9.9.9', features: ['show-reply'], serverId: 'abc123' };
    const r = await show(path.join(project, 'doc.md'), { popout: true, 'url-only': true, heading: '資料' }, server);
    assert.strictEqual(r.code, 0);
    assert.strictEqual(parsePopoutQuery(new URL(r.out.url).search).sid, 'abc123');
    // a server started by mdv show: its id too
    const started = await show(path.join(project, 'doc.md'), { popout: true, 'url-only': true, heading: '資料' });
    assert.strictEqual(parsePopoutQuery(new URL(started.out.url).search).sid, 'started-id');
  });

  it('2. mdv style <folder> --unset that fails (parent pdfOptions outside the project) keeps the child config', async () => {
    await fs.mkdir(path.join(dir, 'projects', 'B'), { recursive: true });
    await fs.writeFile(path.join(dir, 'projects', 'B', 'pdf.json'), '{}');
    await fs.writeFile(path.join(project, 'mdv.config.json'), JSON.stringify({ pdfOptions: '../B/pdf.json' }));
    await fs.mkdir(path.join(project, 'sub'));
    const child = path.join(project, 'sub', 'mdv.config.json');
    await fs.writeFile(child, JSON.stringify({ css: 'default' }));
    const r = await style([path.join(project, 'sub')], { unset: true });
    assert.strictEqual(r.code, 1);
    assert.strictEqual(r.out.code, 'STYLE_NOT_FOUND');
    assert.strictEqual(await fs.readFile(child, 'utf-8'), JSON.stringify({ css: 'default' }));
    // setting a style in a folder whose own pdfOptions is outside fails, and writes nothing either
    const own = JSON.stringify({ pdfOptions: '../../B/pdf.json' });
    await fs.writeFile(child, own);
    const set = await style([path.join(project, 'sub'), 'report']);
    assert.strictEqual(set.code, 1);
    assert.strictEqual(set.out.code, 'STYLE_NOT_FOUND');
    assert.strictEqual(await fs.readFile(child, 'utf-8'), own);
  });

  it('3. mdv show --style through a linked project folder never writes the other project\'s state.json', async () => {
    const B = path.join(dir, 'projects', 'B');
    await fs.mkdir(B, { recursive: true });
    await fs.writeFile(path.join(B, 'doc.md'), '# B\n');
    await fs.symlink(B, path.join(dir, 'projects', 'A_link'));
    const via = path.join(dir, 'projects', 'A_link', 'doc.md');
    assert.strictEqual((await style([via, 'default'])).out.code, 'OUTSIDE_PROJECT');
    const r = await show(via, { style: 'default' }, { port: 9001, root: B, version: '9.9.9', features: ['show-reply'] });
    assert.strictEqual(r.code, 1);
    assert.strictEqual(r.out.code, 'OUTSIDE_PROJECT');
    assert.strictEqual(await exists(path.join(B, '.mdv', 'state.json')), false);
    // the real path (not through the link) still works
    const real = await show(path.join(B, 'doc.md'), { style: 'default' }, { port: 9001, root: B, version: '9.9.9', features: ['show-reply'] });
    assert.strictEqual(real.code, 0);
  });

  it('4. a broken styles.json: choosing a project CSS fails (CATALOG_INVALID) and remembers nothing', async () => {
    await fs.writeFile(path.join(presets, 'styles.json'), '{broken');
    await fs.mkdir(path.join(project, 'styles'));
    await fs.writeFile(path.join(project, 'styles', 'custom.css'), 'h1{}');
    await fs.writeFile(path.join(project, 'doc.md'), '# D\n');
    const md = path.join(project, 'doc.md');
    const first = await style([md]);
    assert.deepStrictEqual(first.out.styleCandidates, [path.join(project, 'styles', 'custom.css')]);
    const r = await style([md, first.out.styleCandidates[0]]);
    assert.strictEqual(r.code, 1);
    assert.strictEqual(r.out.code, 'CATALOG_INVALID');
    assert.strictEqual(await exists(path.join(project, '.mdv', 'state.json')), false);
    // --unset fails the same way and keeps what was remembered
    await fs.mkdir(path.join(project, '.mdv'));
    const kept = JSON.stringify({ styles: { 'doc.md': 'styles/custom.css' } });
    await fs.writeFile(path.join(project, '.mdv', 'state.json'), kept);
    await fs.writeFile(path.join(project, 'mdv.config.json'), JSON.stringify({ css: 'styles/custom.css' }));
    const un = await style([md], { unset: true });
    assert.strictEqual(un.out.code, 'CATALOG_INVALID');
    assert.strictEqual(await fs.readFile(path.join(project, '.mdv', 'state.json'), 'utf-8'), kept);
  });

  it('5. a block under a heading that is not unique: no dead URL — the CLI fails (HEADING_AMBIGUOUS)', async () => {
    const md = path.join(project, 'doc.md');
    await fs.writeFile(md, '# 手順\n\n    one\n\n# 手順\n\n    two\n');
    const server = { port: 9001, root: project, version: '9.9.9', features: ['show-reply'] };
    for (const values of [{ popout: true, block: '2', 'url-only': true }, { popout: true, block: '1', 'url-only': true }]) {
      const r = await show(md, values, server);
      assert.strictEqual(r.code, 1, JSON.stringify(r.out));
      assert.strictEqual(r.out.code, 'HEADING_AMBIGUOUS');
    }
    // a unique heading still works
    await fs.writeFile(md, '# 手順\n\n    one\n\n# 手順2\n\n    two\n');
    assert.strictEqual((await show(md, { popout: true, block: '2', 'url-only': true }, server)).code, 0);
  });

  it('6. docs/agent.md NO_WINDOW: dropping the flags it names gives a URL (not USAGE)', async () => {
    const doc = await fs.readFile(path.join(REPO, 'docs', 'agent.md'), 'utf-8');
    const row = doc.split('\n').find((l) => l.startsWith('| `NO_WINDOW`'));
    const drop = new Set([...row.matchAll(/`(--[a-z-]+)`/g)].map((m) => m[1]));
    const md = path.join(project, 'doc.md');
    await fs.writeFile(md, '# 手順\n\n    one\n');
    const server = { port: 9001, root: project, version: '9.9.9', features: ['show-reply'] };
    for (const argv of [['--heading', '手順', '--popout', '--json'], ['--popout', '--block', '1', '--json'], ['--popout', '--block', '--json'], ['--open', '--json']]) {
      const kept = [];
      for (let i = 0; i < argv.length; i++) {
        if (!drop.has(argv[i])) { kept.push(argv[i]); continue; }
        if (argv[i] === '--block' && /^\d+$/.test(argv[i + 1] || '')) i++;
      }
      const { values } = parseArgs({ args: prepareShowArgv(kept), options: SHOW_OPTIONS, allowPositionals: true });
      const r = await show(md, values, server);
      assert.strictEqual(r.code, 0, `${argv.join(' ')} → ${kept.join(' ')}: ${JSON.stringify(r.out)}`);
      assert.strictEqual(r.out.status, 'ready');
    }
  });
});
