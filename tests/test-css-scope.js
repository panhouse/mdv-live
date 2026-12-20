import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { DOC_SCOPE, scopeCss } from '../src/static/lib/scopeCss.js';

const guide = fileURLToPath(new URL('../docs/agent.md', import.meta.url));
const bin = fileURLToPath(new URL('../bin/mdv.js', import.meta.url));

test('screen CSS: statement at-rules end at their own semicolon; imports never load', () => {
  for (const statement of ['@charset "UTF-8";', '@layer reset,theme;', '@import url("a;b.css");', '@IMPORT "a.css";']) {
    const css = scopeCss(statement + ' #sidebar{display:none}');
    assert.ok(css.includes(DOC_SCOPE + ' #sidebar'), css);
    if (/^@import/i.test(statement)) assert.doesNotMatch(css, /@import/i);
    else assert.ok(css.includes(statement));
  }
});

test('screen CSS: group rules, strings, comments and selector lists keep their boundaries', () => {
  assert.equal(scopeCss('/* Report */ :root, /* Base */ body { color: red }'), `${DOC_SCOPE}, ${DOC_SCOPE} { color: red }`);
  const css = scopeCss(`@import "a;{.css"; /* }; */
    @media screen { @supports (display:grid) { @container card { @layer base {
      p:has(strong,em), [title="a,b"] { content:"/*{;}*/"; }
    } } } }
    @font-face{font-family:X;src:local("X")} @keyframes fade{from{opacity:0}to{opacity:1}}
    button{display:none}`);
  assert.doesNotMatch(css, /@import/);
  assert.ok(css.includes(DOC_SCOPE + ' p:has(strong,em), ' + DOC_SCOPE + ' [title="a,b"]'), css);
  assert.ok(css.includes('content:"/*{;}*/"'));
  assert.ok(css.includes('@font-face{font-family:X;src:local("X")}'));
  assert.ok(css.includes('@keyframes fade{from{opacity:0}to{opacity:1}}'));
  assert.ok(css.includes(DOC_SCOPE + ' button'));
});

test('--help leads agents to the bundled guide even outside the package directory', () => {
  const help = execFileSync(process.execPath, [bin, '--help'], { cwd: os.tmpdir(), encoding: 'utf8' });
  const lines = help.split('\n');
  const heading = lines.findIndex((line) => line.includes('For scripts / AI agents'));
  assert.ok(heading >= 0);
  assert.equal(lines[heading + 1].trim(), 'AI agents: read this guide first → ' + guide);
  assert.ok(fs.statSync(guide).isFile());
});

// PowerShell 5.1 (code page 932) reads the arrow's three UTF-8 bytes as
// two broken characters that swallow the space after them, so the arrow
// line's path comes out as "ↁEC:\\Users\\…". The line after it says the
// same path with only ASCII before it. The arrow line itself stays as it
// is: installed skills read what follows "AI agents: read this guide first →".
test('--help: an ASCII-only line follows the arrow line, and survives a CP932 reading (the path itself compared only when it is ASCII)', () => {
  const help = execFileSync(process.execPath, [bin, '--help'], { cwd: os.tmpdir(), encoding: 'utf8' });
  const lines = help.split('\n');
  const arrow = lines.findIndex((line) => line.trim() === 'AI agents: read this guide first → ' + guide);
  assert.ok(arrow >= 0, 'the arrow line is unchanged');
  const ascii = lines[arrow + 1];
  assert.ok(ascii.endsWith(' ' + guide), `the next line ends with the same path: ${ascii}`);
  const prefix = ascii.slice(0, ascii.length - guide.length);
  assert.match(prefix, /^[\x20-\x7e]+$/, 'everything before the path is ASCII');
  const cp932 = new TextDecoder('shift_jis').decode(Buffer.from(ascii, 'utf8'));
  assert.ok(cp932.startsWith(prefix), `the CP932 reading keeps the text before the path: ${cp932}`);
  if (/^[\x20-\x7e]+$/.test(guide)) assert.equal(cp932, ascii);
});

test('the agent guide covers CSS edits, precedence and screen/PDF differences together', () => {
  const lines = fs.readFileSync(guide, 'utf8').split('\n');
  const start = lines.findIndex((line) => line.includes('<style>') && line.includes('styles new'));
  assert.ok(start >= 0, 'direct edits belong in the new CSS, not in Markdown');
  assert.match(lines[start + 1], /effective:false.*フロントマター.*css:/);
  assert.match(lines[start + 2], /画面.*PDF.*rem.*:has\(\).*入れ子/);
});
