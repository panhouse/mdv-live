/**
 * The free-port check on Windows (portStatus with platform 'win32').
 *
 * Before 0.9.0 the check listened on the wildcard for a moment, on every
 * OS. On Windows that makes Windows Firewall ask the user to allow
 * node.exe whenever mdv starts a server. There the second check is a
 * connect instead. What must hold:
 *  - no listen on anything but 127.0.0.1;
 *  - a port another process holds on the wildcard still counts as taken
 *    (Windows, like macOS, lets 127.0.0.1:<port> be taken next to it).
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import net from 'node:net';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';

import { portStatus } from '../src/cli/registry.js';

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

describe('free-port check on Windows', () => {
  it('listens on 127.0.0.1 only, and a free port is free', async (t) => {
    const hosts = [];
    const listen = net.Server.prototype.listen;
    t.mock.method(net.Server.prototype, 'listen', function spy(...args) {
      hosts.push(typeof args[1] === 'string' ? args[1] : 'wildcard');
      return listen.apply(this, args);
    });
    const port = await freePort();
    hosts.length = 0;
    assert.strictEqual(await portStatus(port, { platform: 'win32' }), 'free');
    assert.deepStrictEqual(hosts, ['127.0.0.1'], 'the check must not listen on the wildcard on Windows');
  });

  for (const host of ['0.0.0.0', '127.0.0.1']) {
    it(`a port held on ${host} counts as taken`, async (t) => {
      const holder = net.createServer();
      await new Promise((resolve) => holder.listen(0, host, resolve));
      t.after(() => new Promise((resolve) => holder.close(resolve)));
      assert.strictEqual(await portStatus(holder.address().port, { platform: 'win32' }), 'EADDRINUSE');
    });
  }

  it('a connect that gets no answer does not make the port look taken', async (t) => {
    // Seen as a risk, not measured: a machine where a refused loopback connect
    // (or ::1) just hangs. Every port would look taken and mdv could not start.
    // 127.0.0.1 already passed the listen, so no answer counts as free.
    const connect = net.connect;
    net.connect = () => {
      const socket = new EventEmitter();
      socket.setTimeout = (ms, cb) => setImmediate(cb);
      socket.destroy = () => {};
      return socket;
    };
    syncBuiltinESMExports();
    t.after(() => {
      net.connect = connect;
      syncBuiltinESMExports();
    });
    assert.strictEqual(await portStatus(await freePort(), { platform: 'win32' }), 'free');
  });

  it('other platforms still check the wildcard by listening (the macOS case of 0.6.44)', async (t) => {
    const hosts = [];
    const listen = net.Server.prototype.listen;
    t.mock.method(net.Server.prototype, 'listen', function spy(...args) {
      hosts.push(typeof args[1] === 'string' ? args[1] : 'wildcard');
      return listen.apply(this, args);
    });
    const port = await freePort();
    hosts.length = 0;
    assert.strictEqual(await portStatus(port, { platform: 'darwin' }), 'free');
    assert.deepStrictEqual(hosts, ['127.0.0.1', 'wildcard']);
  });
});
