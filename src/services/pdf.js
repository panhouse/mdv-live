/**
 * PDF generation service.
 *
 * 中央集約された PDF 化ロジック:
 * - サーバー HTTP route (`src/api/pdf.js`) と CLI (`bin/mdv.js convert`) の
 *   両方が同じ実装を共有することで、bug fix・security check・hoist 対応・
 *   stdin pipe ハング対応・workspace 汚染回避ロジックを 1 箇所に集める
 * - Marp は `@marp-team/marp-cli` (optionalDependency)
 * - Plain markdown は自前 (0.8.x): `marked` で HTML を作り、`puppeteer` で
 *   印刷する (どちらも optionalDependency)。0.8.3 まで使っていた md-to-pdf
 *   5.2.5 と同じ部品・同じ順で組むので、PDF の見た目は変わらない
 * - どちらも欠如時は `PDF_TOOL_UNAVAILABLE` code を投げ、caller 側で
 *   ユーザー向けメッセージに変換 (HTTP 503 / CLI exit 1)
 */

import { spawn } from 'child_process';
import { randomUUID } from 'crypto';
import fs from 'fs/promises';
import http from 'http';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import mime from 'mime-types';
import { resolvePdfOptions } from '../styles/index.js';
import { pdfSettings, pdfSource } from '../rendering/frontMatter.js';
import { deckWithStyle } from '../rendering/marpitAdapter.js';
import { atomicWrite } from '../utils/atomicWrite.js';
import { escapeHtml } from '../utils/html.js';
import { resolveWithinRoot } from '../utils/path.js';

const require = createRequire(import.meta.url);

const HIGHLIGHT_STYLES_DIR = path.resolve(path.dirname(require.resolve('highlight.js')), '..', 'styles');
const highlightStylesheet = path.join(HIGHLIGHT_STYLES_DIR, 'atom-one-dark.css');

// Runs in the page: wide code shrinks to the page instead of being clipped.
const FIT_WIDE_CODE_SCRIPT = fileURLToPath(new URL('./pdfFitWideCode.browser.js', import.meta.url));
// The stylesheet of a document with no style (md-to-pdf's markdown.css).
const DEFAULT_STYLESHEET = fileURLToPath(new URL('./pdfMarkdown.css', import.meta.url));
// md-to-pdf's default highlight.js theme.
const DEFAULT_HIGHLIGHT_STYLE = 'github';

const PDF_EXPORT_TIMEOUT_MS = 180000;

/**
 * Lazily resolve a package's bin script via require.resolve.
 *
 * 0.5.10〜0.5.12 の hoist 罠 + optionalDependencies 欠如対応:
 * - npm hoisting で実体パスが top-level / nested いずれにもなる
 * - optionalDep が欠ける環境 (--omit=optional) では import 時に throw すると
 *   サーバー起動が壊れる → request 時に lazy で解決し、欠ければ 503 / exit 1
 *
 * @param {string} pkgName - npm package name (e.g. '@marp-team/marp-cli')
 * @param {string} binName - bin entry key (matches package.json bin)
 * @returns {string} Absolute path to the bin script
 * @throws {Error} `code === 'PDF_TOOL_UNAVAILABLE'` if package missing
 */
export function resolvePkgBin(pkgName, binName) {
  let pkgPath;
  try {
    pkgPath = require.resolve(`${pkgName}/package.json`);
  } catch (err) {
    const e = new Error(`${pkgName} is not installed.`);
    e.code = 'PDF_TOOL_UNAVAILABLE';
    e.cause = err;
    throw e;
  }
  const pkg = require(`${pkgName}/package.json`);
  const bin = pkg.bin;
  const binRel = typeof bin === 'string' ? bin : bin?.[binName];
  if (!binRel) {
    const e = new Error(`${pkgName} does not declare a "${binName}" bin entry.`);
    e.code = 'PDF_TOOL_UNAVAILABLE';
    throw e;
  }
  return path.join(path.dirname(pkgPath), binRel);
}

/**
 * Spawn a PDF tool with stdin closed.
 *
 * 注意: execFile は stdio オプションを受け付けない (Node 仕様)。PDF の CLI が
 * stdin を読むと、pipe のままでは EOF を永遠に待ち続けてハングする
 * (0.5.8 の md-to-pdf)。spawn で stdin を 'ignore' (= /dev/null) に明示的に縛る。
 */
function runPdfTool(bin, args, { cwd } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bin, ...args], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });

    const timer = setTimeout(() => {
      child.kill('SIGTERM');
    }, PDF_EXPORT_TIMEOUT_MS);

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        const err = new Error(`${path.basename(bin)} exited with code=${code} signal=${signal}`);
        err.code = code;
        err.signal = signal;
        err.stdout = stdout;
        err.stderr = stderr;
        reject(err);
      }
    });
  });
}

/**
 * Load an optional PDF package, or throw `PDF_TOOL_UNAVAILABLE`.
 * Loaded when a PDF is made, never at import time (0.5.11: a missing
 * optional dependency must not break the server's start).
 */
async function loadOptional(pkgName) {
  try {
    require.resolve(`${pkgName}/package.json`);
  } catch (err) {
    const e = new Error(`${pkgName} is not installed.`);
    e.code = 'PDF_TOOL_UNAVAILABLE';
    e.cause = err;
    throw e;
  }
  return import(pkgName);
}

/** A CSS-like margin string ("10mm 20mm") → puppeteer's object (md-to-pdf's getMarginObject). */
function marginObject(margin) {
  const [top, right, bottom, left, ...rest] = margin.split(' ');
  if (rest.length > 0) throw new Error(`invalid margin input "${margin}": can have max 4 values.`);
  if (left) return { top, right, bottom, left };
  if (bottom) return { top, right, bottom, left: right };
  if (right) return { top, right, bottom: top, left: right };
  return top ? { top, right: top, bottom: top, left: top } : undefined;
}

/**
 * What goes into the page, in md-to-pdf 5.2.5's CLI order: the stylesheets
 * (a style's own list replaces the default markdown.css), then the
 * highlight theme (once), the inline CSS, the script.
 * @returns {{stylesheets: string[], css: string, pdfOptions: object}}
 */
function pageSettings({ stylesheetPath, styleConfig, pdfOptions }) {
  let stylesheets = [DEFAULT_STYLESHEET];
  let highlightStyle = DEFAULT_HIGHLIGHT_STYLE;
  let css = '';
  if (styleConfig) {
    const given = styleConfig.stylesheets ?? (styleConfig.stylesheet ? [styleConfig.stylesheet] : []);
    if (given.length) stylesheets = given;
    if (styleConfig.highlightStyle) highlightStyle = styleConfig.highlightStyle;
    css = styleConfig.css || '';
  } else if (stylesheetPath) {
    stylesheets = [highlightStylesheet, stylesheetPath];
    highlightStyle = 'atom-one-dark';
  }
  stylesheets = [...new Set([...stylesheets, path.join(HIGHLIGHT_STYLES_DIR, `${highlightStyle}.css`)])];
  const options = { ...pdfOptions };
  // The PDF is written in one place only (atomicWrite on outputPath): a `path`
  // here would make the browser write it too — onto the md if it named the md.
  delete options.path;
  if (typeof options.margin === 'string') options.margin = marginObject(options.margin);
  return { stylesheets, css, pdfOptions: options };
}

/**
 * The HTML of a document (md-to-pdf 5.2.5's getHtml + getMarked): marked 4
 * with highlight.js on code and the `hljs ` class prefix.
 * `title` becomes the PDF's title (its metadata).
 */
async function documentHtml(content, title) {
  const [{ marked }, { default: hljs }] = await Promise.all([loadOptional('marked'), import('highlight.js')]);
  const body = marked.parse(pdfSource(content), {
    highlight: (code, languageName) => {
      const language = hljs.getLanguage(languageName) ? languageName : 'plaintext';
      return hljs.highlight(code, { language }).value;
    },
    langPrefix: 'hljs ',
  });
  return `<!DOCTYPE html>
<html>
	<head><title>${escapeHtml(title)}</title><meta charset="utf-8"></head>
	<body class="">
		${body}
	</body>
</html>
`;
}

/**
 * A server on 127.0.0.1 (this computer only) for the page: `/` is the
 * document, any other path a file inside `baseDir` (resolveWithinRoot — no
 * `..`, no link out of the folder). Nothing is written to the folder.
 * @returns {Promise<{origin: string, close: () => Promise<void>}>}
 */
export async function serveDocument(html, baseDir) {
  const server = http.createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url, 'http://127.0.0.1');
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405).end();
        return;
      }
      if (pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(req.method === 'HEAD' ? undefined : html);
        return;
      }
      let rel;
      try { rel = decodeURIComponent(pathname).replace(/^\/+/, ''); } catch {
        res.writeHead(400).end();
        return;
      }
      const { valid, fullPath } = await resolveWithinRoot(rel, baseDir);
      const stat = valid ? await fs.stat(fullPath).catch(() => null) : null;
      if (!stat?.isFile()) {
        res.writeHead(valid ? 404 : 403).end();
        return;
      }
      const data = await fs.readFile(fullPath);
      res.writeHead(200, { 'Content-Type': mime.contentType(path.basename(fullPath)) || 'application/octet-stream' })
        .end(req.method === 'HEAD' ? undefined : data);
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
}

/* global document, Document, getComputedStyle, Image */
/**
 * Runs in the page: resolves once the fonts and every image the page shows
 * have arrived — `<img>` (lazy ones swapped for eager copies) and the `url(...)` images of
 * CSS backgrounds, list markers, border images and `content`, on elements
 * and their ::before / ::after. A failed image counts as arrived (it prints
 * as the browser shows it). `@import`ed CSS is already in by then: the page
 * load and addStyleTag wait for it.
 */
async function pageSettled() {
  try {
    await settle();
    return true;
  } catch {
    // The page's own scripts can hide the names used here
    // (`<script>class Document {}</script>`): the caller then waits the
    // way md-to-pdf did.
    return false;
  }

  async function settle() {
    // Not document.fonts / document.images / document.querySelectorAll: an
    // `<img name="fonts">` (HTML named access) replaces that name on `document`.
    const fonts = Object.getOwnPropertyDescriptor(Document.prototype, 'fonts').get.call(document);
    const all = (selector) => Document.prototype.querySelectorAll.call(document, selector);
    await fonts.ready;
    const arrived = (img) => (img.complete ? null : new Promise((resolve) => {
      img.addEventListener('load', resolve, { once: true });
      img.addEventListener('error', resolve, { once: true });
    }));
    const waits = [];
    for (let img of all('img')) {
      if (img.loading === 'lazy') {
        // An eager copy, not `img.loading = 'eager'` in place: an image
        // that started lazy made page.pdf about 2 s slower even once loaded
        // (seen on macOS).
        const eager = img.cloneNode(true);
        eager.setAttribute('loading', 'eager'); // kept, so CSS that selects on the attribute still matches
        img.replaceWith(eager);
        img = eager;
      }
      waits.push(arrived(img));
    }
    const urls = new Set();
    const PROPS = ['backgroundImage', 'listStyleImage', 'borderImageSource', 'content', 'maskImage'];
    for (const el of all('*')) {
      for (const pseudo of [null, '::before', '::after']) {
        const cs = getComputedStyle(el, pseudo);
        for (const prop of PROPS) {
          for (const m of String(cs[prop] || '').matchAll(/url\("((?:[^"\\]|\\.)*)"\)/g)) urls.add(m[1]);
        }
      }
    }
    for (const url of urls) {
      const img = new Image();
      img.src = url;
      waits.push(arrived(img));
    }
    await Promise.all(waits);
    await fonts.ready;
  }
}

/**
 * Wait until the page is ready to print: pageSettled, or — when the page's
 * own scripts made that fail — md-to-pdf's wait (500 ms of network quiet).
 */
async function waitSettled(page) {
  if (await page.evaluate(pageSettled)) return;
  await page.waitForNetworkIdle({ idleTime: 500 }).catch(() => {});
}

/**
 * Print the page: open it (its load event), add the stylesheets / inline
 * CSS in md-to-pdf 5.2.5's order, wait for fonts and images (pageSettled),
 * run the script that shrinks wide code, wait again, then print with the
 * page's media type. md-to-pdf waited for 500 ms of network quiet instead
 * (`networkidle0`, about one second on every PDF).
 */
async function printDocument(puppeteer, url, { stylesheets, css, pdfOptions, mediaType }) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`PDF export timed out after ${PDF_EXPORT_TIMEOUT_MS / 1000}s`)), PDF_EXPORT_TIMEOUT_MS);
  });
  const launching = puppeteer.launch({});
  const print = async () => {
    const page = await (await launching).newPage();
    await page.goto(url);
    for (const stylesheet of stylesheets) {
      await page.addStyleTag({ path: stylesheet });
    }
    if (css) await page.addStyleTag({ content: css });
    await waitSettled(page);
    await page.addScriptTag({ path: FIT_WIDE_CODE_SCRIPT });
    await page.emulateMediaType(mediaType);
    await waitSettled(page); // print styles may bring their own images and fonts
    return page.pdf(pdfOptions);
  };
  try {
    return await Promise.race([print(), timeout]);
  } finally {
    clearTimeout(timer);
    // closed on every way out (a failure, the timeout): no Chrome is left
    const browser = await launching.catch(() => null);
    if (browser) await browser.close().catch(() => {});
  }
}

/**
 * Export a regular markdown document as a PDF.
 *
 * The page comes from our own server on 127.0.0.1 with the md's folder as
 * its root, so relative images (`![logo](images/logo.png)`) load and
 * nothing is written next to the md (a read-only folder works). The PDF is
 * written next to `outputPath` under a temporary name and then put in its
 * place (atomicWrite) — a failed export leaves an earlier PDF there as it was.
 *
 * @param {string} inputPath - Source markdown file (absolute).
 * @param {string} outputPath - Destination PDF file (absolute).
 * @param {object} [options]
 * @param {string|null} [options.stylesheetPath] - Custom CSS file path.
 * @param {string|null} [options.pdfOptionsPath] - PDF options JSON path.
 * @param {object} [options.styleConfig] - Pre-resolved style config (CLI use).
 *   When supplied, supersedes stylesheetPath / pdfOptionsPath.
 * @returns {Promise<void>}
 */
export async function exportMarkdownPdf(inputPath, outputPath, options = {}) {
  const { stylesheetPath = null, pdfOptionsPath = null, styleConfig = null } = options;

  const { default: puppeteer } = await loadOptional('puppeteer');
  const pdfOptions = styleConfig?.pdfOptions
    ?? await resolvePdfOptions(pdfOptionsPath || undefined);
  const content = await fs.readFile(inputPath, 'utf-8');
  // The PDF's title: the front matter's document_title, else the md's name
  // without its extension. md-to-pdf left the title empty, so the browser
  // used the page's URL (`localhost:<port>/.mdv-pdf-tmp….md#`).
  const title = pdfSettings(content).document_title || path.basename(inputPath, path.extname(inputPath));
  const html = await documentHtml(content, title);
  const settings = pageSettings({ stylesheetPath, styleConfig, pdfOptions });

  const server = await serveDocument(html, path.dirname(inputPath));
  let pdf;
  try {
    pdf = await printDocument(puppeteer, `${server.origin}/`, {
      ...settings,
      mediaType: pdfSettings(content).page_media_type || 'screen',
    });
  } finally {
    await server.close();
  }
  await atomicWrite(outputPath, Buffer.from(pdf), null, { newFileMode: 0o666 });
}

/**
 * Export a Marp slide deck with marp-cli.
 *
 * 0.7.3: with a slide style (`styleCss`), marp-cli reads a hidden copy of
 * the deck in the same folder (relative images keep working, as in
 * exportMarkdownPdf) with the style added the same way the screen adds it
 * (rendering/marpitAdapter.js deckWithStyle); the copy is always removed.
 * Without one, marp-cli reads the deck itself, exactly as before.
 *
 * @param {string} inputPath - Source Marp markdown file (absolute).
 * @param {string} outputPath - Destination PDF file (absolute).
 * @param {{styleCss?: string|null}} [options]
 * @returns {Promise<void>}
 */
export async function exportMarpPdf(inputPath, outputPath, { styleCss = null } = {}) {
  const marpBin = resolvePkgBin('@marp-team/marp-cli', 'marp');
  const run = (source) => runPdfTool(marpBin, [
    source,
    '-o', outputPath,
    '--html',
    '--allow-local-files',
    '--no-stdin',
  ]);
  if (!styleCss) {
    await run(inputPath);
    return;
  }
  const tempSourcePath = path.join(path.dirname(inputPath), `.mdv-pdf-tmp.${process.pid}-${randomUUID()}${path.extname(inputPath)}`);
  try {
    await fs.writeFile(tempSourcePath, deckWithStyle(await fs.readFile(inputPath, 'utf-8'), styleCss));
    await run(tempSourcePath);
  } finally {
    await fs.unlink(tempSourcePath).catch(() => {});
  }
}
