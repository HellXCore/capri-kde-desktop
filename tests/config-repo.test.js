'use strict';

// S5-T2: the config repository (core/config.js) without Electron — the filesystem is a fake,
// the file location a thunk. The lenient save / strict commit semantics are the ones
// settings-save.test.js pins on the shim; here they are proven on the repository itself,
// plus the composition pattern main.js uses: onChange mirrors into the store's config slice.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createConfigRepo, DEFAULTS } = require('../src/main/core/config');
const { createStore } = require('../src/main/core/store');

function fakeFs(initial = {}) {
  const files = new Map(Object.entries(initial));
  const calls = [];
  const fail = { write: false, rename: false };
  const err = (code) => Object.assign(new Error(code), { code });
  return {
    files, calls, fail,
    readFileSync(p) { calls.push(['read', p]); if (!files.has(p)) throw err('ENOENT'); return files.get(p); },
    writeFileSync(p, d) { calls.push(['write', p]); if (fail.write) throw err('ENOSPC'); files.set(p, d); },
    renameSync(a, b) { calls.push(['rename', a, b]); if (fail.rename) throw err('EPERM'); files.set(b, files.get(a)); files.delete(a); },
    mkdirSync(p) { calls.push(['mkdir', p]); },
    rmSync(p) { calls.push(['rm', p]); files.delete(p); },
  };
}

function make(initial = {}) {
  const fs = fakeFs(initial);
  const seen = [];
  const errors = [];
  const repo = createConfigRepo({
    file: () => '/data/config.json',
    fs,
    log: { error: (m) => errors.push(m) },
    onChange: (cfg) => seen.push(cfg),
  });
  return { repo, fs, seen, errors };
}

test('load: defaults on a missing or corrupt file; cached until fresh', () => {
  const m = make();
  assert.deepEqual(m.repo.load(), DEFAULTS);
  m.fs.files.set('/data/config.json', '{broken');
  assert.deepEqual(m.repo.load(), DEFAULTS); // cached
  assert.deepEqual(m.repo.load(true), DEFAULTS); // reread: still defaults
  m.fs.files.set('/data/config.json', JSON.stringify({ scale: 0.8 }));
  assert.equal(m.repo.load(true).scale, 0.8);
  assert.equal(m.repo.load().volume, DEFAULTS.volume); // merged over defaults
});

test('save: written beside the file and renamed over it; onChange fires', () => {
  const m = make();
  const cfg = m.repo.save({ volume: 0.5 });
  assert.equal(cfg.volume, 0.5);
  assert.deepEqual(m.fs.calls.map(([op]) => op), ['read', 'mkdir', 'write', 'rename']);
  assert.equal(m.fs.calls[2][1], '/data/config.json.tmp');
  assert.deepEqual(m.fs.calls[3].slice(1), ['/data/config.json.tmp', '/data/config.json']);
  assert.equal(JSON.parse(m.fs.files.get('/data/config.json')).volume, 0.5);
  assert.equal(m.fs.files.has('/data/config.json.tmp'), false);
  assert.deepEqual(m.seen, [cfg]);
});

test('save: a failed write is logged, the change is kept in memory (lenient)', () => {
  const m = make();
  m.fs.fail.write = true;
  const cfg = m.repo.save({ volume: 0.9 });
  assert.equal(cfg.volume, 0.9);
  assert.equal(m.repo.load().volume, 0.9);
  assert.equal(m.errors.length, 1);
  assert.match(m.errors[0], /could not save config/);
  assert.equal(m.seen.length, 1);
  assert.equal(m.fs.files.has('/data/config.json'), false);
});

test('commit: a failed rename throws, changes nothing, cleans the temp file (strict)', () => {
  const m = make({ '/data/config.json': JSON.stringify({ volume: 0.5 }) });
  m.repo.load();
  m.fs.fail.rename = true;
  assert.throws(() => m.repo.commit({ volume: 0.9 }), (e) => e.code === 'EPERM');
  assert.equal(m.repo.load().volume, 0.5);
  assert.equal(JSON.parse(m.fs.files.get('/data/config.json')).volume, 0.5);
  assert.equal(m.fs.files.has('/data/config.json.tmp'), false);
  assert.equal(m.seen.length, 0);
});

test('commit: on disk, then in memory; a fresh load sees it', () => {
  const m = make();
  m.repo.commit({ volume: 0.4 });
  assert.equal(m.repo.load(true).volume, 0.4);
  assert.equal(JSON.parse(m.fs.files.get('/data/config.json')).volume, 0.4);
  assert.equal(m.seen.length, 1);
});

test('the file location is read when needed (userData may move)', () => {
  let dir = '/a';
  const fs = fakeFs({ '/b/config.json': JSON.stringify({ volume: 0.2 }) });
  const repo = createConfigRepo({ file: () => `${dir}/config.json`, fs });
  assert.equal(repo.load().volume, DEFAULTS.volume);
  dir = '/b';
  assert.equal(repo.load(true).volume, 0.2);
});

test('the composition pattern: onChange mirrors into the store, subscribers see the change', () => {
  const store = createStore({ config: {} });
  const fs = fakeFs();
  const repo = createConfigRepo({ file: () => '/d/config.json', fs, onChange: (cfg) => store.update('config', cfg) });
  store.update('config', repo.load());
  const seen = [];
  store.subscribe((s) => s.config.volume, (v) => seen.push(v));
  repo.save({ volume: 0.4 });
  repo.commit({ volume: 0.9 });
  assert.deepEqual(seen, [0.4, 0.9]);
  assert.equal(store.get().config.volume, 0.9);
});