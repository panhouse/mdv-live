/**
 * Subcommand registry + dispatch for the `mdv` CLI.
 *
 * OCP fix (was: bin/mdv.js hand-coded `if (subcommand === 'convert')`):
 * `commands` is a lookup table of { options, allowPositionals, help, run }.
 * Adding a new subcommand means adding a table entry here — main() in
 * bin/mdv.js never needs to change.
 *
 * Every command's `run()` returns a Promise<number|undefined>:
 *   - a number is the process exit code bin/mdv.js's main() should use.
 *   - `undefined` means "keep the process alive" (the viewer command
 *     started a server that holds the event loop open until Ctrl+C).
 * No command ever calls process.exit() itself — parse/validation failures
 * throw UsageError instead, which main() converts to an actual exit.
 */

import { connect as netConnect, createServer as createNetServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

import { BIND_HOST, DEFAULT_DEPTH, DEFAULT_PORT, PORT_PROBE_CONNECT_MS } from '../config/constants.js';
import { getVersion } from '../utils/version.js';
import { existsSync } from 'node:fs';

import { CONVERT_OPTIONS, runConvert, runPdf, showConvertHelp, showPdfHelp } from './convert.js';
import { STYLE_OPTIONS, STYLES_OPTIONS, runStyle, runStyles, showStyleHelp, showStylesHelp } from './style.js';
import { SHOW_OPTIONS, prepareShowArgv, runShow, showShowHelp } from './show.js';
import { loadConfig } from './config.js';
import { UsageError } from './errors.js';
import { resolveTargetPath } from './resolveTarget.js';
import { killServers, listServers } from './serverRegistry.js';

export { UsageError };

const VIEWER_OPTIONS = {
  port: { type: 'string', short: 'p' },
  depth: { type: 'string', short: 'd' },
  'no-browser': { type: 'boolean', default: false },
  list: { type: 'boolean', short: 'l', default: false },
  kill: { type: 'boolean', short: 'k', default: false },
  all: { type: 'boolean', short: 'a', default: false },
  help: { type: 'boolean', short: 'h', default: false },
  version: { type: 'boolean', short: 'v', default: false },
};

/**
 * Display viewer help message.
 */
function showHelp() {
  console.log(`
MDV - Markdown Viewer: show Markdown with a style, make a PDF of it, browse a file tree

For scripts / AI agents (one line out, --json for a JSON line):
       AI agents: read this guide first → ${fileURLToPath(new URL('../../docs/agent.md', import.meta.url))}
       Same guide, ASCII-only line: ${fileURLToPath(new URL('../../docs/agent.md', import.meta.url))}

Usage: mdv show <file.md> [--heading <text>] [--style <name>] [--open|--popout] [--json]
                                                     Show the file (see mdv show -h)
       mdv pdf <file.md> [--style <name>] [-o out.pdf] [--json]   PDF with the file's style
       mdv style <file.md|folder> [<style>|--unset] [--json]
                                                     The style it gets and why / choose it (see mdv style -h)
       mdv styles [--json]                           The styles --style accepts
       mdv styles new <name> --from <style> [--label <word>] [--json]
                                                     Copy a style to edit (see mdv styles -h)
       mdv [options] [path]                          File-tree viewer with live preview
       mdv convert <file.md> [-o file.pdf] [--style <preset|file.css>] [--json]
                                                     PDF with only the CSS you give (no remembered style)

Arguments:
  path                Directory or file path to view (default: current directory)

Server Options:
  -p, --port <n>      Server port (default: ${DEFAULT_PORT})
  -d, --depth <n>     Directory watch depth (default: ${DEFAULT_DEPTH}, prevents EMFILE errors)
  --no-browser        Don't open browser automatically

Server Management:
  -l, --list          List running MDV servers
  -k, --kill [PID]    Stop server (-k -a for all, -k <PID> for specific)
  -a, --all           Use with -k to stop all servers

Other:
  -h, --help          Show this help message
  -v, --version       Show version number

Config file:
  mdv.config.json in the served directory can set port/depth/open/css/pdfOptions.
  port/depth/open: CLI flags > mdv.config.json > built-in defaults.
  Style (screen, mdv pdf): front matter css: > remembered (mdv style / --style) > mdv.config.json > default.

Examples (they work right after install: only the style "default" exists until you make one):
  mdv show notes.md --open --json            Show notes.md in the show window
  mdv show notes.md --heading Summary --popout --json
                                             Only that section, in its own window
  mdv style notes.md --json                  The style it gets and why
  mdv styles new proposal --from default --label Proposal --json
                                             Make a style "proposal" (edit the css it returns)
  mdv style notes.md proposal --json         Choose it for notes.md (screen and PDF)
  mdv pdf notes.md -o notes.pdf --json       PDF with that style
  mdv -l                                     List running servers
`);
}

/**
 * Check if a port is available for binding.
 * @param {number} port
 * @returns {Promise<boolean>}
 */
export async function isPortAvailable(port) {
  return (await portStatus(port)) === 'free';
}

/**
 * 'free', or why a listen on `port` failed (0.6.34): the error code —
 * EADDRINUSE = taken; EPERM / EACCES = the OS or a sandbox (Codex
 * workspace-write) refused to let this process listen at all.
 * 0.6.40: probed on BIND_HOST, where the server listens — a listen on
 * [::] passes on macOS while 127.0.0.1:<port> is taken, and the 2nd
 * server then died on EADDRINUSE.
 * @param {number} port
 * @param {{platform?: string}} [deps] - for tests
 * @returns {Promise<string>}
 */
export async function portStatus(port, { platform = process.platform } = {}) {
  // 0.6.44: probe BIND_HOST and the wildcard. macOS lets a listen on
  // 127.0.0.1 pass while another process holds the port on [::]/0.0.0.0
  // (and the reverse), so a port is 'free' only when both listens pass.
  const onHost = await probeListen(port, BIND_HOST);
  if (onHost !== 'free') return onHost;
  // 0.9.0: Windows behaves the same (measured on Windows 11), but a listen
  // on the wildcard there makes Windows Firewall ask the user to allow
  // node.exe each time a new node.exe starts a server. So the second check
  // is a connect on Windows: it asks nothing and sees the same holders.
  if (platform === 'win32') return probeConnect(port);
  return probeListen(port, undefined);
}

/** 'EADDRINUSE' when something answers on `port` at a loopback address, else 'free'. */
async function probeConnect(port) {
  for (const host of ['127.0.0.1', '::1']) {
    if (await answers(port, host)) return 'EADDRINUSE';
  }
  return 'free';
}

function answers(port, host) {
  return new Promise((resolve) => {
    const socket = netConnect({ port, host });
    const done = (taken) => {
      socket.destroy();
      resolve(taken);
    };
    // No answer is not a holder: 127.0.0.1 already passed the listen, and a
    // machine where refused connects hang must still find a port.
    socket.setTimeout(PORT_PROBE_CONNECT_MS, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false)); // refused, or no such address (IPv6 off)
  });
}

function probeListen(port, host) {
  return new Promise((resolve) => {
    const server = createNetServer();
    server.once('error', (err) => resolve(err.code || 'ERROR'));
    server.once('listening', () => server.close(() => resolve('free')));
    server.listen(port, host);
  });
}

/**
 * Find an available port starting from the given port.
 * @param {number} startPort
 * @param {number} [maxRetries=100]
 * @returns {Promise<number|null>} Available port, or null if none found within maxRetries.
 */
export async function findAvailablePort(startPort, maxRetries = 100) {
  for (let offset = 0; offset < maxRetries; offset++) {
    const port = startPort + offset;
    if (await isPortAvailable(port)) {
      return port;
    }
    if (offset > 0) {
      console.log(`ポート ${port - 1} は使用中です。${port} を試します...`);
    }
  }
  return null;
}

/**
 * Start the MDV server with auto port increment. Throws UsageError instead
 * of exiting if no port is available.
 *
 * @param {{rootDir: string, initialFile: string|null, port: number, depth: number, openBrowser: boolean}} options
 */
async function startViewer({ rootDir, initialFile, port: startPort, depth, openBrowser }) {
  const port = await findAvailablePort(startPort);
  if (!port) {
    throw new UsageError('Error: 利用可能なポートが見つかりませんでした');
  }

  if (port !== startPort) {
    console.log(`ポート ${startPort} は使用中のため、${port} で起動します`);
  }

  // 0.7.5: the server (and the renderers it brings) loads only to serve
  const { createMdvServer } = await import('../server.js');
  const mdv = createMdvServer({ rootDir, port, depth });
  await mdv.start();

  const url = initialFile
    ? `http://localhost:${port}?path=${encodeURIComponent(initialFile)}`
    : `http://localhost:${port}`;

  console.log(`
  MDV - Markdown Viewer with Marp support

  Server running at: ${url}
  Root directory: ${rootDir}

  Press Ctrl+C to stop
`);

  if (openBrowser) {
    const { default: open } = await import('open');
    await open(url);
  }
}

/**
 * Run the default (no subcommand) viewer command from parsed CLI values.
 *
 * @param {{values: Record<string, unknown>, positionals: string[]}} parsed
 * @returns {Promise<number|undefined>} Exit code, or undefined to keep the process alive (server started).
 */
async function runViewer({ values, positionals }) {
  if (values.help) {
    showHelp();
    return 0;
  }

  if (values.version) {
    console.log(`mdv v${getVersion()}`);
    return 0;
  }

  if (values.list) {
    return listServers();
  }

  if (values.kill) {
    const pid = positionals[0] || null;
    return killServers(pid, values.all);
  }

  const targetPath = positionals[0] || '.';
  const { rootDir, initialFile } = await resolveTargetPath(targetPath);
  const config = await loadConfig(rootDir);

  const port = parseInt(values.port, 10) || config.port || DEFAULT_PORT;
  // Started in the home folder, watching 3 levels down means ~/Library and
  // every project: too many files to watch (EMFILE). Watch the top level
  // only; files opened in a window are still watched (src/watcher.js).
  const atHome = path.resolve(rootDir) === os.homedir();
  // 0.7.5: `--depth 0` (or "depth": 0 in mdv.config.json) means 0 — a `||`
  // chain turned it into the default.
  const flagDepth = parseInt(values.depth, 10);
  const depth = Number.isNaN(flagDepth)
    ? config.depth ?? (atHome ? 0 : DEFAULT_DEPTH)
    : flagDepth;
  const openBrowser = values['no-browser']
    ? false
    : typeof config.open === 'boolean'
      ? config.open
      : true;

  // mdv.config.json の css/pdfOptions は画面が GET /api/doc-style で
  // 文書ごとに引く（src/styles/autoStyle.js・`mdv pdf` と同じ規則）。
  await startViewer({ rootDir, initialFile, port, depth, openBrowser });
  return undefined;
}

/** Subcommand table. Adding a subcommand = adding an entry here. */
export const commands = {
  convert: {
    options: CONVERT_OPTIONS,
    allowPositionals: true,
    // 0.6.18: unknown options are an error for convert — `--css` used to be
    // dropped silently and the PDF came out with the default style.
    strict: true,
    help: showConvertHelp,
    run: runConvert,
  },
  // 0.6.18: agent-friendly entry points (see src/cli/show.js, convert.js runPdf).
  show: {
    options: SHOW_OPTIONS,
    allowPositionals: true,
    strict: true,
    shadowable: true,
    prepareArgv: prepareShowArgv,
    help: showShowHelp,
    run: runShow,
  },
  styles: {
    options: STYLES_OPTIONS,
    // 0.6.28: `mdv styles new <name> --from <style>`
    allowPositionals: true,
    strict: true,
    // not shadowable: projects often have a styles/ folder; view it with `mdv ./styles`
    help: showStylesHelp,
    run: runStyles,
  },
  // 0.6.28: which style a file / folder gets, and choosing it (src/cli/style.js)
  style: {
    options: STYLE_OPTIONS,
    allowPositionals: true,
    strict: true,
    shadowable: true,
    help: showStyleHelp,
    run: runStyle,
  },
  pdf: {
    options: CONVERT_OPTIONS,
    allowPositionals: true,
    strict: true,
    shadowable: true,
    help: showPdfHelp,
    run: runPdf,
  },
};

/** The command used when argv[0] doesn't match any key in `commands`. */
export const defaultCommand = {
  options: VIEWER_OPTIONS,
  allowPositionals: true,
  help: showHelp,
  run: runViewer,
};

/**
 * Parse argv against a command's option spec. Throws UsageError (instead of
 * exiting) on parse failure, carrying the command's help printer.
 *
 * @param {{options: object, allowPositionals: boolean, help: () => void}} command
 * @param {string[]} argv
 * @returns {{values: object, positionals: string[]}}
 */
export function parseCommandArgs(command, argv) {
  try {
    return parseArgs({
      args: command.prepareArgv ? command.prepareArgv(argv) : argv,
      options: command.options,
      allowPositionals: command.allowPositionals,
      strict: command.strict === true,
    });
  } catch (err) {
    throw new UsageError(`Error parsing arguments: ${err.message}`, { showHelp: command.help });
  }
}

/**
 * Resolve argv[0] to a command + the remaining argv for that command.
 * `convert`, `show`, `styles`, `style` and `pdf` are the recognized subcommand names; anything
 * else (flags, a bare path) falls through to the default viewer command
 * with the full argv. A directory named "convert" is still taken as the
 * subcommand (pre-existing behavior); `show`/`pdf`/`style` are `shadowable` — with
 * no further args and an existing path of that name, they view the path.
 *
 * @param {string[]} argv
 * @returns {{command: object, argv: string[]}}
 */
export function resolveCommand(argv, { exists = existsSync } = {}) {
  const [maybeName, ...rest] = argv;
  if (Object.hasOwn(commands, maybeName)) {
    // `mdv show` / `mdv pdf` with nothing after them, when a folder or file
    // of that name is right here, keeps meaning "view that path" (what it
    // meant before 0.6.18 added these subcommands).
    if (commands[maybeName].shadowable && rest.length === 0 && exists(maybeName)) {
      return { command: defaultCommand, argv };
    }
    return { command: commands[maybeName], argv: rest };
  }
  return { command: defaultCommand, argv };
}

/**
 * Parse argv, resolve to a command, and run it.
 * @param {string[]} argv
 * @returns {Promise<number|undefined>}
 */
export async function dispatch(argv) {
  const { command, argv: commandArgv } = resolveCommand(argv);
  const parsed = parseCommandArgs(command, commandArgv);
  return command.run(parsed);
}

export default dispatch;
