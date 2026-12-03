'use strict';

// The launcher over the DesktopShell port: what she can open comes from os.launchables, an app
// starts through os.launch, a game through its launcher's URL, the media keys through os.media.
// Nothing here reaches for a desktop module, Electron or a real home folder.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLaunch, risky } = require('../src/main/launch');
const { createFakeShell } = require('./fakes/fake-shell');

const CATALOG = [
  { name: 'Counter-Strike 2', kind: 'steam', id: '730' },
  { name: 'Konsole', generic: 'Konsole', kind: 'app', id: 'org.kde.konsole.desktop' },
  { name: 'Консоль', generic: 'Konsole', kind: 'app', id: 'org.kde.konsole.desktop' },
  { name: 'Firefox Uninstall', kind: 'app', id: 'uninstall.desktop' },
];

function make(t, { catalog = CATALOG, desktop = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-launch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'x');
  const fake = createFakeShell();
  fake.shell.os.launchables = async () => catalog;
  const opened = [];
  const launch = createLaunch({
    shell: fake.shell,
    userPath: (name) => (name === 'desktop' && desktop ? desktop : path.join(dir, name)),
    openExternal: async (url) => { opened.push(['url', url]); },
    openPath: async (file) => { opened.push(['path', file]); return ''; },
  });
  return { launch, fake, dir, opened };
}

test('catalog: one entry per name, uninstallers left out, the untranslated name matchable', async (t) => {
  const { launch } = make(t);
  assert.deepEqual((await launch.launchables()).map((i) => i.name), ['Counter-Strike 2', 'Konsole', 'Консоль']);
});

test('find: a game by its name, an app by either of its names, a folder by what it is', async (t) => {
  const { launch } = make(t);
  assert.equal((await launch.find('counter strike')).kind, 'steam');
  assert.equal((await launch.find('konsole')).id, 'org.kde.konsole.desktop');
  assert.deepEqual(await launch.find('ouvre mes téléchargements'), { name: 'downloads', kind: 'known', id: 'downloads' });
});

test('launch: an app through the port, a game through steam://, nothing else', async (t) => {
  const { launch, fake, opened } = make(t);
  await launch.launch({ kind: 'app', id: 'org.kde.konsole.desktop' });
  assert.deepEqual(fake.journal.find((c) => c.op === 'os.launch').args, ['org.kde.konsole.desktop']);
  await launch.launch({ kind: 'steam', id: '730' });
  assert.deepEqual(opened.at(-1), ['url', 'steam://rungameid/730']);
  await assert.rejects(launch.launch({ kind: 'app', id: 'not-listed' }), /not found/);
});

test('launch: a known folder opens the host\'s path; the trash is a URL; an error propagates', async (t) => {
  const { launch, dir, opened } = make(t);
  await launch.launch({ kind: 'known', id: 'explorer' });
  assert.deepEqual(opened.at(-1), ['path', path.join(dir, 'home')]);
  await launch.launch({ kind: 'known', id: 'recycle' });
  assert.deepEqual(opened.at(-1), ['url', 'trash:///']);
  await assert.rejects(launch.launch({ kind: 'known', id: 'nowhere' }), /not found/);
});

test('launch: only what is on your desktop is opened as a file', async (t) => {
  const { launch, dir, opened } = make(t, { desktop: null });
  const desktop = path.join(dir, 'desk');
  fs.mkdirSync(desktop);
  fs.writeFileSync(path.join(desktop, 'run.sh'), 'x');
  const mine = make(t, { desktop });
  await mine.launch.launch({ kind: 'file', id: path.join(desktop, 'run.sh') });
  assert.deepEqual(mine.opened.at(-1), ['path', path.join(desktop, 'run.sh')]);
  await assert.rejects(launch.launch({ kind: 'file', id: '/etc/passwd' }), /not found/);
  assert.equal(risky({ kind: 'file', id: '/tmp/run.sh' }), true);
  assert.equal(risky({ kind: 'file', id: '/tmp/report.pdf' }), false);
});

test('media: the keys go through the port, never to a desktop module', async (t) => {
  const { launch, fake } = make(t);
  assert.equal(await launch.media('pause'), true);
  assert.deepEqual(fake.journal.find((c) => c.op === 'os.media').args, ['pause']);
});