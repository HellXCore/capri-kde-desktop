'use strict';

// The tray adapter on fakes: the menu is rebuilt only when the menu key changes (not on every
// config write), a click dispatches the item's action with its arguments and the item itself
// (a checkbox's new checked state), and a template action with no handler is a build-time error.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createStore } = require('../src/main/core/store');
const { createTray } = require('../src/main/app/tray');
const { DEFAULTS } = require('../src/main/core/config');
const { TRAY, LANGS } = require('../src/main/labels');
const { availability } = require('../src/main/core/availability');
const { createFakeClock } = require('./fakes/fake-clock');

const CAPS = {
  tier: 1, backend: 'kwin', windows: true, pointer: true,
  apps: { list: true, close: true }, hotkey: true, screenshot: [],
  overlay: { place: 'compositor', stacking: 'compositor', focus: 'compositor', input: 'toggle' },
};

const DICTS = {
  tray: TRAY, langs: LANGS,
  providers: [{ id: 'ollama', label: 'Ollama (local)' }],
  assistants: [{ id: 'claude', name: 'Claude Code' }],
  claudeModes: ['default', 'acceptEdits'],
};

function make(over = {}) {
  const store = createStore({
    config: { ...DEFAULTS },
    session: {
      lang: 'en', autoLang: 'en', langSetting: 'auto', port: 47823, home: '/home/u',
      assistant: { id: 'claude', name: 'Claude Code' }, hooksInstalled: true,
      displays: [{ id: 7, width: 1920, height: 1080 }], displayId: 7,
      chatModel: null, autostart: false, floorGap: 0, platform: 'linux',
      features: availability(CAPS, 'ready'),
    },
    ui: { chatModels: null, chatError: null, cloud: { at: 0, account: null, free: [] }, updateOffered: null },
  });
  const built = [];
  const popped = [];
  const made = [];
  class FakeTray {
    constructor() { this.events = {}; made.push(this); }
    setToolTip(t) { this.tip = t; }
    on(e, fn) { this.events[e] = fn; }
    setContextMenu(m) { built.push(m); }
    destroy() { this.destroyed = true; }
  }
  const Menu = { buildFromTemplate: (items) => ({ items, popup: (o) => popped.push(o) }) };
  const calls = [];
  const actions = new Proxy({}, {
    get: (_, name) => (args, item) => calls.push([name, args, item]),
  });
  const tray = createTray({
    Tray: FakeTray, Menu, icon: {}, store, dicts: DICTS, actions,
    clock: createFakeClock(), ...over,
  });
  return { tray, store, built, popped, calls, fakeTray: made[0] };
}

const itemOf = (menu, label) => menu.items.find((i) => i.label === label);

test('the menu is built once, and again only when the key changes', () => {
  const m = make();
  assert.equal(m.built.length, 1);
  m.store.update('config', { memories: ['cats'], volume: 0.9 }); // the menu shows neither
  assert.equal(m.built.length, 1);
  m.store.update('config', { scale: 0.8 });
  assert.equal(m.built.length, 2);
  m.store.update('ui', { chatModels: ['llama3.2'] });
  assert.equal(m.built.length, 3);
  m.tray.close();
});

test('a click dispatches the action with its arguments and the item; a checkbox its new state', () => {
  const m = make();
  const menu = m.built.at(-1);
  itemOf(menu, TRAY.en.teleport).click({});
  assert.deepEqual(m.calls.at(-1), ['command', { name: 'teleport' }, {}]);
  const sound = itemOf(menu, TRAY.en.sound).submenu;
  sound.find((i) => i.label === TRAY.en.mute).click({ checked: true });
  assert.deepEqual(m.calls.at(-1), ['configChecked', { key: 'muted' }, { checked: true }]);
  const size = itemOf(menu, TRAY.en.size).submenu.find((i) => i.checked === false);
  size.click({});
  assert.deepEqual(m.calls.at(-1)[0], 'config');
  assert.ok(m.calls.at(-1)[1].patch.scale);
});

test('the tray click is her status; popup goes to the window it was given', () => {
  const m = make();
  m.fakeTray.events.click();
  assert.deepEqual(m.calls.at(-1), ['command', { name: 'status' }, undefined]);
  const window = {};
  m.tray.popup(window);
  assert.deepEqual(m.popped.at(-1), { window });
});

test('a forced rebuild says the menu again without a state change', () => {
  const m = make();
  m.tray.rebuild();
  assert.equal(m.built.length, 2);
});

test('an action with no handler is refused at build time', () => {
  assert.throws(() => make({ actions: { command: () => {} } }), /no handler for action/);
});