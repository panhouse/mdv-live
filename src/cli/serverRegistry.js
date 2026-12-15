/**
 * Discovery + lifecycle management of running `mdv` server processes.
 *
 * Unix-only: shells out to `lsof`/`ps`/`kill`, which don't exist on Windows.
 * (This matches the CLI's pre-existing behavior — `mdv -l`/`mdv -k` were
 * already Unix-only before this extraction; that constraint is unchanged.)
 *
 * The child-process `exec` function, the /api/info question (`getInfo`) and,
 * for killServers, the `kill` function are injectable so tests can supply
 * fake lsof/ps/info/kill behavior instead of touching real processes on the
 * machine running the tests.
 */

import { execSync } from 'node:child_process';
import http from 'node:http';

/**
 * @typedef {{pid: string, port: string, command: string}} MdvProcessInfo
 */

/** How long one server gets to answer GET /api/info. */
const INFO_TIMEOUT_MS = 2000;

/**
 * GET http://host:port/api/info with node's http.get (0.7.4: no curl — a
 * machine without it could not stop its real mdv). Like main's curl without
 * -L it does not follow a redirect (a server redirecting to an mdv is not
 * one), and unlike fetch() it takes any port (fetch refuses 6000 etc.).
 * Null when it does not answer 200 with JSON in time.
 *
 * @param {string} host - URL host (`127.0.0.1`, `[::1]`, `localhost`)
 * @param {string} port
 * @returns {Promise<object|null>}
 */
export function fetchInfo(host, port) {
  return new Promise((resolve) => {
    const done = (value) => {
      clearTimeout(timer);
      resolve(value);
    };
    const req = http.get(`http://${host}:${port}/api/info`, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        done(null);
        return;
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        try {
          done(JSON.parse(body));
        } catch {
          done(null);
        }
      });
      res.on('error', () => done(null));
    });
    const timer = setTimeout(() => req.destroy(), INFO_TIMEOUT_MS);
    req.on('error', () => done(null));
  });
}

/** Whether an /api/info answer is an mdv server's (its folder and server id — src/server.js). */
function isMdvInfo(info) {
  return !!info && typeof info.rootPath === 'string' && typeof info.serverId === 'string';
}

/**
 * lsof's listen address (`*:8642`, `127.0.0.1:8642`, `[::1]:8642`) → where
 * to ask it, or null when it does not listen on this machine's loopback.
 * 0.7.4: a node on a LAN address with the same port number as an mdv was
 * asked on localhost, got the mdv's answer and was stopped.
 * @param {string} name - lsof NAME column
 * @returns {{host: string, port: string}|null}
 */
function loopbackListen(name) {
  const m = /^(.*):(\d+)$/.exec(name);
  if (!m) return null;
  const host = { '*': 'localhost', '127.0.0.1': '127.0.0.1', '[::1]': '[::1]', localhost: 'localhost' }[m[1]];
  return host ? { host, port: m[2] } : null;
}

/**
 * List currently running `mdv` server processes by shelling out to
 * `lsof`/`ps`.
 *
 * @param {(command: string, options: object) => string} [exec] - Injectable in place of node:child_process's execSync.
 * @param {(host: string, port: string) => Promise<object|null>} [getInfo] - Injectable in place of fetchInfo.
 * @returns {Promise<MdvProcessInfo[]>}
 */
export async function getMdvProcesses(exec = execSync, getInfo = fetchInfo) {
  try {
    const result = exec('lsof -i -P -n 2>/dev/null || true', { encoding: 'utf-8' });
    const processes = [];

    for (const line of result.split('\n')) {
      if (!line.includes('node') || !line.includes('LISTEN')) continue;

      const parts = line.split(/\s+/);
      if (parts.length < 9) continue;

      const pid = parts[1];

      // 0.7.4: an mdv server is what answers as one where it listens — the
      // letters "mdv" in a command line (a folder named mdv-tools) are not.
      const listen = loopbackListen(parts[8] || '');
      if (!listen || !isMdvInfo(await getInfo(listen.host, listen.port))) continue;
      const { port } = listen;

      try {
        const cmdResult = exec(`ps -p ${pid} -o command= 2>/dev/null || true`, { encoding: 'utf-8' }).trim();
        const displayCmd = cmdResult.length > 60 ? cmdResult.slice(0, 60) + '...' : cmdResult;
        processes.push({ pid, port, command: displayCmd });
      } catch {
        continue;
      }
    }

    return processes;
  } catch {
    return [];
  }
}

/**
 * List running MDV servers to console.
 *
 * @param {(command: string, options: object) => string} [exec]
 * @param {(host: string, port: string) => Promise<object|null>} [getInfo]
 * @returns {Promise<number>} Exit code (0 = success)
 */
export async function listServers(exec = execSync, getInfo = fetchInfo) {
  const processes = await getMdvProcesses(exec, getInfo);

  if (processes.length === 0) {
    console.log('稼働中のMDVサーバーはありません');
    return 0;
  }

  console.log(`稼働中のMDVサーバー: ${processes.length}件`);
  console.log('-'.repeat(60));
  console.log(`${'PID'.padEnd(8)} ${'Port'.padEnd(8)} Command`);
  console.log('-'.repeat(60));

  for (const proc of processes) {
    console.log(`${proc.pid.padEnd(8)} ${proc.port.padEnd(8)} ${proc.command}`);
  }

  console.log('-'.repeat(60));
  console.log('\n停止: mdv -k -a (全停止) / mdv -k <PID> (個別停止)');
  return 0;
}

/**
 * Kill MDV server(s).
 *
 * @param {string|null} target - Specific PID to kill (only if it is a listed mdv server), or null for all.
 * @param {boolean} killAll - Whether to kill all servers.
 * @param {object} [deps]
 * @param {(command: string, options: object) => string} [deps.exec] - Injectable in place of execSync.
 * @param {(pid: number|string) => void} [deps.kill] - Injectable in place of process.kill.
 * @param {(host: string, port: string) => Promise<object|null>} [deps.getInfo] - Injectable in place of fetchInfo.
 * @returns {Promise<number>} Exit code (0 = success, 1 = error)
 */
export async function killServers(target, killAll, { exec = execSync, kill = process.kill, getInfo = fetchInfo } = {}) {
  if (target) {
    // Kill specific PID
    if (!/^\d+$/.test(target)) {
      console.log(`無効なPID: ${target}`);
      return 1;
    }
    const pid = Number(target);
    // Only stop processes that `mdv -l` would list — never an arbitrary PID.
    const isMdvServer = (await getMdvProcesses(exec, getInfo)).some((proc) => Number(proc.pid) === pid);
    if (!isMdvServer) {
      console.log(`PID ${pid} はMDVサーバーではないため停止しません（mdv -l で稼働中のサーバーを確認できます）`);
      return 1;
    }
    try {
      kill(pid);
      console.log(`PID ${pid} を停止しました`);
      return 0;
    } catch {
      console.log(`PID ${pid} の停止に失敗しました`);
      return 1;
    }
  }

  if (!killAll) {
    console.log('全サーバーを停止するには -a オプションが必要です');
    console.log('   mdv -k -a     全サーバーを停止');
    console.log('   mdv -k <PID>  特定のサーバーを停止');
    return 1;
  }

  // Kill all servers
  const processes = await getMdvProcesses(exec, getInfo);

  if (processes.length === 0) {
    console.log('稼働中のMDVサーバーはありません');
    return 0;
  }

  console.log(`${processes.length}件のMDVサーバーを停止します...`);

  let killed = 0;
  for (const proc of processes) {
    try {
      kill(proc.pid);
      console.log(`  PID ${proc.pid} (port ${proc.port}) を停止`);
      killed++;
    } catch {
      console.log(`  PID ${proc.pid} の停止に失敗`);
    }
  }

  console.log(`\n完了: ${killed}/${processes.length} 件を停止しました`);
  return killed === processes.length ? 0 : 1;
}
