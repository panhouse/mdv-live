/**
 * 0.7.5: `mdv --version` and `mdv -l` load no Marp renderer and no server.
 *
 * Every mdv command used to load @marp-team/marp-core (and the whole
 * server) before parsing argv, about 0.1s on each call. Commands now load
 * them only when they render, export or serve.
 *
 * Red without the fix: the trace of loaded modules contains marp-core.
 *
 * markdown-it and `open` likewise: src/cli/show.js (imported for every
 * command) loaded both up front, about 11-14 ms on each call; they are now
 * loaded where they are used. Red without that: the trace contains them.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bin = path.join(repoRoot, 'bin', 'mdv.js');
const hook = path.join(repoRoot, 'tests', 'helpers', 'traceLoads.mjs');

describe('cli — light commands do not load marp-core', () => {
  let dir;
  before(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdv-light-')); });
  after(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  function loadsOf(args) {
    const file = path.join(dir, `trace-${args.join('_')}.txt`);
    fs.writeFileSync(file, '');
    // --import takes a URL: a bare C:\... path reads as the URL scheme "c:"
    const r = spawnSync(process.execPath, ['--import', pathToFileURL(hook).href, bin, ...args], {
      // empty PATH: `-l` finds no lsof and asks the default ports'
      // /api/info instead (src/cli/serverRegistry.js) — still no renderer
      env: { ...process.env, MDV_TRACE_FILE: file, PATH: dir },
      encoding: 'utf-8',
      timeout: 20000,
    });
    assert.strictEqual(r.status, 0, r.stderr);
    const loads = fs.readFileSync(file, 'utf-8').split('\n').filter(Boolean);
    assert.ok(loads.some((u) => u.endsWith('/src/cli/registry.js')), 'the trace saw the CLI load');
    return loads;
  }

  for (const args of [['--version'], ['--help'], ['-l']]) {
    it(`mdv ${args.join(' ')}`, () => {
      const heavy = loadsOf(args).filter((u) => u.includes('/@marp-team/') || u.endsWith('/src/server.js')
        || u.includes('/node_modules/markdown-it/') // only a heading/block lookup needs it (src/rendering/headings.js)
        || u.includes('/node_modules/open/')); // only opening a browser needs it (src/cli/show.js openInBrowser)
      assert.deepStrictEqual(heavy, []);
    });
  }
});
