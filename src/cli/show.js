/**
 * `mdv show <file> [--heading <text>] [--style <name|css>] [--open] [--popout] [--json]` (0.6.18).
 *
 * One command for "put this file in front of the owner", built for an AI
 * agent: it never has to start a server, guess a port, or guess whether
 * the screen really changed.
 *
 *   1. --heading is resolved from the file BEFORE any window is touched:
 *      exact text → the one heading containing it → else HEADING_AMBIGUOUS
 *      (+ candidates) / HEADING_NOT_FOUND, exit 1.
 *   2. --style (preset name, its label such as 「提案書」, a CSS path, or
 *      `default`) is remembered for the file in the project's
 *      .mdv/state.json (the .md is never written), so the screen and the
 *      next `mdv pdf` use the same CSS.
 *   3. the server: a running one (that speaks show-reply) whose root
 *      contains the file, deepest root first; none → start one rooted at
 *      the PROJECT folder (~/projects/<x>, else the git root, else the
 *      file's folder — src/styles/autoStyle.js projectRoot), so files in
 *      other folders of the same project share it.
 *   4. without --open / --popout: nothing on screen changes; status
 *      "ready" + the URL.
 *      --open: the most recently active mdv window shows it (one window,
 *      never all of them); none open → the URL is opened in the
 *      background and the command waits for that window.
 *      --popout: the heading's section — or with --block [n] one code
 *      block — in its own window; the same part's window is reused if open.
 *      --popout --url-only (0.6.36): no window is opened or asked — only
 *      that window's URL (status "url", shown:false), for an app with one
 *      built-in browser (Codex, ChatGPT) to open in a tab of its own.
 *      0.8.0: --url-only without --popout gives the main window's URL the
 *      same way; a --heading path (`B > 概要`) works in every mode.
 *      status "shown" only after the window itself answered; otherwise
 *      exit 1 with a code (NO_WINDOW / SHOW_TIMEOUT / PART_NOT_FOUND ...).
 *
 * Windows opened here use the "present" view (?view=present): no file
 * list, no tab bar, no edit buttons — only the document and its style.
 * Never kills or restarts a running server.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEFAULT_PORT, SHOW_START_POLL_MS } from '../config/constants.js';
import { extractBlocks, extractHeadings } from '../rendering/headings.js';
import { isMarp } from '../rendering/marpDetect.js';
import { blockAnchor, matchHeading, popoutKey, popoutUrl, sectionAnchor } from '../static/lib/blockPopout.js';
import { checkSameProject, projectRoot, resolveAutoStyle } from '../styles/autoStyle.js';
import { checkRememberWritable, rememberAndResolve, resolveStyleOption } from '../styles/rememberStyle.js';
import { presetDirs, styleChoices } from '../styles/presetDirs.js';
import { styleUndecided, UsageError } from './errors.js';

export const SHOW_OPTIONS = {
  heading: { type: 'string' },
  block: { type: 'string' },
  style: { type: 'string', short: 's' },
  open: { type: 'boolean', default: false },
  popout: { type: 'boolean', default: false },
  'url-only': { type: 'boolean', default: false },
  root: { type: 'string' },
  json: { type: 'boolean', default: false },
  help: { type: 'boolean', short: 'h', default: false },
};

/** Ports probed for running servers (same span findAvailablePort walks). */
export const SHOW_PORT_SPAN = 100;
/**
 * 0.6.20: and be at least this version — an 0.6.18 server also says
 * show-reply but has no present window (it would reuse an ordinary window
 * with the file list and other tabs). An older one is left running; a new
 * one is started next to it.
 */
export const MIN_SERVER_VERSION = '0.6.19';
function atLeast(version, min) {
  const a = String(version || '').split('.').map((n) => parseInt(n, 10) || 0);
  const b = min.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) !== b[i]) return (a[i] || 0) > b[i];
  }
  return true;
}
/** A server must announce this in /api/info `features` to be reused. */
export const SHOW_FEATURE = 'show-reply';
/**
 * 0.8.0: and this one when a same-named heading is pointed at — an older
 * server drops headingIndex and lands on the first of them; it is left
 * running and a new one is started next to it (as for MIN_SERVER_VERSION).
 */
export const HEADING_INDEX_FEATURE = 'heading-index';
const PROBE_TIMEOUT_MS = 800;
const START_TIMEOUT_MS = 15000;
// 0.6.43: how long a show that started a server waits for its watcher's
// first scan (/api/info `watching`); past it, show answers watchReady:false
const WATCH_READY_TIMEOUT_MS = 10000;
const OPEN_WAIT_MS = 20000;
const BIN_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'mdv.js');

export function showShowHelp() {
  console.log(`
MDV show - Put a file in front of the owner, from a script / AI agent

Usage: mdv show <file> [--heading <text>] [--style <name|file.css>] [--open | --popout [--block [n]]] [--url-only] [--json]

  --heading <text>  Heading to go to: exact text, else the one heading that
                    contains it (several → HEADING_AMBIGUOUS + candidates);
                    a candidate's path form (A > 概要) works in every mode
  --style <x>       Style for this file: a name from \`mdv styles\` (e.g. 提案書),
                    a CSS path, or default. Remembered for the file in the
                    project's .mdv/state.json (the .md is not changed);
                    the screen and \`mdv pdf\` use it too.
  --open            Show it in the most recently used mdv window (opens one
                    in the background if none); waits until the window says
                    it is shown
  --popout          Show the --heading's section in its own window (reused
                    if already open); waits until it is shown
  --block [n]       With --popout: the n-th code block (default 1) of the
                    --heading's section, or of the file without --heading
  --url-only        Open no window, ask none: only return the URL (status
                    "url") — the main window's, or with --popout the
                    pop-out's. In an app's built-in browser (Codex, ChatGPT)
                    open that URL in a new tab
  --root <dir>      Folder to serve if a new server has to start
                    (default: the project folder of the file)
  --json            Exactly one JSON line on stdout, errors included:
                    {ok,status,shown,url,file,path,heading,view,style,styleReason,server}
                    ok:true (exit 0) is the one success sign; status says what happened:
                    status = "ready" (URL only, screen untouched, shown:false) | "shown" (shown:true)
                             | "url" (--url-only: the URL to open, shown:false)
                    styleReason = option | remembered | front-matter | mdv.config.json | default | undecided
                    with --style: effective (false = a front matter css: still wins,
                    or styleIgnored: not-slide-style | slide-style)
                    undecided → styleCandidates + styles [{name,label,for}]; with --open /
                    --popout / --url-only it stops instead (STYLE_UNDECIDED, exit 1) and
                    says the command to run next (next: the same with --style <style>)
                    errors: {ok:false,code,error,candidates?,styles?}

Without --open / --popout nothing on screen changes (status "ready").

Examples:
  mdv show 02_議事録/2026-12-14.md --heading 話の筋 --popout --json
  mdv show 04_提案/提案.md --style 提案書 --open --json
  mdv show 02_議事録/2026-12-14.md --heading 話の筋 --popout --block --json
`);
}

function realpathOrResolve(p) {
  try {
    return fs.realpathSync(p).normalize('NFC');
  } catch {
    return path.resolve(p).normalize('NFC');
  }
}

/** Is `file` inside `root` (both real, NFC-normalized paths)? */
export function isInside(root, file) {
  const rel = path.relative(root, file);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

async function fetchJson(url, init = {}, timeoutMs = PROBE_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    // redirect 'manual': a redirect is not followed — its 3xx is the answer.
    // A program redirecting /api/info to a real mdv on another port was
    // taken for that mdv (its pid and serverId), and `mdv -k` then sent the
    // stop to the redirecting program. An mdv never redirects /api/info.
    const res = await fetch(url, { redirect: 'manual', ...init, signal: ctrl.signal });
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch { body = null; }
    return { status: res.status, body };
  } finally {
    clearTimeout(timer);
  }
}

/** Running mdv servers on the probed span: [{port, root, version, features, styleDirs, serverId, pid}] (pid null from a server before it answered one). */
export async function discoverServers({ startPort = DEFAULT_PORT, span = SHOW_PORT_SPAN, fetcher = fetchJson } = {}) {
  const ports = Array.from({ length: span }, (_, i) => startPort + i);
  const found = await Promise.all(ports.map(async (port) => {
    try {
      const { status, body } = await fetcher(`http://127.0.0.1:${port}/api/info`);
      if (status === 200 && body && typeof body.rootPath === 'string' && typeof body.version === 'string') {
        const features = Array.isArray(body.features) ? body.features : [];
        const styleDirs = Array.isArray(body.styleDirs) ? body.styleDirs : null;
        const serverId = typeof body.serverId === 'string' ? body.serverId : null;
        const pid = Number.isInteger(body.pid) ? body.pid : null;
        return { port, root: realpathOrResolve(body.rootPath), version: body.version, features, styleDirs, serverId, pid };
      }
    } catch {
      // closed port / not mdv
    }
    return null;
  }));
  return found.filter(Boolean);
}

/**
 * The server whose root contains `file`, deepest root first. Servers that
 * cannot answer show requests (older versions) are skipped — a new one is
 * started instead of reporting "shown" for a window that never replied.
 */
export function pickServer(servers, file, need = []) {
  return servers
    .filter((s) => [SHOW_FEATURE, ...need].every((f) => (s.features || []).includes(f)) && atLeast(s.version, MIN_SERVER_VERSION) && isInside(s.root, file))
    .sort((a, b) => b.root.length - a.root.length)[0] || null;
}

/** A free port, or {denied: code} when listening itself was refused (EPERM/EACCES — a sandbox). */
async function freePortFrom(servers, startPort, probe) {
  const used = new Set(servers.map((s) => s.port));
  let denied = null;
  for (let port = startPort; port < startPort + SHOW_PORT_SPAN; port++) {
    if (used.has(port)) continue;
    const status = await probe(port);
    if (status === 'free') return { port };
    if (status === 'EPERM' || status === 'EACCES') denied = status;
  }
  return { denied };
}

/**
 * 0.6.43: wait (at most WATCH_READY_TIMEOUT_MS) until a server we just
 * started says its file watcher finished the first scan — an edit before
 * that never reaches the window. On a huge folder the scan outlasts this;
 * then show answers anyway, with watchReady:false.
 * 0.6.45: another server on the port meanwhile (another serverId) is not
 * waited for — show fails with SERVER_CHANGED instead of showing it.
 */
export async function waitWatching(port, serverId, fetcher = fetchJson) {
  const deadline = Date.now() + WATCH_READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const { status, body } = await fetcher(`http://127.0.0.1:${port}/api/info`);
      if (status === 200 && body && serverId && body.serverId !== serverId) {
        throw new ShowError('SERVER_CHANGED', `another server took port ${port} while mdv show waited for it — nothing was shown; run mdv show again`);
      }
      if (status === 200 && body && body.watching === true) return true;
    } catch (err) {
      if (err instanceof ShowError) throw err;
      // busy scanning — ask again
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

async function startServer(root, servers, deps = {}) {
  const { portStatus } = await import('./registry.js');
  const { port, denied } = await freePortFrom(servers, DEFAULT_PORT, deps.probePort || portStatus);
  // 0.6.34: a sandbox (e.g. Codex workspace-write) refusing the listen is
  // not "no free port" — say so, the server has to be started outside it
  if (!port && denied) {
    throw new ShowError('SERVER_START_DENIED', `listening on a port was refused (${denied}) — a sandbox may have stopped the server from starting; start \`mdv <folder> --no-browser\` outside the sandbox, then run mdv show again`);
  }
  if (!port) throw new Error('no free port to start a server');
  const child = spawn(process.execPath, [BIN_PATH, root, '--no-browser', '-p', String(port)], {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const { status, body } = await fetchJson(`http://127.0.0.1:${port}/api/info`);
      if (status === 200 && body && realpathOrResolve(body.rootPath) === root) {
        const watchReady = body.watching === true || await waitWatching(port, body.serverId || null);
        return { port, root, version: body.version, started: true, pid: child.pid, serverId: body.serverId || null, watchReady, depth: body.depth };
      }
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, SHOW_START_POLL_MS));
  }
  throw new Error(`server did not come up on port ${port} within ${START_TIMEOUT_MS / 1000}s`);
}

/**
 * Main-window URL in the present view. 0.8.0: headingIndex = which of the
 * headings with that very text (0-based), only when the text is not unique.
 */
export function buildUrl(port, relPath, heading, headingIndex) {
  const params = new URLSearchParams({ path: relPath, view: 'present' });
  if (heading) params.set('heading', heading);
  if (heading && Number.isInteger(headingIndex)) params.set('headingIndex', String(headingIndex));
  return `http://localhost:${port}/?${params.toString()}`;
}

/**
 * 0.8.0: which of the headings with `heading`'s very text it is — in the
 * file (`doc`, for the URL) and on its Marp slide (`slide`, for the window,
 * which looks on that slide only) — each only when that text is not unique
 * there (a unique one keeps the old request: text, then "contains").
 */
function sameTextIndex(content, heading) {
  // an HTML heading with the same text above it counts too (nth > 0)
  const all = extractHeadings(content);
  const doc = heading.nth > 0 || all.filter((h) => h.text === heading.text).length > 1 ? heading.nth : undefined;
  if (!isMarp(content)) return { doc, slide: doc };
  const onSlide = heading.slideNth > 0 || all.filter((h) => h.text === heading.text && h.slide === heading.slide).length > 1;
  return { doc, slide: onSlide ? heading.slideNth : undefined };
}

/**
 * Open a URL without taking the owner's screen. $MDV_OPENER (a command;
 * the URL is its last argument) replaces the browser — for tests and for
 * other browsers. On macOS both windows `mdv show` opens (the present
 * window and a pop-out) are Chrome app windows (`--app`: no tabs, no
 * address bar — the screen is shared with the other side, so neither the
 * owner's other tabs nor the folder names in the URL may show), falling
 * back to the default browser.
 */
export async function openInBrowser(url) {
  const run = (cmd, args) => new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: 'ignore' });
    child.on('error', () => resolve(false));
    child.on('exit', (code) => resolve(code === 0));
  });
  if (process.env.MDV_OPENER) {
    if (await run(process.env.MDV_OPENER, [url])) return;
    throw new Error(`MDV_OPENER failed: ${process.env.MDV_OPENER}`);
  }
  if (process.platform === 'darwin') {
    if (await run('open', ['-g', '-na', 'Google Chrome', '--args', `--app=${url}`])) return;
    if (await run('open', ['-g', url])) return;
  }
  // loaded here: every mdv command imports this module, few open a browser
  const { default: open } = await import('open');
  await open(url, { background: true });
}

class ShowError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.code = code;
    this.extra = extra;
  }
}

/**
 * Resolve --heading against the file. Pure apart from the inputs.
 * 0.6.31: a HEADING_AMBIGUOUS candidate (`A > 概要`, the heading's path)
 * is accepted as given.
 */
export function resolveHeading(content, query) {
  const headings = extractHeadings(content);
  const q = String(query || '').trim();
  if (q.includes(' > ')) {
    const byPath = headings.filter((h) => h.path.map((x) => x[1]).join(' > ') === q);
    if (byPath.length === 1) return byPath[0];
  }
  const picked = matchHeading(headings, query);
  if (picked.status === 'ok') return picked.heading;
  if (picked.status === 'ambiguous') {
    throw new ShowError('HEADING_AMBIGUOUS', `several headings match "${query}" — give the exact text`, { candidates: picked.candidates });
  }
  throw new ShowError('HEADING_NOT_FOUND', `no heading matches "${query}"`, { candidates: picked.candidates });
}

/**
 * Resolve --block [n] (1-based; bare --block = 1): the n-th code block of
 * the --heading's section (its sub-sections included), else of the file.
 */
export function resolveBlock(content, heading, value) {
  const n = value === '' ? 1 : Number(value);
  if (!Number.isInteger(n) || n < 1) throw new ShowError('BLOCK_NOT_FOUND', `--block takes a number from 1 (got: ${value})`);
  const within = (b) => !heading || (b.path.length >= heading.path.length
    && heading.path.every((x, i) => b.path[i][0] === x[0] && b.path[i][1] === x[1]));
  const blocks = extractBlocks(content).filter(within);
  if (n > blocks.length) {
    const where = heading ? `under "${heading.text}"` : 'in the file';
    throw new ShowError('BLOCK_NOT_FOUND', `no code block ${n} ${where} (there are ${blocks.length})`,
      { candidates: blocks.map((b, i) => `${i + 1}: ${b.firstLine.slice(0, 60)}`) });
  }
  return blocks[n - 1];
}

/** Bare `--block` (not followed by a number) means block 1. */
export function prepareShowArgv(argv) {
  return argv.flatMap((a, i) => (a === '--block' && !/^\d+$/.test(argv[i + 1] || '') ? ['--block='] : [a]));
}

async function postShow(port, body, deps) {
  const { status, body: res } = await (deps.fetchJson || fetchJson)(`http://127.0.0.1:${port}/api/show`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' },
    body: JSON.stringify(body),
  }, (body.waitMs || 0) + 10000);
  if (status === 200 && res && res.ok) return res;
  return { ok: false, code: (res && res.code) || 'SHOW_FAILED', error: (res && res.error) || `HTTP ${status}` };
}

/** Ask the window(s); if none is open, open one and wait for it. */
async function showOnScreen(server, request, openUrl, deps) {
  let reply = await postShow(server.port, { ...request, waitMs: 0 }, deps);
  let opened = false;
  if (!reply.ok && reply.code === 'NO_WINDOW') {
    await (deps.openUrl || openInBrowser)(openUrl);
    opened = true;
    reply = await postShow(server.port, { ...request, waitMs: deps.openWaitMs ?? OPEN_WAIT_MS }, deps);
  }
  if (!reply.ok) throw new ShowError(reply.code, reply.error);
  return { opened };
}

/** The flags of this `mdv show` (but --style / --json), to say the next command. */
function showFlags(values) {
  const flags = [];
  if (values.heading) flags.push('--heading', values.heading);
  if (values.root) flags.push('--root', values.root);
  if (values.open) flags.push('--open');
  if (values.popout) flags.push('--popout');
  if (values.block !== undefined) flags.push(...(values.block === '' ? ['--block'] : ['--block', values.block]));
  if (values['url-only']) flags.push('--url-only');
  return flags;
}

/**
 * @param {{values: Record<string, unknown>, positionals: string[]}} parsed
 * @param {object} [deps] - injectable seams for tests
 */
export async function runShow({ values, positionals = [] }, deps = {}) {
  if (values.help) {
    showShowHelp();
    return 0;
  }
  if (positionals.length !== 1) {
    throw new UsageError('Error: give exactly one file: mdv show <file> [--heading <text>]', { showHelp: showShowHelp });
  }
  if (values.popout && !values.heading && values.block === undefined) {
    throw new UsageError('Error: --popout needs --heading <text> (the section) or --block [n] (a code block)', { showHelp: showShowHelp });
  }
  if (values.block !== undefined && !values.popout) {
    throw new UsageError('Error: --block is for --popout (a code block in its own window)', { showHelp: showShowHelp });
  }
  const write = deps.write || ((line) => process.stdout.write(line));
  const fail = (code, message, extra = {}) => {
    if (values.json) write(JSON.stringify({ ok: false, code, error: message, ...extra }) + '\n');
    else {
      console.error(`ERROR (${code}): ${message}`);
      if (extra.candidates && extra.candidates.length) console.error(`  candidates: ${extra.candidates.join(' | ')}`);
    }
    return 1;
  };

  const file = realpathOrResolve(positionals[0]);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    return fail('NOT_FOUND', `not a file: ${positionals[0]}`);
  }

  try {
    // 0.6.40: a file reached through a link into another project is not
    // shown (a server for all of that project used to start)
    checkSameProject(positionals[0], deps.home ? { home: deps.home } : {});
    const content = fs.readFileSync(file, 'utf-8');
    const heading = values.heading ? resolveHeading(content, values.heading) : null;
    // 0.6.41: a section of a Marp deck is slides — the pop-out has no slide
    // style and takes one slide only. Fail instead of answering shown:true
    // over a broken part (a code block of a slide still pops out).
    if (values.popout && values.block === undefined && isMarp(content)) {
      throw new ShowError('USAGE', 'a Marp deck\'s section cannot be popped out (no slide style, one slide only); show it with --heading <text> --open');
    }
    // 0.8.0: the main window (and the URL) find a heading by its text; when
    // the text is not unique (a path candidate `B > 概要`), they are told
    // which one — the n-th with that text (src/rendering/headings.js nth).
    // It used to be HEADING_AMBIGUOUS again: the candidate given back by
    // HEADING_AMBIGUOUS worked with --popout only.
    const mainIndex = heading ? sameTextIndex(content, heading) : {};
    const block = values.block !== undefined ? resolveBlock(content, heading, values.block) : null;
    // 0.6.37: the pop-out finds a block by its section's heading path — under
    // a heading path the file has twice, no URL can point at it (the window
    // would say 「2か所あります」). Fail here instead of returning that URL.
    if (block && block.path.length) {
      const key = JSON.stringify(block.path);
      const same = extractHeadings(content).filter((h) => JSON.stringify(h.path) === key);
      if (same.length > 1) {
        const name = block.path.map((x) => x[1]).join(' > ');
        throw new ShowError('HEADING_AMBIGUOUS', `the code block is under "${name}", and ${same.length} headings are "${name}" — a pop-out cannot tell them apart; give one of them another name`);
      }
    }

    let chosen = null;
    if (typeof values.style === 'string') {
      chosen = resolveStyleOption(file, values.style, deps.findPreset ? { find: deps.findPreset } : {});
      if (!chosen.ok) throw new ShowError(chosen.code || 'STYLE_NOT_FOUND', chosen.error);
      // 0.6.37: the same OUTSIDE_PROJECT check as `mdv style`, on the path
      // as given — a linked project folder (~/projects/A_link → B) used to
      // pass, since the write below goes to the real path (B's state.json)
      checkRememberWritable(path.resolve(positionals[0]).normalize('NFC'), deps.home ? { home: deps.home } : {});
    }

    const servers = await (deps.discoverServers || discoverServers)();
    // what will carry the index: the window request (--open: the slide's
    // index on a Marp deck) or the URL (the file's); never the pop-out
    const sendsWindow = values.open && !values['url-only'];
    const needIndex = !values.popout && (sendsWindow ? mainIndex.slide : mainIndex.doc) !== undefined;
    let server = pickServer(servers, file, needIndex ? [HEADING_INDEX_FEATURE] : []);
    let warning = null;
    if (server) {
      // 0.6.31: a reused server started with another MDV_STYLES_DIR shows
      // the same style name with other CSS than `mdv pdf` prints
      const mine = presetDirs(deps.home ? { home: deps.home } : {});
      if (server.styleDirs && JSON.stringify(server.styleDirs) !== JSON.stringify(mine)) {
        warning = `the running server (port ${server.port}) finds styles in ${server.styleDirs.join(', ') || '(none)'}, this command in ${mine.join(', ') || '(none)'} — the screen may use other CSS than mdv pdf; start mdv show from the same environment`;
      }
      server = { port: server.port, root: server.root, version: server.version, started: false, serverId: server.serverId };
    } else {
      const root = realpathOrResolve(values.root || projectRoot(path.dirname(file), deps.home ? { home: deps.home } : {}));
      if (!isInside(root, file)) throw new ShowError('BAD_ROOT', `--root ${root} does not contain ${file}`);
      server = await (deps.startServer || startServer)(root, servers, deps);
    }
    // 0.6.37: kept for the pop-out URL only (not in the JSON answer)
    const serverId = server.serverId || null;
    delete server.serverId;
    // 0.6.43: a started server only — top-level in the answer
    let watchReady = server.started ? server.watchReady !== false : null;
    delete server.watchReady;
    // 0.6.45: a file below the watch depth is never watched — not ready
    const depth = server.depth;
    delete server.depth;

    // 0.6.19: remembered in the project's .mdv/state.json — the .md is
    // never written (an agent's next Edit would fail on a changed file).
    // 0.6.28: then the ONE rule answers (front matter > remembered >
    // mdv.config.json) — a front matter css: still wins on screen, so the
    // answer says so (effective:false) instead of "option".
    // 0.6.28: a linked .md inside the served folder is shown — and its
    // style kept — under the path as given: that is the path the screen
    // asks GET /api/doc-style with, and the one `mdv style` / `mdv pdf`
    // use. A link out of the served folder falls back to the real file.
    const given = path.resolve(positionals[0]).normalize('NFC');
    const docPath = given !== file && isInside(server.root, given) ? given : file;
    const autoOpts = {
      serverRoot: server.root,
      ...(deps.findPreset ? { findPreset: deps.findPreset } : {}),
      ...(deps.home ? { home: deps.home } : {}),
    };
    let style;
    let effective = null;
    if (chosen) ({ picked: style, effective } = await rememberAndResolve(docPath, content, chosen, autoOpts));
    else style = resolveAutoStyle(docPath, content, autoOpts);
    // 0.6.31: the same code as `mdv pdf` / `mdv style` (a broken state.json is STATE_INVALID)
    if (style.error) throw new ShowError(style.code || 'STYLE_NOT_FOUND', style.error);
    // 0.8.0: nothing goes on screen (or out as a URL to open) in the
    // built-in look while the project has styles/ to pick from — the same
    // stop as `mdv pdf`, with the same command and --style as the next step
    if (style.source === 'undecided' && (values.open || values.popout || values['url-only'])) {
      const { code, error, next } = styleUndecided('show', path.resolve(positionals[0]), showFlags(values));
      throw new ShowError(code, error, { file, styleReason: 'undecided', styleCandidates: style.candidates || [], styles: (deps.styleChoices || styleChoices)(), next });
    }

    const relPath = path.relative(server.root, docPath).split(path.sep).join('/');
    let watchReason = null;
    if (watchReady && typeof depth === 'number' && relPath.split('/').length - 1 > depth) {
      watchReady = false;
      watchReason = 'depth';
    }
    const url = buildUrl(server.port, relPath, heading && heading.text, mainIndex.doc);
    const result = {
      ok: true,
      status: 'ready',
      shown: false,
      url,
      file,
      path: relPath,
      heading: heading ? heading.text : null,
      view: null,
      style: style.name || (style.css ? path.basename(style.css, '.css') : 'default'),
      styleReason: effective ? 'option' : style.source,
      server,
    };
    if (watchReady !== null) result.watchReady = watchReady;
    if (watchReason) result.watchReason = watchReason;
    if (chosen) result.effective = effective;
    // 0.7.3: a style of the other kind (slides ↔ documents) does not apply
    if (style.ignored) result.styleIgnored = style.ignored;
    if (warning) result.warning = warning;
    if (style.css) result.css = style.css;
    if (style.candidates) {
      result.styleCandidates = style.candidates;
      result.styles = (deps.styleChoices || styleChoices)();
    }

    if (values.popout) {
      const anchor = block ? blockAnchor(block) : sectionAnchor(heading);
      // 0.6.37: the URL names this server (sid) — opened later on the same
      // port served by another folder, the page stops instead of showing it
      const popUrl = `http://localhost:${server.port}${popoutUrl(relPath, anchor, serverId)}`;
      if (values['url-only']) {
        // 0.6.36: nothing opened, no window asked — the caller opens it
        Object.assign(result, { status: 'url', view: 'popout', url: popUrl });
      } else {
        const { opened } = await showOnScreen(server, { path: relPath, popout: { key: popoutKey(relPath, anchor) } }, popUrl, deps);
        Object.assign(result, { status: 'shown', shown: true, view: 'popout', url: popUrl, window: opened ? 'opened' : 'existing' });
      }
      // 0.6.31: the n asked for (block.index is its place in its own section)
      if (block) result.block = { index: values.block === '' ? 1 : Number(values.block), firstLine: block.firstLine };
    } else if (values['url-only']) {
      // 0.8.0: the main window's URL, for the caller to open (as --popout --url-only)
      Object.assign(result, { status: 'url', view: 'main' });
    } else if (values.open) {
      // 0.6.20: the slide too — on a Marp deck the screen looks for the
      // heading on that slide only (an HTML <h1> with the same text on
      // another slide is not a markdown heading, the CLI never picked it).
      const request = heading
        ? { path: relPath, heading: heading.text, ...(mainIndex.slide !== undefined ? { headingIndex: mainIndex.slide } : {}), slide: heading.slide }
        : { path: relPath };
      const { opened } = await showOnScreen(server, request, url, deps);
      Object.assign(result, { status: 'shown', shown: true, view: 'main', window: opened ? 'opened' : 'existing' });
    }

    if (values.json) {
      write(JSON.stringify(result) + '\n');
    } else {
      write(`${result.status.toUpperCase()} ${result.url} style=${result.style}(${result.styleReason}) server=${server.port} (${server.started ? 'started' : 'reused'})\n`);
    }
    return 0;
  } catch (err) {
    if (err instanceof ShowError) {
      // 0.6.19: a style error always lists the styles to choose from
      const extra = err.code === 'STYLE_NOT_FOUND' ? { ...err.extra, styles: (deps.styleChoices || styleChoices)() } : err.extra;
      return fail(err.code, err.message, extra);
    }
    return fail(['STATE_INVALID', 'CATALOG_INVALID', 'OUTSIDE_PROJECT'].includes(err.code) ? err.code : 'SHOW_FAILED', err.message);
  }
}
