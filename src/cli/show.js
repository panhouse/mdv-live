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
 *      `default`) is remembered in the file's front matter (hidden on
 *      screen), so the screen and the next `mdv pdf` use the same CSS.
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
 *      --popout: the heading's section in its own window; the same
 *      section's window is reused if open (no new window).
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

import open from 'open';

import { DEFAULT_PORT } from '../config/constants.js';
import { extractHeadings } from '../rendering/headings.js';
import { matchHeading, popoutKey, popoutUrl, sectionAnchor } from '../static/lib/blockPopout.js';
import { projectRoot, resolveAutoStyle } from '../styles/autoStyle.js';
import { rememberStyle, resolveStyleOption } from '../styles/rememberStyle.js';
import { UsageError } from './errors.js';

export const SHOW_OPTIONS = {
  heading: { type: 'string' },
  style: { type: 'string', short: 's' },
  open: { type: 'boolean', default: false },
  popout: { type: 'boolean', default: false },
  root: { type: 'string' },
  json: { type: 'boolean', default: false },
  help: { type: 'boolean', short: 'h', default: false },
};

/** Ports probed for running servers (same span findAvailablePort walks). */
export const SHOW_PORT_SPAN = 100;
/** A server must announce this in /api/info `features` to be reused. */
export const SHOW_FEATURE = 'show-reply';
const PROBE_TIMEOUT_MS = 800;
const START_TIMEOUT_MS = 15000;
const OPEN_WAIT_MS = 20000;
const BIN_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'mdv.js');

export function showShowHelp() {
  console.log(`
MDV show - Put a file in front of the owner, from a script / AI agent

Usage: mdv show <file> [--heading <text>] [--style <name|file.css>] [--open | --popout] [--json]

  --heading <text>  Heading to go to: exact text, else the one heading that
                    contains it (several → HEADING_AMBIGUOUS + candidates)
  --style <x>       Style for this file: a name from \`mdv styles\` (e.g. 提案書),
                    a CSS path, or default. Remembered in the file's front
                    matter (hidden on screen); \`mdv pdf\` uses it too.
  --open            Show it in the most recently used mdv window (opens one
                    in the background if none); waits until the window says
                    it is shown
  --popout          Show the --heading's section in its own window (reused
                    if already open); waits until it is shown
  --root <dir>      Folder to serve if a new server has to start
                    (default: the project folder of the file)
  --json            Exactly one JSON line on stdout, errors included:
                    {ok,status,url,file,path,heading,view,style,styleReason,server}
                    status = "ready" (URL only, screen untouched) | "shown"
                    styleReason = option | remembered | mdv.config.json | default | undecided
                    errors: {ok:false,code,error,candidates?}

Without --open / --popout nothing on screen changes (status "ready").

Examples:
  mdv show 02_議事録/2026-12-14.md --heading 話の筋 --popout --json
  mdv show 04_提案/提案.md --style 提案書 --open --json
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
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch { body = null; }
    return { status: res.status, body };
  } finally {
    clearTimeout(timer);
  }
}

/** Running mdv servers on the probed span: [{port, root, version, features}]. */
export async function discoverServers({ startPort = DEFAULT_PORT, span = SHOW_PORT_SPAN, fetcher = fetchJson } = {}) {
  const ports = Array.from({ length: span }, (_, i) => startPort + i);
  const found = await Promise.all(ports.map(async (port) => {
    try {
      const { status, body } = await fetcher(`http://127.0.0.1:${port}/api/info`);
      if (status === 200 && body && typeof body.rootPath === 'string' && typeof body.version === 'string') {
        const features = Array.isArray(body.features) ? body.features : [];
        return { port, root: realpathOrResolve(body.rootPath), version: body.version, features };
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
export function pickServer(servers, file) {
  return servers
    .filter((s) => (s.features || []).includes(SHOW_FEATURE) && isInside(s.root, file))
    .sort((a, b) => b.root.length - a.root.length)[0] || null;
}

async function freePortFrom(servers, startPort) {
  const { isPortAvailable } = await import('./registry.js');
  const used = new Set(servers.map((s) => s.port));
  for (let port = startPort; port < startPort + SHOW_PORT_SPAN; port++) {
    if (!used.has(port) && await isPortAvailable(port)) return port;
  }
  return null;
}

async function startServer(root, servers) {
  const port = await freePortFrom(servers, DEFAULT_PORT);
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
        return { port, root, version: body.version, started: true, pid: child.pid };
      }
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`server did not come up on port ${port} within ${START_TIMEOUT_MS / 1000}s`);
}

/** Main-window URL in the present view. */
export function buildUrl(port, relPath, heading) {
  const params = new URLSearchParams({ path: relPath, view: 'present' });
  if (heading) params.set('heading', heading);
  return `http://localhost:${port}/?${params.toString()}`;
}

/**
 * Open a URL without taking the owner's screen. $MDV_OPENER (a command;
 * the URL is its last argument) replaces the browser — for tests and for
 * other browsers. On macOS a pop-out opens as a Chrome app window
 * (`--app`: no tabs or address bar), falling back to the default browser.
 */
export async function openInBrowser(url, { popout = false } = {}) {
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
    if (popout && await run('open', ['-g', '-na', 'Google Chrome', '--args', `--app=${url}`])) return;
    if (await run('open', ['-g', url])) return;
  }
  await open(url, { background: true });
}

class ShowError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.code = code;
    this.extra = extra;
  }
}

/** Resolve --heading against the file. Pure apart from the inputs. */
export function resolveHeading(content, query) {
  const picked = matchHeading(extractHeadings(content), query);
  if (picked.status === 'ok') return picked.heading;
  if (picked.status === 'ambiguous') {
    throw new ShowError('HEADING_AMBIGUOUS', `several headings match "${query}" — give the exact text`, { candidates: picked.candidates });
  }
  throw new ShowError('HEADING_NOT_FOUND', `no heading matches "${query}"`, { candidates: picked.candidates });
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
    await (deps.openUrl || openInBrowser)(openUrl, { popout: !!request.popout });
    opened = true;
    reply = await postShow(server.port, { ...request, waitMs: deps.openWaitMs ?? OPEN_WAIT_MS }, deps);
  }
  if (!reply.ok) throw new ShowError(reply.code, reply.error);
  return { opened };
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
  if (values.popout && !values.heading) {
    throw new UsageError('Error: --popout needs --heading <text> (the section to show)', { showHelp: showShowHelp });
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
    let content = fs.readFileSync(file, 'utf-8');
    const heading = values.heading ? resolveHeading(content, values.heading) : null;

    if (typeof values.style === 'string') {
      const chosen = resolveStyleOption(file, values.style, deps.findPreset ? { find: deps.findPreset } : {});
      if (!chosen.ok) throw new ShowError('STYLE_NOT_FOUND', chosen.error);
      await rememberStyle(file, chosen.value);
      content = fs.readFileSync(file, 'utf-8');
    }
    const style = resolveAutoStyle(file, content, deps.findPreset ? { findPreset: deps.findPreset } : {});
    if (style.error) throw new ShowError('STYLE_NOT_FOUND', style.error);

    const servers = await (deps.discoverServers || discoverServers)();
    let server = pickServer(servers, file);
    if (server) {
      server = { port: server.port, root: server.root, version: server.version, started: false };
    } else {
      const root = realpathOrResolve(values.root || projectRoot(path.dirname(file), deps.home ? { home: deps.home } : {}));
      if (!isInside(root, file)) throw new ShowError('BAD_ROOT', `--root ${root} does not contain ${file}`);
      server = await (deps.startServer || startServer)(root, servers);
    }

    const relPath = path.relative(server.root, file).split(path.sep).join('/');
    const url = buildUrl(server.port, relPath, heading && heading.text);
    const result = {
      ok: true,
      status: 'ready',
      url,
      file,
      path: relPath,
      heading: heading ? heading.text : null,
      view: null,
      style: style.name || (style.css ? path.basename(style.css, '.css') : 'default'),
      styleReason: typeof values.style === 'string' ? 'option' : style.source,
      server,
    };
    if (style.css) result.css = style.css;
    if (style.candidates) result.styleCandidates = style.candidates;

    if (values.popout) {
      const anchor = sectionAnchor(heading);
      const popUrl = `http://localhost:${server.port}${popoutUrl(relPath, anchor)}`;
      const { opened } = await showOnScreen(server, { path: relPath, popout: { key: popoutKey(relPath, anchor) } }, popUrl, deps);
      Object.assign(result, { status: 'shown', view: 'popout', url: popUrl, window: opened ? 'opened' : 'existing' });
    } else if (values.open) {
      const request = heading ? { path: relPath, heading: heading.text } : { path: relPath };
      const { opened } = await showOnScreen(server, request, url, deps);
      Object.assign(result, { status: 'shown', view: 'main', window: opened ? 'opened' : 'existing' });
    }

    if (values.json) {
      write(JSON.stringify(result) + '\n');
    } else {
      write(`${result.status.toUpperCase()} ${result.url} style=${result.style}(${result.styleReason}) server=${server.port} (${server.started ? 'started' : 'reused'})\n`);
    }
    return 0;
  } catch (err) {
    if (err instanceof ShowError) return fail(err.code, err.message, err.extra);
    return fail('SHOW_FAILED', err.message);
  }
}
