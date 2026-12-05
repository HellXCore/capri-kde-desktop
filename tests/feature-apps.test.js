'use strict';

// The apps feature over the real port-based apps module and a FakeShell: the open list and closing
// are gated by the shell's health, launching and the file services go through their modules.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createApps } = require('../src/main/features/apps');
const appsModule = require('../src/main/apps');
const { createFakeShell } = require('./fakes/fake-shell');

function make({ launch = {}, files = {} } = {}) {
  const fake = createFakeShell();
  const calls = { external: [], launch: [], files: [] };
  const launchMod = {
    find: async (t) => ({ kind: 'app', id: 'x', name: t }),
    risky: (item) => item.kind === 'file',
    launch: async (item) => { calls.launch.push(item); },
    media: async (a) => { calls.launch.push(['media', a]); return true; },
    music: async () => true,
    youtube: async () => ({ title: 't' }),
    roblox: async () => ({ name: 'g' }),
    site: async () => true,
    ...launch,
  };
  const filesMod = {
    search: async (q) => { calls.files.push(['search', q]); return [{ path: '/a' }]; },
    open: async (f, o) => { calls.files.push(['open', f, o]); },
    screenshot: async () => { calls.files.push(['shot']); return { path: '/s.png' }; },
    ...files,
  };
  const feature = createApps({
    shell: fake.shell, apps: appsModule, launch: launchMod, files: filesMod,
    host: { openExternal: async (u) => { calls.external.push(u); }, targetDisplay: () => ({ id: 7 }) },
  });
  return { feature, fake, calls };
}

test('apps: the open list and closing go through the shell, gated by its health', async () => {
  const m = make();
  await m.fake.shell.start();
  m.fake.shell.os.windows = async () => [{ name: 'org.mozilla.firefox', process: 'org.mozilla.firefox', label: 'Firefox', ids: [1] }];
  assert.deepEqual(await m.feature.list(), [{ name: 'org.mozilla.firefox', label: 'Firefox' }]);
  assert.deepEqual(await m.feature.close({ name: 'org.mozilla.firefox', force: true }), { running: false });
  const call = m.fake.journal.find((c) => c.op === 'control.closeApps');
  assert.deepEqual(call.args, [['org.mozilla.firefox'], { force: true }]);
  await m.fake.shell.stop();
  assert.deepEqual(await m.feature.list(), []);
  assert.deepEqual(await m.feature.close({ name: 'x', force: false }), { unsupported: true });
});

test('apps: media keys reach the launcher; a web search opens the browser', async () => {
  const m = make();
  await m.fake.shell.start();
  assert.equal(await m.feature.media('pause'), true);
  assert.deepEqual(m.calls.launch.at(-1), ['media', 'pause']);
  assert.equal(await m.feature.webSearch('  cats  '), true);
  assert.deepEqual(m.calls.external, ['https://www.google.com/search?q=cats']);
  assert.equal(await m.feature.webSearch('   '), false);
});

test('apps: launching reports ok or the error; a found item carries its risky flag', async () => {
  const m = make({ launch: { launch: async (item) => { if (item.id === 'bad') throw new Error('nope'); } } });
  assert.deepEqual(await m.feature.launch({ kind: 'app', id: 'ok' }), { ok: true });
  assert.deepEqual(await m.feature.launch({ kind: 'app', id: 'bad' }), { ok: false, error: 'nope' });
  assert.equal((await m.feature.findLaunch('spotify')).risky, false);
});

test('apps: files search, open and screenshot go through the files service', async () => {
  const m = make();
  await m.fake.shell.start();
  assert.deepEqual(await m.feature.searchFiles({ query: 'cv' }), [{ path: '/a' }]);
  assert.equal(await m.feature.openFile({ file: '/a', reveal: true }), true);
  assert.deepEqual(m.calls.files.at(-1), ['open', '/a', { reveal: true }]);
  assert.deepEqual(await m.feature.screenshot(), { path: '/s.png' });
  assert.deepEqual(m.calls.files.at(-1), ['shot']);
});

// ---------- the apps module over the port ----------

const APPS = [
  { name: 'org.mozilla.firefox', process: 'org.mozilla.firefox', label: 'Firefox', ids: [100] },
  { name: 'org.kde.konsole', process: 'org.kde.konsole', label: 'Konsole', ids: [101] },
];

function shellWith(list) {
  const f = createFakeShell();
  f.shell.os.windows = async () => list; // FakeShell resolves [] by default
  return f;
}

test('apps module: list is the shell os.windows answer untouched; no shell is []', async () => {
  const f = shellWith(APPS);
  assert.deepEqual(await appsModule.list({ shell: f.shell }), APPS);
  assert.deepEqual(await appsModule.list({}), []);
});

test('apps module: find — an exact label wins over a prefix; unknown is null', async () => {
  const f = shellWith(APPS);
  assert.equal((await appsModule.find('Firefox', { shell: f.shell })).process, 'org.mozilla.firefox');
  assert.equal((await appsModule.find('konsole', { shell: f.shell })).process, 'org.kde.konsole');
  assert.equal(await appsModule.find('nope', { shell: f.shell }), null);
});

test('apps module: close goes through control.closeApps with the force flag', async () => {
  const f = createFakeShell();
  await f.shell.start();
  assert.deepEqual(await appsModule.close('org.mozilla.firefox', { force: true, shell: f.shell }), { running: false });
  const call = f.journal.find((c) => c.op === 'control.closeApps');
  assert.deepEqual(call.args, [['org.mozilla.firefox'], { force: true }]);
  assert.deepEqual(await appsModule.close('x', {}), { running: false });
  await f.shell.stop();
});