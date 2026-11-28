'use strict';
// Apps.js over the DesktopShell port (FakeShell), parity with the old apps-linux shape.
const test = require('node:test');
const assert = require('node:assert/strict');
const apps = require('../src/main/apps');
const { createFakeShell } = require('./fakes/fake-shell');

const APPS = [
  { name: 'org.mozilla.firefox', process: 'org.mozilla.firefox', label: 'Firefox', ids: [100] },
  { name: 'org.kde.konsole', process: 'org.kde.konsole', label: 'Konsole', ids: [101] },
];

function shellWith(list) {
  const f = createFakeShell();
  // FakeShell.os.windows resolves [] by default; drive it through a real request stub.
  f.shell.os.windows = async () => list;
  return f;
}

test('list: the shell os.windows answer, untouched; no shell -> []', async () => {
  const f = shellWith(APPS);
  assert.deepEqual(await apps.list({ shell: f.shell }), APPS);
  assert.deepEqual(await apps.list({}), []);
});

test('find: exact label wins over a prefix; unknown -> null', async () => {
  const f = shellWith(APPS);
  assert.equal((await apps.find('Firefox', { shell: f.shell })).process, 'org.mozilla.firefox');
  assert.equal((await apps.find('konsole', { shell: f.shell })).process, 'org.kde.konsole');
  assert.equal(await apps.find('nope', { shell: f.shell }), null);
});

test('close: goes through control.closeApps with the force flag; no shell -> not running', async () => {
  const f = createFakeShell();
  await f.shell.start();
  const res = await apps.close('org.mozilla.firefox', { force: true, shell: f.shell });
  assert.deepEqual(res, { running: false });
  const call = f.journal.find((c) => c.op === 'control.closeApps');
  assert.deepEqual(call.args, [['org.mozilla.firefox'], { force: true }]);
  assert.deepEqual(await apps.close('x', {}), { running: false });
  await f.shell.stop();
});
