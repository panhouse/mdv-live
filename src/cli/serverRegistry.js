/**
 * Discovery + lifecycle management of running `mdv` server processes.
 *
 * Where `lsof` runs (macOS / Linux) servers are found with `lsof`/`ps` and
 * stopped with `kill`, as before. On Windows, or when `lsof` cannot be run,
 * the OS commands are not used: the ports DEFAULT_PORT .. +SHOW_PORT_SPAN
 * are asked GET /api/info (`discoverServers`, src/cli/show.js; the PID is
 * its `pid`) and a server is stopped with its own POST /api/shutdown?pid=.
 * Only an mdv answer (isMdvInfo) counts, and only a server whose pid this
 * process may signal (`kill(pid, 0)` — not another user's) is stopped: an
 * HTTP stop has no owner check of its own, unlike `kill`. A server started with `-p`
 * outside that range is not seen that way, so "none found" there names the
 * range instead of saying there is none.
 *
 * The child-process `exec` function, the /api/info question (`getInfo`) and,
 * for killServers, the `kill` function are injectable so tests can supply
 * fake lsof/ps/info/kill behavior instead of touching real processes on the
 * machine running the tests.
 */

import { execSync } from 'node:child_process';
import http from 'node:http';

import { DEFAULT_PORT } from '../config/constants.js';
import { SHOW_PORT_SPAN, discoverServers } from './show.js';

/**
 * @typedef {{pid: string, port: string, command: string}} MdvProcessInfo
 */

/** How long one server gets to answer GET /api/info. */
const INFO_TIMEOUT_MS = 2000;

/** How long a server asked to shut down gets to stop answering /api/info. */
const SHUTDOWN_WAIT_MS = 5000;
const SHUTDOWN_POLL_MS = 100;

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
 * `lsof -i -P -n` output, or null when lsof could not be run. lsof exits 1
 * when it lists nothing — that is an empty answer, not a failure; any other
 * failure (not installed: 127 from the shell, no shell, ...) is null.
 */
function runLsof(exec) {
  try {
    return exec('lsof -i -P -n 2>/dev/null', { encoding: 'utf-8' });
  } catch (err) {
    if (err && err.status === 1) return typeof err.stdout === 'string' ? err.stdout : String(err.stdout || '');
    return null;
  }
}

/**
 * List currently running `mdv` server processes by shelling out to
 * `lsof`/`ps`.
 *
 * @param {(command: string, options: object) => string} [exec] - Injectable in place of node:child_process's execSync.
 * @param {(host: string, port: string) => Promise<object|null>} [getInfo] - Injectable in place of fetchInfo.
 * @returns {Promise<MdvProcessInfo[]|null>} null when lsof could not be run (the caller asks the ports instead)
 */
export async function getMdvProcesses(exec = execSync, getInfo = fetchInfo) {
  const result = runLsof(exec);
  if (result === null) return null;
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
}

/**
 * Where mdv servers are looked for: `{ processes }` from lsof/ps, or — on
 * Windows or when lsof cannot be run — `{ servers, startPort, endPort }`
 * from asking the ports (`pid` as /api/info says it; null from an older
 * server that does not say it).
 *
 * @param {object} opts
 * @returns {Promise<{processes: MdvProcessInfo[]}|{servers: {port: number, root: string, pid: number|null}[], startPort: number, endPort: number}>}
 */
async function findServers({ exec, getInfo, platform, startPort, span }) {
  if (platform !== 'win32') {
    const processes = await getMdvProcesses(exec, getInfo);
    if (processes !== null) return { processes };
  }
  // the same judgement as the lsof path (isMdvInfo): an answer without a
  // serverId is not an mdv's, even with a rootPath and a version
  const servers = (await discoverServers({ startPort, span })).filter((s) => typeof s.serverId === 'string');
  return { servers, startPort, endPort: startPort + span - 1 };
}

/** "none found" for the port-asking path: what was looked at, not "there is none". */
function noneInRange({ startPort, endPort }) {
  return `ポート ${startPort}〜${endPort} に稼働中のMDVサーバーは見つかりませんでした（この範囲外のポートで -p を指定して起動したサーバーは検出できません）`;
}

/**
 * Why a server found by asking the ports is not to be stopped, or null.
 * An HTTP stop does not check the owner as `kill` does, so the pid it
 * answers must be one this process may signal: `kill(pid, 0)` (EPERM =
 * another user's). A server that does not say its pid cannot be checked.
 */
function whyNotStoppable(server, kill) {
  if (server.pid === null) return 'PID を返さない古いサーバーのため、所有者を確認できません（そのサーバーを起動したターミナルで Ctrl+C を押して停止してください）';
  try {
    kill(server.pid, 0);
    return null;
  } catch (err) {
    if (err && err.code === 'EPERM') return `PID ${server.pid} は別のユーザーのサーバーの可能性があるため停止しません`;
    return `PID ${server.pid} にシグナルを送れず確認できないため停止しません（${(err && err.code) || err}）`;
  }
}

/**
 * POST /api/shutdown?pid=<pid> to the server on `port`, through its
 * Origin/Host guard (src/api/middleware/originGuard.js: Host
 * `localhost:<port>`, Origin `http://localhost:<port>`). The server stops
 * only if it is that pid (PID_MISMATCH otherwise). Resolves `{status, code}`,
 * or null when it did not answer.
 */
function postShutdown(port, pid) {
  return new Promise((resolve) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: `/api/shutdown?pid=${pid}`,
      method: 'POST',
      headers: { Host: `localhost:${port}`, Origin: `http://localhost:${port}`, 'Content-Length': 0 },
      timeout: INFO_TIMEOUT_MS,
    }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        let code;
        try { code = JSON.parse(body).code || null; } catch { code = null; }
        resolve({ status: res.statusCode, code });
      });
      res.on('error', () => resolve({ status: res.statusCode, code: null }));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
    req.end();
  });
}

/**
 * Stop one server found by asking the ports: its own /api/shutdown, then
 * wait until that server (its serverId) no longer answers /api/info.
 * @returns {Promise<string|null>} null when stopped, else why not
 */
async function shutdownServer(server, getInfo) {
  const answer = await postShutdown(server.port, server.pid);
  if (answer === null) return '/api/shutdown に応答がありません';
  if (answer.code === 'PID_MISMATCH') return `停止する前に port ${server.port} のサーバーが入れ替わったため、停止していません`;
  if (answer.status !== 200) return `/api/shutdown が ${answer.status} を返しました`;
  const deadline = Date.now() + SHUTDOWN_WAIT_MS;
  while (Date.now() < deadline) {
    const info = await getInfo('127.0.0.1', String(server.port));
    if (!isMdvInfo(info) || (server.serverId && info.serverId !== server.serverId)) return null;
    await new Promise((r) => setTimeout(r, SHUTDOWN_POLL_MS));
  }
  return `${SHUTDOWN_WAIT_MS / 1000}秒たっても /api/info が応答し続けています`;
}

/**
 * List running MDV servers to console.
 *
 * @param {(command: string, options: object) => string} [exec]
 * @param {(host: string, port: string) => Promise<object|null>} [getInfo]
 * @param {object} [opts]
 * @param {string} [opts.platform] - Injectable in place of process.platform.
 * @param {number} [opts.startPort] - First port asked when lsof is not used.
 * @param {number} [opts.span] - How many ports are asked from startPort.
 * @returns {Promise<number>} Exit code (0 = success)
 */
export async function listServers(exec = execSync, getInfo = fetchInfo, { platform = process.platform, startPort = DEFAULT_PORT, span = SHOW_PORT_SPAN } = {}) {
  const found = await findServers({ exec, getInfo, platform, startPort, span });

  if (found.servers) {
    if (found.servers.length === 0) {
      console.log(noneInRange(found));
      return 0;
    }
    // an older server does not say its pid in /api/info
    const unknownPid = found.servers.some((s) => s.pid === null);
    console.log(`稼働中のMDVサーバー: ${found.servers.length}件（ポート ${found.startPort}〜${found.endPort} を探索した結果${unknownPid ? '・「-」は PID 不明' : ''}）`);
    console.log('-'.repeat(60));
    console.log(`${'PID'.padEnd(8)} ${'Port'.padEnd(8)} Folder`);
    console.log('-'.repeat(60));
    for (const s of found.servers) {
      console.log(`${String(s.pid ?? '-').padEnd(8)} ${String(s.port).padEnd(8)} ${s.root}`);
    }
    console.log('-'.repeat(60));
    console.log('\n停止: mdv -k -a (全停止) / mdv -k <PID> (個別停止)');
    return 0;
  }

  const { processes } = found;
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
 * @param {string} [deps.platform] - Injectable in place of process.platform.
 * @param {number} [deps.startPort] - First port asked when lsof is not used.
 * @param {number} [deps.span] - How many ports are asked from startPort.
 * @returns {Promise<number>} Exit code (0 = success, 1 = error)
 */
export async function killServers(target, killAll, {
  exec = execSync, kill = process.kill, getInfo = fetchInfo,
  platform = process.platform, startPort = DEFAULT_PORT, span = SHOW_PORT_SPAN,
} = {}) {
  if (target) {
    // Kill specific PID
    if (!/^\d+$/.test(target)) {
      console.log(`無効なPID: ${target}`);
      return 1;
    }
    const pid = Number(target);
    const found = await findServers({ exec, getInfo, platform, startPort, span });
    if (found.servers) {
      // Only a server that answered /api/info with this pid — never an arbitrary PID.
      const server = found.servers.find((s) => s.pid === pid);
      if (server) {
        const refused = whyNotStoppable(server, kill);
        if (refused) {
          console.log(`PID ${pid} (port ${server.port}) を停止しません: ${refused}`);
          return 1;
        }
        const why = await shutdownServer(server, getInfo);
        if (why === null) {
          console.log(`PID ${pid} (port ${server.port}) を停止しました`);
          return 0;
        }
        console.log(`PID ${pid} の停止に失敗しました: ${why}`);
        return 1;
      }
      if (found.servers.length > 0 && found.servers.every((s) => s.pid === null)) {
        console.log(`PID ${pid} を確認できないため停止しません（見つかったサーバーは PID を返さない古いバージョンです。そのサーバーを起動したターミナルで Ctrl+C を押して停止してください）`);
        return 1;
      }
      console.log(`PID ${pid} はMDVサーバーではないため停止しません（mdv -l で稼働中のサーバーを確認できます）`);
      return 1;
    }
    // Only stop processes that `mdv -l` would list — never an arbitrary PID.
    const isMdvServer = found.processes.some((proc) => Number(proc.pid) === pid);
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
  const found = await findServers({ exec, getInfo, platform, startPort, span });

  if (found.servers) {
    if (found.servers.length === 0) {
      console.log(noneInRange(found));
      return 0;
    }
    console.log(`${found.servers.length}件のMDVサーバーを停止します...`);
    let stopped = 0;
    for (const s of found.servers) {
      const refused = whyNotStoppable(s, kill);
      if (refused) {
        console.log(`  port ${s.port} は停止しません: ${refused}`);
        continue;
      }
      const why = await shutdownServer(s, getInfo);
      if (why === null) {
        console.log(`  port ${s.port} (${s.root}) を停止`);
        stopped++;
      } else {
        console.log(`  port ${s.port} の停止に失敗: ${why}`);
      }
    }
    console.log(`\n完了: ${stopped}/${found.servers.length} 件を停止しました`);
    return stopped === found.servers.length ? 0 : 1;
  }

  const { processes } = found;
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
