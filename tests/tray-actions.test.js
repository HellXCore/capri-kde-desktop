'use strict';

// The tray's handlers, not its template: every action app/host.js hands the menu is run with the
// arguments the menu really gives it, over fake services. A handler that throws (the render action
// once saved a variable that does not exist) or rejects fails here; the template and the binding
// are pinned by tray-view.test.js and tray-adapter.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHost } = require('../src/main/app/host');
const { createStore } = require('../src/main/core/store');
const { DEFAULTS } = require('../src/main/core/config');
const { viewTray } = require('../src/main/core/views/tray');
const { TRAY, LANGS } = require('../src/main/labels');
const { ASSISTANTS } = require('../src/main/assistants');
const llm = require('../src/main/llm');
const { createFakeClock } = require('./fakes/fake-clock');

// the whole action vocabulary, as tray-view.test.js pins it against the template
const ACTIONS = [
  'command', 'demo', 'toggleVisible', 'settings', 'config', 'configChecked', 'soundsDir', 'goScreen',
  'provider', 'fetchModel', 'ollamaSignin', 'claudeFolder', 'forget', 'watchScreen', 'assistant',
  'render', 'autostart', 'hooks', 'cancelReminder', 'quit',
];

const DICTS = {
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

// The assistants' hook status is read from disk on every session refresh: an empty profile of the
// test's own, never the machine's ~/.claude, ~/.codex or ~/.gemini.
function hermetic(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-tray-'));
  const keys = ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'AGY_CONFIG_DIR'];
  const prev = keys.map((k) => process.env[k]);
  for (const k of keys) process.env[k] = dir;
  t.after(() => {
    keys.forEach((k, i) => { if (prev[i] === undefined) delete process.env[k]; else process.env[k] = prev[i]; });
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function make(dir, over = {}) {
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
  const dir = hermetic(t);
  const covered = new Set();
  // two menu states reach every action between them: Ollama with its cloud rows and a reminder,
  // and Claude Code as the provider (its folder row)
  const states = [
    { provider: 'ollama', reminders: [{ id: 'r1', at: Date.now() + 3600e3, text: 'tea', made: Date.now() }] },
    { provider: 'claude' },
  ];
  for (const over of states) {
    const m = make(dir, over);
    for (const a of actionsIn(viewTray(m.store.get(), DICTS, 0))) covered.add(a);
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
  const m = make(hermetic(t)); // the running mode is 'auto'
  await displaySubmenu(m).find((i) => i.label === TRAY.en.displayGl).click({});
  assert.deepEqual(m.saved.at(-1), { render: 'gl' }); // was: ReferenceError — render is not defined
  assert.equal(m.config().render, 'gl');
  assert.equal(m.calls.relaunch, 1);
  assert.equal(m.calls.quit, 1); // will-quit runs: the agent, the bridge and the shortcut are stopped
  assert.equal(m.calls.exit, 0); // exit(0) would skip it
  m.tray.close();
});

test('render: the mode already running changes nothing and does not restart', async (t) => {
  const m = make(hermetic(t));
  await displaySubmenu(m).find((i) => i.label === TRAY.en.displayAuto).click({});
  assert.deepEqual(m.saved, []);
  assert.equal(m.calls.relaunch, 0);
  assert.equal(m.calls.quit, 0);
  assert.equal(m.calls.exit, 0);
  m.tray.close();
});

test('about: the session is the store\'s environment fact; no display server is null', (t) => {
  const m = make(hermetic(t));
  assert.equal(m.host.settingsFacts().about.session, 'x11');
  m.store.update('session', { env: { server: 'none' } });
  assert.equal(m.host.settingsFacts().about.session, null);
});