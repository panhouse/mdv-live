/**
 * Tests for src/cli/serverRegistry.js — mdv server discovery (`mdv -l`) and
 * lifecycle management (`mdv -k`).
 *
 * Extracted from bin/mdv.js (Phase 4): the original getMdvProcesses/
 * listServers/killServers shelled out directly to execSync/process.kill,
 * which is Unix-only process discovery that only ran inside this repo's
 * developer machine — untestable without a fake lsof/ps/kill. Both the
 * `exec` (lsof/ps) and `kill` functions are now injectable.
 */

import { describe, it, before, after } from 'node:test';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert';

import { getMdvProcesses, killServers, listServers } from '../src/cli/serverRegistry.js';
import { startTestServer } from './helpers/server.js';

/**
 * The lsof path on every OS: without it, Windows (process.platform 'win32')
 * takes the port-asking path, ignores the fake exec, and asks the real
 * default ports — where a developer's own mdv may be running.
 */
const LSOF = { platform: 'linux' };

/** Sample `lsof -i -P -n` line for a listening mdv node process. */
function lsofLine(pid, port) {
  return `node      ${pid} user            23u  IPv4 0x1234567890abcdef      0t0  TCP *:${port} (LISTEN)`;
}

/** What a real mdv server answers on GET /api/info (only the fields judged). */
const MDV_INFO = JSON.stringify({ rootPath: '/Users/u/projects/a', version: '0.7.4', serverId: 'abc123' });

/** Fake ps / info-query answer for a listening mdv server. */
function mdvAnswer(command) {
  return command.includes('/api/info') ? MDV_INFO : 'node /opt/homebrew/bin/mdv';
}

/**
 * The /api/info question, answered by a fake exec (0.7.4: the real one asks
 * the server over HTTP — see the "without curl" test at the end).
 */
function infoVia(exec) {
  return async (host, port) => {
    try {
      return JSON.parse(exec(`GET http://${host}:${port}/api/info`));
    } catch {
      return null;
    }
  };
}

async function withCapturedConsole(fn) {
  const originalLog = console.log;
  const lines = [];
  console.log = (...args) => lines.push(args.join(' '));
  try {
    await fn(lines);
  } finally {
    console.log = originalLog;
  }
}

describe('cli/serverRegistry: getMdvProcesses', () => {
  it('parses lsof output and filters to mdv-command processes via ps', async () => {
    const lsofOutput = [
      lsofLine(1111, 8642),
      lsofLine(2222, 3000),
      'garbage line with no LISTEN',
    ].join('\n');

    function fakeExec(command) {
      if (command.startsWith('lsof')) return lsofOutput;
      if (command.includes('ps -p 1111')) return 'node /opt/homebrew/bin/mdv --no-browser';
      if (command.includes('ps -p 2222')) return 'node some-other-unrelated-process';
      if (command.includes('/api/info')) return command.includes(':8642/') ? MDV_INFO : '';
      throw new Error(`unexpected exec call: ${command}`);
    }

    const processes = await getMdvProcesses(fakeExec, infoVia(fakeExec));
    assert.strictEqual(processes.length, 1);
    assert.strictEqual(processes[0].pid, '1111');
    assert.strictEqual(processes[0].port, '8642');
    assert.match(processes[0].command, /mdv/);
  });

  // Not [] (= "there is none"): lsof could not answer, so the caller asks
  // the ports instead (see "lsof cannot be run" below).
  it('returns null (not an empty list) when lsof cannot be run', async () => {
    const processes = await getMdvProcesses(() => {
      throw Object.assign(new Error('lsof: not found'), { status: 127 });
    });
    assert.strictEqual(processes, null);
  });

  it('treats lsof exiting 1 with nothing listed as no servers', async () => {
    const processes = await getMdvProcesses(() => {
      throw Object.assign(new Error('lsof exited 1'), { status: 1, stdout: '' });
    });
    assert.deepStrictEqual(processes, []);
  });

  it('returns an empty array when no lsof line is mdv-related', async () => {
    function fakeExec(command) {
      if (command.startsWith('lsof')) return lsofLine(3333, 9999);
      return 'node /usr/bin/some-other-server';
    }
    assert.deepStrictEqual(await getMdvProcesses(fakeExec, infoVia(fakeExec)), []);
  });
});

describe('cli/serverRegistry: listServers', () => {
  it('prints "no servers" and returns 0 when none are running', async () => {
    let printed;
    await withCapturedConsole(async (lines) => {
      const code = await listServers(() => '', undefined, LSOF);
      printed = lines.join('\n');
      assert.strictEqual(code, 0);
    });
    assert.match(printed, /稼働中のMDVサーバーはありません/);
  });

  it('lists running servers and returns 0', async () => {
    function fakeExec(command) {
      if (command.startsWith('lsof')) return lsofLine(4242, 8642);
      return mdvAnswer(command);
    }
    let printed;
    await withCapturedConsole(async (lines) => {
      const code = await listServers(fakeExec, infoVia(fakeExec), LSOF);
      printed = lines.join('\n');
      assert.strictEqual(code, 0);
    });
    assert.match(printed, /4242/);
    assert.match(printed, /8642/);
  });
});

describe('cli/serverRegistry: killServers', () => {
  /** Fake lsof/ps where the given PIDs are listening mdv servers. */
  function mdvServersExec(...pids) {
    return (command) => {
      if (command.startsWith('lsof')) {
        return pids.map((pid, i) => lsofLine(pid, 8642 + i)).join('\n');
      }
      return mdvAnswer(command);
    };
  }

  it('kill happy path: target PID is a listed mdv server, kill() succeeds -> exit 0', async () => {
    let killedWith;
    const code = await killServers('555', false, {
      ...LSOF,
      exec: mdvServersExec(555), getInfo: infoVia(mdvServersExec(555)),
      kill: (pid) => { killedWith = pid; },
    });
    assert.strictEqual(code, 0);
    assert.strictEqual(killedWith, 555);
  });

  it('kill not-found path: target PID is a listed mdv server, kill() throws (no such process) -> exit 1', async () => {
    const code = await killServers('999', false, {
      ...LSOF,
      exec: mdvServersExec(999), getInfo: infoVia(mdvServersExec(999)),
      kill: () => { throw Object.assign(new Error('no such process'), { code: 'ESRCH' }); },
    });
    assert.strictEqual(code, 1);
  });

  it('refuses a target PID that is not an mdv server (not in `mdv -l`) without calling kill()', async () => {
    let called = false;
    let printed;
    await withCapturedConsole(async (lines) => {
      const code = await killServers('777', false, {
        ...LSOF,
        exec: mdvServersExec(555, 556), getInfo: infoVia(mdvServersExec(555, 556)),
        kill: () => { called = true; },
      });
      printed = lines.join('\n');
      assert.strictEqual(code, 1);
    });
    assert.strictEqual(called, false);
    assert.match(printed, /777/);
    assert.match(printed, /MDVサーバーではない/);
  });

  it('refuses a target PID when no mdv server is running without calling kill()', async () => {
    let called = false;
    const code = await killServers('555', false, {
      ...LSOF,
      exec: () => '',
      kill: () => { called = true; },
    });
    assert.strictEqual(code, 1);
    assert.strictEqual(called, false);
  });

  it('refuses a target PID that listens but whose command is not mdv without calling kill()', async () => {
    let called = false;
    const otherExec = (command) => {
      if (command.startsWith('lsof')) return lsofLine(2222, 3000);
      return 'node some-other-unrelated-process';
    };
    const code = await killServers('2222', false, {
      ...LSOF,
      exec: otherExec,
      getInfo: infoVia(otherExec),
      kill: () => { called = true; },
    });
    assert.strictEqual(code, 1);
    assert.strictEqual(called, false);
  });

  it('rejects a non-numeric target PID without calling kill()', async () => {
    let called = false;
    const code = await killServers('not-a-pid', false, { ...LSOF, kill: () => { called = true; } });
    assert.strictEqual(code, 1);
    assert.strictEqual(called, false);
  });

  it('requires -a to kill all servers when no target is given', async () => {
    const code = await killServers(null, false, { ...LSOF, kill: () => { throw new Error('should not be called'); } });
    assert.strictEqual(code, 1);
  });

  it('kill -a with no running servers returns 0 without calling kill()', async () => {
    let called = false;
    const code = await killServers(null, true, {
      ...LSOF,
      exec: () => '',
      kill: () => { called = true; },
    });
    assert.strictEqual(code, 0);
    assert.strictEqual(called, false);
  });

  it('kill -a kills every discovered process and returns 0 when all succeed', async () => {
    function fakeExec(command) {
      if (command.startsWith('lsof')) {
        return [lsofLine(111, 8642), lsofLine(222, 8643)].join('\n');
      }
      return mdvAnswer(command);
    }
    const killedPids = [];
    const code = await killServers(null, true, {
      ...LSOF,
      exec: fakeExec, getInfo: infoVia(fakeExec),
      kill: (pid) => killedPids.push(pid),
    });
    assert.strictEqual(code, 0);
    assert.deepStrictEqual(killedPids.sort(), ['111', '222'].sort());
  });

  it('kill -a returns 1 when at least one kill() fails', async () => {
    function fakeExec(command) {
      if (command.startsWith('lsof')) {
        return [lsofLine(111, 8642), lsofLine(222, 8643)].join('\n');
      }
      return mdvAnswer(command);
    }
    const code = await killServers(null, true, {
      ...LSOF,
      exec: fakeExec, getInfo: infoVia(fakeExec),
      kill: (pid) => {
        if (pid === '222') throw new Error('no such process');
      },
    });
    assert.strictEqual(code, 1);
  });
});

// 0.7.4 (A6): which processes `mdv -l` / `mdv -k` treat as mdv servers is
// decided by the process's own GET /api/info answer, not by the letters
// "mdv" somewhere in its command line — a different node server started
// from a folder named mdv-tools was listed and stopped by `mdv -k -a`.
describe('cli/serverRegistry: a node whose command line contains mdv is not stopped unless it answers as mdv', () => {
  function fakeExec(command) {
    if (command.startsWith('lsof')) return [lsofLine(1111, 3000), lsofLine(2222, 8642)].join('\n');
    if (command.includes('ps -p 1111')) return 'node /Users/u/mdv-tools/api-server.js';
    if (command.includes('ps -p 2222')) return 'node /opt/homebrew/bin/mdv --no-browser';
    if (command.includes('/api/info')) {
      if (command.includes(':8642/')) return MDV_INFO;
      if (command.includes(':3000/')) return '{"status":"ok"}';
    }
    throw new Error(`unexpected exec call: ${command}`);
  }

  it('-k -a stops only the real mdv server', async () => {
    const killed = [];
    await withCapturedConsole(async () => {
      await killServers(null, true, { ...LSOF, exec: fakeExec, getInfo: infoVia(fakeExec), kill: (pid) => killed.push(String(pid)) });
    });
    assert.deepStrictEqual(killed, ['2222']);
  });

  it('-k <the other node> is refused without calling kill()', async () => {
    let called = false;
    await withCapturedConsole(async () => {
      const code = await killServers('1111', false, { ...LSOF, exec: fakeExec, getInfo: infoVia(fakeExec), kill: () => { called = true; } });
      assert.strictEqual(code, 1);
    });
    assert.strictEqual(called, false);
  });

  it('-l does not list the other node', async () => {
    let printed;
    await withCapturedConsole(async (lines) => {
      await listServers(fakeExec, infoVia(fakeExec), LSOF);
      printed = lines.join('\n');
    });
    assert.match(printed, /2222/);
    assert.doesNotMatch(printed, /1111/);
  });
});

// 0.7.4 (Astra): only a server listening on this machine's loopback (or on
// every address) can be an mdv here, and it is asked on the address it
// listens on — another node on the LAN address with the same port number
// was asked on localhost, got the real mdv's answer, and was stopped.
describe('cli/serverRegistry: only loopback / all-address listeners, asked where they listen', () => {
  function lsofAt(pid, name) {
    return `node      ${pid} u   23u  IPv4 0x1234567890abcdef      0t0  TCP ${name} (LISTEN)`;
  }
  const asked = [];
  function fakeExec(command) {
    if (command.startsWith('lsof')) {
      return [
        lsofAt(3333, '192.168.1.5:8642'),
        lsofAt(4444, '127.0.0.1:8643'),
        lsofAt(5555, '[::1]:8644'),
        lsofAt(6666, '*:8642'),
      ].join('\n');
    }
    if (command.includes('/api/info')) {
      asked.push(command);
      return MDV_INFO; // every port answers as mdv: only the address decides
    }
    return 'node /opt/homebrew/bin/mdv';
  }

  it('-k -a stops the loopback and all-address servers, not the LAN one', async () => {
    asked.length = 0;
    const killed = [];
    await withCapturedConsole(async () => {
      await killServers(null, true, { ...LSOF, exec: fakeExec, getInfo: infoVia(fakeExec), kill: (pid) => killed.push(String(pid)) });
    });
    assert.deepStrictEqual(killed.sort(), ['4444', '5555', '6666']);
    assert.ok(asked.some((c) => c.includes('127.0.0.1:8643/')), asked.join('\n'));
    assert.ok(asked.some((c) => c.includes('[::1]:8644/')), asked.join('\n'));
    assert.ok(!asked.some((c) => c.includes('192.168.1.5')), asked.join('\n'));
  });
});

// 0.7.4 (Astra): the /api/info question needs no curl — a machine without
// it could no longer stop its real mdv. Here a real server runs in a child
// process and every shell command but lsof/ps fails (no curl).
describe('cli/serverRegistry: a real mdv is found without curl', () => {
  let dir;
  let child;
  let port;

  before(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-test-nocurl-'));
    const serverUrl = new URL('../src/server.js', import.meta.url).href;
    const script = `
      import { createMdvServer } from ${JSON.stringify(serverUrl)};
      const s = createMdvServer({ rootDir: process.argv[1], port: 0 });
      s.server.once('listening', () => console.log('PORT=' + s.server.address().port));
      await s.start();
    `;
    child = spawn(process.execPath, ['--input-type=module', '-e', script, dir], { stdio: ['ignore', 'pipe', 'inherit'] });
    port = await new Promise((resolve, reject) => {
      let out = '';
      child.stdout.on('data', (d) => {
        out += d;
        const m = /PORT=(\d+)/.exec(out);
        if (m) resolve(m[1]);
      });
      child.once('exit', (code) => reject(new Error(`server exited ${code}`)));
    });
  });

  after(async () => {
    if (child && child.exitCode === null) child.kill();
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('-k -a stops it (kill is a stub here)', async () => {
    const exec = (command) => {
      if (command.startsWith('lsof')) return lsofLine(child.pid, port);
      if (command.startsWith('ps ')) return 'node /opt/homebrew/bin/mdv';
      throw new Error(`command not found: ${command.split(' ')[0]}`);
    };
    const killed = [];
    await new Promise((r) => setTimeout(r, 0));
    let code;
    const lines = [];
    const originalLog = console.log;
    console.log = (...args) => lines.push(args.join(' '));
    try {
      code = await killServers(null, true, { ...LSOF, exec, kill: (pid) => killed.push(String(pid)) });
    } finally {
      console.log = originalLog;
    }
    assert.deepStrictEqual(killed, [String(child.pid)], lines.join('\n'));
    assert.strictEqual(code, 0);
  });
});

// 0.7.4 (Astra, 2nd): the /api/info question goes by node's http.get, like
// the curl (no -L) of main did: (1) a server that redirects /api/info to an
// mdv is not an mdv; (2) an mdv on a port fetch() refuses as "bad" (6000,
// 6665-6669 ...) is still found.
describe('cli/serverRegistry: the /api/info question does not follow redirects and takes any port', () => {
  const servers = [];
  const mdvAnswerServer = () => http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(MDV_INFO);
  });
  const listen = (srv, port) => new Promise((resolve) => {
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => resolve(true));
  });
  let mdvPort;
  let redirectPort;
  let badPort = null;

  before(async () => {
    const mdv = mdvAnswerServer();
    await listen(mdv, 0);
    mdvPort = String(mdv.address().port);
    const redirect = http.createServer((req, res) => {
      res.writeHead(302, { Location: `http://127.0.0.1:${mdvPort}/api/info` });
      res.end();
    });
    await listen(redirect, 0);
    redirectPort = String(redirect.address().port);
    servers.push(mdv, redirect);
    for (const p of [6000, 6665, 6666, 6667, 6668, 6669, 5060, 5061]) {
      const srv = mdvAnswerServer();
      if (await listen(srv, p)) {
        badPort = String(p);
        servers.push(srv);
        break;
      }
    }
  });

  after(async () => {
    for (const srv of servers) await new Promise((r) => srv.close(r));
  });

  const lsofAt = (pid, port) => `node      ${pid} u   23u  IPv4 0x1234567890abcdef      0t0  TCP 127.0.0.1:${port} (LISTEN)`;

  it('(1) a server redirecting /api/info to an mdv is not stopped', async () => {
    const exec = (command) => (command.startsWith('lsof') ? lsofAt(7001, redirectPort) : 'node redirector.js');
    const killed = [];
    await withCapturedConsole(async () => {
      await killServers(null, true, { ...LSOF, exec, kill: (pid) => killed.push(String(pid)) });
    });
    assert.deepStrictEqual(killed, []);
  });

  it('(2) an mdv on a port fetch() calls bad is found', async (t) => {
    if (!badPort) return t.skip('every fetch-blocked port is in use here');
    const exec = (command) => (command.startsWith('lsof') ? lsofAt(7002, badPort) : 'node /opt/homebrew/bin/mdv');
    const procs = await getMdvProcesses(exec);
    assert.deepStrictEqual(procs.map((p) => p.port), [badPort]);
  });
});

// Windows has no lsof/ps/kill: `mdv -l` answered "稼働中のMDVサーバーはありません"
// (exit 0) while a server was running, because the failed command was read
// as an empty list. On Windows, or when lsof cannot be run, the ports are
// asked GET /api/info and a server is stopped by its own /api/shutdown.
describe('cli/serverRegistry: lsof cannot be run (Windows, or no lsof)', () => {
  const noLsof = () => { throw Object.assign(new Error('lsof: not found'), { status: 127 }); };
  const neverExec = (command) => { throw new Error(`no OS command may run on win32: ${command}`); };

  describe('-l', () => {
    let ctx;
    before(async () => { ctx = await startTestServer({ files: { 'a.md': '# a\n' } }); });
    after(async () => { await ctx.stop(); });

    for (const [name, exec, platform] of [['lsof fails', noLsof, 'darwin'], ['win32', neverExec, 'win32']]) {
      it(`lists the server running in the asked range (${name})`, async () => {
        let printed;
        await withCapturedConsole(async (lines) => {
          const code = await listServers(exec, undefined, { platform, startPort: ctx.port, span: 1 });
          printed = lines.join('\n');
          assert.strictEqual(code, 0);
        });
        assert.doesNotMatch(printed, /ありません/);
        // the test server runs in this process: /api/info answers this pid
        assert.match(printed, new RegExp(`^${process.pid}\\s+${ctx.port}\\s`, 'm'), printed);
      });
    }

    it('when nothing is found, says which ports were looked at instead of "there is none"', async () => {
      let printed;
      await withCapturedConsole(async (lines) => {
        const code = await listServers(noLsof, undefined, { platform: 'darwin', startPort: ctx.port + 1, span: 1 });
        printed = lines.join('\n');
        assert.strictEqual(code, 0);
      });
      assert.doesNotMatch(printed, /ありません/);
      assert.match(printed, new RegExp(`${ctx.port + 1}〜${ctx.port + 1}`));
    });
  });

  /** A real mdv server in a child process (its /api/shutdown exits the child, not this test). */
  async function spawnServer() {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdv-test-nolsof-'));
    const serverUrl = new URL('../src/server.js', import.meta.url).href;
    const script = `
      import { createMdvServer } from ${JSON.stringify(serverUrl)};
      const s = createMdvServer({ rootDir: process.argv[1], port: 0 });
      s.server.once('listening', () => console.log('PORT=' + s.server.address().port));
      await s.start();
    `;
    const child = spawn(process.execPath, ['--input-type=module', '-e', script, dir], { stdio: ['ignore', 'pipe', 'inherit'] });
    const exited = new Promise((resolve) => child.once('exit', resolve));
    const port = await new Promise((resolve, reject) => {
      let out = '';
      child.stdout.on('data', (d) => {
        out += d;
        const m = /PORT=(\d+)/.exec(out);
        if (m) resolve(Number(m[1]));
      });
      child.once('exit', (code) => reject(new Error(`server exited ${code}`)));
    });
    const stop = async () => {
      if (child.exitCode === null) child.kill();
      await fs.rm(dir, { recursive: true, force: true });
    };
    return { child, port, exited, stop };
  }

  /** The child's exit code, or 'still running' after 10 s (a -k that did not stop it fails, never hangs). */
  function exitOf(srv) {
    const timeout = new Promise((resolve) => setTimeout(() => resolve('still running'), 10000).unref());
    return Promise.race([srv.exited, timeout]);
  }

  async function kill(target, killAll, deps) {
    let printed;
    let code;
    await withCapturedConsole(async (lines) => {
      code = await killServers(target, killAll, deps);
      printed = lines.join('\n');
    });
    return { code, printed };
  }

  describe('-l / -k <PID> with the PID from /api/info', () => {
    let srv;
    before(async () => { srv = await spawnServer(); });
    after(async () => { await srv.stop(); });

    it('-l shows the server\'s PID (win32)', async () => {
      let printed;
      await withCapturedConsole(async (lines) => {
        await listServers(neverExec, undefined, { platform: 'win32', startPort: srv.port, span: 1 });
        printed = lines.join('\n');
      });
      assert.match(printed, new RegExp(`^${srv.child.pid}\\s+${srv.port}\\s`, 'm'), printed);
      assert.doesNotMatch(printed, /PID 不明/);
    });

    it('-k <a PID no found server has> is refused without stopping anything (win32)', async () => {
      let called = false;
      const { code, printed } = await kill(String(srv.child.pid + 100000), false, {
        exec: neverExec, platform: 'win32', startPort: srv.port, span: 1, kill: () => { called = true; },
      });
      assert.strictEqual(code, 1);
      assert.match(printed, /MDVサーバーではない/);
      assert.strictEqual(called, false);
      assert.strictEqual(srv.child.exitCode, null);
    });

    it('-k <its PID> stops it with its /api/shutdown, not kill() (win32)', async () => {
      let called = false;
      const { code, printed } = await kill(String(srv.child.pid), false, {
        // signal 0 only asks whether this process may signal it (the owner check)
        exec: neverExec, platform: 'win32', startPort: srv.port, span: 1, kill: (p, sig) => { if (sig !== 0) called = true; },
      });
      assert.strictEqual(code, 0, printed);
      assert.strictEqual(called, false);
      assert.strictEqual(await exitOf(srv), 0, printed);
    });
  });

  describe('-k -a', () => {
    let srv;
    before(async () => { srv = await spawnServer(); });
    after(async () => { await srv.stop(); });

    it('-k -a stops the server with its /api/shutdown, not kill()', async () => {
      let called = false;
      const { code, printed } = await kill(null, true, {
        exec: noLsof, platform: 'darwin', startPort: srv.port, span: 1, kill: (p, sig) => { if (sig !== 0) called = true; },
      });
      assert.doesNotMatch(printed, /ありません/);
      assert.strictEqual(code, 0, printed);
      assert.strictEqual(called, false);
      assert.strictEqual(await exitOf(srv), 0, printed);
    });
  });

  // An older server answers /api/info without its pid.
  describe('a server that does not say its PID', () => {
    let old;
    let oldPort;
    before(async () => {
      old = http.createServer((req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ rootPath: os.tmpdir(), version: '0.8.3', serverId: 'old', features: [] }));
      });
      await new Promise((resolve) => old.listen(0, '127.0.0.1', resolve));
      oldPort = old.address().port;
    });
    after(async () => { await new Promise((r) => old.close(r)); });

    it('-l shows "-" for it and says the PID is unknown', async () => {
      let printed;
      await withCapturedConsole(async (lines) => {
        await listServers(neverExec, undefined, { platform: 'win32', startPort: oldPort, span: 1 });
        printed = lines.join('\n');
      });
      assert.match(printed, new RegExp(`^-\\s+${oldPort}\\s`, 'm'), printed);
      assert.match(printed, /PID 不明/);
    });

    it('-k <PID> is refused as "cannot check" when only such servers are found', async () => {
      const { code, printed } = await kill('12345', false, {
        exec: neverExec, platform: 'win32', startPort: oldPort, span: 1, kill: () => { throw new Error('kill() must not be called'); },
      });
      assert.strictEqual(code, 1);
      assert.match(printed, /確認できない/);
    });
  });
  /** A fake server on 127.0.0.1 answering /api/info with `info`; counts POST /api/shutdown. */
  async function fakeServer(info, shutdownAnswer = { status: 200, body: { success: true } }) {
    const srv = { posts: [] };
    srv.http = http.createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'POST' && req.url.startsWith('/api/shutdown')) {
        srv.posts.push(req.url);
        res.statusCode = shutdownAnswer.status;
        res.end(JSON.stringify(shutdownAnswer.body));
        return;
      }
      res.end(JSON.stringify(info));
    });
    await new Promise((resolve) => srv.http.listen(0, '127.0.0.1', resolve));
    srv.port = srv.http.address().port;
    srv.close = () => new Promise((r) => srv.http.close(r));
    return srv;
  }

  // Review (2): another program answering /api/info with a rootPath and a
  // version (no serverId) and stopping itself on POST /api/shutdown was
  // listed and stopped. The lsof path's isMdvInfo judgement applies here too.
  describe('an answer without a serverId is not an mdv', () => {
    let other;
    before(async () => { other = await fakeServer({ rootPath: '/tmp', version: '1.0', pid: process.pid }); });
    after(async () => { await other.close(); });

    it('-l does not list it (win32)', async () => {
      let printed;
      await withCapturedConsole(async (lines) => {
        await listServers(neverExec, undefined, { platform: 'win32', startPort: other.port, span: 1 });
        printed = lines.join('\n');
      });
      assert.doesNotMatch(printed, new RegExp(`\\s${other.port}\\s`), printed);
      assert.match(printed, /見つかりませんでした/);
    });

    it('-k -a never calls its /api/shutdown (win32)', async () => {
      await kill(null, true, { exec: neverExec, platform: 'win32', startPort: other.port, span: 1, kill: () => {} });
      await kill(String(process.pid), false, { exec: neverExec, platform: 'win32', startPort: other.port, span: 1, kill: () => {} });
      assert.deepStrictEqual(other.posts, []);
    });
  });

  // Review (1): on a shared machine without lsof, user B's `mdv -k -a`
  // stopped user A's server over HTTP (kill() would have failed with EPERM).
  // A server is stopped only when this process may signal its pid.
  describe('a server whose pid this process may not signal (another user\'s)', () => {
    let srv;
    before(async () => { srv = await spawnServer(); });
    after(async () => { await srv.stop(); });
    const eperm = (pid, sig) => {
      if (sig === 0) throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' });
      throw new Error('kill() must not send a real signal here');
    };

    it('-k -a does not stop it, says why, exit 1 (win32)', async () => {
      const { code, printed } = await kill(null, true, { exec: neverExec, platform: 'win32', startPort: srv.port, span: 1, kill: eperm });
      assert.strictEqual(code, 1, printed);
      assert.match(printed, /別のユーザー/);
      await new Promise((r) => setTimeout(r, 300));
      assert.strictEqual(srv.child.exitCode, null);
    });

    it('-k <its PID> does not stop it, says why, exit 1 (win32)', async () => {
      const { code, printed } = await kill(String(srv.child.pid), false, { exec: neverExec, platform: 'win32', startPort: srv.port, span: 1, kill: eperm });
      assert.strictEqual(code, 1, printed);
      assert.match(printed, /別のユーザー/);
      await new Promise((r) => setTimeout(r, 300));
      assert.strictEqual(srv.child.exitCode, null);
    });
  });

  describe('-k -a and a server that does not say its PID', () => {
    let old;
    before(async () => { old = await fakeServer({ rootPath: os.tmpdir(), version: '0.8.3', serverId: 'old' }); });
    after(async () => { await old.close(); });

    it('is not stopped (no owner check is possible); the reason names Ctrl+C; exit 1', async () => {
      const { code, printed } = await kill(null, true, { exec: neverExec, platform: 'win32', startPort: old.port, span: 1, kill: () => {} });
      assert.strictEqual(code, 1, printed);
      assert.match(printed, /Ctrl\+C/);
      assert.deepStrictEqual(old.posts, []);
    });
  });

  // Review (3): the PID was matched when the servers were found, the stop
  // was sent by port only — a server that took the port meanwhile stopped.
  describe('the stop names the pid, and a server that is another pid refuses it', () => {
    it('-k <PID>: a PID_MISMATCH answer is reported as "replaced", not stopped, exit 1', async () => {
      const swapped = await fakeServer({ rootPath: os.tmpdir(), version: '9.9.9', serverId: 'b', pid: 424242 },
        { status: 409, body: { ok: false, code: 'PID_MISMATCH', error: 'this server is not the process asked to stop' } });
      try {
        const { code, printed } = await kill('424242', false, { exec: neverExec, platform: 'win32', startPort: swapped.port, span: 1, kill: () => {} });
        assert.strictEqual(code, 1, printed);
        assert.match(printed, /入れ替わった/);
        assert.deepStrictEqual(swapped.posts, ['/api/shutdown?pid=424242']);
      } finally {
        await swapped.close();
      }
    });

    /** POST /api/shutdown through the guard (Host / Origin of the port). */
    function post(port, query) {
      return new Promise((resolve, reject) => {
        const req = http.request({
          host: '127.0.0.1', port, method: 'POST', path: `/api/shutdown${query}`,
          headers: { Host: `localhost:${port}`, Origin: `http://localhost:${port}`, 'Content-Length': 0 },
        }, (res) => {
          let body = '';
          res.on('data', (d) => { body += d; });
          res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(body) }));
        });
        req.on('error', reject);
        req.end();
      });
    }

    it('the server: ?pid=<another> is refused and it keeps running; ?pid=<its own> stops it', async () => {
      const srv = await spawnServer();
      try {
        const wrong = await post(srv.port, `?pid=${srv.child.pid + 1}`);
        assert.strictEqual(wrong.status, 409);
        assert.strictEqual(wrong.body.code, 'PID_MISMATCH');
        await new Promise((r) => setTimeout(r, 300));
        assert.strictEqual(srv.child.exitCode, null);
        const right = await post(srv.port, `?pid=${srv.child.pid}`);
        assert.strictEqual(right.status, 200);
        assert.strictEqual(await exitOf(srv), 0);
      } finally {
        await srv.stop();
      }
    });

    it('the server: without ?pid (the screen\'s button) it stops as before', async () => {
      const srv = await spawnServer();
      try {
        const res = await post(srv.port, '');
        assert.strictEqual(res.status, 200);
        assert.strictEqual(await exitOf(srv), 0);
      } finally {
        await srv.stop();
      }
    });
  });
  // Review (2nd): `fetch()` followed a redirect — a program on one port
  // that redirects /api/info to a real mdv on another was registered with
  // that mdv's pid and serverId, and `mdv -k <that pid>` sent the stop to
  // the redirecting program. The lsof path already refuses redirects (above).
  describe('a server redirecting /api/info to a real mdv is not taken for it', () => {
    let srv;
    let redirector;
    before(async () => {
      srv = await spawnServer();
      redirector = { posts: [] };
      redirector.http = http.createServer((req, res) => {
        if (req.method === 'POST' && req.url.startsWith('/api/shutdown')) {
          redirector.posts.push(req.url);
          res.setHeader('Content-Type', 'application/json');
          res.end('{"success":true}');
          return;
        }
        res.writeHead(302, { Location: `http://127.0.0.1:${srv.port}/api/info` });
        res.end();
      });
      await new Promise((resolve) => redirector.http.listen(0, '127.0.0.1', resolve));
      redirector.port = redirector.http.address().port;
    });
    after(async () => {
      await new Promise((r) => redirector.http.close(r));
      await srv.stop();
    });
    const at = () => ({ exec: neverExec, platform: 'win32', startPort: redirector.port, span: 1, kill: () => {} });

    it('-l does not list it (win32)', async () => {
      let printed;
      await withCapturedConsole(async (lines) => {
        await listServers(neverExec, undefined, { platform: 'win32', startPort: redirector.port, span: 1 });
        printed = lines.join('\n');
      });
      assert.doesNotMatch(printed, new RegExp(`\\s${redirector.port}\\s`), printed);
      assert.doesNotMatch(printed, new RegExp(`^${srv.child.pid}\\s`, 'm'), printed);
    });

    it('-k <the mdv\'s pid> and -k -a send no stop to it (win32)', async () => {
      await kill(String(srv.child.pid), false, at());
      await kill(null, true, at());
      assert.deepStrictEqual(redirector.posts, []);
      assert.strictEqual(srv.child.exitCode, null);
    });
  });
});
