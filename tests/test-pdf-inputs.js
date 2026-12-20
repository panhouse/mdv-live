/**
 * Document PDFs: inputs that must not break the PDF or what is around it
 * (found by review before 0.9.0, each reproduced first).
 *
 * 1. a `path` in the PDF options made the browser write the PDF itself —
 *    onto the md when it named the md. The PDF is written in one place only.
 * 2. `<img name="images">` (or fonts / querySelectorAll) replaces that
 *    property of `document` (HTML named access) and the wait before
 *    printing threw.
 * 3. `--json`: a Puppeteer config file that logs with console.info put a
 *    line before the JSON on stdout (0.8.3 ran the PDF in a child process).
 * 4. an output name near the 255-byte limit failed (ENAMETOOLONG) because
 *    the temporary name was the output name plus a prefix.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/mdv.js', import.meta.url));
const PDF_TEST_TIMEOUT_MS = 90000;

function mdv(cwd, args) {
  const r = spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: 'utf-8', timeout: 80000 });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

function json(r) {
  try {
    return JSON.parse(r.stdout);
  } catch {
    assert.fail(`stdout is not one JSON value (exit ${r.status}):\n${r.stdout}\n--- stderr:\n${r.stderr}`);
  }
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = (c ^ buf[i]) >>> 0;
    for (let j = 0; j < 8; j++) c = (c & 1) ? ((c >>> 1) ^ 0xedb88320) >>> 0 : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePng(w, h) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc(h * (1 + w * 3));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

function pdfImageSizes(buf) {
  const text = buf.toString('latin1');
  const sizes = [];
  for (const m of text.matchAll(/\/Subtype\s*\/Image/g)) {
    const dict = text.slice(text.lastIndexOf(' obj', m.index), text.indexOf('stream', m.index));
    const w = /\/Width\s+(\d+)/.exec(dict);
    const h = /\/Height\s+(\d+)/.exec(dict);
    if (w && h) sizes.push(`${w[1]}x${h[1]}`);
  }
  return sizes;
}

async function tempDir(t, name) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `mdv-${name}-`));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

describe('document PDF: inputs that must not break it', () => {
  // 1. `--pdf-options` (a JSON file given on the command line)
  it('a `path` in --pdf-options writes nothing there; the md stays, the PDF goes to -o', { timeout: PDF_TEST_TIMEOUT_MS }, async (t) => {
    const dir = await tempDir(t, 'pdfopt-path');
    await fs.mkdir(path.join(dir, 'docs', 'docs'), { recursive: true });
    const md = '# 原稿\n\n本文。\n';
    await fs.writeFile(path.join(dir, 'docs', 'a.md'), md);
    await fs.writeFile(path.join(dir, 'opts.json'), JSON.stringify({ path: 'docs/a.md' }));
    const r = mdv(dir, ['convert', 'docs/a.md', '-o', 'result.pdf', '--pdf-options', 'opts.json', '--json']);
    assert.strictEqual(json(r).ok, true, r.stderr);
    assert.strictEqual(await fs.readFile(path.join(dir, 'docs', 'a.md'), 'utf-8'), md, 'the md must not be overwritten');
    assert.deepStrictEqual(await fs.readdir(path.join(dir, 'docs', 'docs')), [], 'nothing may be written where `path` points');
    assert.strictEqual((await fs.readFile(path.join(dir, 'result.pdf'))).subarray(0, 4).toString(), '%PDF');
  });

  // 1. the front matter's `pdf-options:` (read by `mdv pdf`)
  it('a `path` in the front matter\'s pdf-options writes nothing there', { timeout: PDF_TEST_TIMEOUT_MS }, async (t) => {
    const dir = await tempDir(t, 'fm-path');
    const md = '---\ncss: default\npdf-options: opts.json\n---\n\n# 原稿\n';
    await fs.writeFile(path.join(dir, 'a.md'), md);
    await fs.writeFile(path.join(dir, 'opts.json'), JSON.stringify({ format: 'A4', path: 'a.md' }));
    const r = mdv(dir, ['pdf', 'a.md', '-o', 'out.pdf', '--json']);
    assert.strictEqual(json(r).ok, true, r.stderr);
    assert.strictEqual(await fs.readFile(path.join(dir, 'a.md'), 'utf-8'), md, 'the md must not be overwritten');
    assert.strictEqual((await fs.readFile(path.join(dir, 'out.pdf'))).subarray(0, 4).toString(), '%PDF');
  });

  // 2.
  for (const name of ['images', 'fonts', 'querySelectorAll']) {
    it(`an image named "${name}" is printed like any other`, { timeout: PDF_TEST_TIMEOUT_MS }, async (t) => {
      const { exportMarkdownPdf } = await import('../src/services/pdf.js');
      const dir = await tempDir(t, `named-${name}`);
      await fs.writeFile(path.join(dir, 'a.png'), makePng(57, 19));
      await fs.writeFile(path.join(dir, 'a.md'), `# Report\n\n<img name="${name}" src="a.png">\n`);
      const out = path.join(dir, 'a.pdf');
      await exportMarkdownPdf(path.join(dir, 'a.md'), out);
      const sizes = pdfImageSizes(await fs.readFile(out));
      assert.ok(sizes.includes('57x19'), `the image must be in the PDF at 57x19; got [${sizes.join(', ')}]`);
    });
  }

  // 2b. the wait reads Document.prototype; a script in the md can hide that name
  it('a script in the md that declares its own Document does not fail the PDF', { timeout: PDF_TEST_TIMEOUT_MS }, async (t) => {
    const { exportMarkdownPdf } = await import('../src/services/pdf.js');
    const dir = await tempDir(t, 'own-document');
    await fs.writeFile(path.join(dir, 'a.png'), makePng(57, 19));
    await fs.writeFile(path.join(dir, 'a.md'), '# Report\n\n<script>class Document {}</script>\n\n<img src="a.png">\n');
    const out = path.join(dir, 'a.pdf');
    await exportMarkdownPdf(path.join(dir, 'a.md'), out);
    const sizes = pdfImageSizes(await fs.readFile(out));
    assert.ok(sizes.includes('57x19'), `the image must be in the PDF at 57x19; got [${sizes.join(', ')}]`);
  });

  // 3. `mdv convert --json` and `mdv pdf --json` (the same JSON path)
  for (const cmd of ['convert', 'pdf']) {
    it(`mdv ${cmd} --json: a Puppeteer config file's console.info stays off stdout`, { timeout: PDF_TEST_TIMEOUT_MS }, async (t) => {
      const dir = await tempDir(t, `rc-${cmd}`);
      await fs.writeFile(path.join(dir, 'a.md'), '# a\n');
      await fs.writeFile(path.join(dir, '.puppeteerrc.cjs'),
        "console.info('Loading Puppeteer configuration');\nconsole.warn('a warning');\nconsole.debug('a debug line');\nmodule.exports = {};\n");
      const r = mdv(dir, [cmd, 'a.md', '--json']);
      assert.strictEqual(json(r).ok, true, r.stderr);
      assert.strictEqual(r.stdout.trim().split('\n').length, 1, `stdout must be the JSON line only:\n${r.stdout}`);
      assert.strictEqual(r.stderr, '', 'a success says nothing on stderr (0.8.4)');
    });
  }

  // 4.
  it('an output name of 244 bytes works (the temporary name is kept under 255 bytes)', { timeout: PDF_TEST_TIMEOUT_MS, skip: process.platform === 'win32' && 'Windows limits the whole path (260 characters), not one name, in the temp folder used here' }, async (t) => {
    const dir = await tempDir(t, 'longname');
    await fs.writeFile(path.join(dir, 'a.md'), '# a\n');
    const name = `${'0'.repeat(240)}.pdf`;
    const r = mdv(dir, ['convert', 'a.md', '-o', name, '--json']);
    assert.strictEqual(json(r).ok, true, json(r).error);
    assert.strictEqual((await fs.readFile(path.join(dir, name))).subarray(0, 4).toString(), '%PDF');
    assert.deepStrictEqual((await fs.readdir(dir)).sort(), ['a.md', name].sort(), 'no temporary file is left');
  });
});
