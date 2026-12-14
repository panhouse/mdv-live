/**
 * lib/blockPopout.js pure helpers (0.6.18 block pop-out).
 * Guards: one window per (file, block) — a second click must re-focus,
 * not stack copies — and the window size stays on screen.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';

import { popoutUrl, popoutWindowName, popoutWindowSize } from '../src/static/lib/blockPopout.js';

describe('lib/blockPopout', () => {
  it('URL carries path and block number, encoded', () => {
    assert.strictEqual(popoutUrl('a b/日本.md', 3), '/static/popout.html?path=a+b%2F%E6%97%A5%E6%9C%AC.md&block=3');
  });

  it('window name is stable per (file, block) and differs between blocks', () => {
    assert.strictEqual(popoutWindowName('x.md', 1), popoutWindowName('x.md', 1));
    assert.notStrictEqual(popoutWindowName('x.md', 1), popoutWindowName('x.md', 2));
    assert.notStrictEqual(popoutWindowName('x.md', 1), popoutWindowName('y.md', 1));
  });

  it('size fits the block but never exceeds the screen or falls below a usable minimum', () => {
    assert.deepStrictEqual(popoutWindowSize(800, 300, 1440, 900), { width: 864, height: 420 });
    assert.deepStrictEqual(popoutWindowSize(5000, 5000, 1440, 900), { width: 1368, height: 810 });
    assert.deepStrictEqual(popoutWindowSize(10, 10, 1440, 900), { width: 360, height: 240 });
  });
});
