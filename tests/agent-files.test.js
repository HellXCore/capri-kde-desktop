'use strict';

// L1: the agent's file search. The index when there is one, a bounded walk of the usual folders
// when there is not (the floor non-KDE machines had lost), the kinds of file asked for, and the
// junk never handed back. Red before D1: os.search had no exts and no floor at all.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createFiles } = require('../src/main/platform/agent/services/files');
const { createServices } = require('../src/main/platform/agent/services');
const { createFakeClock } = require('./fakes/fake-clock');
const { encode } = require('../src/main/platform/agent/protocol');
const { silent } = require('./fakes/helpers');

const root = path.join(__dirname, '..');

function home(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-files-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const work = path.join(dir, 'Documents', 'work');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'report.pdf'), 'x');
  fs.writeFileSync(path.join(work, 'report.aep'), 'x');
  fs.mkdirSync(path.join(dir, 'Documents', 'node_modules'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Documents', 'node_modules', 'report.pdf'), 'x');
  fs.mkdirSync(path.join(dir, '.config'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.config', 'user-dirs.dirs'), 'XDG_DOCUMENTS_DIR="$HOME/Documents"\n');
  return dir;
}

const noIndex = async () => { throw Object.assign(new Error('spawn baloosearch6 ENOENT'), { code: 'ENOENT' }); };

// The walk reads directories; the index does not. A recorder on readdir is how "the floor was not
// needed" is proven: an assertion thrown inside the fake would be swallowed by the walk's own catch.
function watchedFs(walks) {
  return {
    ...fs,
    promises: { ...fs.promises, readdir: async (p, o) => { walks.push(p); return fs.promises.readdir(p, o); } },
  };
}

test('every file kind chat can ask for passes the agent protocol at once', () => {
  const src = fs.readFileSync(path.join(root, 'src/renderer/js/chat.js'), 'utf8');
  const types = new Function(`return ${src.match(/const FILE_TYPES = (\[[\s\S]*?\n\]);/)[1]}`)();
  const exts = [...new Set(types.flatMap(([, e]) => e))];
  assert.doesNotThrow(() => encode({ kind: 'req', type: 'os.search', id: 1, payload: { query: 'a', exts } }));
});

test('files: no index is the walk, not nothing; junk is never handed back', async (t) => {
  const dir = home(t);
  const files = createFiles({ exec: noIndex, home: dir });
  // the order inside one directory is the filesystem's, not the service's: compared as a set
  assert.deepEqual((await files.search('report')).sort(), [
    path.join(dir, 'Documents', 'work', 'report.aep'),
    path.join(dir, 'Documents', 'work', 'report.pdf'),
  ]);
});

test('files: the kinds of file asked for filter the walk', async (t) => {
  const dir = home(t);
  const files = createFiles({ exec: noIndex, home: dir });
  assert.deepEqual(await files.search('report', ['aep']), [path.join(dir, 'Documents', 'work', 'report.aep')]);
  assert.deepEqual(await files.search('', ['.pdf']), [path.join(dir, 'Documents', 'work', 'report.pdf')]);
});

test('files: the index answers first and the walk is not run', async (t) => {
  const dir = home(t);
  const asked = [];
  const walks = [];
  const files = createFiles({
    home: dir,
    fs: watchedFs(walks),
    exec: async (cmd) => { asked.push(cmd); return '/elsewhere/report.pdf\nElapsed: 1ms\n'; },
  });
  assert.deepEqual(await files.search('report'), ['/elsewhere/report.pdf']);
  assert.deepEqual(walks, [], 'the floor ran although the index answered');
  // Baloo asks twice by design: by name, then by content when the name search gave few hits
  // (services/baloo.js). What matters is that only the index was asked, never the folders.
  assert.ok(asked.length >= 1);
  assert.ok(asked.every((cmd) => cmd.startsWith('baloosearch')), asked.join(', '));
});

test('files: nothing asked is nothing found; the folders are the desktop\'s own', async (t) => {
  const dir = home(t);
  const files = createFiles({ exec: noIndex, home: dir });
  assert.deepEqual(await files.search('   '), []);
  assert.ok(files.roots().includes(path.join(dir, 'Documents')));
});

test('services: os.search carries the query and the kinds through to the files service', async (t) => {
  const dir = home(t);
  const services = createServices({
    exec: noIndex, connectBus: async () => { throw new Error('no bus here'); },
    clock: createFakeClock(), log: silent, home: dir, env: { XDG_DATA_HOME: dir },
  });
  assert.deepEqual(
    await services.command('os.search', { query: 'report', exts: ['aep'] }),
    [path.join(dir, 'Documents', 'work', 'report.aep')],
  );
});