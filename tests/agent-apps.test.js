'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApps } = require('../src/main/platform/agent/services/apps');

const win = (over = {}) => ({ pid: 100, cls: 'firefox', app: 'org.mozilla.firefox', types: ['NORMAL'], state: [], ...over });
const entries = { forWindow: () => ({ name: 'Firefox' }) };

test('list: one app per program, the desktop kept out, the own pid never listed', async () => {
  const apps = createApps({ entries, selfPid: () => 4242 });
  const windows = () => [
    win(), win({ pid: 101 }),
    win({ pid: 5, cls: 'org.kde.plasmashell', app: '' }),
    win({ pid: 4242, cls: 'capri', app: '' }),
    win({ pid: 9, cls: 'x', app: '', types: ['TOOLTIP'] }),
  ];
  const list = await apps.list({ windows });
  assert.deepEqual(list.map((a) => a.name), ['org.mozilla.firefox']);
  assert.deepEqual(list[0].ids, [100, 101]);
  assert.equal(list[0].label, 'Firefox');
});

test('close soft: the window source is asked, then the wait, then whether it still runs', async () => {
  const closed = [];
  const apps = createApps({ entries, wait: async () => {}, alive: () => false, selfPid: () => 4242 });
  const res = await apps.close('org.mozilla.firefox', {
    windows: () => [win()], closeApps: (pids) => closed.push(pids),
  });
  assert.deepEqual(closed, [[100]]);
  assert.deepEqual(res, { running: false });
});

test('close force: a pid another listed app owns, or the desktop keeps, is never killed', async () => {
  const killed = [];
  const apps = createApps({
    entries, wait: async () => {}, alive: () => false, selfPid: () => 4242,
    kill: (pid) => killed.push(pid),
  });
  // pid 100 is shared with another app; pid 101 is exclusive; pid 5 is plasmashell's
  const windows = () => [
    win({ pid: 100 }), win({ pid: 101 }),
    win({ pid: 100, cls: 'other', app: 'org.other' }),
    win({ pid: 5, cls: 'org.kde.plasmashell', app: '' }),
  ];
  const res = await apps.close('org.mozilla.firefox', { force: true, windows, closeApps: () => {} });
  assert.deepEqual(killed, [101]);
  assert.deepEqual(res, { running: false });
});

test('close force: a shared pid left alive keeps the app running', async () => {
  const apps = createApps({
    entries, wait: async () => {}, alive: (pid) => pid === 100, selfPid: () => 4242, kill: () => {},
  });
  const windows = () => [win({ pid: 100 }), win({ pid: 100, cls: 'other', app: 'org.other' })];
  const res = await apps.close('org.mozilla.firefox', { force: true, windows, closeApps: () => {} });
  assert.deepEqual(res, { running: true });
});

test('close: an app not open is not running, nothing asked', async () => {
  const apps = createApps({ entries, selfPid: () => 4242 });
  const res = await apps.close('nope', { windows: () => [], closeApps: () => assert.fail('asked') });
  assert.deepEqual(res, { running: false });
});