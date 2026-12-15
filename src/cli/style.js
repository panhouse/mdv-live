/**
 * `mdv style` / `mdv styles new` (0.6.28): the style of a document is
 * decided by the agent (Claude Code), never typed in on the screen. One
 * line in, one JSON line out:
 *
 *   mdv style <file.md>                     which style this file gets, and why
 *   mdv style <file.md> <name|label|css|default>
 *                                           remember it for the file — the SAME
 *                                           code as `mdv show/pdf --style`
 *                                           (rememberAndResolve)
 *   mdv style <folder> <name|...>           the folder's mdv.config.json `css`
 *                                           = default for every .md below it
 *   mdv style <file|folder> --unset         forget it / drop that `css`
 *   mdv styles new <name> --from <name>     copy a preset (CSS + paired
 *                                           pdf-options) to edit
 *
 * The answer always comes from src/styles/autoStyle.js resolveAutoStyle —
 * the one rule the screen (GET /api/doc-style) and `mdv pdf` use — so what
 * this command reports is what the screen and the PDF get. A `css:` in the
 * file's front matter wins over anything remembered: setting a style then
 * answers `effective:false, styleReason:'front-matter'` instead of
 * pretending.
 *
 * Writes: .mdv/state.json via rememberStyle/forgetStyle, mdv.config.json
 * via src/cli/config.js updateConfig (other keys kept, broken file never
 * overwritten), only inside a project folder (folderInProject). The .md is
 * never written.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { isMarp } from '../rendering/marpDetect.js';
import { checkSameProject, findProject, projectRoot, resolveAutoStyle } from '../styles/autoStyle.js';
import { checkStateFile, forgetStyle, rememberAndResolve, resolveStyleOption } from '../styles/rememberStyle.js';
import { findPreset, pairedPdfOptions, presetDirs, styleChoices } from '../styles/presetDirs.js';
import { atomicWrite } from '../utils/atomicWrite.js';
import { withLock } from '../concurrency/pathLock.js';
import { CONFIG_FILENAME, previewConfig, updateConfig } from './config.js';
import { runListStyles } from './convert.js';
import { UsageError } from './errors.js';

export const STYLE_OPTIONS = {
  unset: { type: 'boolean', default: false },
  json: { type: 'boolean', default: false },
  help: { type: 'boolean', short: 'h', default: false },
};

export const STYLES_OPTIONS = {
  from: { type: 'string' },
  label: { type: 'string' },
  for: { type: 'string' },
  slides: { type: 'boolean', default: false },
  json: { type: 'boolean', default: false },
  help: { type: 'boolean', short: 'h', default: false },
};

export function showStyleHelp() {
  console.log(`
MDV style - Which style a document gets, and choosing it (for AI agents)

Usage: mdv style <file.md> [--json]                  The style this file gets now, and why
       mdv style <file.md> <style> [--json]          Remember <style> for this file
       mdv style <folder> [<style>] [--json]         The folder's default (its mdv.config.json css)
       mdv style <file.md|folder> --unset [--json]   Forget it / remove the folder's css

  <style>  a name from \`mdv styles\`, its label (e.g. 提案書), a CSS path, or default
  file     remembered in the project's .mdv/state.json (same as mdv show --style);
           the .md is not changed. A css: in the file's front matter still wins
           (then effective:false, styleReason:"front-matter").
           A Marp deck wears only a slide style, a document no slide style
           (else effective:false, styleIgnored:"not-slide-style" | "slide-style").
  folder   written to <folder>/mdv.config.json "css" (other keys kept): the
           default for every .md below it, up to the project (~/projects/<x>, else
           the git root, else that folder). Not home itself or above it.
  --json   one JSON line:
           {ok,file|folder,style,label,css,pdfOptions,styleReason,effective?,styleIgnored?,slides?,note?,styleCandidates?,styles?}
           styleReason = front-matter | remembered | mdv.config.json | default | undecided
           errors: {ok:false,code,error,styles?}
           codes: NOT_FOUND NOT_MARKDOWN STYLE_NOT_FOUND STYLES_UNREADABLE STATE_INVALID CONFIG_INVALID CATALOG_INVALID OUTSIDE_PROJECT

The screen and \`mdv pdf\` use exactly the style this reports.

Examples:
  mdv style 04_提案/提案.md --json
  mdv style 04_提案/提案.md 提案書 --json
  mdv style 02_議事録 minutes --json
`);
}

export function showStylesHelp() {
  console.log(`
MDV styles - The styles \`mdv show/pdf/style\` accept, and making a new one

Usage: mdv styles [--json]
       mdv styles new <name> --from <style> [--label <word>] [--for <what for>] [--slides] [--json]

  --json  {ok,dirs,styles:[{name,label,aliases,for,slides,css,pdfOptions}]}
  --from  name, label, alias, default (標準) or CSS path in the current project or style folders.
  new     copies <style>'s CSS (and its paired pdf-options) to <name> in the
          style folder ($MDV_STYLES_DIR, else ~/.mdv/styles) — from default:
          the package's sample CSS (and PDF options) to edit —, adds the label /
          what-for to styles.json there, and answers {ok,name,css,pdfOptions,...}
          — then edit that CSS. An existing name or label is never overwritten
          (STYLE_EXISTS).
  --slides  the new style is for Marp decks ("slides": true in styles.json;
          a copy of a slide style is one too). Only decks wear it.

Examples:
  mdv styles --json
  mdv styles new report-wide --from report --label 横長の提案書 --for "提案書（A4横）" --json
  mdv style 04_提案/提案.md report-wide --json
`);
}

class StyleError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.code = code;
    this.extra = extra;
  }
}

const toPosix = (p) => p.split(path.sep).join('/');
function realpathOr(p) {
  try { return fs.realpathSync(p).normalize('NFC'); } catch { return path.resolve(p).normalize('NFC'); }
}
const under = (root, p) => {
  const rel = path.relative(root, p);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : null;
};

/**
 * A folder whose mdv.config.json `mdv style` may write, named by a path in
 * the same project as its real (realpath) folder — never a link into
 * another project (from a project or from outside):
 *   - under ~/projects: inside one project folder (not ~/projects itself);
 *   - 0.8.0, elsewhere: a folder in a git repository (up to its root), or a
 *     plain folder itself — an npm user's project is not under ~/projects.
 *     Never home itself, a folder above it, or the filesystem root.
 */
export function folderInProject(dir, home = os.homedir()) {
  const projects = path.resolve(home, 'projects').normalize('NFC');
  const realProjects = realpathOr(projects);
  const realDir = realpathOr(dir);
  // 0.6.40: ~/projects itself may be a link — a path already resolved is
  // named under its target (mdv style resolves the folder first)
  const given = path.resolve(dir).normalize('NFC');
  const homes = [path.resolve(home).normalize('NFC'), realpathOr(home)];
  for (const p of [given, realDir]) {
    if (p === path.parse(p).root || [...homes, projects, realProjects].includes(p) || homes.some((h) => under(p, h))) return false;
  }
  const real = under(realProjects, realDir);
  const lexical = under(projects, given) || under(realProjects, given);
  if (real || lexical) return !!real && !!lexical && lexical.split(path.sep)[0] === real.split(path.sep)[0];
  const named = findProject(given, home);
  const actual = findProject(realDir, home);
  return !actual.bounded || realpathOr(named.root) === actual.root;
}

/** Name / label / css / pdfOptions / styleReason of a resolveAutoStyle result. */
function describe(picked, find) {
  const name = picked.source === 'undecided' ? null
    : picked.name || (picked.css ? path.basename(picked.css, '.css') : 'default');
  let label = null;
  if (name === 'default' && !picked.css) label = '標準';
  else if (name && picked.css) {
    const preset = find(name);
    if (preset && realpathOr(preset.css) === realpathOr(picked.css)) label = preset.label;
  }
  return { style: name, label, css: picked.css || null, pdfOptions: picked.pdfOptions || null, styleReason: picked.source };
}

/** Why a style does not apply (styleIgnored, 0.7.3). */
const IGNORED_NOTE = {
  'not-slide-style': 'a Marp deck: only a slide style (styles.json "slides": true) applies to it; with this style the screen and the PDF use the deck\'s own Marp theme',
  'slide-style': 'a slide style: it applies only to Marp decks (marp: true); this document gets the built-in look',
};

/** What a .md placed directly in `dir` would get. */
function probeFolder(dir, opts) {
  return resolveAutoStyle(path.join(dir, '\u0001mdv-style-probe.md'), '', opts);
}

/**
 * @param {{values: Record<string, unknown>, positionals: string[]}} parsed
 * @param {{write?: (line: string) => void, home?: string}} [deps]
 */
export async function runStyle({ values, positionals = [] }, deps = {}) {
  if (values.help) {
    showStyleHelp();
    return 0;
  }
  if (positionals.length < 1 || positionals.length > 2) {
    throw new UsageError('Error: mdv style <file.md|folder> [<style>] [--unset]', { showHelp: showStyleHelp });
  }
  if (values.unset && positionals.length === 2) {
    throw new UsageError('Error: give a style or --unset, not both', { showHelp: showStyleHelp });
  }
  const write = deps.write || ((line) => process.stdout.write(line));
  const homeOpt = deps.home ? { home: deps.home } : {};
  const dirs = presetDirs(homeOpt);
  const find = (n) => findPreset(n, dirs);
  const autoOpts = { ...homeOpt, findPreset: find };

  const fail = (code, message, extra = {}) => {
    const body = { ok: false, code, error: message, ...extra };
    if (code === 'STYLE_NOT_FOUND') body.styles = styleChoices(dirs);
    if (values.json) write(JSON.stringify(body) + '\n');
    else console.error(`ERROR (${code}): ${message}`);
    return 1;
  };
  const done = (result) => {
    if (values.json) write(JSON.stringify(result) + '\n');
    else {
      const where = result.file || result.folder;
      write(`STYLE ${result.style ?? '(undecided)'} (${result.styleReason})${result.effective === false ? ' NOT EFFECTIVE' : ''} ${where}${result.css ? ` css=${result.css}` : ''}${result.note ? `\n  ${result.note}` : ''}\n`);
    }
    return 0;
  };

  const target = realpathOr(positionals[0]);
  let stat;
  try { stat = fs.statSync(target); } catch { return fail('NOT_FOUND', `not found: ${positionals[0]}`); }
  const style = positionals[1];

  try {
    if (stat.isDirectory()) return done(await styleFolder(target, style, values.unset, { homeOpt, autoOpts, find, dirs, home: deps.home, given: path.resolve(positionals[0]) }));
    if (!['.md', '.markdown'].includes(path.extname(target).toLowerCase())) {
      return fail('NOT_MARKDOWN', `not a markdown file: ${positionals[0]}`);
    }
    // The file is keyed by the path as given (not its real path): that is
    // what `mdv pdf <path>` and the screen (rootDir + relative path) look up,
    // so a linked .md answers what they use — and its memory stays in the
    // project it was named in.
    return done(await styleFile(path.resolve(positionals[0]).normalize('NFC'), style, values.unset, { homeOpt, autoOpts, find, dirs }));
  } catch (err) {
    if (err instanceof StyleError) return fail(err.code, err.message, err.extra);
    if (['STATE_INVALID', 'CONFIG_INVALID', 'CATALOG_INVALID', 'OUTSIDE_PROJECT'].includes(err.code)) return fail(err.code, err.message);
    return fail('STYLE_FAILED', err.message);
  }
}

async function styleFile(file, style, unset, { homeOpt, autoOpts, find, dirs }) {
  // 0.6.40: not through a link into another project (show / pdf refuse it too)
  checkSameProject(file, homeOpt);
  const content = fs.readFileSync(file, 'utf-8');
  let chosen = null;
  let removed = null;
  if (style !== undefined) {
    chosen = resolveStyleOption(file, style, { find, ...homeOpt });
    if (!chosen.ok) throw new StyleError(chosen.code || 'STYLE_NOT_FOUND', chosen.error);
  }
  // 0.6.34: --unset asks "what if nothing were remembered" first and
  // forgets only when that is not a failure (it used to fail after the
  // memory was already gone); rememberAndResolve does the same for a style.
  // 0.6.37: the answer is also described (describe reads styles.json —
  // CATALOG_INVALID) BEFORE anything is written.
  const failIf = (picked) => {
    if (picked.error) {
      throw new StyleError(picked.code || 'STYLE_NOT_FOUND', picked.error, { file, styleReason: picked.source, ...(chosen ? { remembered: chosen.name } : {}) });
    }
  };
  let picked;
  let described;
  if (chosen) {
    picked = (await rememberAndResolve(file, content, chosen, autoOpts, (p) => { described = describe(p, find); })).picked;
  } else {
    picked = resolveAutoStyle(file, content, unset ? { ...autoOpts, remembered: null } : autoOpts);
    failIf(picked);
    described = describe(picked, find);
    if (unset) removed = await forgetStyle(file, homeOpt);
  }
  failIf(picked);
  const result = { ok: true, file, ...described };
  if (isMarp(content)) result.marp = true;
  if (picked.slides) result.slides = true;
  if (chosen) {
    result.remembered = chosen.name;
    result.effective = picked.source === 'remembered' && !picked.ignored;
    if (picked.source === 'front-matter') {
      result.note = 'remembered, but the css: in this file\'s front matter wins on screen and in the PDF; remove that line to use the remembered style';
    }
  }
  // 0.7.3: a style of the other kind does not apply (src/styles/autoStyle.js)
  if (picked.ignored) {
    result.effective = false;
    result.styleIgnored = picked.ignored;
    result.note = IGNORED_NOTE[picked.ignored];
  }
  if (removed !== null) result.unset = removed;
  if (picked.candidates) {
    result.styleCandidates = picked.candidates;
    result.styles = styleChoices(dirs);
  }
  return result;
}

async function styleFolder(dir, style, unset, { homeOpt, autoOpts, find, dirs, home, given }) {
  const configFile = path.join(dir, CONFIG_FILENAME);
  const writing = unset || style !== undefined;
  let chosen = null;
  let changed = null;
  if (writing) {
    // the path as given AND its real target must be the same project
    if (!folderInProject(given, home) || !folderInProject(dir, home)) {
      throw new StyleError('OUTSIDE_PROJECT', `not a project folder — a folder under ~/projects/<project>, in a git repository, or another folder than your home and those above it, not reached through a link into another project (nothing was written): ${dir}`);
    }
    let link;
    try { link = fs.lstatSync(configFile).isSymbolicLink(); } catch { link = false; }
    if (link) throw new StyleError('OUTSIDE_PROJECT', `${configFile} is a symbolic link (nothing was written)`);
    // 0.6.31: read everything the answer needs BEFORE writing — a broken
    // .mdv/state.json used to fail after mdv.config.json was already
    // changed (or removed), while saying "nothing was written".
    checkStateFile(path.join(dir, 'probe.md'), homeOpt);
  }
  let mutate = null;
  if (unset) {
    mutate = (c) => { delete c.css; };
  } else if (style !== undefined) {
    chosen = resolveStyleOption(configFile, style, { find, ...homeOpt });
    if (!chosen.ok) throw new StyleError(chosen.code || 'STYLE_NOT_FOUND', chosen.error);
    const value = chosen.preset ? chosen.name : toPosix(path.relative(dir, chosen.css));
    mutate = (c) => { c.css = value; };
  }
  // 0.6.37: answer "what if it were written" first and write only when that
  // answer (and its description) is not a failure — `--unset` used to drop
  // the css (or the whole file) and then fail on a parent's setting.
  const next = mutate ? previewConfig(dir, mutate) : null;
  const picked = probeFolder(dir, mutate ? { ...autoOpts, config: { file: configFile, value: next } } : autoOpts);
  if (picked.error) throw new StyleError(picked.code || 'STYLE_NOT_FOUND', picked.error, { folder: dir, styleReason: picked.source });
  const result = { ok: true, folder: dir, config: configFile, ...describe(picked, find) };
  if (mutate) ({ changed } = await updateConfig(dir, mutate));
  if (chosen) {
    result.effective = picked.source === 'mdv.config.json';
    const config = next || {};
    if (typeof config.pdfOptions === 'string') {
      result.note = `mdv.config.json also sets pdfOptions (${config.pdfOptions}); it is kept and wins over the style's own pdf-options`;
    }
    result.scope = 'every .md below this folder, unless the file has its own style (front matter css: or remembered) or a nearer mdv.config.json';
    // 0.7.3: the probe is a document; say what the decks below get
    if (picked.ignored === 'slide-style') {
      result.slides = true;
      result.note = 'a slide style: the Marp decks below wear it; the other .md files get the built-in look';
    }
  }
  if (changed !== null) result.changed = changed;
  if (unset) result.unset = changed;
  if (picked.candidates) {
    result.styleCandidates = picked.candidates;
    result.styles = styleChoices(dirs);
  }
  return result;
}

const PRESET_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
/**
 * 0.8.0: a copy of the built-in default starts from the package's sample
 * (a plain look: no logo, no names) instead of an empty file — the agent
 * edits it instead of first looking for how a style is written.
 */
const SAMPLES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'styles');
const SAMPLE_CSS = { document: 'report.example.css', slides: 'slides.example.css' };
const SAMPLE_PDF_OPTIONS = 'report.pdf-options.example.json';
const LOCK_WAIT_MS = 10000;
const LOCK_STALE_MS = 30000;

/**
 * Run `fn` holding `lockFile` (O_EXCL) — the catalog's read-change-write
 * across PROCESSES (withLock only covers this one): two `mdv styles new`
 * at once must not drop each other's entry. A lock older than
 * LOCK_STALE_MS (a killed process) is taken over.
 */
async function withFileLock(lockFile, waitMs, fn) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      await (await fs.promises.open(lockFile, 'wx')).close();
      break;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      const st = await fs.promises.stat(lockFile).catch(() => null);
      if (st && Date.now() - st.mtimeMs > LOCK_STALE_MS) await fs.promises.unlink(lockFile).catch(() => {});
      else if (Date.now() > deadline) throw new StyleError('STYLE_FAILED', `${lockFile} is held by another process (nothing was added to styles.json)`);
      else await new Promise((r) => setTimeout(r, 20));
    }
  }
  try {
    return await fn();
  } finally {
    await fs.promises.unlink(lockFile).catch(() => {});
  }
}

/** Create `file` with `text` only if it does not exist yet (temp + link: never half-written, never replaced). */
async function writeNew(file, text) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  await fs.promises.writeFile(tmp, text, { flag: 'wx', mode: 0o644 });
  try {
    await fs.promises.link(tmp, file);
  } catch (err) {
    if (err.code === 'EEXIST') throw new StyleError('STYLE_EXISTS', `already exists (not overwritten): ${file}`);
    throw err;
  } finally {
    await fs.promises.unlink(tmp).catch(() => {});
  }
}

/**
 * `mdv styles new <name> --from <style>`: copy a preset to edit.
 * @returns {Promise<{ok: true, name: string, css: string, pdfOptions: string|null, label: string|null, for: string, slides: boolean, from: string, dir: string}>}
 */
export async function createPreset({ name, from, label, forText, slides = false }, { env = process.env, home = os.homedir(), lockWaitMs = LOCK_WAIT_MS } = {}) {
  if (!PRESET_NAME.test(name) || name === 'default') {
    throw new StyleError('BAD_NAME', `a style name is letters, digits, - and _ (and not "default"): ${name}`);
  }
  const dirs = presetDirs({ env, home });
  const taken = findPreset(name, dirs);
  if (taken) throw new StyleError('STYLE_EXISTS', `a style named ${name} already exists (not overwritten): ${taken.css}`);
  if (label !== undefined) {
    if (!label || label === '標準' || label === 'default') throw new StyleError('STYLE_EXISTS', `label already used by the built-in default: ${label}`);
    const byLabel = findPreset(label, dirs);
    if (byLabel) throw new StyleError('STYLE_EXISTS', `the label ${label} already names the style ${byLabel.name}`);
  }
  // No target Markdown here: use the same boundary as `mdv style .`.
  const source = resolveStyleOption(path.resolve(CONFIG_FILENAME), from, {
    home, dirs, find: (value) => findPreset(value, dirs),
  });
  if (!source.ok) throw new StyleError(source.code || 'STYLE_NOT_FOUND', source.error);
  if (!source.preset && source.pdfOptions) {
    const roots = [projectRoot(process.cwd(), { home }), ...dirs];
    const pdf = realpathOr(source.pdfOptions);
    if (!roots.some(root => under(realpathOr(root), pdf))) {
      throw new StyleError('STYLE_NOT_FOUND', `pdf-options outside the project: ${from}`);
    }
  }

  const dir = env.MDV_STYLES_DIR ? path.resolve(env.MDV_STYLES_DIR) : path.join(home, '.mdv', 'styles');
  await fs.promises.mkdir(dir, { recursive: true });
  const css = path.join(dir, `${name}.css`);
  const pdf = path.join(dir, `pdf-options-${name}.json`);
  const catalogFile = path.join(dir, 'styles.json');
  for (const f of [css, pdf]) {
    if (fs.existsSync(f)) throw new StyleError('STYLE_EXISTS', `already exists (not overwritten): ${f}`);
  }
  const readCatalog = () => {
    // a link (even a dangling one) is not ours to replace
    let link;
    try { link = fs.lstatSync(catalogFile).isSymbolicLink(); } catch { link = false; }
    if (link) throw new StyleError('CATALOG_INVALID', `a symbolic link (nothing was written): ${catalogFile}`);
    let text;
    try {
      text = fs.readFileSync(catalogFile, 'utf-8');
    } catch (err) {
      if (err.code === 'ENOENT') return {};
      throw new StyleError('CATALOG_INVALID', `cannot read (nothing was written): ${catalogFile}`);
    }
    let parsed;
    try { parsed = JSON.parse(text); } catch { parsed = null; }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new StyleError('CATALOG_INVALID', `not valid JSON object (fix or remove it; nothing was written): ${catalogFile}`);
    }
    return parsed;
  };
  if (Object.hasOwn(readCatalog(), name)) throw new StyleError('STYLE_EXISTS', `${catalogFile} already has ${name} (not overwritten)`);

  // 0.7.3: a style for Marp decks (src/styles/autoStyle.js)
  const forSlides = slides || source.slides === true;
  const sample = (file) => fs.readFileSync(path.join(SAMPLES_DIR, file), 'utf-8');
  const cssText = source.css
    ? fs.readFileSync(source.css, 'utf-8')
    : `/* ${name} - a copy of the built-in default: the package's sample ${forSlides ? 'slide ' : ''}style, to edit */\n\n${sample(forSlides ? SAMPLE_CSS.slides : SAMPLE_CSS.document)}`;
  // The copy prints like its source: its own pdf-options, or — when the
  // source had none but this folder would pair another one with the new
  // name — an empty one (= built-in defaults). 0.8.0: a document copy of
  // the built-in default gets the sample's PDF options (a deck's PDF has none).
  let pdfText = null;
  if (source.pdfOptions) pdfText = fs.readFileSync(source.pdfOptions, 'utf-8');
  else if (!source.css && !forSlides) pdfText = sample(SAMPLE_PDF_OPTIONS);
  else if (pairedPdfOptions(dir, name)) pdfText = '{}\n';

  const forLine = forText || `copy of ${source.name}`;
  const entry = { for: forLine };
  if (label) entry.label = label;
  if (forSlides) entry.slides = true;
  // the whole write under one lock (this process + other processes), so
  // two `styles new` never drop each other's styles.json entry, and a
  // lock we cannot get writes nothing
  await withLock(catalogFile, () => withFileLock(`${catalogFile}.lock`, lockWaitMs, async () => {
    const catalog = readCatalog();
    if (Object.hasOwn(catalog, name)) throw new StyleError('STYLE_EXISTS', `${catalogFile} already has ${name} (not overwritten)`);
    if (pdfText !== null) await writeNew(pdf, pdfText);
    try {
      await writeNew(css, cssText);
    } catch (err) {
      if (pdfText !== null) await fs.promises.unlink(pdf).catch(() => {});
      throw err;
    }
    catalog[name] = entry;
    const stat = fs.existsSync(catalogFile) ? fs.statSync(catalogFile) : null;
    await atomicWrite(catalogFile, JSON.stringify(catalog, null, 2) + '\n', stat);
  }));
  const made = findPreset(name, presetDirs({ env, home }));
  return {
    ok: true,
    name,
    css: made ? made.css : css,
    pdfOptions: made ? made.pdfOptions : pairedPdfOptions(dir, name),
    label: label || null,
    for: forLine,
    slides: forSlides,
    from: source.name,
    dir,
  };
}

/** `mdv styles [--json]` and `mdv styles new ...`. */
export async function runStyles({ values, positionals = [] }, deps = {}) {
  if (values.help) {
    showStylesHelp();
    return 0;
  }
  if (positionals.length === 0) {
    if (values.from !== undefined || values.label !== undefined || values.for !== undefined || values.slides) {
      throw new UsageError('Error: --from/--label/--for/--slides are for: mdv styles new <name> --from <style>', { showHelp: showStylesHelp });
    }
    return runListStyles(values.json);
  }
  if (positionals[0] !== 'new' || positionals.length !== 2) {
    throw new UsageError('Error: mdv styles [--json] | mdv styles new <name> --from <style>', { showHelp: showStylesHelp });
  }
  if (!values.from) throw new UsageError('Error: mdv styles new <name> needs --from <style> (see: mdv styles)', { showHelp: showStylesHelp });
  const write = deps.write || ((line) => process.stdout.write(line));
  const env = deps.env || process.env;
  const home = deps.home || os.homedir();
  try {
    const made = await createPreset({ name: positionals[1], from: values.from, label: values.label, forText: values.for, slides: values.slides }, { env, home, ...(deps.lockWaitMs ? { lockWaitMs: deps.lockWaitMs } : {}) });
    if (values.json) write(JSON.stringify(made) + '\n');
    else write(`CREATED ${made.name} css=${made.css}${made.pdfOptions ? ` pdfOptions=${made.pdfOptions}` : ''}\n`);
    return 0;
  } catch (err) {
    const code = err instanceof StyleError || err.code === 'CATALOG_INVALID' ? err.code : 'STYLE_FAILED';
    const body = { ok: false, code, error: err.message };
    if (code === 'STYLE_NOT_FOUND') body.styles = styleChoices(presetDirs({ env, home }));
    if (values.json) write(JSON.stringify(body) + '\n');
    else console.error(`ERROR (${code}): ${err.message}`);
    return 1;
  }
}
