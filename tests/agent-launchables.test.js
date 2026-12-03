'use strict';

// Golden: what the desktop can launch, as the agent reports it. Steam's manifests are games with
// their app id (the host starts them through steam://), the desktop entries are apps; what Steam's
// own skip list names is neither. Red before D1: os.launchables returned desktop entries only.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServices } = require('../src/main/platform/agent/services');
const { createFakeClock } = require('./fakes/fake-clock');

const silent = { debug() {}, info() {}, warn() {}, error() {} };

const manifest = (id, name) => `"appid" "${id}"\n"name" "${name}"\n"installdir" "${name}"\n`;

function fixture(t, { second = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-launch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const steamapps = path.join(dir, 'Steam', 'steamapps');
  fs.mkdirSync(steamapps, { recursive: true });
  fs.writeFileSync(path.join(steamapps, 'appmanifest_730.acf'), manifest('730', 'Counter-Strike 2'));
  // Steam keeps its own tools in the same library; STEAM_SKIP is what leaves them out
  fs.writeFileSync(path.join(steamapps, 'appmanifest_228980.acf'), manifest('228980', 'Steamworks Common Redistributables'));
  if (second) {
    const other = path.join(dir, 'Library2');
    const lib = path.join(other, 'steamapps');
    fs.mkdirSync(lib, { recursive: true });
    fs.writeFileSync(path.join(steamapps, 'libraryfolders.vdf'),
      `"libraryfolders"\n{\n "1" { "path" "${other}" }\n}\n`);
    fs.writeFileSync(path.join(lib, 'appmanifest_730.acf'), manifest('730', 'Counter-Strike 2')); // same game, other library
    fs.writeFileSync(path.join(lib, 'appmanifest_440.acf'), manifest('440', 'Team Fortress 2'));
  }
  const apps = path.join(dir, 'applications');
  fs.mkdirSync(apps, { recursive: true });
  fs.writeFileSync(path.join(apps, 'org.kde.konsole.desktop'),
    '[Desktop Entry]\nType=Application\nName=Konsole\nExec=konsole\n');
  return dir;
}

// only the fixture's tree exists here: the system application dirs must not leak into the list
const scoped = (dir) => ({
  ...fs,
  accessSync: () => true,
  readdirSync: (p, o) => (String(p).startsWith(dir + path.sep) ? fs.readdirSync(p, o) : []),
});

function make(t, opts) {
  const dir = fixture(t, opts);
  const services = createServices({
    exec: async () => '', connectBus: async () => { throw new Error('no bus'); },
    clock: createFakeClock(), log: silent,
    home: dir, env: { XDG_DATA_HOME: dir, PATH: '/usr/bin' }, fs: scoped(dir),
  });
  return { dir, services };
}

const KONSOLE = { id: 'org.kde.konsole.desktop', name: 'Konsole', generic: 'Konsole', kind: 'app' };

test('launchables: the game first, then the desktop entries (golden)', async (t) => {
  const { services } = make(t);
  assert.deepEqual(await services.command('os.launchables', {}), [
    { name: 'Counter-Strike 2', kind: 'steam', id: '730' },
    KONSOLE,
  ]);
});

test('launchables: every library is read, one entry per app id', async (t) => {
  const { services } = make(t, { second: true });
  const list = await services.command('os.launchables', {});
  const games = list.filter((i) => i.kind === 'steam');
  // the order inside the games block is the filesystem's readdir order, not part of the contract
  assert.deepEqual(games.map((g) => g.id).sort(), ['440', '730']);
  assert.deepEqual(games.map((g) => g.name).sort(), ['Counter-Strike 2', 'Team Fortress 2']);
  assert.deepEqual(list.slice(games.length), [KONSOLE]); // the entries come after all the games
});

test('launchables: a game is not a desktop entry — starting it is the host\'s business', async (t) => {
  const { services } = make(t);
  await assert.rejects(services.command('os.launch', { id: '730' }), { code: 'not-found' });
});