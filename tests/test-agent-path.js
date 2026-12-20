/**
 * 0.8.0: fewer detours and dead ends for an AI agent driving mdv.
 *
 * C1  `mdv show --open` stops on an undecided style like `mdv pdf` does
 *     (STYLE_UNDECIDED + candidates + the next command); one --style is
 *     remembered, so the same command then shows it.
 *     Red without the fix: show --open answers shown:true over the
 *     built-in look while the project has styles/ to pick from.
 * C3  one way to point at a heading and one way to get only the URL, in
 *     every mode: the heading path a HEADING_AMBIGUOUS answer offers
 *     (`B > 概要`) works for --open and the plain URL too, --url-only works
 *     without --popout, and ok:true is the one success sign.
 *     Red without the fix: --open with the path is HEADING_AMBIGUOUS again
 *     (the dead end), --url-only without --popout is a usage error.
 * C6  `mdv style <folder> <style>` writes the folder's default in a git
 *     repository (or a plain folder) anywhere, not only under ~/projects —
 *     never home itself, above it, or ~/projects itself.
 *     Red without the fix: OUTSIDE_PROJECT outside ~/projects (an npm user
 *     had to choose a style file by file).
 * C7  PDF_FAILED carries the reason in the JSON error (it was on stderr only).
 *     Red without the fix: error is "PDF conversion failed (details on stderr)".
 * C2  `mdv styles new <name> --from default` gives a CSS with content to
 *     edit (the package's sample), and a document style its PDF options.
 *     Red without the fix: the CSS is one comment line, no PDF options.
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildUrl, runShow } from '../src/cli/show.js';
import { runStyle, runStyles } from '../src/cli/style.js';
import { runConvertJson } from '../src/cli/convert.js';
import { link } from './helpers/links.js';

const BIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'mdv.js');

describe('C1 show --open stops on an undecided style, like pdf', () => {
  let home;
  let presets;
  let oldStylesDir;
  const proj = () => path.join(home, 'projects', 'p');
  const doc = () => path.join(proj(), 'doc.md');

  before(async () => {
    oldStylesDir = process.env.MDV_STYLES_DIR;
    home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-c1-')));
    presets = path.join(home, 'presets');
    await fs.mkdir(presets);
    process.env.MDV_STYLES_DIR = presets;
    await fs.mkdir(path.join(proj(), 'styles'), { recursive: true });
    await fs.writeFile(path.join(proj(), 'styles', 'contract.css'), 'h1{color:red}');
    await fs.writeFile(doc(), '# 見出し\n\n本文\n');
  });
  after(async () => {
    if (oldStylesDir === undefined) delete process.env.MDV_STYLES_DIR;
    else process.env.MDV_STYLES_DIR = oldStylesDir;
    await fs.rm(home, { recursive: true, force: true });
  });

  async function show(values) {
    const lines = [];
    const posts = [];
    const opened = [];
    const code = await runShow({ values: { json: true, ...values }, positionals: [doc()] }, {
      write: (l) => lines.push(l),
      home,
      openWaitMs: 500,
      discoverServers: async () => [{ port: 9001, root: proj(), version: '9.9.9', features: ['show-reply'] }],
      fetchJson: async (_url, init) => { posts.push(JSON.parse(init.body)); return { status: 200, body: { ok: true } }; },
      openUrl: async (u) => { opened.push(u); },
    });
    return { code, out: JSON.parse(lines[0]), posts, opened };
  }

  it('--open / --popout on an undecided file: non-zero, STYLE_UNDECIDED, candidates and the next command; no window asked or opened', async () => {
    for (const values of [{ open: true }, { popout: true, heading: '見出し' }, { popout: true, heading: '見出し', 'url-only': true }]) {
      const r = await show(values);
      assert.notStrictEqual(r.code, 0, JSON.stringify(values));
      assert.strictEqual(r.out.ok, false);
      assert.strictEqual(r.out.code, 'STYLE_UNDECIDED');
      assert.strictEqual(r.out.styleReason, 'undecided');
      assert.deepStrictEqual(r.out.styleCandidates, [path.join(proj(), 'styles', 'contract.css')]);
      assert.ok(Array.isArray(r.out.styles) && r.out.styles.some((s) => s.name === 'default'));
      assert.match(r.out.next, /^mdv show .*doc\.md.* --style <style> .*--json$/);
      assert.strictEqual(r.posts.length + r.opened.length, 0);
    }
  });

  it('without --open nothing is shown, so it still answers ready (with the candidates)', async () => {
    const r = await show({});
    assert.strictEqual(r.code, 0);
    assert.strictEqual(r.out.status, 'ready');
    assert.strictEqual(r.out.styleReason, 'undecided');
  });

  it('one --style is remembered: the same --open without it then shows', async () => {
    const first = await show({ open: true, style: path.join(proj(), 'styles', 'contract.css') });
    assert.strictEqual(first.code, 0);
    assert.strictEqual(first.out.shown, true);
    const again = await show({ open: true });
    assert.strictEqual(again.code, 0);
    assert.strictEqual(again.out.shown, true);
    assert.strictEqual(again.out.styleReason, 'remembered');
    await fs.rm(path.join(proj(), '.mdv'), { recursive: true, force: true });
  });

  it('mdv pdf on an undecided file answers the same shape, with its own next command', () => {
    const r = spawnSync(process.execPath, [BIN, 'pdf', doc(), '--json'], {
      env: { ...process.env, HOME: home, USERPROFILE: home, MDV_STYLES_DIR: presets }, // USERPROFILE: the home on Windows
      encoding: 'utf-8',
      timeout: 60000,
    });
    assert.notStrictEqual(r.status, 0);
    const out = JSON.parse(r.stdout.trim().split('\n').pop());
    assert.strictEqual(out.code, 'STYLE_UNDECIDED');
    assert.strictEqual(out.styleReason, 'undecided');
    assert.deepStrictEqual(out.styleCandidates, [path.join(proj(), 'styles', 'contract.css')]);
    assert.match(out.next, /^mdv pdf .*doc\.md.* --style <style> --json$/);
  });
});

describe('C3 the same heading and URL-only form in every mode', () => {
  let home;
  const proj = () => path.join(home, 'projects', 'p');
  const doc = () => path.join(proj(), 'doc.md');
  const TEXT = '# A\n\n## 概要\n\nAの話\n\n# B\n\n## 概要\n\nBの話\n';

  before(async () => {
    home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-c3-')));
    await fs.mkdir(proj(), { recursive: true });
    await fs.writeFile(doc(), TEXT);
  });
  after(async () => { await fs.rm(home, { recursive: true, force: true }); });

  async function show(values, features = ['show-reply', 'heading-index']) {
    const lines = [];
    const posts = [];
    const opened = [];
    const started = [];
    const code = await runShow({ values: { json: true, ...values }, positionals: [doc()] }, {
      write: (l) => lines.push(l),
      home,
      openWaitMs: 500,
      discoverServers: async () => [{ port: 9001, root: proj(), version: '9.9.9', features }],
      startServer: async (root) => { started.push(root); return { port: 9002, root, version: 't', started: true }; },
      fetchJson: async (_url, init) => { posts.push(JSON.parse(init.body)); return { status: 200, body: { ok: true } }; },
      openUrl: async (u) => { opened.push(u); },
    });
    return { code, out: JSON.parse(lines[0]), posts, opened, started };
  }

  it('the path offered by HEADING_AMBIGUOUS is taken by --open: the window is told which of the same-named headings', async () => {
    const amb = await show({ open: true, heading: '概要' });
    assert.strictEqual(amb.out.code, 'HEADING_AMBIGUOUS');
    assert.deepStrictEqual(amb.out.candidates, ['A > 概要', 'B > 概要']);
    const r = await show({ open: true, heading: amb.out.candidates[1] });
    assert.strictEqual(r.code, 0, JSON.stringify(r.out));
    assert.strictEqual(r.out.ok, true);
    assert.strictEqual(r.out.shown, true);
    assert.deepStrictEqual(r.posts, [{ path: 'doc.md', heading: '概要', headingIndex: 1, slide: 0, waitMs: 0 }]);
    assert.strictEqual(r.out.url, buildUrl(9001, 'doc.md', '概要', 1));
    assert.strictEqual(new URL(r.out.url).searchParams.get('headingIndex'), '1');
  });

  it('a running server too old to know headingIndex is not reused for a same-named heading (a new one starts next to it)', async () => {
    const r = await show({ open: true, heading: 'B > 概要' }, ['show-reply']);
    assert.strictEqual(r.code, 0);
    assert.deepStrictEqual(r.started, [proj()]);
    assert.strictEqual(r.out.server.port, 9002);
    const unique = await show({ open: true, heading: 'A' }, ['show-reply']);
    assert.deepStrictEqual(unique.started, []);
  });

  it('a Marp heading unique on its slide (an HTML <h1> with its text on another slide) still reuses an older server for --open', async () => {
    const deck = path.join(proj(), 'deck.md');
    await fs.writeFile(deck, '---\nmarp: true\n---\n\n<h1>予算</h1>\n\n---\n\n# 予算\n\n二枚目\n');
    const lines = [];
    const started = [];
    const posts = [];
    const code = await runShow({ values: { json: true, open: true, heading: '予算' }, positionals: [deck] }, {
      write: (l) => lines.push(l),
      home,
      discoverServers: async () => [{ port: 9001, root: proj(), version: '9.9.9', features: ['show-reply'] }],
      startServer: async (root) => { started.push(root); return { port: 9002, root, version: 't', started: true }; },
      fetchJson: async (_url, init) => { posts.push(JSON.parse(init.body)); return { status: 200, body: { ok: true } }; },
    });
    assert.strictEqual(code, 0, lines[0]);
    assert.deepStrictEqual(started, []);
    assert.deepStrictEqual(posts[0], { path: 'deck.md', heading: '予算', slide: 1, waitMs: 0 });
  });

  it('a unique heading keeps the old request and URL (no headingIndex)', async () => {
    const r = await show({ open: true, heading: 'A' });
    assert.deepStrictEqual(r.posts, [{ path: 'doc.md', heading: 'A', slide: 0, waitMs: 0 }]);
    assert.strictEqual(new URL(r.out.url).searchParams.has('headingIndex'), false);
  });

  it('--url-only works without --popout (alone or with --open): the main URL, nothing asked or opened', async () => {
    for (const values of [{ 'url-only': true, heading: 'B > 概要' }, { 'url-only': true, open: true, heading: 'B > 概要' }]) {
      const r = await show(values);
      assert.strictEqual(r.code, 0, JSON.stringify(r.out));
      assert.strictEqual(r.out.ok, true);
      assert.deepStrictEqual({ status: r.out.status, shown: r.out.shown, view: r.out.view }, { status: 'url', shown: false, view: 'main' });
      assert.strictEqual(r.out.url, buildUrl(9001, 'doc.md', '概要', 1));
      assert.strictEqual(r.posts.length + r.opened.length, 0);
    }
  });

  it('every success answers ok:true with a url and shown (the one success sign is ok:true)', async () => {
    for (const values of [{}, { open: true }, { 'url-only': true }, { popout: true, heading: 'B > 概要' }, { popout: true, 'url-only': true, heading: 'B > 概要' }]) {
      const r = await show(values);
      assert.strictEqual(r.code, 0, JSON.stringify(values));
      assert.strictEqual(r.out.ok, true);
      assert.strictEqual(typeof r.out.url, 'string');
      assert.strictEqual(typeof r.out.shown, 'boolean');
    }
  });
});

describe('C6 a folder default in a git repository or a plain folder, outside ~/projects', () => {
  let home;
  let presets;
  const exists = (p) => fs.access(p).then(() => true, () => false);

  before(async () => {
    home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-c6-')));
    presets = path.join(home, 'presets');
    await fs.mkdir(presets);
    await fs.writeFile(path.join(presets, 'minutes.css'), 'h1{color:green}');
    await fs.mkdir(path.join(home, 'work', 'repo', '.git'), { recursive: true });
    await fs.mkdir(path.join(home, 'work', 'repo', 'docs', 'sub'), { recursive: true });
    await fs.writeFile(path.join(home, 'work', 'repo', 'docs', 'sub', 'a.md'), '# a\n');
    await fs.mkdir(path.join(home, 'plain'), { recursive: true });
    await fs.mkdir(path.join(home, 'projects'), { recursive: true });
  });
  after(async () => { await fs.rm(home, { recursive: true, force: true }); });

  async function style(positionals) {
    const lines = [];
    const old = process.env.MDV_STYLES_DIR;
    process.env.MDV_STYLES_DIR = presets;
    try {
      const code = await runStyle({ values: { json: true }, positionals }, { write: (l) => lines.push(l), home });
      return { code, out: JSON.parse(lines[0]) };
    } finally {
      if (old === undefined) delete process.env.MDV_STYLES_DIR;
      else process.env.MDV_STYLES_DIR = old;
    }
  }

  it('a folder in a git repository outside ~/projects: written, and the .md below it gets that style', async () => {
    const docs = path.join(home, 'work', 'repo', 'docs');
    const r = await style([docs, 'minutes']);
    assert.strictEqual(r.code, 0, JSON.stringify(r.out));
    assert.strictEqual(r.out.effective, true);
    assert.deepStrictEqual(JSON.parse(await fs.readFile(path.join(docs, 'mdv.config.json'), 'utf-8')), { css: 'minutes' });
    const file = await style([path.join(docs, 'sub', 'a.md')]);
    assert.strictEqual(file.out.style, 'minutes');
    assert.strictEqual(file.out.styleReason, 'mdv.config.json');
  });

  it('a plain folder (no git) outside ~/projects: written (the folder itself)', async () => {
    const r = await style([path.join(home, 'plain'), 'minutes']);
    assert.strictEqual(r.code, 0, JSON.stringify(r.out));
    assert.strictEqual(await exists(path.join(home, 'plain', 'mdv.config.json')), true);
  });

  it('home itself, a folder above it and ~/projects itself: OUTSIDE_PROJECT, nothing written', async () => {
    for (const dir of [home, path.dirname(home), path.join(home, 'projects')]) {
      const before = await exists(path.join(dir, 'mdv.config.json'));
      const r = await style([dir, 'minutes']);
      assert.strictEqual(r.out.code, 'OUTSIDE_PROJECT', dir);
      assert.strictEqual(await exists(path.join(dir, 'mdv.config.json')), before);
    }
  });

  it('a folder named through a link into a git repository from elsewhere: OUTSIDE_PROJECT', async (t) => {
    await fs.mkdir(path.join(home, 'work', 'other', '.git'), { recursive: true });
    await fs.mkdir(path.join(home, 'work', 'other', 'x'), { recursive: true });
    if (!await link(t, path.join(home, 'work', 'other', 'x'), path.join(home, 'work', 'repo', 'toOther'))) return;
    const r = await style([path.join(home, 'work', 'repo', 'toOther'), 'minutes']);
    assert.strictEqual(r.out.code, 'OUTSIDE_PROJECT');
    assert.strictEqual(await exists(path.join(home, 'work', 'other', 'x', 'mdv.config.json')), false);
  });
});

describe('C7 PDF_FAILED says why in the JSON error', () => {
  let dir;
  before(async () => { dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-c7-'))); });
  after(async () => { await fs.rm(dir, { recursive: true, force: true }); });

  async function run(file, deps) {
    const lines = [];
    const origErr = console.error;
    console.error = () => {};
    try {
      const code = await runConvertJson(file, path.join(dir, 'out.pdf'), undefined, undefined, { write: (l) => lines.push(l), ...deps });
      return { code, out: JSON.parse(lines[0]) };
    } finally {
      console.error = origErr;
    }
  }

  it('a document: the tool\'s message is in error', async () => {
    const md = path.join(dir, 'a.md');
    await fs.writeFile(md, '# a\n');
    const r = await run(md, { exportMarkdownPdf: async () => { throw new Error('Could not find Chrome (ver. 131.0.6778.204)'); } });
    assert.strictEqual(r.code, 1);
    assert.strictEqual(r.out.code, 'PDF_FAILED');
    assert.match(r.out.error, /Could not find Chrome \(ver\. 131\.0\.6778\.204\)/);
  });

  it('a Marp deck: the tool\'s stderr is in error; a missing tool says how to install it', async () => {
    const md = path.join(dir, 'deck.md');
    await fs.writeFile(md, '---\nmarp: true\n---\n# s\n');
    const r = await run(md, { exportMarpPdf: async () => { const e = new Error('exit 1'); e.stderr = '[ERROR] Failed converting Markdown.'; throw e; } });
    assert.strictEqual(r.out.code, 'PDF_FAILED');
    assert.match(r.out.error, /Failed converting Markdown/);
    const missing = await run(md, { exportMarpPdf: async () => { const e = new Error('marp-cli is not installed'); e.code = 'PDF_TOOL_UNAVAILABLE'; throw e; } });
    assert.strictEqual(missing.out.code, 'PDF_FAILED');
    assert.match(missing.out.error, /marp-cli is not installed[\s\S]*npm install --include=optional/);
  });
});

describe('C2 a copy of default is a sample to edit, not an empty file', () => {
  let home;
  let presets;
  before(async () => {
    home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-c2-')));
    presets = path.join(home, 'presets');
  });
  after(async () => { await fs.rm(home, { recursive: true, force: true }); });

  async function make(name, values) {
    const lines = [];
    const code = await runStyles({ values: { json: true, from: 'default', ...values }, positionals: ['new', name] }, { write: (l) => lines.push(l), home, env: { MDV_STYLES_DIR: presets } });
    return { code, out: JSON.parse(lines[0]) };
  }
  const rules = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '').match(/[^{}]+\{[^{}]*:[^{}]*\}/g) || [];

  it('a document style: CSS rules for the body, headings and tables, and a PDF options file that exists', async () => {
    const r = await make('mine', {});
    assert.strictEqual(r.code, 0, JSON.stringify(r.out));
    const css = await fs.readFile(r.out.css, 'utf-8');
    assert.ok(rules(css).length > 5, css);
    for (const sel of [/\bbody\s*\{/, /\bh1\b/, /\btable\b/]) assert.match(css, sel);
    assert.ok(r.out.pdfOptions, 'pdfOptions');
    assert.strictEqual(typeof JSON.parse(await fs.readFile(r.out.pdfOptions, 'utf-8')).format, 'string');
  });

  it('a slide style (--slides): CSS rules for a slide (section)', async () => {
    const r = await make('deck', { slides: true });
    assert.strictEqual(r.code, 0, JSON.stringify(r.out));
    const css = await fs.readFile(r.out.css, 'utf-8');
    assert.ok(rules(css).length > 3, css);
    assert.match(css, /\bsection\s*\{/);
  });
});
