/**
 * 0.6.31 safety fixes (review of 0.6.29). Each test is a reproduction from
 * the review; it fails on 0.6.29.
 *
 *  3  a BOM before the front matter: the front matter showed as body text
 *     and its css: was not read
 *  4  served from a common parent (~/projects): the screen took the
 *     parent's mdv.config.json (another customer's style); the CLI did not
 *  5  `mdv pdf/convert -o` onto the input .md or a non-PDF file replaced it
 *  6  `mdv style <folder> --unset|<style>` with a broken state.json said
 *     "nothing was written" after rewriting mdv.config.json
 *  7  a state.json whose styles is not an object was dropped / not saved
 * 10  a styles.json entry with non-array aliases crashed the server
 *  ④  docs/agent.md as written: label 標準, a label with "/", show's code on
 *     a broken state.json, HEADING_AMBIGUOUS candidates, --block n index
 */

import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { renderMarkdown } from '../src/rendering/markdown.js';
import { readFrontMatter } from '../src/rendering/frontMatter.js';
import { resolveAutoStyle } from '../src/styles/autoStyle.js';
import { convertToPdf, runConvert } from '../src/cli/convert.js';
import { runStyle, runStyles } from '../src/cli/style.js';
import { resolveHeading, runShow } from '../src/cli/show.js';
import { createMdvServer } from '../src/server.js';
import { ERROR_STATUS } from '../src/utils/errors.js';

describe('0.6.31 safety fixes', () => {
  let home;
  let presets;
  let projects;
  const oldStylesDir = process.env.MDV_STYLES_DIR;
  const exists = (p) => fs.access(p).then(() => true, () => false);

  async function style(positionals, values = {}) {
    const lines = [];
    const code = await runStyle({ values: { json: true, ...values }, positionals }, { write: (l) => lines.push(l), home });
    assert.strictEqual(lines.length, 1, 'exactly one JSON line');
    return { code, out: JSON.parse(lines[0]) };
  }

  async function show(file, values = {}, deps = {}) {
    const lines = [];
    const code = await runShow({ values: { json: true, ...values }, positionals: [file] }, {
      home,
      write: (l) => lines.push(l),
      discoverServers: async () => [{ port: 1, root: projects, version: '9.9.9', features: ['show-reply'] }],
      styleChoices: () => [],
      ...deps,
    });
    return { code, out: JSON.parse(lines[0]) };
  }

  before(async () => {
    home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-safety-')));
    presets = path.join(home, 'presets');
    projects = path.join(home, 'projects');
    process.env.MDV_STYLES_DIR = presets;
  });
  after(async () => {
    if (oldStylesDir === undefined) delete process.env.MDV_STYLES_DIR;
    else process.env.MDV_STYLES_DIR = oldStylesDir;
    await fs.rm(home, { recursive: true, force: true });
  });
  beforeEach(async () => {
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

  it('3: a BOM before the front matter — hidden on screen and its css: is read', async () => {
    const text = '﻿---\nsource: B/private.md\ncss: red\n---\n# 公開資料\n';
    const html = renderMarkdown(text);
    assert.ok(!html.includes('private.md'), 'front matter must not be on screen');
    assert.ok(html.includes('公開資料'));
    assert.strictEqual(readFrontMatter(text).css, 'red');
    const md = path.join(projects, 'A', 'doc.md');
    assert.strictEqual(resolveAutoStyle(md, text, { home }).source, 'front-matter');
  });

  it('4: served from ~/projects, a project .md never takes the parent\'s mdv.config.json (screen = CLI)', async () => {
    await fs.writeFile(path.join(projects, 'A', 'red.css'), 'h1::before{content:"A社御中 "}\n');
    await fs.writeFile(path.join(projects, 'mdv.config.json'), '{"css":"A/red.css"}\n');
    const md = path.join(projects, 'B', 'doc.md');
    const screen = resolveAutoStyle(md, '# B\n', { home, serverRoot: projects });
    const cli = resolveAutoStyle(md, '# B\n', { home });
    assert.strictEqual(screen.source, 'default');
    assert.deepStrictEqual(screen, cli);
    // a front matter path into another project is refused on screen too (as in the CLI)
    const fm = resolveAutoStyle(md, '---\ncss: ../A/red.css\n---\n# B\n', { home, serverRoot: projects });
    assert.strictEqual(fm.code, 'STYLE_NOT_FOUND');
  });

  it('5: -o onto the input .md or a non-PDF file is refused and the file is kept', async () => {
    assert.ok(ERROR_STATUS.OUTPUT_INVALID, 'OUTPUT_INVALID is a known code');
    const md = path.join(projects, 'A', 'doc.md');
    const css = path.join(projects, 'A', 'existing.css');
    await fs.writeFile(css, 'h1{}\n');
    const exportMarkdownPdf = async (_in, out) => { await fs.writeFile(out, '%PDF-1.4 fake'); };
    for (const out of [md, css, path.join(projects, 'A', 'mdv.config.json'), path.join(projects, 'A', 'noext')]) {
      const before = await fs.readFile(out, 'utf-8').catch(() => null);
      const report = {};
      const code = await convertToPdf(md, out, undefined, undefined, { exportMarkdownPdf, report });
      assert.strictEqual(code, 1, out);
      assert.strictEqual(report.code, 'OUTPUT_INVALID', out);
      assert.strictEqual(await fs.readFile(out, 'utf-8').catch(() => null), before, `${out} untouched`);
    }
    // `mdv pdf -o x.md --style red` remembers nothing
    const lines = [];
    const origWrite = process.stdout.write;
    process.stdout.write = (l) => { lines.push(String(l)); return true; };
    let code;
    try {
      code = await runConvert({ values: { json: true, output: md, style: 'red' }, positionals: [md] }, { auto: true });
    } finally {
      process.stdout.write = origWrite;
    }
    assert.notStrictEqual(code, 0);
    assert.strictEqual(JSON.parse(lines[0]).code, 'OUTPUT_INVALID');
    assert.strictEqual(await exists(path.join(projects, 'A', '.mdv', 'state.json')), false);
  });

  it('6: `mdv style <folder> --unset|<style>` with a broken state.json fails before writing mdv.config.json', async () => {
    const dir = path.join(projects, 'A');
    await fs.mkdir(path.join(dir, '.mdv'));
    await fs.writeFile(path.join(dir, '.mdv', 'state.json'), '{');
    const config = path.join(dir, 'mdv.config.json');
    for (const args of [[[dir], { unset: true }], [[dir, 'blue'], {}]]) {
      await fs.writeFile(config, '{"css":"red"}\n');
      const { code, out } = await style(...args);
      assert.strictEqual(code, 1);
      assert.strictEqual(out.code, 'STATE_INVALID');
      assert.strictEqual(await fs.readFile(config, 'utf-8'), '{"css":"red"}\n');
    }
  });

  it('7: a state.json whose styles is not an object is STATE_INVALID and kept as it was', async () => {
    const state = path.join(projects, 'A', '.mdv', 'state.json');
    await fs.mkdir(path.dirname(state));
    for (const text of ['{"styles":"KEEP"}\n', '{"styles":[]}\n']) {
      await fs.writeFile(state, text);
      const { code, out } = await style([path.join(projects, 'A', 'doc.md'), 'red']);
      assert.strictEqual(code, 1, text);
      assert.strictEqual(out.code, 'STATE_INVALID', text);
      assert.strictEqual(await fs.readFile(state, 'utf-8'), text);
    }
  });

  it('10: a styles.json with non-array aliases is CATALOG_INVALID; the server keeps running', async () => {
    await fs.writeFile(path.join(presets, 'styles.json'), '{"red":{"label":"提案書","aliases":{}}}\n');
    const md = path.join(projects, 'A', 'doc.md');
    const content = '---\ncss: 提案書\n---\n# 公開\n';
    await fs.writeFile(md, content);
    assert.strictEqual(resolveAutoStyle(md, content, { home }).code, 'CATALOG_INVALID');
    assert.strictEqual((await style([md, '提案書'])).out.code, 'CATALOG_INVALID');

    const server = createMdvServer({ rootDir: path.join(projects, 'A'), port: 0 });
    const { port } = await server.start();
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/doc-style?path=doc.md`);
      const body = await res.json();
      assert.strictEqual(body.ok, false);
      assert.strictEqual(body.code, 'CATALOG_INVALID');
      const info = await fetch(`http://127.0.0.1:${port}/api/info`);
      assert.strictEqual(info.status, 200);
    } finally {
      await server.stop();
    }
  });

  it('④ the default\'s label 標準 and a label with "/" both select (as listed by mdv styles)', async () => {
    const md = path.join(projects, 'A', 'doc.md');
    const std = await style([md, '標準']);
    assert.strictEqual(std.code, 0, JSON.stringify(std.out));
    assert.strictEqual(std.out.style, 'default');

    const lines = [];
    const made = await runStyles({ values: { json: true, from: 'red', label: '提案/報告' }, positionals: ['new', 'copy'] }, { write: (l) => lines.push(l), home, env: { MDV_STYLES_DIR: presets } });
    assert.strictEqual(made, 0, lines[0]);
    const byLabel = await style([md, '提案/報告']);
    assert.strictEqual(byLabel.code, 0, JSON.stringify(byLabel.out));
    assert.strictEqual(byLabel.out.style, 'copy');
    // and as a front matter css:
    assert.strictEqual(resolveAutoStyle(md, '---\ncss: 提案/報告\n---\n# x\n', { home }).name, 'copy');
  });

  it('④ a broken state.json: `mdv show` says STATE_INVALID (as `mdv pdf` does)', async () => {
    await fs.mkdir(path.join(projects, 'A', '.mdv'));
    await fs.writeFile(path.join(projects, 'A', '.mdv', 'state.json'), '{');
    const { code, out } = await show(path.join(projects, 'A', 'doc.md'));
    assert.strictEqual(code, 1);
    assert.strictEqual(out.code, 'STATE_INVALID');
  });

  it('④ a HEADING_AMBIGUOUS candidate is accepted by --heading as given', async () => {
    const content = '# A\n## 概要\n# B\n## 概要\n';
    assert.throws(() => resolveHeading(content, '概要'), (e) => e.code === 'HEADING_AMBIGUOUS' && e.extra.candidates.includes('A > 概要'));
    const h = resolveHeading(content, 'A > 概要');
    assert.deepStrictEqual(h.path.map((x) => x[1]), ['A', '概要']);
    assert.strictEqual(resolveHeading(content, 'B > 概要').path[0][1], 'B');
    // the pop-out takes it; 0.8.0: the main window too (told which of the same-named ones)
    const md = path.join(projects, 'A', 'doc.md');
    await fs.writeFile(md, content);
    const posts = [];
    const fetchJson = async (_u, init) => { posts.push(JSON.parse(init.body)); return { status: 200, body: { ok: true } }; };
    const pop = await show(md, { heading: 'B > 概要', popout: true }, { fetchJson });
    assert.strictEqual(pop.code, 0, JSON.stringify(pop.out));
    const discoverServers = async () => [{ port: 1, root: projects, version: '9.9.9', features: ['show-reply', 'heading-index'] }];
    const main = await show(md, { heading: 'B > 概要', open: true }, { fetchJson, discoverServers });
    assert.strictEqual(main.code, 0, JSON.stringify(main.out));
    assert.strictEqual(posts.at(-1).headingIndex, 1);
  });

  it('9: a reused server that finds styles elsewhere than this command is a warning in the JSON', async () => {
    const md = path.join(projects, 'A', 'doc.md');
    const server = (styleDirs) => async () => [{ port: 1, root: projects, version: '9.9.9', features: ['show-reply'], styleDirs }];
    const other = await show(md, {}, { discoverServers: server([path.join(home, 'elsewhere')]) });
    assert.strictEqual(other.code, 0);
    assert.match(other.out.warning, /elsewhere/);
    const same = await show(md, {}, { discoverServers: server([presets]) });
    assert.strictEqual(same.out.warning, undefined);
  });

  it('④ `--popout --block 2` answers block.index 2', async () => {
    const md = path.join(projects, 'A', 'doc.md');
    await fs.writeFile(md, '## A\n```\nfirst\n```\n## B\n```\nsecond\n```\n');
    const fetchJson = async () => ({ status: 200, body: { ok: true } });
    const { code, out } = await show(md, { popout: true, block: '2' }, { fetchJson });
    assert.strictEqual(code, 0, JSON.stringify(out));
    assert.strictEqual(out.block.index, 2);
    assert.strictEqual(out.block.firstLine, 'second');
  });
});
