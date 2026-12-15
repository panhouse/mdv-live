/**
 * src/utils/ignorePatterns.js — proves the tree-side (isIgnoredName) and
 * chokidar-side (ignoredBelow) matchers agree on representative names.
 * Regression test for the tree.js/watcher.js drift (dist/ etc. rendered in
 * the tree but were not watched).
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import path from 'node:path';
import { isIgnoredName, ignoredBelow, IGNORED_NAMES } from '../src/utils/ignorePatterns.js';

const ROOT = path.join(path.sep, 'work', 'build', '.claude', 'proj');
const ignoredInRoot = ignoredBelow(ROOT);
function chokidarIgnores(name) {
  return ignoredInRoot(path.join(ROOT, 'sub', name));
}

describe('ignorePatterns', () => {
  it('tree-side and chokidar-side agree: ignored names', () => {
    for (const name of ['node_modules', 'dist', '.venv', '.DS_Store']) {
      assert.strictEqual(isIgnoredName(name), true, `isIgnoredName(${name}) should be true`);
      assert.strictEqual(chokidarIgnores(name), true, `ignoredBelow should match ${name}`);
    }
  });

  it('tree-side and chokidar-side agree: a normal file is visible', () => {
    assert.strictEqual(isIgnoredName('normal.md'), false);
    assert.strictEqual(chokidarIgnores('normal.md'), false);
  });

  it('hides all canonical names', () => {
    for (const name of IGNORED_NAMES) {
      assert.strictEqual(isIgnoredName(name), true, `isIgnoredName(${name}) should be true`);
    }
  });

  it('hides dotfiles generically (mirrors the watcher dotfile rule)', () => {
    assert.strictEqual(isIgnoredName('.env'), true);
    assert.strictEqual(isIgnoredName('.hidden'), true);
  });

  it('the watcher judges only the path below the root (0.7.4)', () => {
    assert.strictEqual(ignoredInRoot(ROOT), false);
    assert.strictEqual(ignoredInRoot(path.join(ROOT, 'building.md')), false);
    assert.strictEqual(ignoredInRoot(path.join(ROOT, 'dist', 'a.md')), true);
    assert.strictEqual(ignoredInRoot(path.join(ROOT, 'docs', '.git', 'x')), true);
  });

  it('hides *.pyc files', () => {
    assert.strictEqual(isIgnoredName('module.pyc'), true);
  });
});
