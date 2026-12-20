/**
 * 0.6.18 agent-friendly `mdv convert`:
 * - named presets from a preset folder + their paired pdf-options
 * - positional input, `--css` alias, unknown options rejected
 * - `--json` one-line result on stdout
 *
 * PDF generation is mocked (no md-to-pdf / marp-cli). Each test names the
 * regression it guards.
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { deflateSync } from 'node:zlib';

import { convertToPdf, countPdfPages, runConvert, runConvertJson } from '../src/cli/convert.js';
import { commands, parseCommandArgs, UsageError } from '../src/cli/registry.js';
import { findPreset, listPresets, looksLikePresetName, pairedPdfOptions, presetDirs } from '../src/styles/presetDirs.js';

let dir;
let stylesDir;
let input;

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-agent-convert-'));
  stylesDir = path.join(dir, 'styles');
  await fs.mkdir(stylesDir);
  for (const name of ['report', 'onepager', 'onepager-fill', 'plain']) {
    await fs.writeFile(path.join(stylesDir, `${name}.css`), `/* ${name} */ body{}`);
  }
  await fs.writeFile(path.join(stylesDir, 'pdf-options.json'), '{"format":"A4","margin":{"top":"0"}}');
  await fs.writeFile(path.join(stylesDir, 'pdf-options-onepager.json'), '{"format":"A4","margin":{"top":"5mm"}}');
  input = path.join(dir, 'doc.md');
  await fs.writeFile(input, '# Doc\n\nbody\n');
});

after(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe('styles/presetDirs', () => {
  it('a value with a slash or .css is a path, never a preset name (project styles cannot shadow presets)', () => {
    assert.strictEqual(looksLikePresetName('report'), true);
    assert.strictEqual(looksLikePresetName('styles/report.css'), false);
    assert.strictEqual(looksLikePresetName('report.css'), false);
    assert.strictEqual(looksLikePresetName(''), false);
  });

  it('pairs pdf-options by name, then by dropping the last -part, then the generic file', () => {
    assert.strictEqual(pairedPdfOptions(stylesDir, 'onepager'), path.join(stylesDir, 'pdf-options-onepager.json'));
    // onepager-fill must use the onepager options (A4 5mm), not the generic margin-0 ones.
    assert.strictEqual(pairedPdfOptions(stylesDir, 'onepager-fill'), path.join(stylesDir, 'pdf-options-onepager.json'));
    assert.strictEqual(pairedPdfOptions(stylesDir, 'report'), path.join(stylesDir, 'pdf-options.json'));
  });

  it('MDV_STYLES_DIR comes first and missing folders are dropped', () => {
    const dirs = presetDirs({ env: { MDV_STYLES_DIR: stylesDir }, home: path.join(dir, 'no-home') });
    assert.deepStrictEqual(dirs, [stylesDir]);
  });

  it('findPreset / listPresets see the folder', () => {
    assert.strictEqual(findPreset('report', [stylesDir]).css, path.join(stylesDir, 'report.css'));
    assert.strictEqual(findPreset('nosuch', [stylesDir]), null);
    assert.deepStrictEqual(listPresets([stylesDir]).map((p) => p.name), ['onepager-fill', 'onepager', 'plain', 'report']);
  });
});

describe('convertToPdf with a named preset', () => {
  const seams = (calls) => ({
    findPreset: (name) => findPreset(name, [stylesDir]),
    listPresets: () => listPresets([stylesDir]),
    exportMarkdownPdf: async (inp, out, { styleConfig }) => { calls.push({ inp, out, styleConfig }); },
  });

  it('resolves --style <name> to the preset CSS and its paired pdf-options (used to fail: only "default" was a name)', async () => {
    const calls = [];
    const report = {};
    const code = await convertToPdf(input, undefined, 'onepager-fill', undefined, { ...seams(calls), report });
    assert.strictEqual(code, 0);
    assert.strictEqual(calls[0].styleConfig.stylesheet, path.join(stylesDir, 'onepager-fill.css'));
    assert.deepStrictEqual(calls[0].styleConfig.pdfOptions.margin, { top: '5mm' });
    assert.strictEqual(report.pdfOptions, path.join(stylesDir, 'pdf-options-onepager.json'));
  });

  it('an explicit --pdf-options wins over the preset pair', async () => {
    const calls = [];
    const code = await convertToPdf(input, undefined, 'onepager', path.join(stylesDir, 'pdf-options.json'), seams(calls));
    assert.strictEqual(code, 0);
    assert.deepStrictEqual(calls[0].styleConfig.pdfOptions.margin, { top: '0' });
  });

  it('an unknown preset name fails with exit 1 and never converts', async () => {
    const calls = [];
    const code = await convertToPdf(input, undefined, 'nosuch', undefined, seams(calls));
    assert.strictEqual(code, 1);
    assert.strictEqual(calls.length, 0);
  });

  it('JSON text passed as --pdf-options fails (exit 1) instead of converting with defaults', async () => {
    const calls = [];
    const code = await convertToPdf(input, undefined, undefined, '{"format":"A4"}', seams(calls));
    assert.strictEqual(code, 1);
    assert.strictEqual(calls.length, 0);
  });
});

describe('convert argument parsing', () => {
  it('rejects an unknown option (a guessed flag used to be dropped and the PDF came out unstyled)', () => {
    assert.throws(() => parseCommandArgs(commands.convert, [input, '--colour', 'x']), UsageError);
  });

  it('accepts the input as a positional and --css as --style', () => {
    const { values, positionals } = parseCommandArgs(commands.convert, [input, '--css', 'report', '--json']);
    assert.deepStrictEqual(positionals, [input]);
    assert.strictEqual(values.css, 'report');
    assert.strictEqual(values.json, true);
  });

  it('two inputs is a usage error, not a silent pick', async () => {
    await assert.rejects(() => runConvert({ values: {}, positionals: ['a.md', 'b.md'] }), UsageError);
    await assert.rejects(() => runConvert({ values: { input: 'a.md' }, positionals: ['b.md'] }), UsageError);
  });
});

describe('--json result', () => {
  // stdout is injected (deps.write): node --test itself reports over the
  // process's stdout, so patching process.stdout.write would capture it too.
  async function capture(fn) {
    const chunks = [];
    const origErr = console.error;
    console.error = () => {};
    try {
      const code = await fn((line) => chunks.push(line));
      return { code, out: chunks.join('') };
    } finally {
      console.error = origErr;
    }
  }

  it('prints exactly one parseable JSON line with output/style/fresh, and progress does not leak to stdout', async () => {
    const out = path.join(dir, 'json-out.pdf');
    const { code, out: stdout } = await capture((write) => runConvertJson(input, out, undefined, undefined, {
      write,
      exportMarkdownPdf: async (_i, o) => { console.log('progress noise'); await fs.writeFile(o, '%PDF-1.4\n1 0 obj <</Type /Page>> endobj\n2 0 obj <</Type /Pages>> endobj\n'); },
    }));
    assert.strictEqual(code, 0);
    const lines = stdout.trim().split('\n');
    assert.strictEqual(lines.length, 1);
    const result = JSON.parse(lines[0]);
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.output, out);
    assert.strictEqual(result.fresh, true);
    assert.strictEqual(result.pages, 1);
  });

  it('fresh is false when the PDF on disk was not written by this run (stale PDF looked like success)', async () => {
    const out = path.join(dir, 'stale.pdf');
    await fs.writeFile(out, '%PDF-1.4\n');
    const old = new Date(Date.now() - 60_000);
    await fs.utimes(out, old, old);
    const { code, out: stdout } = await capture((write) => runConvertJson(input, out, undefined, undefined, {
      write,
      exportMarkdownPdf: async () => { throw new Error('boom'); },
    }));
    assert.strictEqual(code, 1);
    const result = JSON.parse(stdout.trim());
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.fresh, false);
  });

  // Windows PowerShell 5.1 calls a stderr line from mdv.cmd (or node) a
  // NativeCommandError under `2>&1`: $? turns False, and with
  // $ErrorActionPreference='Stop' the script stops — on a PDF that was made.
  // So a success with --json says nothing on stderr; a failure keeps its
  // progress lines there, before the error.
  async function stderrOf(exportMarkdownPdf) {
    const errs = [];
    const origErr = console.error;
    console.error = (...args) => errs.push(args.join(' '));
    try {
      const code = await runConvertJson(input, path.join(dir, 'quiet.pdf'), undefined, undefined, { write: () => {}, exportMarkdownPdf });
      return { code, errs };
    } finally {
      console.error = origErr;
    }
  }

  it('a success says nothing on stderr (progress lines are dropped)', async () => {
    const { code, errs } = await stderrOf(async (_i, o) => { console.log('progress noise'); await fs.writeFile(o, '%PDF-1.4\n'); });
    assert.strictEqual(code, 0);
    assert.deepStrictEqual(errs, []);
  });

  it('a failure keeps its progress lines and the error on stderr', async () => {
    const { code, errs } = await stderrOf(async () => { console.log('progress noise'); throw new Error('boom'); });
    assert.strictEqual(code, 1);
    assert.ok(errs.some((l) => l.includes('progress noise')), errs.join('\n'));
    assert.ok(errs.some((l) => l.includes('boom')), errs.join('\n'));
  });

  it('countPdfPages counts /Type /Page but not /Pages, and says null rather than guessing', async () => {
    const p = path.join(dir, 'pages.pdf');
    await fs.writeFile(p, '<</Type /Pages>> <</Type /Page>> <</Type/Page>>');
    assert.strictEqual(await countPdfPages(p), 2);
    await fs.writeFile(p, 'compressed');
    assert.strictEqual(await countPdfPages(p), null);
  });

  it('countPdfPages also counts pages inside compressed object streams (marp-cli PDFs)', async () => {
    const p = path.join(dir, 'objstm.pdf');
    const packed = deflateSync(Buffer.from('<</Type /Pages /Count 3>> <</Type /Page>> <</Type /Page>> <</Type /Page>>', 'latin1'));
    await fs.writeFile(p, Buffer.concat([
      Buffer.from('%PDF-1.7\n5 0 obj\n<</Type /ObjStm /N 4 /Filter /FlateDecode>>\nstream\n', 'latin1'),
      packed,
      Buffer.from('\nendstream\nendobj\n', 'latin1'),
    ]));
    assert.strictEqual(await countPdfPages(p), 3);
  });
});
