'use strict';

//main.js is the composition root: assembly and life cycle, at most 150 lines, and no
// module-level mutable state at all (the service handles live in main()'s own scope). The
// migrated state lives in the store (config/session/ui slices); the config goes through the
// repository, whose onChange mirrors it into the store. The session/ui reads live in the app
// modules that own that wiring now (app/host.js, app/desktop.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const src = read('src/main/main.js');

test('main.js: the composition root fits in 150 lines', () => {
  const lines = (src.match(/\n/g) || []).length;
  assert.ok(lines <= 150, `main.js is ${lines} lines`);
});

test('main.js: no module-level mutable let', () => {
  const lets = [...src.matchAll(/^let\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
  assert.deepEqual(lets, []);
});

test('main.js: the store carries config/session/ui; the config goes through the repo', () => {
  assert.match(src, /createStore\(\{/);
  assert.match(src, /require\('\.\/core\/config'\)/);
  assert.match(src, /require\('\.\/core\/store'\)/);
  assert.doesNotMatch(src, /require\('\.\/config'\)/);
  assert.doesNotMatch(src, /require\('\.\/capabilities'\)/);
  assert.doesNotMatch(src, /createCapabilities/);
  assert.match(src, /onChange: \(cfg\) => store\.update\('config', cfg\)/);
  const legacy = src.split('\n')
    .map((line, i) => `${i + 1}: ${line.trim()}`)
    .filter((line) => /\bconfig\.(load|save|commit|file|DEFAULTS)\b/.test(line));
  assert.deepEqual(legacy, [], 'config.* leftovers: must go through configRepo');
});

test('the migrated state is read from the store where its wiring lives', () => {
  const host = read('src/main/app/host.js');
  const desktop = read('src/main/app/desktop.js');
  assert.match(host, /store\.get\(\)\.ui/);
  assert.match(desktop, /store\.get\(\)\.session/);
  assert.match(desktop, /store\.update\('session', \{ frame \}\)/);
  assert.match(desktop, /store\.update\('session', \{ windows \}\)/);
  // the model list lives in the store still; its writer moved into the chat feature
  const chat = read('src/main/features/chat/models.js');
  assert.match(chat, /store\.update\('ui', \{ chatModels/);
});