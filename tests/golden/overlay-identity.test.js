'use strict';

// The agent's KWin script only tunes/raises a window it can tell apart (pid + title). main must
// hand that identity to the shell before start(), or the first hello carries pid 0 and she is
// never kept above other windows. Pinned at the source: main.js needs Electron to load.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'main', 'main.js'), 'utf8');

test('main tells the shell who the overlay is, with pid, title and the X id where it applies', () => {
  const at = src.indexOf('function createOverlay()');
  assert.ok(at >= 0);
  const fn = src.slice(at, src.indexOf('\n}', at));
  assert.match(fn, /desktopShell\.overlay\.identity\(\{ pid: process\.pid, title: OVERLAY_TITLE, xid/);
  assert.match(fn, /envFacts\.server === 'x11' \|\| envFacts\.server === 'xwayland'/);
});

test('the identity is set before the shell starts, so the first hello already carries it', () => {
  assert.ok(src.indexOf('createOverlay();') >= 0);
  assert.ok(src.indexOf('createOverlay();') < src.indexOf('desktopShell.start();'));
});