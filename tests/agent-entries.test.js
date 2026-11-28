'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDesktopEntries, parse, splitExec } = require('../src/main/platform/agent/services/desktop-entries');

test('parse: the Desktop Entry group only, escapes, the next group ignored', () => {
  const f = parse('[Desktop Entry]\nType=Application\nName=Konsole\nExec=konsole %i\n[Desktop Action new]\nName=New\n');
  assert.equal(f.Type, 'Application');
  assert.equal(f.Name, 'Konsole');
  assert.equal(f.Exec, 'konsole %i');
  assert.equal(f['Name[ru]'], undefined);
});

test('splitExec: field codes dropped, quotes kept, %% a literal', () => {
  assert.deepEqual(splitExec('konsole %i --new-tab'), ['konsole', '--new-tab']);
  assert.deepEqual(splitExec('"my app" --flag %U'), ['my app', '--flag']);
  assert.deepEqual(splitExec('echo 100%%'), ['echo', '100%']);
});

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-entries-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const apps = path.join(dir, 'applications');
  fs.mkdirSync(apps, { recursive: true });
  fs.writeFileSync(path.join(apps, 'org.kde.konsole.desktop'),
    '[Desktop Entry]\nType=Application\nName=Konsole\nName[ru]=Консоль\nExec=konsole\nStartupWMClass=konsole\n');
  fs.writeFileSync(path.join(apps, 'hidden.desktop'),
    '[Desktop Entry]\nType=Application\nName=Hidden\nExec=hidden\nNoDisplay=true\n');
  return dir;
}

test('list/forWindow: localized name, the hidden one left out, the window matched by class', (t) => {
  const dir = fixture(t);
  const entries = createDesktopEntries({
    env: { XDG_DATA_HOME: dir, XDG_DATA_DIRS: dir, LANG: 'ru_RU.UTF-8', PATH: '/usr/bin' },
    home: dir,
    // only the fixture's tree exists here: the system application dirs and the flatpak/snap
    // extras applicationDirs always adds must not leak real installed apps into the list
    fs: {
      ...fs,
      accessSync: () => true,
      readdirSync: (p, o) => (String(p).startsWith(dir + path.sep) ? fs.readdirSync(p, o) : []),
    },
    now: () => 0,
  });
  const list = entries.list();
  assert.deepEqual(list.map((e) => e.id), ['org.kde.konsole.desktop']);
  assert.equal(list[0].name, 'Консоль');
  assert.equal(list[0].generic, 'Konsole');
  assert.equal(entries.forWindow({ cls: 'konsole' }).id, 'org.kde.konsole.desktop');
  assert.equal(entries.forWindow({ app: 'org.kde.konsole' }).id, 'org.kde.konsole.desktop');
});

test('launch: the desktop launcher first, the Exec line when none is there; unknown id is typed', async (t) => {
  const dir = fixture(t);
  const started = [];
  const entries = createDesktopEntries({
    env: { XDG_DATA_HOME: dir, PATH: '/usr/bin' }, home: dir,
    fs: { ...fs, accessSync: () => true },
    start: async (cmd, args) => { started.push([cmd, args]); if (cmd !== 'konsole') throw Object.assign(new Error('spawn'), { code: 'ENOENT' }); },
    now: () => 0,
  });
  await entries.launch('org.kde.konsole.desktop');
  assert.deepEqual(started.at(-1), ['konsole', []]);
  await assert.rejects(entries.launch('nope.desktop'), { code: 'not-found' });
});