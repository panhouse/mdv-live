/**
 * `mdv convert` subcommand: markdown/Marp -> PDF orchestration.
 *
 * - Marp routing uses the canonical `isMarp()` (src/rendering/marpDetect.js,
 *   no marp-core; re-exported by markdown.js / marpitAdapter.js) instead of a
 *   re-implemented regex (P1 SSOT fix — the old bin/mdv.js copy was
 *   byte-identical to the canonical one, just duplicated).
 * - Never calls process.exit(); returns exit codes (or throws UsageError
 *   for argument validation) so bin/mdv.js's main() is the only exit point.
 * - The actual PDF-generation seams (exportMarpPdf / exportMarkdownPdf) are
 *   injectable so unit tests can verify routing/path decisions without
 *   invoking the real marp-cli / browser.
 */

import { realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { constants as zlibConstants, inflateSync } from 'node:zlib';

import { isMarp } from '../rendering/marpDetect.js';
import { PRESETS, resolvePdfOptions, resolveStyle } from '../styles/index.js';
import { findPreset, listPresets, looksLikePresetName, presetDirs, styleChoices } from '../styles/presetDirs.js';
import { checkSameProject, projectRoot, resolveAutoStyle } from '../styles/autoStyle.js';
import { rememberAndResolve, resolveStyleOption } from '../styles/rememberStyle.js';
import { loadConfig } from './config.js';
import { styleUndecided, UsageError } from './errors.js';

// 0.7.5: the PDF service (and the Marp renderer it brings) loads only when a
// PDF is made, not on every `mdv` command that imports this module.
const loadPdfService = () => import('../services/pdf.js');
const exportMarpPdf = async (...args) => (await loadPdfService()).exportMarpPdf(...args);
const exportMarkdownPdf = async (...args) => (await loadPdfService()).exportMarkdownPdf(...args);

export const CONVERT_OPTIONS = {
  input: { type: 'string', short: 'i' },
  output: { type: 'string', short: 'o' },
  style: { type: 'string', short: 's' },
  // 0.6.18: `--css` is what agents (and people) guess first; it used to be
  // silently ignored (strict:false) and the PDF came out unstyled.
  css: { type: 'string' },
  'pdf-options': { type: 'string' },
  json: { type: 'boolean', default: false },
  'list-styles': { type: 'boolean', default: false },
  help: { type: 'boolean', short: 'h', default: false },
};

/**
 * Display convert subcommand help message.
 */
export function showConvertHelp() {
  const named = listPresets().map((p) => p.name);
  const presetList = [...Object.keys(PRESETS), ...named].join(', ');
  const dirs = presetDirs();
  console.log(`
MDV convert - Convert markdown to PDF

Usage: mdv convert <input.md> [-o <output.pdf>] [--style <preset|file.css>] [--json]
       mdv convert -i <input.md> -o <output.pdf> [options]

Options:
  -i, --input <file>    Input markdown file (.md or .markdown); or give it as the first argument
  -o, --output <file>   Output PDF file (default: same name as input)
  -s, --style <x>       Preset name or CSS file path (alias: --css)
                        Presets: ${presetList}
                        Preset folders: ${dirs.length ? dirs.join(', ') : '(none) — set MDV_STYLES_DIR or create ~/.mdv/styles'}
                        A preset also brings its paired pdf-options-<name>.json
  --pdf-options <file>  JSON file (a path, not JSON text) with Puppeteer PDF options; overrides the preset's pair
  --list-styles         List presets (with --json: machine-readable)
  --json                Print one JSON line {ok,input,output,style,pdfOptions,bytes,pages,fresh} on stdout
                        (stderr stays empty on success; a failure says why there too) — for scripts and AI agents
  -h, --help            Show this help message

Unknown options are an error (they used to be silently ignored).
Marp decks (marp: true) ignore --style/--pdf-options here; \`mdv pdf\` gives a deck its slide style.

Config file (mdv.config.json in the current directory), CLI flags win:
  css         Same as --style (custom CSS file path)
  pdfOptions  Same as --pdf-options (JSON file path)

List presets: mdv convert --list-styles [--json]

Examples:
  mdv convert doc.md
  mdv convert doc.md --style report --json
  mdv convert doc.md -o out.pdf --css ./my-style.css --pdf-options ./pdf-options.json
  mdv convert -i slide.md -o slide.pdf
`);
}

/**
 * Compute the default output PDF path for a resolved input markdown path.
 * @param {string} resolvedInputPath - Absolute (or already-resolved) input path.
 * @returns {string}
 */
export function computeDefaultOutputPath(resolvedInputPath) {
  return resolvedInputPath.replace(/\.(md|markdown)$/i, '.pdf');
}

/**
 * Format a PDF tool error for CLI output.
 * @param {Error} err
 * @returns {string} Error message including install hint when applicable.
 */
export function formatPdfToolError(err) {
  if (err.code === 'PDF_TOOL_UNAVAILABLE') {
    return `Error: ${err.message}\n  Run: npm install --include=optional`;
  }
  if (err.stderr) {
    return `Error: PDF conversion failed\n${err.stderr}`;
  }
  return `Error: PDF conversion failed\n${err.message || err}`;
}

/** 0.8.0: the reason a PDF failed, for `--json`'s error (it was on stderr only). */
const PDF_ERROR_MAX = 2000;
function pdfFailure(report, err) {
  const text = formatPdfToolError(err).replace(/^Error: /, '').trim();
  if (report) {
    report.code = 'PDF_FAILED';
    report.error = text.length > PDF_ERROR_MAX ? `${text.slice(0, PDF_ERROR_MAX)} … (the rest on stderr)` : text;
  }
  console.error(`Error: ${text}`);
  return 1;
}

/**
 * Convert Marp presentation to PDF using the shared service.
 *
 * @param {string} inputPath - Resolved input file path
 * @param {string} outputPath - Resolved output file path
 * @param {object} [deps]
 * @param {typeof exportMarpPdf} [deps.exportMarpPdf] - Injectable PDF generation seam.
 * @param {string|null} [deps.styleCss] - 0.7.3: the deck's slide style (CSS text)
 * @param {object} [deps.report] - 0.8.0: gets code/error on a failure (--json)
 * @returns {Promise<number>} Exit code
 */
export async function convertMarpToPdf(inputPath, outputPath, { exportMarpPdf: exportMarp = exportMarpPdf, styleCss = null, report = null } = {}) {
  try {
    await exportMarp(inputPath, outputPath, { styleCss });
    console.log(`PDF saved: ${outputPath}`);
    return 0;
  } catch (err) {
    return pdfFailure(report, err);
  }
}

/**
 * Convert regular markdown to PDF using the shared service.
 *
 * @param {string} inputPath - Resolved input file path
 * @param {string} outputPath - Resolved output file path
 * @param {import('../styles/index.js').StyleConfig} styleConfig - Style preset
 * @param {object} [deps]
 * @param {typeof exportMarkdownPdf} [deps.exportMarkdownPdf] - Injectable PDF generation seam.
 * @param {object} [deps.report] - 0.8.0: gets code/error on a failure (--json)
 * @returns {Promise<number>} Exit code
 */
export async function convertMarkdownToPdf(inputPath, outputPath, styleConfig, { exportMarkdownPdf: exportMd = exportMarkdownPdf, report = null } = {}) {
  console.log('Converting as document (A4 portrait)...');
  try {
    await exportMd(inputPath, outputPath, { styleConfig });
    console.log(`PDF saved: ${outputPath}`);
    return 0;
  } catch (err) {
    return pdfFailure(report, err);
  }
}

/**
 * The input must be an existing .md / .markdown file (0.6.19: checked
 * before anything is remembered or written for it).
 * @returns {Promise<{code: string, error: string}|null>}
 */
async function checkMarkdownInput(resolved, given = resolved) {
  const exists = await fs.access(resolved).then(() => true).catch(() => false);
  if (!exists) return { code: 'NOT_FOUND', error: `File not found: ${given}` };
  if (!['.md', '.markdown'].includes(path.extname(resolved).toLowerCase())) {
    return { code: 'NOT_MARKDOWN', error: `Not a markdown file: ${given}` };
  }
  return null;
}

/**
 * The output must be a `.pdf` path that is not the input itself (0.6.31):
 * the finished PDF replaces whatever is at the output path, so
 * `-o doc.md` / `-o style.css` / `-o mdv.config.json` used to destroy that
 * file and still answer ok:true.
 * @returns {Promise<{code: string, error: string}|null>}
 */
async function checkOutputPath(input, output) {
  if (!output) return null;
  const out = path.resolve(output);
  if (path.extname(out).toLowerCase() !== '.pdf') {
    return { code: 'OUTPUT_INVALID', error: `the output must be a .pdf file (nothing was written): ${output}` };
  }
  const real = async (p) => fs.realpath(p).catch(() => path.resolve(p));
  if (await real(out) === await real(input)) {
    return { code: 'OUTPUT_INVALID', error: `the output is the input file (nothing was written): ${output}` };
  }
  return null;
}

/**
 * Convert markdown to PDF using the appropriate tool.
 * - Marp slides: use marp-cli (style option ignored)
 * - Regular markdown: the own renderer (services/pdf.js) with optional style preset
 *
 * Never calls process.exit(); returns an exit code.
 *
 * @param {string} inputPath - Input markdown file path
 * @param {string} [outputPath] - Output PDF file path
 * @param {string} [styleArg] - Style preset name or CSS file path
 * @param {string} [pdfOptionsPath] - JSON file with Puppeteer PDF options
 * @param {object} [deps] - Injectable seams (exportMarpPdf/exportMarkdownPdf/resolveStyle/resolvePdfOptions) for tests.
 * @returns {Promise<number>} Exit code (0 = success, 1 = error)
 */
export async function convertToPdf(inputPath, outputPath, styleArg, pdfOptionsPath, deps = {}) {
  const {
    resolveStyle: resolveStyleFn = resolveStyle,
    resolvePdfOptions: resolvePdfOptionsFn = resolvePdfOptions,
  } = deps;

  const resolved = path.resolve(inputPath);
  const report = deps.report || {};
  // 0.6.19: every failure names itself (code + error) so `--json` always
  // prints {ok:false, code, error} — see runConvertJson.
  const failure = (code, message) => {
    report.code = code;
    report.error = message;
    console.error(`Error: ${message}`);
    return 1;
  };

  const inputProblem = await checkMarkdownInput(resolved, inputPath) || await checkOutputPath(resolved, outputPath);
  if (inputProblem) return failure(inputProblem.code, inputProblem.error);

  const content = await fs.readFile(resolved, 'utf-8');
  const isMarpFile = isMarp(content);
  const defaultOutput = computeDefaultOutputPath(resolved);
  const finalOutput = outputPath ? path.resolve(outputPath) : defaultOutput;
  report.input = resolved;
  report.output = finalOutput;
  report.marp = isMarpFile;

  console.log(`Converting ${inputPath} to PDF...`);

  if (isMarpFile) {
    // 0.7.3: `mdv pdf` passes the deck's slide style (deps.slideCss, a CSS
    // path from pdfStyleFor); `mdv convert` keeps ignoring --style for a deck.
    report.style = deps.slideCss ? path.resolve(deps.slideCss) : null;
    report.pdfOptions = null;
    let styleCss = null;
    if (deps.slideCss) {
      try { styleCss = await fs.readFile(deps.slideCss, 'utf-8'); } catch {
        return failure('STYLE_NOT_FOUND', `css file not found: ${deps.slideCss}`);
      }
    }
    return convertMarpToPdf(resolved, finalOutput, { ...deps, styleCss });
  }

  // Named preset from a preset folder (src/styles/presetDirs.js). Built-in
  // names (PRESETS) and anything that looks like a path keep their old
  // meaning.
  let effectiveStyle = styleArg;
  let effectivePdfOptions = pdfOptionsPath;
  if (styleArg && !Object.hasOwn(PRESETS, styleArg) && looksLikePresetName(styleArg)) {
    let preset;
    try { preset = (deps.findPreset || findPreset)(styleArg); } catch (e) {
      if (e.code !== 'CATALOG_INVALID') throw e;
      return failure(e.code, e.message);
    }
    if (!preset) {
      const known = [...Object.keys(PRESETS), ...(deps.listPresets || listPresets)().map((p) => p.name)];
      return failure('STYLE_NOT_FOUND', `Style preset not found: ${styleArg}\n  Presets: ${known.join(', ')}\n  Or pass a CSS file path (e.g. ./my-style.css). See: mdv convert --list-styles`);
    }
    effectiveStyle = preset.css;
    effectivePdfOptions = pdfOptionsPath || preset.pdfOptions || undefined;
  }
  report.style = !effectiveStyle ? null
    : Object.hasOwn(PRESETS, effectiveStyle) ? effectiveStyle
      : path.resolve(effectiveStyle);
  report.pdfOptions = effectivePdfOptions ? path.resolve(effectivePdfOptions) : null;

  let styleConfig;
  try {
    styleConfig = await resolveStyleFn(effectiveStyle);
  } catch {
    return failure('STYLE_NOT_FOUND', `Style not found: ${styleArg}`);
  }
  try {
    styleConfig = {
      ...styleConfig,
      pdfOptions: await resolvePdfOptionsFn(effectivePdfOptions, styleConfig.pdfOptions),
    };
  } catch (err) {
    const hint = err instanceof SyntaxError || /must be a JSON object/.test(err.message)
      ? 'not a JSON object file'
      : 'file not found (pass a path to a .json file, not JSON text)';
    return failure('BAD_PDF_OPTIONS', `PDF options ${hint}: ${effectivePdfOptions}`);
  }

  return convertMarkdownToPdf(resolved, finalOutput, styleConfig, deps);
}

/**
 * Run the `convert` subcommand from parsed CLI values.
 *
 * Config precedence (CLI flags > mdv.config.json > built-in defaults) is
 * applied here: `mdv.config.json` is looked up in the current working
 * directory (convert has no "served directory" the way the viewer does).
 *
 * @param {{values: Record<string, unknown>}} parsed - Result of parseArgs for CONVERT_OPTIONS.
 * @returns {Promise<number>} Exit code
 */
export async function runConvert({ values, positionals = [] }, { auto = false, help = showConvertHelp } = {}) {
  if (values.help) {
    help();
    return 0;
  }

  if (values['list-styles']) {
    return runListStyles(values.json);
  }

  if (positionals.length > 1 || (values.input && positionals.length > 0)) {
    throw new UsageError(`Error: one input file only (got: ${[values.input, ...positionals].filter(Boolean).join(', ')}). Use -o for the output.`, { showHelp: showConvertHelp });
  }
  const input = values.input || positionals[0];
  if (!input) {
    throw new UsageError('Error: -i <file.md> is required (or: mdv convert <file.md>)', { showHelp: showConvertHelp });
  }
  if (values.style && values.css && values.style !== values.css) {
    throw new UsageError('Error: --style and --css are the same option; give only one', { showHelp: showConvertHelp });
  }

  let styleArg;
  let pdfOptionsPath;
  let slideCss = null;
  const extra = {};
  if (auto) {
    // 0.6.19: a wrong input (a .pdf, a missing file) fails before any style
    // is remembered for it.
    const problem = await checkMarkdownInput(path.resolve(input), input) || await checkOutputPath(path.resolve(input), values.output);
    if (problem) {
      if (values.json) process.stdout.write(JSON.stringify({ ok: false, ...problem, input: path.resolve(input) }) + '\n');
      else console.error(`Error: ${problem.error}`);
      return 1;
    }
  }
  if (auto) {
    // `mdv pdf [--style X]`: X = a name from `mdv styles` (or its label,
    // e.g. 提案書), a CSS path, or default — remembered for the file in the
    // project's .mdv/state.json (the .md is never written). What prints is
    // what the screen shows: one rule (src/styles/autoStyle.js), so a
    // front matter css: still wins over X (styleReason front-matter,
    // effective:false). Never a silent unstyled PDF when the project has
    // styles to choose from.
    const abs = path.resolve(input);
    // 0.6.40: --pdf-options follows the CSS rule too — inside the file's
    // project or a style folder (not another customer's header/footer).
    // 0.6.45: checked before --style is remembered (a refusal wrote it)
    if (values['pdf-options'] && !insideReal(values['pdf-options'], [projectRoot(path.dirname(abs)), ...presetDirs()])) {
      return styleFailure(values.json, 'OUTSIDE_PROJECT', `pdf-options outside the project (nothing was written): ${values['pdf-options']}`, { input: abs });
    }
    const picked = await pdfStyleFor(abs, values.style || values.css);
    if (!picked.ok) {
      // 0.8.0: undecided names the next command (the same answer as mdv show)
      if (picked.code === 'STYLE_UNDECIDED') {
        const flags = [...(values.output ? ['-o', values.output] : []), ...(values['pdf-options'] ? ['--pdf-options', values['pdf-options']] : [])];
        const { error, next } = styleUndecided('pdf', abs, flags);
        return styleFailure(values.json, picked.code, error, { input: abs, ...picked.extra, next });
      }
      return styleFailure(values.json, picked.code, picked.error, { input: abs, ...picked.extra });
    }
    styleArg = picked.css || undefined;
    pdfOptionsPath = values['pdf-options'] || picked.pdfOptions || undefined;
    if (picked.slides) slideCss = picked.css;
    Object.assign(extra, picked.extra);
  } else {
    const config = await loadConfig(process.cwd());
    styleArg = values.style || values.css || config.css;
    pdfOptionsPath = values['pdf-options'] || config.pdfOptions;
  }

  if (!values.json) {
    return convertToPdf(input, values.output, styleArg, pdfOptionsPath, { slideCss });
  }
  return runConvertJson(input, values.output, styleArg, pdfOptionsPath, { extra, slideCss });
}

/**
 * The style `mdv pdf` prints `abs` with (0.6.28: one rule with the screen).
 * With `style` (--style): remembered first (rememberAndResolve), then the
 * rule answers — a front matter css: wins over it. 0.7.3: a Marp deck goes
 * the same way (remembered too); only a slide style applies to it, and a
 * style of the other kind answers styleIgnored (src/styles/autoStyle.js).
 * @returns {Promise<{ok: true, css: string|null, pdfOptions: string|null, slides: boolean, extra: object}
 *   | {ok: false, code: string, error: string, extra: object}>}
 *   extra = {styleName, styleReason, effective?, styleIgnored?, styleCandidates?}
 */
export async function pdfStyleFor(abs, style, { home } = {}) {
  const homeOpt = home ? { home } : {};
  // 0.6.40: not through a link into another project (its PDF was overwritten)
  try { checkSameProject(abs, homeOpt); } catch (e) {
    if (e.code !== 'OUTSIDE_PROJECT') throw e;
    return { ok: false, code: e.code, error: e.message, extra: {} };
  }
  let content;
  try {
    content = await fs.readFile(abs, 'utf-8');
  } catch (e) {
    // never remember anything for a file that cannot be read (the PDF fails anyway)
    return { ok: false, code: 'READ_FAILED', error: `cannot read: ${abs} (${e.code || e.message})`, extra: {} };
  }
  const nameOf = (p) => p.name || (p.css ? path.basename(p.css, '.css') : 'default');
  let picked;
  const extra = {};
  if (style) {
    const find = home ? (n) => findPreset(n, presetDirs({ home })) : undefined;
    const chosen = resolveStyleOption(abs, style, { ...(find ? { find } : {}), ...homeOpt });
    if (!chosen.ok) return { ok: false, code: chosen.code || 'STYLE_NOT_FOUND', error: chosen.error, extra };
    let effective;
    try {
      ({ picked, effective } = await rememberAndResolve(abs, content, chosen, { ...homeOpt, ...(find ? { findPreset: find } : {}) }));
    } catch (e) {
      if (e.code !== 'STATE_INVALID' && e.code !== 'OUTSIDE_PROJECT') throw e;
      return { ok: false, code: e.code, error: e.message, extra };
    }
    extra.effective = effective;
    extra.styleReason = effective ? 'option' : picked.source;
  } else {
    picked = resolveAutoStyle(abs, content, homeOpt);
    extra.styleReason = picked.source;
  }
  extra.styleName = nameOf(picked);
  if (picked.ignored) extra.styleIgnored = picked.ignored;
  if (picked.candidates) extra.styleCandidates = picked.candidates;
  if (picked.error || picked.source === 'undecided') {
    const code = picked.error ? (picked.code || 'STYLE_NOT_FOUND') : 'STYLE_UNDECIDED';
    const error = picked.error
      || 'no style is chosen for this file but the project has styles/ — pick one: mdv pdf <file> --style <name> (see: mdv styles)';
    return { ok: false, code, error, extra };
  }
  return { ok: true, css: picked.css, pdfOptions: picked.pdfOptions, slides: !!picked.slides, extra };
}

/** Is `file` (its real path) inside one of `roots` (real paths)? */
function insideReal(file, roots) {
  const real = (p) => { try { return realpathSync(p); } catch { return path.resolve(p); } };
  const f = real(file);
  return roots.some((root) => {
    const rel = path.relative(real(root), f);
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  });
}

/** `mdv pdf` style failure: exit 2 with the presets to choose from. */
function styleFailure(json, code, error, extra) {
  const presets = listPresets().map((p) => (p.label ? `${p.name} (${p.label})` : p.name));
  if (json) {
    // styles = what to pick from (name, the word people use, what it is for)
    process.stdout.write(JSON.stringify({ ok: false, code, ...extra, styles: styleChoices(), presets, error }) + '\n');
  } else {
    console.error(`Error (${code}): ${error}`);
    if (extra.styleCandidates) console.error(`  Project CSS: ${extra.styleCandidates.join(', ')}`);
    console.error(`  Styles: default, ${presets.join(', ')}`);
  }
  return 2;
}

/**
 * `--json`: exactly one JSON line goes to stdout — so a caller (script / AI
 * agent) can parse stdout as-is and never mistakes a stale PDF from an
 * earlier run for this run's output (`fresh` = the file was written by this
 * run). The human progress lines are held back: a failure prints them to
 * stderr in order with its error; a success prints nothing there, because
 * Windows PowerShell 5.1 takes any stderr line from mdv.cmd under `2>&1` as
 * an error ($? False; a stop under $ErrorActionPreference='Stop').
 */
async function runConvertJson(input, output, styleArg, pdfOptionsPath, deps = {}) {
  const report = {};
  const startedAt = Date.now();
  const origLog = console.log;
  const origError = console.error;
  // info / warn / debug count as progress too: a Puppeteer config file
  // (`.puppeteerrc.cjs`) runs in this process and may log with them.
  const PROGRESS = ['info', 'warn', 'debug'];
  const origProgress = PROGRESS.map((name) => console[name]);
  const held = []; // [isProgress, args] in the order they came
  console.log = (...args) => { held.push([true, args]); };
  console.error = (...args) => { held.push([false, args]); };
  for (const name of PROGRESS) console[name] = (...args) => { held.push([true, args]); };
  let code;
  try {
    code = await convertToPdf(input, output, styleArg, pdfOptionsPath, { ...deps, report });
  } finally {
    console.log = origLog;
    console.error = origError;
    PROGRESS.forEach((name, i) => { console[name] = origProgress[i]; });
    for (const [isProgress, args] of held) {
      if (code !== 0 || !isProgress) console.error(...args);
    }
  }
  const result = { ok: code === 0, ...report, ...(deps.extra || {}) };
  if (!result.ok) {
    // 0.6.19: a failure always says what failed
    result.code = result.code || 'PDF_FAILED';
    result.error = result.error || 'PDF conversion failed (details on stderr)'; // a failure that named no reason
  }
  if (report.output) {
    const stat = await fs.stat(report.output).catch(() => null);
    result.bytes = stat ? stat.size : null;
    // 1s slack: some filesystems store mtime at 1s resolution. A failed
    // run never calls an older PDF fresh.
    result.fresh = result.ok && !!stat && stat.mtimeMs >= startedAt - 1000;
    result.pages = stat ? await countPdfPages(report.output) : null;
  }
  (deps.write || ((line) => process.stdout.write(line)))(JSON.stringify(result) + '\n');
  return code;
}

/**
 * Page count by counting `/Type /Page` objects (not `/Pages`), both in plain
 * objects and inside compressed object streams (`/Type /ObjStm`, which
 * marp-cli's PDFs use). Returns null if none are found rather than guessing.
 */
export async function countPdfPages(pdfPath) {
  const buf = await fs.readFile(pdfPath).catch(() => null);
  if (!buf) return null;
  const PAGE = /\/Type\s*\/Page(?![a-zA-Z])/g;
  const text = buf.toString('latin1');
  let n = (text.match(PAGE) || []).length;
  const objStm = /\/Type\s*\/ObjStm/g;
  let m;
  while ((m = objStm.exec(text))) {
    const kw = text.indexOf('stream', m.index);
    if (kw < 0) break;
    let start = kw + 'stream'.length;
    if (text[start] === '\r') start++;
    if (text[start] === '\n') start++;
    const end = text.indexOf('endstream', start);
    if (end < 0) break;
    try {
      const body = inflateSync(buf.subarray(start, end), { finishFlush: zlibConstants.Z_SYNC_FLUSH });
      n += (body.toString('latin1').match(PAGE) || []).length;
    } catch { /* not a Flate stream we can read: skip it, never guess */ }
    objStm.lastIndex = end;
  }
  return n > 0 ? n : null;
}

export { runConvertJson };

/**
 * `mdv styles [--json]` (= `mdv convert --list-styles`): what `--style`
 * can be — name, label, what it is for, where it lives.
 */
export function runListStyles(json, { list = listPresets, dirs = presetDirs } = {}) {
  const presets = list();
  if (json) {
    const styles = [
      { name: 'default', label: '標準', aliases: [], for: 'built-in (A4, 20mm margins)', slides: false, css: null, pdfOptions: null },
      ...presets.map(({ name, label, aliases, for: forText, slides, css, pdfOptions }) => ({ name, label, aliases, for: forText, slides, css, pdfOptions })),
    ];
    // `presets` = the 0.6.18 --list-styles shape, kept for callers of that.
    process.stdout.write(JSON.stringify({ ok: true, dirs: dirs(), styles, presets }) + '\n');
    return 0;
  }
  const folders = dirs();
  console.log(`Style folders: ${folders.length ? folders.join(', ') : '(none) — set MDV_STYLES_DIR or create ~/.mdv/styles'}`);
  console.log('default  標準  built-in (A4, 20mm margins)');
  for (const p of presets) {
    console.log(`${p.name}  ${p.label || '-'}  ${p.for || ''}${p.slides ? '  (slides)' : ''}  ${p.css}`);
  }
  return 0;
}

export default convertToPdf;

/** `mdv pdf` help. */
export function showPdfHelp() {
  console.log(`
MDV pdf - Markdown to PDF with the style chosen for the file

Usage: mdv pdf <input.md> [-o <output.pdf>] [--style <name|file.css|default>] [--pdf-options <file>] [--json]

--style <x>  a name from \`mdv styles\` (or its label, e.g. 提案書), a CSS path,
             or default. Remembered for the file in the project's
             .mdv/state.json (the .md is not changed), so \`mdv show\` and
             \`mdv style\` see the same.

Style, first hit wins (the same rule the screen and its print button use):
  1. css: in the .md's own front matter (written by a person; read only) —
     it wins even over --style (then effective:false, styleReason front-matter)
  2. the style remembered for the file (this --style, or an earlier one)
  3. mdv.config.json  css / pdfOptions, nearest one above the .md, inside the project
  4. nothing chosen: built-in default — unless the project has styles/*.css,
     then it stops (exit 2, STYLE_UNDECIDED) and lists what to pick from.
Paired PDF options: pdf-options-<name>.json next to the CSS. --pdf-options always wins.
A style that does not exist is exit 2 (STYLE_NOT_FOUND).
A Marp deck (marp: true) wears only a slide style ("slides": true in styles.json);
a document wears no slide style. Otherwise styleIgnored says why (not-slide-style | slide-style).

--json prints one line on stdout:
  {ok,input,output,style,pdfOptions,styleName,styleReason,effective?,styleIgnored?,bytes,pages,fresh}
  styleReason = option | front-matter | remembered | mdv.config.json | default
  errors: {ok:false,code,error,styles?} (STYLE_UNDECIDED also: styleCandidates, next =
  the same command with --style <style>)
  fresh:false = this run did not write the PDF (an old file is still there).

Examples:
  mdv styles --json
  mdv pdf 提案.md --style 提案書 --json
  mdv pdf 提案.md --json          (uses the remembered style)
`);
}

/** `mdv pdf <file>`: `mdv convert` with the automatic CSS choice. */
export function runPdf(parsed) {
  return runConvert(parsed, { auto: true, help: showPdfHelp });
}
