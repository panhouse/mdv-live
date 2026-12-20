/**
 * The style watcher's chokidar `ignored` matcher lets through the files it
 * keeps, in the form chokidar hands them over.
 *
 * chokidar 4 gives `ignored` every path with forward slashes, on Windows
 * too (`C:/Users/...`), while the style watcher keeps its folders and files
 * as Node paths (`C:\Users\...`). Compared as strings they never matched, so
 * on Windows the watcher ignored everything and no window heard of a style
 * change. The matcher is checked here with `path.win32`, so this runs on
 * any OS.
 *
 * Red without the fix: every Windows path below is ignored.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import path from 'node:path';

import { styleWatchIgnored } from '../src/styleWatcher.js';

describe('style watcher — ignored matcher and chokidar path forms', () => {
  it('Windows: the kept folder, file and preset CSS are let through in chokidar\'s forward-slash form', () => {
    const w = path.win32;
    const ignored = styleWatchIgnored({
      dirs: ['C:\\Users\\u\\proj'],
      paths: ['C:\\Users\\u\\proj\\a.md', 'C:\\Users\\u\\proj\\.mdv'],
      presets: ['C:\\Users\\u\\.mdv\\styles'],
    }, w);
    for (const p of ['C:/Users/u/proj', 'C:/Users/u/proj/a.md', 'C:/Users/u/proj/.mdv', 'C:/Users/u/.mdv/styles/report.css', 'C:/Users/u/.mdv/styles/styles.json']) {
      assert.strictEqual(ignored(p), false, `${p} must be watched`);
    }
    // the native form is let through too
    assert.strictEqual(ignored('C:\\Users\\u\\proj\\a.md'), false);
    for (const p of ['C:/Users/u/proj/b.md', 'C:/Users/u/proj/node_modules', 'C:/Users/u/.mdv/styles/notes.txt']) {
      assert.strictEqual(ignored(p), true, `${p} must stay ignored`);
    }
  });

  it('POSIX: the same lists behave as before', () => {
    const ignored = styleWatchIgnored({
      dirs: ['/home/u/proj'],
      paths: ['/home/u/proj/a.md'],
      presets: ['/home/u/.mdv/styles'],
    }, path.posix);
    assert.strictEqual(ignored('/home/u/proj'), false);
    assert.strictEqual(ignored('/home/u/proj/a.md'), false);
    assert.strictEqual(ignored('/home/u/.mdv/styles/x.css'), false);
    assert.strictEqual(ignored('/home/u/proj/b.md'), true);
    assert.strictEqual(ignored('/home/u/.mdv/styles/x.txt'), true);
  });
});
