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

import { describe, it } from 'node:test';
import assert from 'node:assert';

import { getMdvProcesses, killServers, listServers } from '../src/cli/serverRegistry.js';

/** Sample `lsof -i -P -n` line for a listening mdv node process. */
function lsofLine(pid, port) {
  return `node      ${pid} okamotohirono   23u  IPv4 0x1234567890abcdef      0t0  TCP *:${port} (LISTEN)`;
}

/** What a real mdv server answers on GET /api/info (only the fields judged). */
const MDV_INFO = JSON.stringify({ rootPath: '/Users/u/projects/a', version: '0.7.4', serverId: 'abc123' });

/** Fake ps / info-query answer for a listening mdv server. */
function mdvAnswer(command) {
  return command.includes('/api/info') ? MDV_INFO : 'node /opt/homebrew/bin/mdv';
}

function withCapturedConsole(fn) {
  const originalLog = console.log;
  const lines = [];
  console.log = (...args) => lines.push(args.join(' '));
  try {
    fn(lines);
  } finally {
    console.log = originalLog;
  }
}

describe('cli/serverRegistry: getMdvProcesses', () => {
  it('parses lsof output and filters to mdv-command processes via ps', () => {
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

    const processes = getMdvProcesses(fakeExec);
    assert.strictEqual(processes.length, 1);
    assert.strictEqual(processes[0].pid, '1111');
    assert.strictEqual(processes[0].port, '8642');
    assert.match(processes[0].command, /mdv/);
  });

  it('returns an empty array when exec throws', () => {
    const processes = getMdvProcesses(() => {
      throw new Error('lsof not found');
    });
    assert.deepStrictEqual(processes, []);
  });

  it('returns an empty array when no lsof line is mdv-related', () => {
    function fakeExec(command) {
      if (command.startsWith('lsof')) return lsofLine(3333, 9999);
      return 'node /usr/bin/some-other-server';
    }
    assert.deepStrictEqual(getMdvProcesses(fakeExec), []);
  });
});

describe('cli/serverRegistry: listServers', () => {
  it('prints "no servers" and returns 0 when none are running', () => {
    let printed;
    withCapturedConsole((lines) => {
      const code = listServers(() => '');
      printed = lines.join('\n');
      assert.strictEqual(code, 0);
    });
    assert.match(printed, /稼働中のMDVサーバーはありません/);
  });

  it('lists running servers and returns 0', () => {
    function fakeExec(command) {
      if (command.startsWith('lsof')) return lsofLine(4242, 8642);
      return mdvAnswer(command);
    }
    let printed;
    withCapturedConsole((lines) => {
      const code = listServers(fakeExec);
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

  it('kill happy path: target PID is a listed mdv server, kill() succeeds -> exit 0', () => {
    let killedWith;
    const code = killServers('555', false, {
      exec: mdvServersExec(555),
      kill: (pid) => { killedWith = pid; },
    });
    assert.strictEqual(code, 0);
    assert.strictEqual(killedWith, 555);
  });

  it('kill not-found path: target PID is a listed mdv server, kill() throws (no such process) -> exit 1', () => {
    const code = killServers('999', false, {
      exec: mdvServersExec(999),
      kill: () => { throw Object.assign(new Error('no such process'), { code: 'ESRCH' }); },
    });
    assert.strictEqual(code, 1);
  });

  it('refuses a target PID that is not an mdv server (not in `mdv -l`) without calling kill()', () => {
    let called = false;
    let printed;
    withCapturedConsole((lines) => {
      const code = killServers('777', false, {
        exec: mdvServersExec(555, 556),
        kill: () => { called = true; },
      });
      printed = lines.join('\n');
      assert.strictEqual(code, 1);
    });
    assert.strictEqual(called, false);
    assert.match(printed, /777/);
    assert.match(printed, /MDVサーバーではない/);
  });

  it('refuses a target PID when no mdv server is running without calling kill()', () => {
    let called = false;
    const code = killServers('555', false, {
      exec: () => '',
      kill: () => { called = true; },
    });
    assert.strictEqual(code, 1);
    assert.strictEqual(called, false);
  });

  it('refuses a target PID that listens but whose command is not mdv without calling kill()', () => {
    let called = false;
    const code = killServers('2222', false, {
      exec: (command) => {
        if (command.startsWith('lsof')) return lsofLine(2222, 3000);
        return 'node some-other-unrelated-process';
      },
      kill: () => { called = true; },
    });
    assert.strictEqual(code, 1);
    assert.strictEqual(called, false);
  });

  it('rejects a non-numeric target PID without calling kill()', () => {
    let called = false;
    const code = killServers('not-a-pid', false, { kill: () => { called = true; } });
    assert.strictEqual(code, 1);
    assert.strictEqual(called, false);
  });

  it('requires -a to kill all servers when no target is given', () => {
    const code = killServers(null, false, { kill: () => { throw new Error('should not be called'); } });
    assert.strictEqual(code, 1);
  });

  it('kill -a with no running servers returns 0 without calling kill()', () => {
    let called = false;
    const code = killServers(null, true, {
      exec: () => '',
      kill: () => { called = true; },
    });
    assert.strictEqual(code, 0);
    assert.strictEqual(called, false);
  });

  it('kill -a kills every discovered process and returns 0 when all succeed', () => {
    function fakeExec(command) {
      if (command.startsWith('lsof')) {
        return [lsofLine(111, 8642), lsofLine(222, 8643)].join('\n');
      }
      return mdvAnswer(command);
    }
    const killedPids = [];
    const code = killServers(null, true, {
      exec: fakeExec,
      kill: (pid) => killedPids.push(pid),
    });
    assert.strictEqual(code, 0);
    assert.deepStrictEqual(killedPids.sort(), ['111', '222'].sort());
  });

  it('kill -a returns 1 when at least one kill() fails', () => {
    function fakeExec(command) {
      if (command.startsWith('lsof')) {
        return [lsofLine(111, 8642), lsofLine(222, 8643)].join('\n');
      }
      return mdvAnswer(command);
    }
    const code = killServers(null, true, {
      exec: fakeExec,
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

  it('-k -a stops only the real mdv server', () => {
    const killed = [];
    withCapturedConsole(() => {
      killServers(null, true, { exec: fakeExec, kill: (pid) => killed.push(String(pid)) });
    });
    assert.deepStrictEqual(killed, ['2222']);
  });

  it('-k <the other node> is refused without calling kill()', () => {
    let called = false;
    withCapturedConsole(() => {
      const code = killServers('1111', false, { exec: fakeExec, kill: () => { called = true; } });
      assert.strictEqual(code, 1);
    });
    assert.strictEqual(called, false);
  });

  it('-l does not list the other node', () => {
    let printed;
    withCapturedConsole((lines) => {
      listServers(fakeExec);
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

  it('-k -a stops the loopback and all-address servers, not the LAN one', () => {
    asked.length = 0;
    const killed = [];
    withCapturedConsole(() => {
      killServers(null, true, { exec: fakeExec, kill: (pid) => killed.push(String(pid)) });
    });
    assert.deepStrictEqual(killed.sort(), ['4444', '5555', '6666']);
    assert.ok(asked.some((c) => c.includes('127.0.0.1:8643/')), asked.join('\n'));
    assert.ok(asked.some((c) => c.includes('[::1]:8644/')), asked.join('\n'));
    assert.ok(!asked.some((c) => c.includes('192.168.1.5')), asked.join('\n'));
  });
});
