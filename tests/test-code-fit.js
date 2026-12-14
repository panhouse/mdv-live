import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitCodeFont, CODE_FIT_MIN_PX } from '../src/static/lib/codeFit.js';

// Guards the present view's rule for wide code blocks (a logic tree):
// never cut on the right, never wrapped — shrink to fit, scroll only below
// the floor. Breaking the ratio or the floor turns these red.

test('a block that already fits is left alone', () => {
  assert.deepEqual(fitCodeFont({ base: 14, natural: 600, available: 800 }), { fontPx: null, scroll: false });
});

test('a wide block shrinks so its longest line fits the box', () => {
  const { fontPx, scroll } = fitCodeFont({ base: 16, natural: 1400, available: 1000 });
  assert.equal(scroll, false);
  assert.ok(fontPx < 16 * 1000 / 1400 + 1e-9, `font ${fontPx} would still overflow`);
  assert.ok(fontPx > 16 * 1000 / 1400 * 0.95, `font ${fontPx} shrank more than needed`);
});

test('below the floor it stops shrinking and scrolls sideways instead', () => {
  assert.deepEqual(fitCodeFont({ base: 14, natural: 5000, available: 500 }), { fontPx: CODE_FIT_MIN_PX, scroll: true });
});

test('unmeasured boxes (hidden, 0 width) are left alone', () => {
  assert.deepEqual(fitCodeFont({ base: 14, natural: 900, available: 0 }), { fontPx: null, scroll: false });
});
