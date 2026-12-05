'use strict';

// The tray, without a desktop: the Electron adapter (the menu rebuilt only when the menu key
// changes, a click dispatched with the item's arguments and the item itself) and the handlers
// app/host.js binds to every action of the template. The template itself is a pure projection,
// pinned separately as a golden (tests/golden/tray-view.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createStore } = require('../src/main/core/store');
const { createTray } = require('../src/main/app/tray');
const { createHost } = require('../src/main/app/host');
const { DEFAULTS } = require('../src/main/core/config');
const { viewTray } = require('../src/main/core/views/tray');
const { TRAY, LANGS } = require('../src/main/labels');
const { ASSISTANTS } = require('../src/main/assistants');
const { availability } = require('../src/main/core/availability');
const llm = require('../src/main/llm');
const { createFakeClock } = require('./fakes/fake-clock');
const { withHermeticHooksEnv } = require('./fakes/helpers');

// ==========================================================================================
// The adapter (was tests/tray-adapter.test.js)
// ==========================================================================================

const CAPS = {
  tier: 1, backend: 'kwin', windows: true, pointer: true,
  apps: { list: true, close: true }, hotkey: true, screenshot: [],
  overlay: { place: 'compositor', stacking: 'compositor', focus: 'compositor', input: 'toggle' },
};

const ADAPTER_DICTS = {
  tray: TRAY, langs: LANGS,
  providers: [{ id: 'ollama', label: 'Ollama (local)' }],
  assistants: [{ id: 'claude', name: 'Claude Code' }],
  claudeModes: ['default', 'acceptEdits'],
};

function makeAdapter(over = {}) {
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
    Tray: FakeTray, Menu, icon: {}, store, dicts: ADAPTER_DICTS, actions,
    clock: createFakeClock(), ...over,
  });
  return { tray, store, built, popped, calls, fakeTray: made[0] };
}

const itemOf = (menu, label) => menu.items.find((i) => i.label === label);

test('the menu is built once, and again only when the key changes', () => {
  const m = makeAdapter();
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
  const m = makeAdapter();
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
  const m = makeAdapter();
  m.fakeTray.events.click();
  assert.deepEqual(m.calls.at(-1), ['command', { name: 'status' }, undefined]);
  const window = {};
  m.tray.popup(window);
  assert.deepEqual(m.popped.at(-1), { window });
});

test('a forced rebuild says the menu again without a state change', () => {
  const m = makeAdapter();
  m.tray.rebuild();
  assert.equal(m.built.length, 2);
});

test('an action with no handler is refused at build time', () => {
  assert.throws(() => makeAdapter({ actions: { command: () => {} } }), /no handler for action/);
});

// ==========================================================================================
// The handlers (was tests/tray-actions.test.js)
// ==========================================================================================

// the whole action vocabulary, as tray-view.test.js pins it against the template
const ACTIONS = [
  'command', 'demo', 'toggleVisible', 'settings', 'config', 'configChecked', 'soundsDir', 'goScreen',
  'provider', 'fetchModel', 'ollamaSignin', 'claudeFolder', 'forget', 'watchScreen', 'assistant',
  'render', 'autostart', 'hooks', 'cancelReminder', 'quit',
];

const HOST_DICTS = {
  tray: TRAY,
  langs: LANGS,
  providers: Object.entries(llm.PROVIDERS).map(([id, p]) => ({ id, label: p.label })),
  assistants: Object.entries(ASSISTANTS).map(([id, a]) => ({ id, name: a.name })),
  claudeModes: llm.CLAUDE_MODES,
};

const FEATURES = {
  windowTracking: true, appList: true, appClose: true, appLaunch: true,
  mediaKeys: true, autostart: false, ollamaInstall: false, ollamaLaunch: true,
};

function makeHost(dir, over = {}) {
  let cfg = { ...DEFAULTS, assistant: 'claude', ...over };
  const saved = [];
  const calls = { relaunch: 0, quit: 0, exit: 0, demo: 0, loginItems: [], opened: [], made: [], settings: [], feature: [] };
  const store = createStore({
    config: cfg,
    session: { env: { server: 'x11', desktop: 'other', plasma: null, ozone: null, kwinUnits: 'system' } },
    ui: {
      chatModels: ['llama3.2'], chatError: null,
      cloud: { at: 0, account: { signin: 'https://ollama.com/signin' }, free: ['beam:cloud'] },
      updateOffered: null,
    },
  });
  // the repository mirrors into the store, as the composition root wires it
  const configRepo = {
    load: () => cfg,
    save: (patch) => { saved.push(patch); cfg = { ...cfg, ...patch }; store.update('config', cfg); return cfg; },
    commit: (patch) => configRepo.save(patch),
    DEFAULTS,
  };
  const app = {
    isPackaged: false,
    getVersion: () => '0.0.0-test',
    getPath: (name) => path.join(dir, name),
    getPreferredSystemLanguages: () => ['en-US'],
    getSystemLocale: () => 'en-US',
    getLocale: () => 'en-US',
    getLoginItemSettings: () => ({ openAtLogin: false }),
    setLoginItemSettings: (o) => calls.loginItems.push(o),
    relaunch: () => { calls.relaunch += 1; },
    quit: () => { calls.quit += 1; },
    exit: () => { calls.exit += 1; },
  };
  const screens = [
    { id: 7, size: { width: 1920, height: 1080 } },
    { id: 9, size: { width: 1280, height: 720 } },
  ];
  const desktop = {
    // commands and broadcasts go nowhere: the overlay window is not this test's subject
    overlay: () => null, ctl: () => null, shell: () => null,
    targetDisplay: () => screens[0], // the very object displays() lists: settingsFacts reads its size
    displays: () => screens,
    overlayArea: () => ({ gap: 0 }),
    availableNow: () => FEATURES,
  };
  const features = {
    setup: {
      pickProvider: async (id) => { calls.feature.push(['pickProvider', id]); },
      fetchModel: async (name) => { calls.feature.push(['fetchModel', name]); },
    },
    chat: {
      pickModel: () => 'llama3.2',
      signIn: async () => { calls.feature.push(['signIn']); },
      claudeFolder: async () => { calls.feature.push(['claudeFolder']); },
      forget: () => { calls.feature.push(['forget']); },
      runHooks: (op) => { calls.feature.push(['runHooks', op]); return { action: op, ok: true }; },
    },
  };
  let tray = null;
  const host = createHost({
    app,
    shell: { openPath: async (p) => { calls.opened.push(p); return ''; } },
    fs: { mkdirSync: (p) => calls.made.push(p) },
    store, configRepo, clock: createFakeClock(), desktop, llm, root: dir, port: 47823,
    features: () => features,
    demo: () => ({ play: () => { calls.demo += 1; } }),
    settings: () => ({ open: (s) => calls.settings.push(s), update: () => {} }),
    tray: () => tray, power: () => null, updates: () => null,
  });
  host.refreshSessionFacts();
  tray = host.createTray({
    Tray: class { setToolTip() {} on() {} setContextMenu() {} destroy() {} },
    Menu: { buildFromTemplate: (items) => ({ items }) },
    nativeImage: { createFromPath: () => ({}) },
    iconPath: 'tray.png',
  });
  return { host, store, tray, saved, calls, config: () => cfg };
}

// every interactive item of a built menu, depth first (submenus included)
function interactive(menu) {
  const out = [];
  const walk = (items) => {
    for (const item of items) {
      if (item.submenu) walk(item.submenu);
      if (typeof item.click === 'function') out.push(item);
    }
  };
  walk(menu.items);
  return out;
}

const actionsIn = (items) => items.flatMap((i) => [...(i.action ? [i.action] : []), ...(i.submenu ? actionsIn(i.submenu) : [])]);

const displaySubmenu = (m) => m.tray.menu().items.find((i) => i.label === TRAY.en.display).submenu;

test('the table: every tray action is clicked with its real arguments, none throws', async (t) => {
  const dir = withHermeticHooksEnv(t, { prefix: 'capri-tray-' });
  const covered = new Set();
  // two menu states reach every action between them: Ollama with its cloud rows and a reminder,
  // and Claude Code as the provider (its folder row)
  const states = [
    { provider: 'ollama', reminders: [{ id: 'r1', at: Date.now() + 3600e3, text: 'tea', made: Date.now() }] },
    { provider: 'claude' },
  ];
  for (const over of states) {
    const m = makeHost(dir, over);
    for (const a of actionsIn(viewTray(m.store.get(), HOST_DICTS, 0))) covered.add(a);
    const items = interactive(m.tray.menu());
    assert.ok(items.length > 0, 'the menu has interactive items');
    for (const item of items) {
      await item.click({ checked: true }); // a checkbox's new state; the other handlers ignore it
    }
    // the clicks reached real bodies, not spies
    assert.ok(m.calls.demo >= 1);
    assert.ok(m.saved.length > 0);
    assert.ok(m.calls.feature.length > 0);
    m.tray.close();
  }
  assert.deepEqual([...covered].sort(), [...ACTIONS].sort());
});

test('render: the picked mode is saved by value; the restart goes through quit, not exit', async (t) => {
  const m = makeHost(withHermeticHooksEnv(t, { prefix: 'capri-tray-' })); // the running mode is 'auto'
  await displaySubmenu(m).find((i) => i.label === TRAY.en.displayGl).click({});
  assert.deepEqual(m.saved.at(-1), { render: 'gl' }); // was: ReferenceError — render is not defined
  assert.equal(m.config().render, 'gl');
  assert.equal(m.calls.relaunch, 1);
  assert.equal(m.calls.quit, 1); // will-quit runs: the agent, the bridge and the shortcut are stopped
  assert.equal(m.calls.exit, 0); // exit(0) would skip it
  m.tray.close();
});

test('render: the mode already running changes nothing and does not restart', async (t) => {
  const m = makeHost(withHermeticHooksEnv(t, { prefix: 'capri-tray-' }));
  await displaySubmenu(m).find((i) => i.label === TRAY.en.displayAuto).click({});
  assert.deepEqual(m.saved, []);
  assert.equal(m.calls.relaunch, 0);
  assert.equal(m.calls.quit, 0);
  assert.equal(m.calls.exit, 0);
  m.tray.close();
});

test('about: the session is the store\'s environment fact; no display server is null', (t) => {
  const m = makeHost(withHermeticHooksEnv(t, { prefix: 'capri-tray-' }));
  assert.equal(m.host.settingsFacts().about.session, 'x11');
  m.store.update('session', { env: { server: 'none' } });
  assert.equal(m.host.settingsFacts().about.session, null);
});