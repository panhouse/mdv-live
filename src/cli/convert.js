/**
 * `mdv convert` subcommand: markdown/Marp -> PDF orchestration.
 *
 * - Marp routing uses the canonical `isMarp()` (src/rendering/markdown.js,
 *   re-exported from src/rendering/marpitAdapter.js) instead of a
 *   re-implemented regex (P1 SSOT fix — the old bin/mdv.js copy was
 *   byte-identical to the canonical one, just duplicated).
 * - Never calls process.exit(); returns exit codes (or throws UsageError
 *   for argument validation) so bin/mdv.js's main() is the only exit point.
 * - The actual PDF-generation seams (exportMarpPdf / exportMarkdownPdf) are
 *   injectable so unit tests can verify routing/path decisions without
 *   invoking the real marp-cli / md-to-pdf binaries.
 */

import fs from 'node:fs/promises';
import path from 'node:path';

import { isMarp } from '../rendering/markdown.js';
import { exportMarkdownPdf, exportMarpPdf } from '../services/pdf.js';
import { PRESETS, resolvePdfOptions, resolveStyle } from '../styles/index.js';
import { findPreset, listPresets, looksLikePresetName, presetDirs } from '../styles/presetDirs.js';
import { resolveAutoStyle } from '../styles/autoStyle.js';
import { loadConfig } from './config.js';
import { UsageError } from './errors.js';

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
                        (progress goes to stderr) — for scripts and AI agents
  -h, --help            Show this help message

Unknown options are an error (they used to be silently ignored).
Marp decks (marp: true) ignore --style/--pdf-options.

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

/**
 * Convert Marp presentation to PDF using the shared service.
 *
 * @param {string} inputPath - Resolved input file path
 * @param {string} outputPath - Resolved output file path
 * @param {object} [deps]
 * @param {typeof exportMarpPdf} [deps.exportMarpPdf] - Injectable PDF generation seam.
 * @returns {Promise<number>} Exit code
 */
export async function convertMarpToPdf(inputPath, outputPath, { exportMarpPdf: exportMarp = exportMarpPdf } = {}) {
  try {
    await exportMarp(inputPath, outputPath);
    console.log(`PDF saved: ${outputPath}`);
    return 0;
  } catch (err) {
    console.error(formatPdfToolError(err));
    return 1;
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
 * @returns {Promise<number>} Exit code
 */
export async function convertMarkdownToPdf(inputPath, outputPath, styleConfig, { exportMarkdownPdf: exportMd = exportMarkdownPdf } = {}) {
  console.log('Converting as document (A4 portrait)...');
  try {
    await exportMd(inputPath, outputPath, { styleConfig });
    console.log(`PDF saved: ${outputPath}`);
    return 0;
  } catch (err) {
    console.error(formatPdfToolError(err));
    return 1;
  }
}

/**
 * Convert markdown to PDF using the appropriate tool.
 * - Marp slides: use marp-cli (style option ignored)
 * - Regular markdown: use md-to-pdf with optional style preset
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

  const fileExists = await fs.access(resolved).then(() => true).catch(() => false);
  if (!fileExists) {
    console.error(`Error: File not found: ${inputPath}`);
    return 1;
  }

  const ext = path.extname(resolved).toLowerCase();
  if (!['.md', '.markdown'].includes(ext)) {
    console.error(`Error: Not a markdown file: ${inputPath}`);
    return 1;
  }

  const content = await fs.readFile(resolved, 'utf-8');
  const isMarpFile = isMarp(content);
  const defaultOutput = computeDefaultOutputPath(resolved);
  const finalOutput = outputPath ? path.resolve(outputPath) : defaultOutput;
  const report = deps.report || {};
  report.input = resolved;
  report.output = finalOutput;
  report.marp = isMarpFile;

  console.log(`Converting ${inputPath} to PDF...`);

  if (isMarpFile) {
    report.style = null;
    report.pdfOptions = null;
    return convertMarpToPdf(resolved, finalOutput, deps);
  }

  // Named preset from a preset folder (src/styles/presetDirs.js). Built-in
  // names (PRESETS) and anything that looks like a path keep their old
  // meaning.
  let effectiveStyle = styleArg;
  let effectivePdfOptions = pdfOptionsPath;
  if (styleArg && !Object.hasOwn(PRESETS, styleArg) && looksLikePresetName(styleArg)) {
    const preset = (deps.findPreset || findPreset)(styleArg);
    if (!preset) {
      const known = [...Object.keys(PRESETS), ...(deps.listPresets || listPresets)().map((p) => p.name)];
      console.error(`Error: Style preset not found: ${styleArg}\n  Presets: ${known.join(', ')}\n  Or pass a CSS file path (e.g. ./my-style.css). See: mdv convert --list-styles`);
      return 1;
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
    console.error(`Error: Style not found: ${styleArg}`);
    return 1;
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
    console.error(`Error: PDF options ${hint}: ${effectivePdfOptions}`);
    return 1;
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
  const extra = {};
  if (auto && !values.style && !values.css) {
    // `mdv pdf`: the file's own front matter / mdv.config.json decide
    // (src/styles/autoStyle.js — the same rule as the screen). Never a
    // silent unstyled PDF when the project has styles to choose from.
    const abs = path.resolve(input);
    const content = await fs.readFile(abs, 'utf-8').catch(() => '');
    const picked = resolveAutoStyle(abs, content);
    extra.styleSource = picked.source;
    if (picked.candidates) extra.styleCandidates = picked.candidates;
    if (picked.error || picked.source === 'undecided') {
      const code = picked.error ? 'STYLE_NOT_FOUND' : 'STYLE_UNDECIDED';
      const presets = listPresets().map((p) => p.name);
      const error = picked.error
        || 'no CSS is named for this file but the project has styles/ — pick one: --style <preset|file.css> (or --style default), or put `css: <preset|file>` in its front matter';
      if (values.json) {
        process.stdout.write(JSON.stringify({ ok: false, code, input: abs, ...extra, presets, error }) + '\n');
      } else {
        console.error(`Error (${code}): ${error}`);
        if (picked.candidates) console.error(`  Project CSS: ${picked.candidates.join(', ')}`);
        console.error(`  Presets: default, ${presets.join(', ')}`);
      }
      return 2;
    }
    styleArg = picked.css || undefined;
    pdfOptionsPath = values['pdf-options'] || picked.pdfOptions || undefined;
  } else {
    const config = await loadConfig(process.cwd());
    styleArg = values.style || values.css || config.css;
    pdfOptionsPath = values['pdf-options'] || config.pdfOptions;
    if (auto) extra.styleSource = 'flag';
  }

  if (!values.json) {
    return convertToPdf(input, values.output, styleArg, pdfOptionsPath);
  }
  return runConvertJson(input, values.output, styleArg, pdfOptionsPath, { extra });
}

/**
 * `--json`: human progress lines go to stderr, exactly one JSON line goes
 * to stdout — so a caller (script / AI agent) can parse stdout as-is and
 * never mistakes a stale PDF from an earlier run for this run's output
 * (`fresh` = the file was written by this run).
 */
async function runConvertJson(input, output, styleArg, pdfOptionsPath, deps = {}) {
  const report = {};
  const startedAt = Date.now();
  const origLog = console.log;
  console.log = (...args) => console.error(...args);
  let code;
  try {
    code = await convertToPdf(input, output, styleArg, pdfOptionsPath, { ...deps, report });
  } finally {
    console.log = origLog;
  }
  const result = { ok: code === 0, ...report, ...(deps.extra || {}) };
  if (report.output) {
    const stat = await fs.stat(report.output).catch(() => null);
    result.bytes = stat ? stat.size : null;
    // 1s slack: some filesystems store mtime at 1s resolution.
    result.fresh = !!stat && stat.mtimeMs >= startedAt - 1000;
    result.pages = stat ? await countPdfPages(report.output) : null;
  }
  (deps.write || ((line) => process.stdout.write(line)))(JSON.stringify(result) + '\n');
  return code;
}

/**
 * Page count by counting `/Type /Page` objects (not `/Pages`). Works for
 * the PDFs Chrome/Puppeteer and marp-cli write; returns null if none are
 * found (e.g. a PDF using compressed object streams) rather than guessing.
 */
export async function countPdfPages(pdfPath) {
  const buf = await fs.readFile(pdfPath).catch(() => null);
  if (!buf) return null;
  const n = (buf.toString('latin1').match(/\/Type\s*\/Page(?![a-zA-Z])/g) || []).length;
  return n > 0 ? n : null;
}

export { runConvertJson };

/** `mdv convert --list-styles [--json]` — what `--style <name>` can be. */
export function runListStyles(json, { list = listPresets, dirs = presetDirs } = {}) {
  const presets = list();
  if (json) {
    process.stdout.write(JSON.stringify({ ok: true, dirs: dirs(), presets }) + '\n');
    return 0;
  }
  const folders = dirs();
  console.log(`Preset folders: ${folders.length ? folders.join(', ') : '(none) — set MDV_STYLES_DIR or create ~/.mdv/styles'}`);
  console.log('default  (built-in, A4 20mm margins)');
  for (const p of presets) {
    console.log(`${p.name}  css=${p.css}  pdfOptions=${p.pdfOptions || '(built-in)'}`);
  }
  return 0;
}

export default convertToPdf;

/** `mdv pdf` help. */
export function showPdfHelp() {
  console.log(`
MDV pdf - Markdown to PDF, picking the CSS the file asks for

Usage: mdv pdf <input.md> [-o <output.pdf>] [--style <preset|file.css>] [--pdf-options <file>] [--json]

CSS, first hit wins (the same rule the viewer uses for the screen and its PDF button):
  1. --style / --css flag        (--style default = the built-in style)
  2. front matter   css: <preset name | path relative to the .md>   (pdf-options: <path>, optional)
  3. mdv.config.json  css / pdfOptions, nearest one above the .md, inside the project
  4. nothing named: built-in default — unless the project has styles/*.css,
     then it stops (exit 2, code STYLE_UNDECIDED) and lists the candidates
     instead of printing an unstyled PDF. A styles/ CSS is never applied implicitly.
Paired PDF options: pdf-options-<name>.json next to the CSS (then shorter names, then pdf-options.json).
--pdf-options always wins. A named CSS that does not exist is exit 2 (STYLE_NOT_FOUND).
The project = the folder directly under ~/projects, else the git root, else the file's folder.

--json prints one line on stdout:
  {ok,input,output,style,pdfOptions,styleSource,styleCandidates?,bytes,pages,fresh}
  fresh:false = this run did not write the PDF (an old file is still there).

Examples:
  mdv pdf 提案.md
  mdv pdf 提案.md --json
  mdv pdf 提案.md --style onepager -o 提案_1枚.pdf
`);
}

/** `mdv pdf <file>`: `mdv convert` with the automatic CSS choice. */
export function runPdf(parsed) {
  return runConvert(parsed, { auto: true, help: showPdfHelp });
}
