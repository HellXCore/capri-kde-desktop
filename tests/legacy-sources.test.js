'use strict';

// The seam LegacyShell answers os.* with. The app source takes the adapter's watch — the port-backed
// apps module does not, which is why the composition root must inject this one (it silently answered
// [] and { running: false } for every call before).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLegacySources } = require('../src/main/app/legacy-sources');
const portApps = require('../src/main/apps');

const win = (over = {}) => ({ pid: 100, cls: 'firefox', app: 'org.mozilla.firefox', types: ['NORMAL'], state: [], ...over });

// app.getPath's own names: the key is lower case, the folder it names is not ('documents' ->
// ~/Documents). A stub joining the key would point the walk at folders that are not there.
const FOLDERS = {
  home: '', desktop: 'Desktop', documents: 'Documents', downloads: 'Downloads',
  pictures: 'Pictures', music: 'Music', videos: 'Videos',
};

function make(t, { index = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-legacy-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'Documents'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Documents', 'report.pdf'), 'x');
  fs.writeFileSync(path.join(dir, 'report.pdf'), 'x'); // the home root is none of the six folders
  const steamapps = path.join(dir, 'Steam', 'steamapps');
  fs.mkdirSync(steamapps, { recursive: true });
  fs.writeFileSync(path.join(steamapps, 'appmanifest_730.acf'), '"appid" "730"\n"name" "Counter-Strike 2"\n');
  const sources = createLegacySources({
    userPath: (name) => path.join(dir, FOLDERS[name] ?? name),
    env: { XDG_DATA_HOME: dir },
    entries: { list: () => [{ id: 'x.desktop', name: 'X', generic: 'X' }], launch: async () => {} },
    media: { media: async () => true },
    baloo: { search: async () => index },
  });
  return { sources, dir };
}

test('apps: the source takes the adapter watch; the port module answers nothing for it', async (t) => {
  const { sources } = make(t);
  const closed = [];
  const watch = { windows: () => [win()], closeApps: (pids) => closed.push(pids) };
  const list = await sources.apps.list({ watch });
  assert.deepEqual(list.map((a) => a.name), ['org.mozilla.firefox']);
  // the regression this pins: apps.js was injected here and reads { shell }, not { watch }
  assert.deepEqual(await portApps.list({ watch }), []);
  await sources.apps.close('org.mozilla.firefox', { watch, wait: async () => {} });
  assert.deepEqual(closed, [[100]]);
});

test('launchables: the games and the desktop entries, in that order', async (t) => {
  const { sources } = make(t);
  assert.deepEqual(await sources.launch.launchables(), [
    { name: 'Counter-Strike 2', kind: 'steam', id: '730' },
    { id: 'x.desktop', name: 'X', generic: 'X', kind: 'app' },
  ]);
});

test('search: no index is the walk, and the kinds of file are kept', async (t) => {
   const { sources, dir } = make(t);
   assert.deepEqual(await sources.files.search({ query: 'report', exts: ['pdf'] }), [
     { path: path.join(dir, 'Documents', 'report.pdf') },
   ]);
   assert.deepEqual(await sources.files.search({ query: 'report', exts: ['aep'] }), []);
 });