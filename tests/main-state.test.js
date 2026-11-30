'use strict';

// S5-T2: main.js keeps no module-level mutable state beyond references to created services.
// The migrated state lives in the store (config/session/ui slices); the config goes through
// the repository, whose onChange mirrors it into the store.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'main.js'), 'utf8');

// References to created services (windows, the shell, the tray, the updater…): allowed.
const SERVICE_REFS = [
  'demoWin', 'desktopShell', 'overlay', 'overlayCtl', 'powerWatch',
  'settings', 'tray', 'updates', 'workAreas', 'features',
];

test('main.js: no module-level mutable let beyond service references', () => {
  const lets = [...src.matchAll(/^let\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]).sort();
  assert.deepEqual(lets, [...SERVICE_REFS].sort());
});

test('main.js: the store carries config/session/ui; the config goes through the repo', () => {
  assert.match(src, /createStore\(\{/);
  assert.match(src, /require\('\.\/core\/config'\)/);
  assert.match(src, /require\('\.\/core\/store'\)/);
  assert.doesNotMatch(src, /require\('\.\/config'\)/);
  assert.match(src, /onChange: \(cfg\) => store\.update\('config', cfg\)/);
  const legacy = src.split('\n')
    .map((line, i) => `${i + 1}: ${line.trim()}`)
    .filter((line) => /\bconfig\.(load|save|commit|file|DEFAULTS)\b/.test(line));
  assert.deepEqual(legacy, [], 'config.* leftovers: must go through configRepo');
});

test('main.js: the migrated state is read from the store', () => {
  assert.match(src, /store\.get\(\)\.ui/);
  assert.match(src, /store\.get\(\)\.session/);
  assert.match(src, /store\.update\('session', \{ frame \}\)/);
  assert.match(src, /store\.update\('session', \{ windows \}\)/);
  // the model list lives in the store still; its writer moved into the chat feature
  const chat = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'features', 'chat', 'models.js'), 'utf8');
  assert.match(chat, /store\.update\('ui', \{ chatModels/);
});