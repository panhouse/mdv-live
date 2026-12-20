/**
 * Tests for PDF export route.
 *
 * Web UI dispatch (in app.js print()):
 * - Marp file → server-side `marp-cli`
 * - Markdown with PDF options JSON applied → server-side own renderer (marked +
 *   puppeteer, src/services/pdf.js; md-to-pdf until 0.8.3) (this test path)
 * - Markdown with CSS-only or no Style → browser print dialog (window.print, no API call)
 * - サーバー endpoint 自体は 「JSON 有無に関わらず markdown を渡せば PDF を返す」
 *   実装 (CLI mdv convert / 直接 API call 経路で意味あり)
 *
 * Regression target:
 * - 0.5.8 で markdown 経路が `npx md-to-pdf` で stdin pipe ハングしていた
 *   → 0.5.9 で spawn + stdio:'ignore' に修正、現在は lazy resolution
 * - 0.5.10 marp の hoist 罠 → require.resolve('@marp-team/marp-cli/package.json')
 * - 0.5.11 marp top-level resolve がサーバー起動を壊す → lazy 化 + 503 fallback
 * - 0.5.13 codex round 1 [P1] md-to-pdf workspace 汚染 → temp copy 化
 * - 0.5.13 codex round 1 [P2] symlink で root 外読み取り → realpath 検証
 * - 0.5.13 codex round 2 [P2] response body drain 不足で test runner cancel
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { startTestServer } from './helpers/server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// CRC32 pure JS (Node 18 互換: zlib.crc32 は Node 22+ なので使えない)
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = (c ^ buf[i]) >>> 0;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) ? ((c >>> 1) ^ 0xedb88320) : (c >>> 1);
      c = c >>> 0;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** 有効な RGB PNG (赤一色) を生成 — asset 解決テスト用. */
function makeRedPng(w, h) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const body = Buffer.concat([t, data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    const off = y * (1 + w * 3);
    raw[off] = 0;
    for (let x = 0; x < w; x++) {
      raw[off + 1 + x * 3] = 0xff;
      raw[off + 2 + x * 3] = 0x00;
      raw[off + 3 + x * 3] = 0x00;
    }
  }
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const PDF_TEST_TIMEOUT_MS = 60000;

/**
 * Pixel sizes of the image XObjects in a PDF (`WxH` strings). A relative
 * image that failed to load still leaves an image in the PDF (Chrome's small
 * broken-image icon), so "has an image" is not enough — look for the
 * source image's own size.
 */
function pdfImageSizes(buf) {
  const text = buf.toString('latin1');
  const sizes = [];
  for (const m of text.matchAll(/\/Subtype\s*\/Image/g)) {
    // the object's dictionary: from its " obj" to its "stream"
    const start = text.lastIndexOf(' obj', m.index);
    const end = text.indexOf('stream', m.index);
    const dict = text.slice(start, end === -1 ? undefined : end);
    const w = /\/Width\s+(\d+)/.exec(dict);
    const h = /\/Height\s+(\d+)/.exec(dict);
    if (w && h) sizes.push(`${w[1]}x${h[1]}`);
  }
  return sizes;
}

const PLAIN_MD = `# Plain Markdown Test

Hello, world.

- item 1
- item 2
`;

const MARP_MD = `---
marp: true
---

# Marp Test

Hello.

---

## Slide 2
`;

describe('PDF Export API', () => {
  let ctx;

  before(async () => {
    ctx = await startTestServer({
      files: {
        'plain.md': PLAIN_MD,
        'marp.md': MARP_MD,
        'subdir/': null,
      },
    });
  });

  after(async () => {
    if (ctx) await ctx.stop();
  });

  it('POST /api/pdf/export returns 400 without filePath', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/pdf/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' },
      body: JSON.stringify({}),
    });
    assert.strictEqual(res.status, 400);
  });

  it('POST /api/pdf/export rejects cross-origin requests (Origin guard)', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/pdf/export`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Origin': 'http://evil.example',
      },
      body: JSON.stringify({ filePath: 'plain.md' }),
    });
    assert.strictEqual(res.status, 403);
    const data = await res.json();
    assert.strictEqual(data.code, 'ORIGIN_REJECTED');
  });

  it('POST /api/pdf/export returns 403 for path traversal', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/pdf/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' },
      body: JSON.stringify({ filePath: '../../../etc/passwd' }),
    });
    assert.strictEqual(res.status, 403);
  });

  it('POST /api/pdf/export returns 404 for missing file', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/pdf/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' },
      body: JSON.stringify({ filePath: 'no-such-file.md' }),
    });
    assert.strictEqual(res.status, 404);
  });

  // Regression: codex round 3 P2 — fs.readFile が try 外で directory 指定時に
  // unhandled rejection になり 500 が返らず Express デフォルトエラーに陥っていた
  it('POST /api/pdf/export returns 404 (controlled JSON) for directory path', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/pdf/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' },
      body: JSON.stringify({ filePath: 'subdir' }),
    });
    assert.strictEqual(res.status, 404);
    const data = await res.json();
    assert.match(data.error, /not found/i);
  });

  // Regression: 0.5.11 で marp 実行ファイルを `node_modules/.bin/marp` 直叩きで
  // 解決していたため fresh install (npm hoisting) で ENOENT。0.5.12 で
  // require.resolve('@marp-team/marp-cli/package.json') から bin スクリプトを
  // 解決する方式に変更
  it('marp-cli bin entry resolves to an existing file', async () => {
    const { createRequire } = await import('node:module');
    const require = createRequire(import.meta.url);
    const pkgPath = require.resolve('@marp-team/marp-cli/package.json');
    const pkg = require('@marp-team/marp-cli/package.json');
    const binRel = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.marp;
    assert.ok(binRel, 'marp-cli should declare a marp bin entry');
    const binAbs = path.join(path.dirname(pkgPath), binRel);
    const stat = await fs.stat(binAbs);
    assert.ok(stat.isFile(), `bin file should exist: ${binAbs}`);
  });

  // Regression: 0.5.12 P1 — marp resolution は import 時ではなく request 処理時に
  // 行うこと (optionalDependency 欠如でサーバー全体が起動不能になる事故を防ぐ)
  it('importing src/api/pdf.js does not throw even when marp resolution would fail at call time', async () => {
    const mod = await import('../src/api/pdf.js');
    assert.strictEqual(typeof mod.setupPdfRoutes, 'function');
  });

  // Regression: 0.5.15 — services 経由でも import-time に resolve されない
  // (optional dep が欠ける環境でも import が成功すること)
  it('importing src/services/pdf.js does not throw and exports the helpers', async () => {
    const mod = await import('../src/services/pdf.js');
    assert.strictEqual(typeof mod.exportMarpPdf, 'function');
    assert.strictEqual(typeof mod.exportMarkdownPdf, 'function');
    assert.strictEqual(typeof mod.resolvePkgBin, 'function');
  });

  // Regression: 0.5.15 — bin/mdv.js が npx を経由していないこと
  // (registry 依存・遅延・バージョン揺れを排除)
  it('bin/mdv.js does not invoke npx for PDF tooling', async () => {
    const cliText = await fs.readFile(
      path.join(__dirname, '..', 'bin/mdv.js'),
      'utf-8',
    );
    // execFileSync('npx', ...) や spawnSync('npx', ...) が残っていないこと
    assert.doesNotMatch(cliText, /\b(execFileSync|spawnSync|exec)\s*\(\s*['"]npx['"]/);
  });

  // Regression: 0.5.13 codex round 1 [P1] — md-to-pdf CLI はソース隣に
  // foo.pdf を書く挙動。既存 foo.pdf があると上書きされ、その後 temp に
  // rename されるとワークスペースから消える事故。JS API 利用 + writeFile
  // 直書きでワークスペースに一切触れないことを担保
  it('POST /api/pdf/export does not touch the source directory (no foo.pdf created)', { timeout: PDF_TEST_TIMEOUT_MS }, async () => {
    const sentinel = path.join(ctx.rootDir, 'plain.pdf');
    const sentinelBefore = await fs.readFile(sentinel).catch(() => null);
    assert.strictEqual(sentinelBefore, null, 'fixture should not pre-exist plain.pdf');

    const res = await fetch(`${ctx.baseUrl}/api/pdf/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' },
      body: JSON.stringify({ filePath: 'plain.md' }),
    });
    assert.strictEqual(res.status, 200);
    // 200 binary response の body を drain しないと undici socket が開いたまま
    // server の download callback が完了せず Node test runner がハングする
    // (codex round 2 P2 の指摘)
    await res.arrayBuffer();

    // ソース dir に plain.pdf が生成されていないこと
    const after = await fs.readFile(sentinel).catch(() => null);
    assert.strictEqual(after, null, 'workspace must not have plain.pdf after export');
  });

  // Regression: 0.5.13 codex round 1 [P2] — markdown 経路は realpath 検証なし
  // で symlink target が root 外を指していても読み取り PDF 化していた
  it('POST /api/pdf/export rejects symlink that points outside rootDir', async () => {
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-outside-'));
    try {
      const secret = path.join(outside, 'secret.md');
      await fs.writeFile(secret, '# Secret outside root\n');
      const linkPath = path.join(ctx.rootDir, 'leak.md');
      try {
        await fs.symlink(secret, linkPath);
      } catch (err) {
        if (err.code === 'EPERM') return; // skip on platforms without symlink perms
        throw err;
      }
      try {
        const res = await fetch(`${ctx.baseUrl}/api/pdf/export`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' },
          body: JSON.stringify({ filePath: 'leak.md' }),
        });
        assert.strictEqual(res.status, 403, `symlink to outside should be denied; got ${res.status}`);
      } finally {
        await fs.unlink(linkPath).catch(() => {});
      }
    } finally {
      await fs.rm(outside, { recursive: true, force: true });
    }
  });

  // Regression: 0.5.15 codex round 1 + round 2 [P2] —
  //   round 1: temp dir copy で相対 asset 参照が壊れる
  //   round 2: --basedir だけでは md-to-pdf が input path から URL を逆算する
  //            ため input が basedir 外 (temp) なら asset ロード失敗
  // 解決: source dir 内に隠し一意名 (`.mdv-pdf-tmp.<stamp>.md`) で copy し、
  //       md-to-pdf を source dir で実行 → asset 相対参照が解決される。
  //       完了時に隠し md / 隠し pdf を unlink で削除し source dir 汚染なし
  it('exportMarkdownPdf preserves source-relative assets', { timeout: PDF_TEST_TIMEOUT_MS }, async () => {
    const { exportMarkdownPdf } = await import('../src/services/pdf.js');
    const sourceDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-asset-test-'));
    try {
      // 既存ファイル列挙 (cleanup 確認用)
      const before = (await fs.readdir(sourceDir)).sort();

      // 有効な 300x120 RGB PNG を生成 (壊れた絵の寸法と取り違えない大きさ)
      const pngBytes = makeRedPng(300, 120);
      const imgRel = 'images/logo.png';
      await fs.mkdir(path.join(sourceDir, 'images'));
      await fs.writeFile(path.join(sourceDir, imgRel), pngBytes);
      const mdPath = path.join(sourceDir, 'doc.md');
      await fs.writeFile(mdPath, `# Hi\n\n![logo](${imgRel})\n`);
      const outPath = path.join(os.tmpdir(), `mdv-out-${process.pid}-${Date.now()}.pdf`);

      await exportMarkdownPdf(mdPath, outPath);

      const buf = await fs.readFile(outPath);
      assert.strictEqual(buf.slice(0, 4).toString(), '%PDF');

      // 元の PNG の寸法の image XObject が PDF に在る事で確認
      // (読めなかった時も Chrome の壊れた絵が image として入るので、
      //  /Subtype /Image の有無だけでは緑のままになる)
      const sizes = pdfImageSizes(buf);
      assert.ok(sizes.includes('300x120'),
        `PDF should embed the relative PNG at its own size 300x120; got [${sizes.join(', ')}]`);

      // cleanup 確認: 隠し md / 隠し pdf が source dir に残っていないこと
      const after = (await fs.readdir(sourceDir)).sort();
      const newFiles = after.filter((f) => !before.includes(f) && f !== 'images' && f !== 'doc.md');
      assert.deepStrictEqual(newFiles, [], `temp files leaked into source dir: ${newFiles.join(', ')}`);

      await fs.unlink(outPath).catch(() => {});
    } finally {
      await fs.rm(sourceDir, { recursive: true, force: true });
    }
  });

  // Regression: with md-to-pdf (until 0.8.3) a md reached through a
  // symlinked folder printed broken-image icons for its relative images and
  // still answered ok:true. The page server's root is now the md's folder as
  // given, so the link path and the real path cannot disagree.
  it('exportMarkdownPdf keeps relative images when the folder is reached through a symlink', { timeout: PDF_TEST_TIMEOUT_MS }, async (t) => {
    const { exportMarkdownPdf } = await import('../src/services/pdf.js');
    const realDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-link-real-'));
    const linkDir = `${realDir}-link`;
    try {
      try {
        await fs.symlink(realDir, linkDir, 'dir');
      } catch (err) {
        if (err.code === 'EPERM' || err.code === 'EACCES') {
          t.skip(`cannot create a directory symlink here (${err.code}); the symlinked-folder case is not checked`);
          return;
        }
        throw err;
      }
      await fs.writeFile(path.join(realDir, 'pic.png'), makeRedPng(300, 120));
      await fs.writeFile(path.join(realDir, 'doc.md'), '# Hi\n\n![alt](./pic.png)\n');
      const outPath = path.join(realDir, 'out.pdf');

      await exportMarkdownPdf(path.join(linkDir, 'doc.md'), outPath);

      const sizes = pdfImageSizes(await fs.readFile(outPath));
      assert.ok(sizes.includes('300x120'),
        `the relative PNG must load through the symlinked folder; got [${sizes.join(', ')}]`);
    } finally {
      await fs.unlink(linkDir).catch(() => {});
      await fs.rm(realDir, { recursive: true, force: true });
    }
  });

  // md-to-pdf needed a hidden copy of the md next to it: a md in a
  // read-only folder could not be made into a PDF at all.
  it('exportMarkdownPdf: a md in a read-only folder prints to another folder; the folder is untouched', { timeout: PDF_TEST_TIMEOUT_MS, skip: process.platform === 'win32' && 'chmod does not make a folder read-only on Windows' }, async () => {
    const { exportMarkdownPdf } = await import('../src/services/pdf.js');
    const top = await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-readonly-'));
    const src = path.join(top, 'src');
    try {
      await fs.mkdir(src);
      await fs.writeFile(path.join(src, 'image.png'), makeRedPng(51, 21));
      await fs.writeFile(path.join(src, 'doc.md'), '# Read only\n\n![x](image.png)\n');
      await fs.chmod(src, 0o555);
      const outPath = path.join(top, 'out', 'doc.pdf');
      await fs.mkdir(path.dirname(outPath));
      await exportMarkdownPdf(path.join(src, 'doc.md'), outPath);
      const sizes = pdfImageSizes(await fs.readFile(outPath));
      assert.ok(sizes.includes('51x21'), `the image must be in the PDF at 51x21; got [${sizes.join(', ')}]`);
      assert.deepStrictEqual((await fs.readdir(src)).sort(), ['doc.md', 'image.png']);
    } finally {
      await fs.chmod(src, 0o755).catch(() => {});
      await fs.rm(top, { recursive: true, force: true });
    }
  });

  // A failed export must leave the PDF that was already there as it was
  // (the new PDF goes to a temporary name and replaces it only when done).
  it('exportMarkdownPdf: a failure while printing keeps the earlier PDF and leaves no temp file', { timeout: PDF_TEST_TIMEOUT_MS }, async () => {
    const { exportMarkdownPdf } = await import('../src/services/pdf.js');
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-keep-'));
    try {
      const mdPath = path.join(dir, 'doc.md');
      await fs.writeFile(mdPath, '# Keep\n');
      const outPath = path.join(dir, 'doc.pdf');
      await fs.writeFile(outPath, 'EARLIER PDF');
      await assert.rejects(exportMarkdownPdf(mdPath, outPath, { styleConfig: { pdfOptions: { format: 'no-such-paper' } } }));
      assert.strictEqual(await fs.readFile(outPath, 'utf-8'), 'EARLIER PDF');
      assert.deepStrictEqual((await fs.readdir(dir)).sort(), ['doc.md', 'doc.pdf']);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  // Regression: 0.6.20 が md の front matter を丸ごと外してから
  // md-to-pdf に渡すようにしたため、document_title が届かず、PDF の題名が
  // `localhost:<port>/.mdv-pdf-tmp.….md#` になっていた（対外 PDF をブラウザ
  // で開くとタブにそのまま出る）。
  it('exportMarkdownPdf: document_title in the front matter becomes the PDF title', { timeout: PDF_TEST_TIMEOUT_MS }, async () => {
    const { exportMarkdownPdf } = await import('../src/services/pdf.js');
    const sourceDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-title-test-'));
    try {
      const mdPath = path.join(sourceDir, 'doc.md');
      await fs.writeFile(mdPath, '---\ndocument_title: MDV Title Check\n---\n\n# Hi\n');
      const outPath = path.join(sourceDir, 'out.pdf');
      await exportMarkdownPdf(mdPath, outPath);
      const pdf = (await fs.readFile(outPath)).toString('latin1');
      assert.ok(pdf.includes('/Title (MDV Title Check)'), 'the PDF title must be the document_title');
      assert.ok(!/\/Title \([^)]*mdv-pdf-tmp/.test(pdf), 'the temp file name must not be the title');
    } finally {
      await fs.rm(sourceDir, { recursive: true, force: true });
    }
  });

  // Without document_title the title was the page's URL with its port
  // (`localhost:<port>/.mdv-pdf-tmp….md#`, then `127.0.0.1:<port>/#`) —
  // shown in the tab of a PDF opened in a browser. It is the md's name now.
  it('exportMarkdownPdf: without document_title the PDF title is the md name, never the page URL', { timeout: PDF_TEST_TIMEOUT_MS }, async () => {
    const { exportMarkdownPdf } = await import('../src/services/pdf.js');
    const sourceDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-title-default-'));
    try {
      const mdPath = path.join(sourceDir, 'weekly-report.md');
      await fs.writeFile(mdPath, '# Hi\n');
      const outPath = path.join(sourceDir, 'out.pdf');
      await exportMarkdownPdf(mdPath, outPath);
      const title = /\/Title \(([^)]*)\)/.exec((await fs.readFile(outPath)).toString('latin1'))?.[1];
      assert.strictEqual(title, 'weekly-report');
      assert.doesNotMatch(title, /127\.0\.0\.1|localhost|:\d+/);
    } finally {
      await fs.rm(sourceDir, { recursive: true, force: true });
    }
  });

  // Regression: 0.5.15 codex round 3 [P2] — pid+Date.now() の temp 名が
  // 同一 ms 内 concurrent 呼出で衝突 → 別リクエストの input/output を上書き
  // する race。randomUUID 化されてればそれぞれ独立して動く
  it('exportMarkdownPdf handles concurrent calls without collision', { timeout: PDF_TEST_TIMEOUT_MS }, async () => {
    const { exportMarkdownPdf } = await import('../src/services/pdf.js');
    const sourceDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-concurrent-'));
    try {
      const md1 = path.join(sourceDir, 'one.md');
      const md2 = path.join(sourceDir, 'two.md');
      await fs.writeFile(md1, '# One\n');
      await fs.writeFile(md2, '# Two\n');
      const out1 = path.join(os.tmpdir(), `mdv-c1-${randomUUID()}.pdf`);
      const out2 = path.join(os.tmpdir(), `mdv-c2-${randomUUID()}.pdf`);
      // 同一 sourceDir で 2 並行起動 → 衝突なく両方完走できること
      await Promise.all([
        exportMarkdownPdf(md1, out1),
        exportMarkdownPdf(md2, out2),
      ]);
      const [b1, b2] = await Promise.all([fs.readFile(out1), fs.readFile(out2)]);
      assert.strictEqual(b1.slice(0, 4).toString(), '%PDF');
      assert.strictEqual(b2.slice(0, 4).toString(), '%PDF');
      // source dir に残留物が無いこと
      const remaining = (await fs.readdir(sourceDir)).filter(
        (f) => f.startsWith('.mdv-pdf-tmp.'),
      );
      assert.deepStrictEqual(remaining, [], 'no temp files should remain');
      await Promise.all([fs.unlink(out1), fs.unlink(out2)]);
    } finally {
      await fs.rm(sourceDir, { recursive: true, force: true });
    }
  });

  it('POST /api/pdf/export returns application/pdf for plain markdown (document path)', { timeout: PDF_TEST_TIMEOUT_MS }, async () => {
    const res = await fetch(`${ctx.baseUrl}/api/pdf/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' },
      body: JSON.stringify({ filePath: 'plain.md' }),
    });
    assert.strictEqual(res.status, 200, `expected 200, got ${res.status}`);
    assert.match(res.headers.get('content-type') || '', /application\/pdf/);
    const buf = Buffer.from(await res.arrayBuffer());
    assert.ok(buf.length > 0, 'PDF body should not be empty');
    assert.strictEqual(buf.slice(0, 4).toString(), '%PDF', 'body should start with %PDF magic');
  });

  it('POST /api/pdf/export returns application/pdf for Marp file', { timeout: PDF_TEST_TIMEOUT_MS }, async () => {
    const res = await fetch(`${ctx.baseUrl}/api/pdf/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' },
      body: JSON.stringify({ filePath: 'marp.md' }),
    });
    assert.strictEqual(res.status, 200, `expected 200, got ${res.status}`);
    assert.match(res.headers.get('content-type') || '', /application\/pdf/);
    const buf = Buffer.from(await res.arrayBuffer());
    assert.ok(buf.length > 0, 'PDF body should not be empty');
    assert.strictEqual(buf.slice(0, 4).toString(), '%PDF', 'body should start with %PDF magic');
  });
});
