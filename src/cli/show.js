/**
 * `mdv show <file> [--heading <text>] [--json]` (0.6.18).
 *
 * One command for "put this file on the screen": an AI agent should not
 * have to start a server, guess its port or wonder which tab it landed in.
 *
 *   1. find a running mdv server whose root contains the file (GET
 *      /api/info on the port range the CLI uses; the deepest root wins);
 *      none → start one in the background rooted at the file's folder
 *      (or --root), detached, so it outlives this command
 *   2. POST /api/show → every open main window of that server opens the
 *      file as a tab and scrolls to the heading
 *   3. no window received it (none open, or an old server without
 *      /api/show) → open the URL in the browser in the background
 *      (macOS `open -g`; never steals focus), unless --no-browser
 *   4. print one line `SHOWN <url> ...`, or with --json one JSON line
 *
 * Never kills or restarts a running server.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import open from 'open';

import { DEFAULT_PORT } from '../config/constants.js';
import { resolveAutoStyle } from '../styles/autoStyle.js';
import { UsageError } from './errors.js';

export const SHOW_OPTIONS = {
  heading: { type: 'string' },
  root: { type: 'string' },
  json: { type: 'boolean', default: false },
  'no-browser': { type: 'boolean', default: false },
  help: { type: 'boolean', short: 'h', default: false },
};

/** Ports probed for running servers (same span findAvailablePort walks). */
export const SHOW_PORT_SPAN = 100;
const PROBE_TIMEOUT_MS = 800;
const START_TIMEOUT_MS = 15000;
const BIN_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'mdv.js');

export function showShowHelp() {
  console.log(`
MDV show - Put a file on screen in the mdv window you already have

Usage: mdv show <file> [--heading <text>] [--json] [--root <dir>] [--no-browser]

  Reuses the running mdv server whose folder contains <file> (starts one in
  the background if none), opens <file> as a tab in the already-open
  window and scrolls to --heading (exact text, else the first heading that
  contains it). With no open window it opens the URL in the background.

  --heading <text>  Heading to scroll to
  --root <dir>      Folder to serve if a new server has to start (default: the file's folder)
  --no-browser      Never open a browser window (just print the URL)
  --json            One JSON line on stdout:
                    {ok,url,file,path,server:{port,root,version,started,pid?},window,heading,style,styleSource}
                    window = "existing" (an open window got it) | "opened" (browser opened) | "none"
                    style/styleSource = the CSS \`mdv pdf\` would use for this file

Output (without --json): SHOWN <url> window=<...> server=<port> (started|reused)

Examples:
  mdv show 02_議事録/2026-12-14.md --heading 話の筋
  mdv show README.md --json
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

/** Running mdv servers on the probed span: [{port, root, version}]. */
export async function discoverServers({ startPort = DEFAULT_PORT, span = SHOW_PORT_SPAN, fetcher = fetchJson } = {}) {
  const ports = Array.from({ length: span }, (_, i) => startPort + i);
  const found = await Promise.all(ports.map(async (port) => {
    try {
      const { status, body } = await fetcher(`http://127.0.0.1:${port}/api/info`);
      if (status === 200 && body && typeof body.rootPath === 'string' && typeof body.version === 'string') {
        return { port, root: realpathOrResolve(body.rootPath), version: body.version };
      }
    } catch {
      // closed port / not mdv
    }
    return null;
  }));
  return found.filter(Boolean);
}

/** The server whose root contains `file`, deepest root first. */
export function pickServer(servers, file) {
  return servers
    .filter((s) => isInside(s.root, file))
    .sort((a, b) => b.root.length - a.root.length)[0] || null;
}

function freePortFrom(servers, startPort) {
  const used = new Set(servers.map((s) => s.port));
  return import('./registry.js').then(async ({ isPortAvailable }) => {
    for (let port = startPort; port < startPort + SHOW_PORT_SPAN; port++) {
      if (!used.has(port) && await isPortAvailable(port)) return port;
    }
    return null;
  });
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

export function buildUrl(port, relPath, heading) {
  const params = new URLSearchParams({ path: relPath });
  if (heading) params.set('heading', heading);
  return `http://localhost:${port}/?${params.toString()}`;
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
  const write = deps.write || ((line) => process.stdout.write(line));
  const fail = (message) => {
    if (values.json) write(JSON.stringify({ ok: false, error: message }) + '\n');
    else console.error(`ERROR: ${message}`);
    return 1;
  };

  const file = realpathOrResolve(positionals[0]);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    return fail(`not a file: ${positionals[0]}`);
  }

  const discover = deps.discoverServers || discoverServers;
  const servers = await discover();
  let server = pickServer(servers, file);
  if (server) {
    server = { ...server, started: false };
  } else {
    const root = realpathOrResolve(values.root || path.dirname(file));
    if (!isInside(root, file)) return fail(`--root ${root} does not contain ${file}`);
    try {
      server = await (deps.startServer || startServer)(root, servers);
    } catch (err) {
      return fail(err.message);
    }
  }

  const relPath = path.relative(server.root, file).split(path.sep).join('/');
  const heading = typeof values.heading === 'string' && values.heading ? values.heading : null;
  const url = buildUrl(server.port, relPath, heading);

  let windowState = 'none';
  try {
    const { status, body } = await (deps.fetchJson || fetchJson)(`http://127.0.0.1:${server.port}/api/show`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Sec-Fetch-Site': 'same-origin',
      },
      body: JSON.stringify(heading ? { path: relPath, heading } : { path: relPath }),
    }, 3000);
    if (status === 200 && body && body.ok && body.delivered > 0) windowState = 'existing';
  } catch {
    // older server (no /api/show) or a hiccup — fall through to opening the URL
  }
  if (windowState === 'none' && !values['no-browser']) {
    await (deps.openUrl || ((u) => open(u, { background: true })))(url);
    windowState = 'opened';
  }

  const content = fs.readFileSync(file, 'utf-8');
  const style = resolveAutoStyle(file, content);

  const result = {
    ok: true,
    url,
    file,
    path: relPath,
    server,
    window: windowState,
    heading,
    style: style.css,
    styleSource: style.source,
  };
  if (style.candidates) result.styleCandidates = style.candidates;
  if (values.json) {
    write(JSON.stringify(result) + '\n');
  } else {
    write(`SHOWN ${url} window=${windowState} server=${server.port} (${server.started ? 'started' : 'reused'})\n`);
  }
  return 0;
}
