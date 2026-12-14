/**
 * lib/blockPopout.js pure helpers (0.6.18 pop-out by anchor).
 * Guards: the window identity (key) stays the same while the block is
 * edited (f/n change) so a second request reuses the window; the URL
 * round-trips the anchor; heading matching never picks one of several;
 * window size stays on screen. (outline/resolveAnchor need a DOM — covered
 * by tests/e2e/22-block-popout.spec.js.)
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';

import { blockAnchor, matchHeading, parsePopoutQuery, popoutKey, popoutUrl, popoutWindowSize } from '../src/static/lib/blockPopout.js';

const H = (path) => ({ text: path[path.length - 1][1], path });

describe('lib/blockPopout', () => {
  it('URL round-trips path and anchor', () => {
    const anchor = { kind: 'section', h: [[1, '資料'], [2, '第3回（12/14）話の筋']] };
    const url = popoutUrl('a b/日本.md', anchor);
    assert.deepStrictEqual(parsePopoutQuery(url.split('?')[1]), { path: 'a b/日本.md', anchor });
  });

  it('a long block keeps the pop-out URL well under the server\'s 16 KB request limit (431 = blank window)', () => {
    // The 271 logic tree: ~200 lines of Japanese box-drawing text (dogfood 2026-12-14).
    const line = '│    ├─ 粗利率は、受注時の見込みから、受注後に動く（KPIツリー①〜⑨）';
    const text = Array.from({ length: 200 }, (_, i) => `${line}${i}`).join('\n');
    const block = { path: [[1, '第3回（12/14）話の筋']], index: 0, firstLine: line.repeat(20), count: 1, text };
    const url = popoutUrl('04_運営/第3回_ロジックツリー.md', blockAnchor(block));
    assert.ok(url.length < 8000, `URL is ${url.length} bytes`);
  });

  it('key ignores a block\'s first line / count (edits keep the same window) but not its place', () => {
    const a = { kind: 'block', h: [[2, 'x']], b: 0, f: '問い', n: 1 };
    assert.strictEqual(popoutKey('p.md', a), popoutKey('p.md', { ...a, f: '問い（直した）', n: 2 }));
    assert.notStrictEqual(popoutKey('p.md', a), popoutKey('p.md', { ...a, b: 1 }));
    assert.notStrictEqual(popoutKey('p.md', a), popoutKey('p.md', { kind: 'section', h: [[2, 'x']] }));
  });

  it('matchHeading: exact first, one partial hit ok, several -> ambiguous with candidates, none -> not-found', () => {
    const hs = [H([[1, '資料']]), H([[1, '資料'], [2, '第2回（12/7）話の筋']]), H([[1, '資料'], [2, '第3回（12/14）話の筋']])];
    assert.strictEqual(matchHeading(hs, '資料').heading, hs[0]);
    assert.strictEqual(matchHeading(hs, '第3回').heading, hs[2]);
    const amb = matchHeading(hs, '話の筋');
    assert.strictEqual(amb.status, 'ambiguous');
    assert.deepStrictEqual(amb.candidates, ['第2回（12/7）話の筋', '第3回（12/14）話の筋']);
    assert.strictEqual(matchHeading(hs, '無い').status, 'not-found');
  });

  it('size fits the part but never exceeds the screen or falls below a usable minimum', () => {
    assert.deepStrictEqual(popoutWindowSize(800, 300, 1440, 900), { width: 864, height: 420 });
    assert.deepStrictEqual(popoutWindowSize(5000, 5000, 1440, 900), { width: 1368, height: 810 });
    assert.deepStrictEqual(popoutWindowSize(10, 10, 1440, 900), { width: 360, height: 240 });
  });
});
