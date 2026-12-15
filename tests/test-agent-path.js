/**
 * 0.8.0: fewer detours and dead ends for an AI agent driving mdv.
 *
 * C1  `mdv show --open` stops on an undecided style like `mdv pdf` does
 *     (STYLE_UNDECIDED + candidates + the next command); one --style is
 *     remembered, so the same command then shows it.
 *     Red without the fix: show --open answers shown:true over the
 *     built-in look while the project has styles/ to pick from.
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { runShow } from '../src/cli/show.js';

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
      env: { ...process.env, HOME: home, MDV_STYLES_DIR: presets },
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
