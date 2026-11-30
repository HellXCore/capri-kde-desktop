'use strict';

// The updates feature over a fake controller: delegation, the explicit confirmation, the release
// page guard, and what a status change tells the window, the menu and her — once per version.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createUpdates } = require('../src/main/features/updates');
const { createStore } = require('../src/main/core/store');
const { isReleasePage, releasePage } = require('../src/main/updates');

function make() {
  const store = createStore({ config: {}, session: {}, ui: { updateOffered: null, updateSaid: null } });
  const calls = { check: 0, download: 0, install: [], external: [], commands: [], settings: [], refreshed: 0 };
  const controller = {
    check: async () => { calls.check += 1; return { kind: 'current' }; },
    download: async () => { calls.download += 1; },
    install: async (confirm) => { calls.install.push(await confirm()); },
    page: () => releasePage(null, '0.2.0'),
    view: () => ({ kind: 'idle' }),
  };
  const host = {
    openExternal: (u) => calls.external.push(u),
    sendCommand: (n, p) => calls.commands.push([n, p]),
    refreshSessionFacts: () => { calls.refreshed += 1; },
    sendToSettings: (ch, p) => calls.settings.push([ch, p]),
  };
  const feature = createUpdates({ store, controller, isReleasePage, host });
  return { feature, store, calls, controller };
}

test('updates: check and download delegate; install only on an explicit confirmation', async () => {
  const m = make();
  await m.feature.check();
  await m.feature.download();
  await m.feature.install(true);
  await m.feature.install(false);
  await m.feature.install('yes');
  assert.equal(m.calls.check, 1);
  assert.equal(m.calls.download, 1);
  assert.deepEqual(m.calls.install, [true, false, false]);
});

test('updates: only this repository\'s release pages open', () => {
  const m = make();
  m.feature.page();
  assert.deepEqual(m.calls.external, [releasePage(null, '0.2.0')]);
  m.controller.page = () => 'https://evil.example/';
  m.feature.page();
  assert.equal(m.calls.external.length, 1);
});

test('updates: a new offer reaches the window, the menu and her once; a repeat does not', () => {
  const m = make();
  const view = { kind: 'available', version: '0.2.0' };
  m.feature.changed(view);
  m.feature.changed(view);
  assert.equal(m.store.get().ui.updateOffered, '0.2.0');
  assert.equal(m.calls.commands.filter(([n]) => n === 'update').length, 1);
  assert.equal(m.calls.settings.length, 2);
  assert.equal(m.calls.refreshed, 1);
  m.feature.changed({ kind: 'idle' });
  assert.equal(m.store.get().ui.updateOffered, null);
});