import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitCodeFont, splitTreeLine, isTreeText, CODE_FIT_MIN_PX } from '../src/static/lib/codeFit.js';

// Guards the shared screen's rule for wide code blocks (a logic tree):
// never cut on the right, never a sideways scroll — shrink a little, and
// below the floor wrap at the block's own size (0.6.30). Breaking the
// ratio, the floor or the wrap turns these red.

test('a block that already fits is left alone', () => {
  assert.deepEqual(fitCodeFont({ base: 14, natural: 600, available: 800 }), { fontPx: null, wrap: false });
});

test('a wide block shrinks so its longest line fits the box', () => {
  const { fontPx, wrap } = fitCodeFont({ base: 20, natural: 1200, available: 1000 });
  assert.equal(wrap, false);
  assert.ok(fontPx < 20 * 1000 / 1200 + 1e-9, `font ${fontPx} would still overflow`);
  assert.ok(fontPx > 20 * 1000 / 1200 * 0.95, `font ${fontPx} shrank more than needed`);
});

test('below the floor it does not shrink at all and wraps instead', () => {
  assert.deepEqual(fitCodeFont({ base: 14, natural: 5000, available: 500 }), { fontPx: null, wrap: true });
  // just under the floor: wrap, not a font below the floor
  const r = fitCodeFont({ base: 20, natural: 20 * 100 / (CODE_FIT_MIN_PX - 0.5), available: 100 });
  assert.deepEqual(r, { fontPx: null, wrap: true });
});

test('the floor stays readable on a meeting-room monitor', () => {
  // 0.6.33: code 16px and up on the shared screens (an executive reads it)
  assert.ok(CODE_FIT_MIN_PX >= 16, `floor ${CODE_FIT_MIN_PX}px`);
});

test('unmeasured boxes (hidden, 0 width) are left alone', () => {
  assert.deepEqual(fitCodeFont({ base: 14, natural: 900, available: 0 }), { fontPx: null, wrap: false });
});

test('a tree line splits into its branch marks and its text', () => {
  const r = splitTreeLine('│   ├─ 根拠：試しの30枚で27枚を読めた');
  assert.equal(r.lead, '│   ├─ ');
  assert.equal(r.text, '根拠：試しの30枚で27枚を読めた');
  // continued below: the branches that go on stay, the rest is blank of the same width
  assert.deepEqual(r.cont.map((c) => (c.hide ? '_' : c.ch)).join(''), '│   │_ ');
  assert.equal(splitTreeLine('└─ 最後').cont.map((c) => (c.hide ? '_' : c.ch)).join(''), '__ ');
  assert.deepEqual(splitTreeLine('問い：楽になるか'), { lead: '', text: '問い：楽になるか', cont: [] });
});

test('only a block with box drawing is wrapped as a tree', () => {
  assert.equal(isTreeText('問い\n├── 答え'), true);
  assert.equal(isTreeText('const a = 1;\nreturn a;'), false);
});
