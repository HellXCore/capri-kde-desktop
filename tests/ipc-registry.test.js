'use strict';

// S5-T1: the IPC registry. Every channel group is driven through its real declaration module with
// spy deps: a wrong window role and an invalid payload are refused and logged (the handler never
// runs), a valid one reaches the handler normalised. config:set's closed schema is the behavioural
// change of this task: an arbitrary patch (unknown keys, apiKeys, wrong types) is refused — the old
// handler took anything. The key set is pinned against config.DEFAULTS minus apiKeys.

const test = require('node:test');
const assert = require('node:assert/strict');

const { DEFAULTS } = require('../src/main/core/config');

const { createIpcRegistry } = require('../src/main/app/ipc/registry');
const { registerOverlayChannels, configPatchSchema } = require('../src/main/app/ipc/channels/overlay');
const { registerChatChannels } = require('../src/main/app/ipc/channels/chat');
const { registerLookChannels } = require('../src/main/app/ipc/channels/look');
const { registerAppsChannels } = require('../src/main/app/ipc/channels/apps');
const { registerFilesChannels } = require('../src/main/app/ipc/channels/files');
const { registerSetupChannels } = require('../src/main/app/ipc/channels/setup');
const { registerGuideChannels } = require('../src/main/app/ipc/channels/guide');
const { registerSettingsChannels } = require('../src/main/app/ipc/channels/settings');
const { registerUpdatesChannels } = require('../src/main/app/ipc/channels/updates');

const ENUMS = {
  langs: ['fr', 'en', 'es', 'pt', 'ru'],
  providers: ['ollama', 'openai', 'custom', 'claude'],
  assistants: ['claude', 'codex', 'agy'],
  claudeModes: ['default', 'acceptEdits'],
};

function spyDeps() {
  const calls = [];
  const deps = new Proxy({ ...ENUMS }, {
    get(t, k) {
      if (k in t) return t[k];
      return (...args) => { calls.push([k, args]); return { ok: true }; };
    },
  });
  return { deps, calls };
}

function harness({ dev = false } = {}) {
  const wired = { invoke: new Map(), send: new Map() };
  const ipcMain = {
    handle: (n, f) => wired.invoke.set(n, f),
    on: (n, f) => wired.send.set(n, f),
  };
  const lines = [];
  const log = { debug() {}, info() {}, warn: (m) => lines.push(['warn', m]), error: (m) => lines.push(['error', m]) };
  const roles = new Map([[1, 'overlay'], [2, 'settings']]);
  const registry = createIpcRegistry({ ipcMain, roleOf: (s) => roles.get(s.id) || null, log, dev });
  const { deps, calls } = spyDeps();
  for (const register of [
    registerOverlayChannels, registerChatChannels, registerLookChannels, registerAppsChannels,
    registerFilesChannels, registerSetupChannels, registerGuideChannels, registerSettingsChannels,
    registerUpdatesChannels,
  ]) register(registry.defineChannel, deps);
  return {
    registry, wired, lines, calls, deps,
    invoke: (n, payload, id = 1) => wired.invoke.get(n)({ sender: { id } }, payload),
    send: (n, payload, id = 1) => wired.send.get(n)({ sender: { id } }, payload),
    refused: (n) => lines.some(([level, m]) => level === 'warn' && m.startsWith(`${n} refused:`)),
  };
}

// ---------- the registry itself ----------

test('registry: a channel is wired by its kind; an undefined one does not exist', () => {
  const h = harness();
  assert.ok(h.wired.invoke.has('config:get'));
  assert.ok(h.wired.send.has('menu:open'));
  assert.equal(h.wired.invoke.has('nope:channel'), false);
  assert.equal(h.wired.send.has('nope:channel'), false);
  assert.equal(h.registry.has('nope:channel'), false);
});

test('registry: a bad declaration throws; a duplicate name throws', () => {
  const h = harness();
  const d = h.registry.defineChannel;
  assert.throws(() => d({ name: '', kind: 'invoke', from: ['overlay'], handler: () => {} }), TypeError);
  assert.throws(() => d({ name: 'x', kind: 'push', from: ['overlay'], handler: () => {} }), TypeError);
  assert.throws(() => d({ name: 'x', kind: 'invoke', from: [], handler: () => {} }), TypeError);
  assert.throws(() => d({ name: 'x', kind: 'invoke', from: ['anyone'], handler: () => {} }), TypeError);
  assert.throws(() => d({ name: 'x', kind: 'invoke', from: ['overlay'], handler: null }), TypeError);
  assert.throws(() => d({ name: 'config:get', kind: 'invoke', from: ['overlay'], handler: () => {} }), /already defined/);
});

test('registry: a devOnly channel is wired only in --dev', () => {
  const make = (dev) => {
    const wired = new Map();
    const registry = createIpcRegistry({
      ipcMain: { handle: (n, f) => wired.set(n, f), on: () => {} },
      roleOf: () => 'overlay', log: { warn() {}, error() {} }, dev,
    });
    registry.defineChannel({ name: 'debug:x', kind: 'invoke', from: ['overlay'], handler: () => 1, devOnly: true });
    return wired;
  };
  assert.equal(make(false).has('debug:x'), false);
  assert.equal(make(true).has('debug:x'), true);
});

test('registry: an unknown sender is refused and logged, the handler never runs', async () => {
  const h = harness();
  assert.equal(await h.invoke('config:get', undefined, 99), null);
  assert.ok(h.refused('config:get'));
  assert.equal(h.calls.some(([k]) => k === 'configGet'), false);
});

test('registry: a send handler that throws is logged, main goes on', () => {
  const wired = new Map();
  const lines = [];
  const registry = createIpcRegistry({
    ipcMain: { handle: () => {}, on: (n, f) => wired.set(n, f) },
    roleOf: () => 'overlay', log: { warn() {}, error: (m) => lines.push(m) },
  });
  registry.defineChannel({ name: 'x', kind: 'send', from: ['overlay'], handler: () => { throw new Error('boom'); } });
  assert.doesNotThrow(() => wired.get('x')({ sender: { id: 1 } }));
  assert.ok(lines.some((m) => /boom/.test(m)));
});

// ---------- per group: wrong role and invalid payload are refused and logged ----------

// [group, channel, kind, own role id, valid payload, invalid payload]
const GROUPS = [
  ['overlay', 'overlay:shape', 'send', 1, { rects: [{ x: 0, y: 0, width: 10, height: 10 }], dpr: 1 }, { rects: [], dpr: -1 }],
  ['chat', 'chat:send', 'invoke', 1, { id: 7, messages: [{ role: 'user', content: 'hi' }] }, { id: 7, messages: [{ role: 'tool', content: 'hi' }] }],
  ['look', 'look:say', 'invoke', 1, { id: 's', persona: 'p', prompt: 'q' }, { id: 's', persona: 'p' }],
  ['apps', 'apps:close', 'invoke', 1, { name: 'firefox', force: false }, { name: 'firefox', force: 'yes' }],
  ['files', 'files:open', 'invoke', 1, { file: '/tmp/a', reveal: false }, { file: '/tmp/a' }],
  ['setup', 'setup:use', 'invoke', 1, { provider: 'openai' }, { provider: 42 }],
  ['guide', 'guide:tray', 'invoke', 1, undefined, undefined],
  ['settings', 'settings:set', 'invoke', 2, { volume: 0.5 }, 'not an object'],
  ['updates', 'updates:install', 'invoke', 2, true, 'yes'],
];

test('every group: a foreign window role is refused and logged, the handler never runs', async () => {
  for (const [group, channel, kind, own, valid] of GROUPS) {
    const h = harness();
    const foreign = own === 1 ? 2 : 1;
    const before = h.calls.length;
    const result = kind === 'invoke' ? await h.invoke(channel, valid, foreign) : h.send(channel, valid, foreign);
    if (kind === 'invoke') assert.equal(result, null, `${group} (${channel}): a refused invoke must resolve null`);
    assert.ok(h.refused(channel), `${group} (${channel}): the refusal was not logged`);
    assert.equal(h.calls.length, before, `${group} (${channel}): the handler ran for a foreign role`);
  }
});

test('every group: an invalid payload is refused and logged, the handler never runs', async () => {
  for (const [group, channel, kind, own, , invalid] of GROUPS) {
    if (invalid === undefined) continue; // guide:tray takes no payload: nothing to malform
    const h = harness();
    const before = h.calls.length;
    const result = kind === 'invoke' ? await h.invoke(channel, invalid, own) : h.send(channel, invalid, own);
    if (kind === 'invoke') assert.equal(result, null, `${group} (${channel}): a refused invoke must resolve null`);
    assert.ok(h.refused(channel), `${group} (${channel}): the refusal was not logged`);
    assert.equal(h.calls.length, before, `${group} (${channel}): the handler ran on an invalid payload`);
  }
});

test('every group: a valid call from its own window reaches the handler exactly once', async () => {
  for (const [group, channel, kind, own, valid] of GROUPS) {
    const h = harness();
    const before = h.calls.length;
    if (kind === 'invoke') await h.invoke(channel, valid, own);
    else h.send(channel, valid, own);
    assert.equal(h.calls.length, before + 1, `${group} (${channel}): the handler did not run exactly once`);
    assert.equal(h.refused(channel), false, `${group} (${channel}): a valid call was refused`);
  }
});

test('settings: every settings/updates channel refuses the overlay window', async () => {
  const h = harness();
  for (const channel of ['settings:view', 'settings:set', 'settings:key', 'settings:reset', 'updates:check', 'updates:download', 'updates:install']) {
    const before = h.calls.length;
    assert.equal(await h.invoke(channel, channel === 'settings:set' ? {} : channel === 'settings:key' ? { provider: 'openai', key: 'sk-12345678' } : channel === 'updates:install' ? true : undefined, 1), null, channel);
    assert.ok(h.refused(channel), channel);
    assert.equal(h.calls.length, before, channel);
  }
});

// ---------- config:set: the closed schema (the behavioural change of S5-T1) ----------

test('config:set: an arbitrary patch is refused — unknown keys, apiKeys, wrong types, empty', async () => {
  const h = harness();
  const bad = [
    { apiKeys: { openai: 'sk-x' } },          // keys have their own path (settings:key / setup:use)
    { nope: true },                            // not a config key
    { volume: 2 },                             // out of range
    { muted: 'yes' },                          // not a boolean
    { motion: 'wild' },                        // not a choice
    { memories: 'cats' },                      // not a list
    { bond: { xp: 'lots' } },                  // wrong shape
    {},                                        // an empty patch changes nothing
  ];
  for (const patch of bad) {
    const before = h.calls.length;
    assert.equal(await h.invoke('config:set', patch), null, JSON.stringify(patch));
    assert.ok(h.refused('config:set'), JSON.stringify(patch));
    assert.equal(h.calls.length, before, 'updateConfig never ran');
  }
});

test('config:set: what the overlay really writes passes, normalised', async () => {
  const h = harness();
  const patches = [
    { userName: ' Max ', visible: true },
    { persona: '' },
    { myLines: ['hey'], memories: ['cats'] },
    { motion: 'full', motionAsked: true },
    { linked: true, welcomed: true },
    { claude: false },
    { watchScreen: true, lookAsked: true },
    { reminders: [{ id: 'r1', at: 1700000000000, text: 'tea', made: 1699999990000 }] },
    { bond: { xp: 120, first: '2026-11-01', last: '2026-11-29', days: 5, streak: 2, caps: { date: '2026-11-29', chat: 4, day: 6 } } },
    { bond: null },
    { displayId: null },
  ];
  for (const patch of patches) {
    const before = h.calls.length;
    await h.invoke('config:set', patch);
    assert.equal(h.calls.length, before + 1, JSON.stringify(patch));
    assert.equal(h.refused('config:set'), false, JSON.stringify(patch));
  }
  // normalisation: the trimmed name is what the handler gets
  const last = h.calls.find(([k, args]) => k === 'configSet' && args[0].userName !== undefined);
  assert.equal(last[1][0].userName, 'Max');
});

test('config:set: the schema key set is DEFAULTS minus apiKeys', () => {
  const schema = configPatchSchema(ENUMS);
  // one valid sample per key; every DEFAULTS key except apiKeys must be accepted
  const sample = {
    scale: 0.6, muted: false, volume: 0.7, lang: 'auto', displayId: null, wander: true, possess: true,
    visible: true, welcomed: true, assistant: 'auto', linked: true, chatModel: null, provider: 'ollama',
    customUrl: '', claudeCwd: null, userName: '', persona: '', myLines: [], memories: [],
    claudeMode: 'default', claude: true, rest: 'corner', motion: 'auto', motionAsked: false,
    render: 'auto', follow: true, jealous: true, reminders: [], bond: null, initiative: 'normal',
    pcReact: true, watchScreen: false, lookAsked: false,
  };
  assert.deepEqual(Object.keys(sample).sort(), Object.keys(DEFAULTS).filter((k) => k !== 'apiKeys').sort());
  for (const key of Object.keys(sample)) {
    assert.doesNotThrow(() => schema({ [key]: sample[key] }), key);
  }
  assert.throws(() => schema({ apiKeys: {} }), /unknown key/);
  // an own __proto__ key, as JSON.parse (and the wire) makes it: in a literal it sets the prototype
  assert.throws(() => schema(JSON.parse('{"__proto__":{"polluted":true}}')), /unknown key/);
  assert.equal({}.polluted, undefined);
});

test('settings:set: the shape is checked here, the keys stay with checkPatch (field errors kept)', async () => {
  const h = harness();
  // an unknown key is a plain object: it reaches applySettings, which answers with field errors
  await h.invoke('settings:set', { nope: 1 }, 2);
  const call = h.calls.find(([k]) => k === 'settingsSet');
  assert.deepEqual(call[1][0], { nope: 1 });
  // a non-object never reaches it
  const before = h.calls.length;
  assert.equal(await h.invoke('settings:set', 42, 2), null);
  assert.equal(h.calls.length, before);
});