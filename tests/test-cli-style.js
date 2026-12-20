/**
 * 0.6.28 `mdv style` / `mdv styles new` — the agent's way to read and
 * choose a document's style (the screen has no Style panel any more).
 *
 * Guards:
 * - the answer is resolveAutoStyle's (what the screen and `mdv pdf` use);
 *   a front matter css: wins, and setting a style then says effective:false
 * - a file's style is remembered exactly like `mdv show --style`
 * - a folder's default goes into its mdv.config.json css, other keys kept
 * - a broken mdv.config.json / .mdv/state.json / styles.json is never
 *   overwritten; nothing is written outside a project under ~/projects
 * - `styles new` never overwrites an existing style, pair or catalog entry
 */

import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { runStyle, runStyles } from '../src/cli/style.js';
import { runShow } from '../src/cli/show.js';
import { pdfStyleFor } from '../src/cli/convert.js';
import { commands, parseCommandArgs, resolveCommand } from '../src/cli/registry.js';
import { UsageError } from '../src/cli/errors.js';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findPreset } from '../src/styles/presetDirs.js';
import { resolveAutoStyle } from '../src/styles/autoStyle.js';
import { link } from './helpers/links.js';

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'mdv.js');

describe('mdv style / mdv styles new', () => {
  let dir;
  let presets;
  let project;
  const oldStylesDir = process.env.MDV_STYLES_DIR;

  const md = (rel) => path.join(project, rel);
  const statePath = () => path.join(project, '.mdv', 'state.json');
  const readJson = async (p) => JSON.parse(await fs.readFile(p, 'utf-8'));
  const exists = (p) => fs.access(p).then(() => true, () => false);

  async function run(positionals, values = {}) {
    const lines = [];
    const code = await runStyle({ values: { json: true, ...values }, positionals }, { write: (l) => lines.push(l), home: dir });
    assert.strictEqual(lines.length, 1, 'exactly one JSON line');
    return { code, out: JSON.parse(lines[0]) };
  }
  async function runNew(name, values = {}) {
    const lines = [];
    const code = await runStyles({ values: { json: true, ...values }, positionals: ['new', name] }, { write: (l) => lines.push(l), home: dir, env: { MDV_STYLES_DIR: presets } });
    return { code, out: JSON.parse(lines[0]) };
  }

  before(async () => {
    dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-style-cli-')));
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
    await fs.writeFile(path.join(presets, 'report.css'), '/* report */\nh1{color:red}\n');
    await fs.writeFile(path.join(presets, 'pdf-options-report.json'), '{"landscape":true}\n');
    await fs.writeFile(path.join(presets, 'minutes.css'), 'h2{}\n');
    await fs.writeFile(path.join(presets, 'styles.json'), JSON.stringify({ report: { label: '提案書', for: 'proposals' } }));
    project = path.join(dir, 'projects', '064_x');
    await fs.mkdir(path.join(project, '02_議事録', 'sub'), { recursive: true });
    await fs.writeFile(md('a.md'), '# A\n');
    await fs.writeFile(md('fm.md'), '---\ncss: minutes\n---\n# FM\n');
    await fs.writeFile(md('02_議事録/sub/m.md'), '# M\n');
  });

  it('styles new accepts 標準 just like style', async () => {
    assert.equal((await run([md('a.md'), '標準'])).code, 0);
    const { code, out } = await runNew('plain', { from: '標準' });
    assert.equal(code, 0, out.error);
    assert.equal(out.from, 'default');
    assert.match(await fs.readFile(out.css, 'utf8'), /built-in default/);
  });

  it('styles new accepts a project CSS path and copies its paired PDF options', async (t) => {
    await fs.writeFile(md('blue.css'), 'h1{color:blue}');
    await fs.writeFile(md('pdf-options-blue.json'), '{"landscape":true}');
    assert.equal((await run([md('a.md'), md('blue.css')])).code, 0);
    const previous = process.cwd();
    process.chdir(project);
    try {
      for (const [name, from] of [['abs', md('blue.css')], ['rel', './blue.css']]) {
        const { code, out } = await runNew(name, { from });
        assert.equal(code, 0, out.error);
        assert.equal(await fs.readFile(out.css, 'utf8'), 'h1{color:blue}');
        assert.deepEqual(await readJson(out.pdfOptions), { landscape: true });
      }
      await fs.writeFile(path.join(dir, 'outside.css'), 'body{}');
      if (!await link(t, path.join(dir, 'outside.css'), md('link.css'))) return;
      assert.equal((await runNew('bad', { from: 'link.css' })).out.code, 'STYLE_NOT_FOUND');
      assert.equal(await exists(path.join(presets, 'bad.css')), false);
      await fs.writeFile(md('linked.css'), 'p{}');
      if (!await link(t, path.join(dir, 'outside.css'), md('pdf-options-linked.json'))) return;
      assert.equal((await runNew('badpair', { from: 'linked.css' })).out.code, 'STYLE_NOT_FOUND');
      assert.equal(await exists(path.join(presets, 'badpair.css')), false);
    } finally {
      process.chdir(previous);
    }
  });

  it('reads the style a file gets and why (nothing chosen → default 標準)', async () => {
    const r = await run([md('a.md')]);
    assert.strictEqual(r.code, 0);
    assert.deepStrictEqual(r.out, { ok: true, file: md('a.md'), style: 'default', label: '標準', css: null, pdfOptions: null, styleReason: 'default' });
    assert.strictEqual(await exists(statePath()), false, 'reading writes nothing');
  });

  it('a label is remembered for the file (.md untouched); the paired pdf-options comes with it', async () => {
    const r = await run([md('a.md'), '提案書']);
    assert.strictEqual(r.code, 0);
    assert.strictEqual(r.out.style, 'report');
    assert.strictEqual(r.out.label, '提案書');
    assert.strictEqual(r.out.css, path.join(presets, 'report.css'));
    assert.strictEqual(r.out.pdfOptions, path.join(presets, 'pdf-options-report.json'));
    assert.strictEqual(r.out.styleReason, 'remembered');
    assert.strictEqual(r.out.effective, true);
    assert.strictEqual(await fs.readFile(md('a.md'), 'utf-8'), '# A\n');
    assert.strictEqual((await run([md('a.md')])).out.styleReason, 'remembered');
  });

  it('(f) writes the same .mdv/state.json as `mdv show --style`', async () => {
    const lines = [];
    await runShow({ values: { json: true, style: '提案書' }, positionals: [md('a.md')] }, {
      write: (l) => lines.push(l),
      home: dir,
      discoverServers: async () => [{ port: 9001, root: project, version: '9.9.9', features: ['show-reply'] }],
    });
    assert.strictEqual(JSON.parse(lines[0]).ok, true);
    const viaShow = await fs.readFile(statePath(), 'utf-8');
    await fs.rm(path.join(project, '.mdv'), { recursive: true });
    await run([md('a.md'), '提案書']);
    assert.strictEqual(await fs.readFile(statePath(), 'utf-8'), viaShow);
  });

  it('(a) a front matter css: wins — setting says effective:false and why, not success', async () => {
    const r = await run([md('fm.md'), 'report']);
    assert.strictEqual(r.code, 0);
    assert.strictEqual(r.out.effective, false);
    assert.strictEqual(r.out.styleReason, 'front-matter');
    assert.strictEqual(r.out.style, 'minutes');
    assert.strictEqual(r.out.remembered, 'report');
    assert.match(r.out.note, /front matter/);
    assert.strictEqual(await fs.readFile(md('fm.md'), 'utf-8'), '---\ncss: minutes\n---\n# FM\n');
  });

  it('--unset forgets the file\'s style (and says when there was none)', async () => {
    await run([md('a.md'), 'report']);
    const r = await run([md('a.md')], { unset: true });
    assert.strictEqual(r.out.unset, true);
    assert.strictEqual(r.out.styleReason, 'default');
    assert.deepStrictEqual((await readJson(statePath())).styles, {});
    assert.strictEqual((await run([md('a.md')], { unset: true })).out.unset, false);
  });

  it('(b) a folder\'s default goes into its mdv.config.json css; other keys stay; every .md below gets it', async () => {
    const folder = md('02_議事録');
    await fs.writeFile(path.join(folder, 'mdv.config.json'), JSON.stringify({ port: 9000, depth: 3, pdfOptions: 'p.json' }));
    const r = await run([folder, '提案書']);
    assert.strictEqual(r.code, 0);
    assert.strictEqual(r.out.styleReason, 'mdv.config.json');
    assert.strictEqual(r.out.effective, true);
    assert.match(r.out.note, /pdfOptions/, 'the kept pdfOptions is named, not silently mixed in');
    assert.deepStrictEqual(await readJson(path.join(folder, 'mdv.config.json')), { port: 9000, depth: 3, pdfOptions: 'p.json', css: 'report' });
    const below = await run([md('02_議事録/sub/m.md')]);
    assert.strictEqual(below.out.style, 'report');
    assert.strictEqual(below.out.styleReason, 'mdv.config.json');

    const un = await run([folder], { unset: true });
    assert.strictEqual(un.out.unset, true);
    assert.deepStrictEqual(await readJson(path.join(folder, 'mdv.config.json')), { port: 9000, depth: 3, pdfOptions: 'p.json' });
  });

  it('a new folder config with a preset brings its pdf-options; a project CSS is written relative; unset of the only key removes the file', async () => {
    const folder = md('02_議事録');
    const r = await run([folder, 'report']);
    assert.strictEqual(r.out.pdfOptions, path.join(presets, 'pdf-options-report.json'));
    await fs.mkdir(path.join(project, 'styles'));
    await fs.writeFile(path.join(project, 'styles', 'mine.css'), 'p{}');
    const p = await run([folder, path.join(project, 'styles', 'mine.css')]);
    assert.strictEqual(p.out.css, path.join(project, 'styles', 'mine.css'));
    assert.deepStrictEqual(await readJson(path.join(folder, 'mdv.config.json')), { css: '../styles/mine.css' });
    await run([folder], { unset: true });
    assert.strictEqual(await exists(path.join(folder, 'mdv.config.json')), false);
  });

  it('(c) a broken mdv.config.json or state.json is reported with a code and never overwritten', async () => {
    const folder = md('02_議事録');
    await fs.writeFile(path.join(folder, 'mdv.config.json'), '{ broken');
    const c = await run([folder, 'report']);
    assert.strictEqual(c.code, 1);
    assert.strictEqual(c.out.code, 'CONFIG_INVALID');
    assert.strictEqual(await fs.readFile(path.join(folder, 'mdv.config.json'), 'utf-8'), '{ broken');
    assert.strictEqual((await run([md('02_議事録/sub/m.md')])).out.code, 'CONFIG_INVALID');

    await fs.mkdir(path.join(project, '.mdv'));
    await fs.writeFile(statePath(), '[1,2]');
    const s = await run([md('a.md'), 'report']);
    assert.strictEqual(s.code, 1);
    assert.strictEqual(s.out.code, 'STATE_INVALID');
    assert.strictEqual(await fs.readFile(statePath(), 'utf-8'), '[1,2]');
    assert.strictEqual((await run([md('a.md')], { unset: true })).out.code, 'STATE_INVALID');
    assert.strictEqual((await run([md('a.md')])).out.code, 'STATE_INVALID');
    assert.strictEqual(await fs.readFile(statePath(), 'utf-8'), '[1,2]');
  });

  it('(e) never writes a config in ~/projects itself, nor through a link into another project (0.8.0: a plain folder elsewhere is its own project — tests/test-agent-path.js C6)', async (t) => {
    const outside = path.join(dir, 'elsewhere');
    await fs.mkdir(outside, { recursive: true });
    const top = await run([path.join(dir, 'projects'), 'report']);
    assert.strictEqual(top.out.code, 'OUTSIDE_PROJECT');
    assert.strictEqual(await exists(path.join(dir, 'projects', 'mdv.config.json')), false);

    const other = path.join(dir, 'projects', '065_y', 'docs');
    await fs.mkdir(other, { recursive: true });
    if (!await link(t, other, md('link'))) return;
    const l = await run([md('link'), 'report']);
    // the link resolves to the other project's own folder: only that one, never via 064_x
    assert.strictEqual(l.out.code, 'OUTSIDE_PROJECT');
    assert.strictEqual(await exists(path.join(other, 'mdv.config.json')), false);

    await fs.writeFile(path.join(other, 'mdv.config.json'), '{"port":1}');
    if (!await link(t, path.join(other, 'mdv.config.json'), md('02_議事録/mdv.config.json'))) return;
    const cl = await run([md('02_議事録'), 'report']);
    assert.strictEqual(cl.out.code, 'OUTSIDE_PROJECT');
    assert.strictEqual(await fs.readFile(path.join(other, 'mdv.config.json'), 'utf-8'), '{"port":1}');
    assert.strictEqual((await run([outside])).out.ok, true, 'reading is fine anywhere');
  });

  it('an unknown style is non-zero with the styles to choose from, and nothing is written', async () => {
    const r = await run([md('a.md'), '存在しない']);
    assert.strictEqual(r.code, 1);
    assert.strictEqual(r.out.code, 'STYLE_NOT_FOUND');
    assert.ok(r.out.styles.some((s) => s.name === 'report' && s.label === '提案書' && s.for === 'proposals'));
    assert.ok(r.out.styles.some((s) => s.name === 'default'));
    const f = await run([md('02_議事録'), '存在しない']);
    assert.strictEqual(f.out.code, 'STYLE_NOT_FOUND');
    assert.strictEqual(await exists(statePath()), false);
    assert.strictEqual(await exists(md('02_議事録/mdv.config.json')), false);
    assert.strictEqual((await run([md('nope.md')])).out.code, 'NOT_FOUND');
  });

  it('styles new copies the CSS and its pair, adds the label to styles.json, and the new name works at once', async () => {
    const r = await runNew('report-wide', { from: '提案書', label: '横長', for: '提案書（横）' });
    assert.strictEqual(r.code, 0);
    assert.deepStrictEqual(r.out, {
      ok: true, name: 'report-wide', css: path.join(presets, 'report-wide.css'), pdfOptions: path.join(presets, 'pdf-options-report-wide.json'),
      label: '横長', for: '提案書（横）', slides: false, from: 'report', dir: presets,
    });
    assert.strictEqual(await fs.readFile(r.out.css, 'utf-8'), '/* report */\nh1{color:red}\n');
    assert.strictEqual(await fs.readFile(r.out.pdfOptions, 'utf-8'), '{"landscape":true}\n');
    assert.deepStrictEqual(await readJson(path.join(presets, 'styles.json')), {
      report: { label: '提案書', for: 'proposals' },
      'report-wide': { for: '提案書（横）', label: '横長' },
    });
    assert.strictEqual(findPreset('横長', [presets]).name, 'report-wide');
    const used = await run([md('a.md'), '横長']);
    assert.strictEqual(used.out.style, 'report-wide');
    assert.strictEqual(used.out.label, '横長');
  });

  it('(d) styles new never overwrites a style, a label, or a broken catalog', async () => {
    await runNew('mine', { from: 'report' });
    await fs.writeFile(path.join(presets, 'mine.css'), 'edited{}');
    const again = await runNew('mine', { from: 'minutes' });
    assert.strictEqual(again.code, 1);
    assert.strictEqual(again.out.code, 'STYLE_EXISTS');
    assert.strictEqual(await fs.readFile(path.join(presets, 'mine.css'), 'utf-8'), 'edited{}');
    assert.strictEqual((await runNew('report', { from: 'minutes' })).out.code, 'STYLE_EXISTS');
    assert.strictEqual((await runNew('other', { from: 'minutes', label: '提案書' })).out.code, 'STYLE_EXISTS');
    assert.strictEqual(await exists(path.join(presets, 'other.css')), false);
    assert.strictEqual((await runNew('x', { from: '無い' })).out.code, 'STYLE_NOT_FOUND');
    assert.strictEqual((await runNew('../evil', { from: 'report' })).out.code, 'BAD_NAME');

    await fs.writeFile(path.join(presets, 'styles.json'), '{ broken');
    const bad = await runNew('fresh', { from: 'minutes' });
    assert.strictEqual(bad.out.code, 'CATALOG_INVALID');
    assert.strictEqual(await exists(path.join(presets, 'fresh.css')), false);
    assert.strictEqual(await fs.readFile(path.join(presets, 'styles.json'), 'utf-8'), '{ broken');
  });

  it('styles new from a style without pdf-options does not pick up another style\'s pair', async () => {
    const r = await runNew('report-min', { from: 'minutes' });
    // pdf-options-report.json would pair with "report-min" by prefix; an empty pair keeps the built-in options
    assert.strictEqual(r.out.pdfOptions, path.join(presets, 'pdf-options-report-min.json'));
    assert.strictEqual(await fs.readFile(r.out.pdfOptions, 'utf-8'), '{}\n');
    const plain = await runNew('plain', { from: 'minutes' });
    assert.strictEqual(plain.out.pdfOptions, null);
  });

  it('review: a linked .md is keyed by the path given — what mdv pdf / the screen look up — and stays in the project it was named in', async (t) => {
    if (!await link(t, md('a.md'), md('alias.md'))) return;
    const r = await run([md('alias.md'), 'report']);
    assert.strictEqual(r.out.effective, true);
    // mdv pdf resolves path.resolve(input); the screen rootDir + relative path
    assert.strictEqual(resolveAutoStyle(md('alias.md'), '# A\n', { home: dir }).source, 'remembered');
    const other = path.join(dir, 'projects', '065_y');
    await fs.mkdir(other, { recursive: true });
    await fs.writeFile(path.join(other, 'b.md'), '# B\n');
    if (!await link(t, path.join(other, 'b.md'), md('b.md'))) return;
    await run([md('b.md'), 'report']);
    assert.strictEqual(await exists(path.join(other, '.mdv')), false, 'the other project is not written');
    assert.strictEqual((await readJson(statePath())).styles['b.md'], 'report');
  });

  it('review: a .mdv linked to another project is never written through; an unreadable state.json is not read as empty', async (t) => {
    const other = path.join(dir, 'projects', '065_y', '.mdv');
    await fs.mkdir(other, { recursive: true });
    await fs.writeFile(path.join(other, 'state.json'), '{"styles":{"a.md":"default"}}');
    if (!await link(t, other, path.join(project, '.mdv'))) return;
    const r = await run([md('a.md')], { unset: true });
    assert.strictEqual(r.out.code, 'STATE_INVALID');
    assert.strictEqual(await fs.readFile(path.join(other, 'state.json'), 'utf-8'), '{"styles":{"a.md":"default"}}');
    await fs.unlink(path.join(project, '.mdv'));

    if (process.getuid && process.getuid() !== 0) {
      await fs.mkdir(path.join(project, '.mdv'));
      await fs.writeFile(statePath(), '{"styles":{"x.md":"report"},"keep":1}');
      await fs.chmod(statePath(), 0o000);
      try {
        assert.strictEqual((await run([md('a.md'), 'default'])).out.code, 'STATE_INVALID');
      } finally {
        await fs.chmod(statePath(), 0o644);
      }
      assert.strictEqual(await fs.readFile(statePath(), 'utf-8'), '{"styles":{"x.md":"report"},"keep":1}');
    }
  });

  it('review: a folder named through a link from outside ~/projects into a project is refused', async (t) => {
    const other = path.join(dir, 'projects', '065_y', 'docs');
    await fs.mkdir(other, { recursive: true });
    if (!await link(t, other, md('toB'))) return;
    const via = path.join(dir, 'viaA');
    if (!await link(t, project, via)) return;
    try {
      assert.strictEqual((await run([path.join(via, 'toB'), 'report'])).out.code, 'OUTSIDE_PROJECT');
      assert.strictEqual(await exists(path.join(other, 'mdv.config.json')), false);
    } finally {
      await fs.unlink(via);
    }
  });

  it('review: a Marp deck says its own theme is used (screen and PDF), never effective', async () => {
    await fs.writeFile(md('deck.md'), '---\nmarp: true\ncss: minutes\n---\n# Slide\n');
    const r = await run([md('deck.md'), 'default']);
    assert.strictEqual(r.out.marp, true);
    assert.strictEqual(r.out.effective, false);
    assert.match(r.out.note, /Marp/);
    assert.doesNotMatch(r.out.note, /front matter wins/);
  });

  it('review: styles new — an unreadable styles.json is an error, and parallel processes keep every entry', async () => {
    if (process.getuid && process.getuid() !== 0) {
      await fs.chmod(path.join(presets, 'styles.json'), 0o000);
      try {
        assert.strictEqual((await runNew('blue', { from: 'report' })).out.code, 'CATALOG_INVALID');
      } finally {
        await fs.chmod(path.join(presets, 'styles.json'), 0o644);
      }
      assert.strictEqual(await exists(path.join(presets, 'blue.css')), false);
    }
    const names = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'];
    const env = { ...process.env, HOME: dir, USERPROFILE: dir /* the home on Windows */, MDV_STYLES_DIR: presets, NODE_OPTIONS: '--max-old-space-size=512' };
    const codes = await Promise.all(names.map((n) => new Promise((resolve) => {
      execFile(process.execPath, [BIN, 'styles', 'new', n, '--from', 'report', '--json'], { env }, (err) => resolve(err ? err.code : 0));
    })));
    assert.deepStrictEqual(codes, names.map(() => 0));
    const catalog = await readJson(path.join(presets, 'styles.json'));
    for (const n of [...names, 'report']) assert.ok(catalog[n], `${n} kept in styles.json`);

    // another process holding the lock: wait, then give up without writing anything
    await fs.writeFile(path.join(presets, 'styles.json.lock'), '');
    const lines = [];
    const code = await runStyles({ values: { json: true, from: 'report' }, positionals: ['new', 'held'] }, { write: (l) => lines.push(l), home: dir, env: { MDV_STYLES_DIR: presets }, lockWaitMs: 100 });
    assert.strictEqual(code, 1);
    assert.strictEqual(JSON.parse(lines[0]).code, 'STYLE_FAILED');
    assert.strictEqual(await exists(path.join(presets, 'held.css')), false);
    assert.strictEqual((await readJson(path.join(presets, 'styles.json'))).held, undefined);
    assert.strictEqual(await exists(path.join(presets, 'styles.json.lock')), true, 'another process\'s lock is left alone');
  });

  it('one order everywhere: with a front matter css:, `mdv show --style` and `mdv pdf --style` say front-matter / effective:false and the PDF uses the front matter CSS', async () => {
    const lines = [];
    await runShow({ values: { json: true, style: 'report' }, positionals: [md('fm.md')] }, {
      write: (l) => lines.push(l),
      home: dir,
      discoverServers: async () => [{ port: 9001, root: project, version: '9.9.9', features: ['show-reply'] }],
    });
    const shown = JSON.parse(lines[0]);
    assert.strictEqual(shown.style, 'minutes');
    assert.strictEqual(shown.styleReason, 'front-matter');
    assert.strictEqual(shown.effective, false);

    const pdf = await pdfStyleFor(md('fm.md'), 'report', { home: dir });
    assert.strictEqual(pdf.ok, true);
    assert.strictEqual(pdf.css, path.join(presets, 'minutes.css'), 'the PDF wears what the screen shows');
    assert.strictEqual(pdf.extra.styleReason, 'front-matter');
    assert.strictEqual(pdf.extra.effective, false);
    assert.strictEqual(pdf.extra.styleName, 'minutes');

    // without a front matter the chosen style applies: reason "option", effective
    const plain = await pdfStyleFor(md('a.md'), '提案書', { home: dir });
    assert.strictEqual(plain.css, path.join(presets, 'report.css'));
    assert.strictEqual(plain.pdfOptions, path.join(presets, 'pdf-options-report.json'));
    assert.deepStrictEqual([plain.extra.styleReason, plain.extra.effective, plain.extra.styleName], ['option', true, 'report']);
    const lines2 = [];
    await runShow({ values: { json: true, style: 'report' }, positionals: [md('a.md')] }, {
      write: (l) => lines2.push(l), home: dir,
      discoverServers: async () => [{ port: 9001, root: project, version: '9.9.9', features: ['show-reply'] }],
    });
    assert.deepStrictEqual([JSON.parse(lines2[0]).styleReason, JSON.parse(lines2[0]).effective], ['option', true]);
  });

  it('review 2: `mdv show` keeps and shows a linked .md under the path given (same as style / pdf); a Marp deck is never effective', async (t) => {
    if (!await link(t, md('a.md'), md('alias.md'))) return;
    const show = async (file, style) => {
      const lines = [];
      await runShow({ values: { json: true, style }, positionals: [file] }, {
        write: (l) => lines.push(l), home: dir,
        discoverServers: async () => [{ port: 9001, root: project, version: '9.9.9', features: ['show-reply'] }],
      });
      return JSON.parse(lines[0]);
    };
    const r = await show(md('alias.md'), 'report');
    assert.strictEqual(r.path, 'alias.md', 'the screen asks for the style under alias.md');
    assert.deepStrictEqual((await readJson(statePath())).styles, { 'alias.md': 'report' });
    assert.strictEqual((await run([md('alias.md')])).out.styleReason, 'remembered');
    assert.strictEqual((await pdfStyleFor(md('alias.md'), undefined, { home: dir })).css, path.join(presets, 'report.css'));

    await fs.writeFile(md('deck.md'), '---\nmarp: true\n---\n# Slide\n');
    assert.strictEqual((await show(md('deck.md'), 'report')).effective, false);
  });

  it('review 2: `mdv pdf --style` on an unreadable .md fails before remembering; a dangling styles.json link is not replaced', async () => {
    if (!process.getuid || process.getuid() === 0) return;
    await run([md('a.md'), 'report']);
    await fs.chmod(md('a.md'), 0o000);
    try {
      const r = await pdfStyleFor(md('a.md'), 'default', { home: dir });
      assert.strictEqual(r.ok, false);
      assert.strictEqual(r.code, 'READ_FAILED');
    } finally {
      await fs.chmod(md('a.md'), 0o644);
    }
    assert.strictEqual((await readJson(statePath())).styles['a.md'], 'report');

    await fs.rm(path.join(presets, 'styles.json'));
    await fs.symlink('missing.json', path.join(presets, 'styles.json'));
    assert.strictEqual((await runNew('fresh', { from: 'default' })).out.code, 'CATALOG_INVALID');
    assert.strictEqual((await fs.lstat(path.join(presets, 'styles.json'))).isSymbolicLink(), true);
    assert.strictEqual(await exists(path.join(presets, 'fresh.css')), false);
  });

  it('registry: style is a command; styles takes `new`; wrong shapes are usage errors', async () => {
    assert.strictEqual(resolveCommand(['style', 'a.md'], { exists: () => false }).command, commands.style);
    const parsed = parseCommandArgs(commands.styles, ['new', 'x', '--from', 'report', '--label', 'L', '--json']);
    assert.deepStrictEqual(parsed.positionals, ['new', 'x']);
    await assert.rejects(runStyles({ values: {}, positionals: ['bogus'] }), UsageError);
    await assert.rejects(runStyles({ values: {}, positionals: ['new', 'x'] }), UsageError);
    await assert.rejects(runStyles({ values: { from: 'report' }, positionals: [] }), UsageError);
    await assert.rejects(runStyle({ values: { unset: true }, positionals: ['a.md', 'report'] }), UsageError);
    await assert.rejects(runStyle({ values: {}, positionals: [] }), UsageError);
  });
});
