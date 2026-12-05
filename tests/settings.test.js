'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { settingsView, SECTIONS } = require('../src/main/settings-view');
const { createSettingsWindow } = require('../src/main/settings-window');
const { DEFAULTS } = require('../src/main/core/config');
const { TRAY, SETTINGS, LANGS } = require('../src/main/labels');

const facts = (extra = {}) => ({
  cfg: { ...DEFAULTS },
  lang: 'en',
  langSetting: 'auto',
  autoLang: 'en',
  assistant: { id: 'claude', name: 'Claude Code' },
  hooksInstalled: true,
  provider: 'Ollama (local)',
  model: 'llama3.2',
  features: { autostart: true, windowTracking: false },
  autostart: false,
  screen: { index: 0, count: 2, width: 1512, height: 982 },
  about: { version: '0.1.0', platform: 'linux', arch: 'x64', electron: '44.9.3', session: 'wayland' },
   ...extra,
});

const goldenFacts = () => ({
  cfg: { ...DEFAULTS, apiKeys: { openai: 'sk-never-leaves-main' } },
  lang: 'en', langSetting: 'auto', autoLang: 'en',
  assistant: { id: 'claude', name: 'Claude Code' },
  hooksInstalled: true,
  assistants: [{ id: 'claude', name: 'Claude Code' }, { id: 'codex', name: 'Codex' }, { id: 'agy', name: 'Antigravity' }],
  provider: 'Ollama (local)',
  providers: [{ id: 'ollama', label: 'Ollama (local)', keyed: false }],
  model: 'llama3.2', models: ['llama3.2'],
  keys: {}, envKeys: {},
  features: { windowTracking: false, appList: false, appClose: false, appLaunch: true, mediaKeys: true, autostart: false, ollamaInstall: false, ollamaLaunch: true },
  autostart: false,
  screen: { index: 0, count: 1, width: 1920, height: 1080 },
  screens: [{ id: 7, width: 1920, height: 1080 }],
  renderNow: 'auto',
  about: { version: '0.4.3', platform: 'linux', arch: 'x64', electron: '44.9.3', session: 'wayland' },
});

const gt = TRAY.en;
const gs = SETTINGS.en;
const autoLabel = gt.auto(gt.langNames.en);

const row = (view, section, id) => view.sections.find((s) => s.id === section).rows.find((r) => r.id === id);
const select = (key, value, options, extra = {}) => ({ type: 'select', key, value, options, ...extra });
const toggle = (key, value, extra = {}) => ({ type: 'toggle', key, value, ...extra });
const off = (reason) => ({ disabled: true, reason });

const GOLDEN_VIEW = {
  lang: 'en',
  title: gs.title, nav: gs.nav, close: gs.close, openMenu: gs.openMenu,
  text: Object.fromEntries([
    'saved', 'saveFailed', 'invalid', 'moving', 'asks', 'keyPlaceholder', 'keySave', 'keySaved', 'keyEmpty', 'keyFormat',
    'keyRejected', 'keyEnv', 'urlSave', 'urlInvalid', 'reset', 'resetTitle', 'resetWhat', 'resetKeeps', 'resetConfirm',
    'cancel', 'resetDone', 'menuNote',
    ...Object.keys(gs).filter((k) => k.startsWith('upd')),
  ].map((k) => [k, gs[k]])),
  sections: [
    { id: 'general', title: gs.general, fromMenu: true, rows: [
      { id: 'lang', label: gt.lang, value: autoLabel, control: select('lang', 'auto', [
        { value: 'auto', label: autoLabel }, { value: 'fr', label: TRAY.fr.name }, { value: 'en', label: TRAY.en.name },
        { value: 'es', label: TRAY.es.name }, { value: 'pt', label: TRAY.pt.name }, { value: 'ru', label: TRAY.ru.name }]) },
      { id: 'autostart', label: gt.startup, value: gt.unavailable, control: toggle('autostart', false, off(gt.unavailable)) },
      { id: 'scale', label: gt.size, value: gt.medium, control: select('scale', 0.6, [
        { value: 0.45, label: gt.small }, { value: 0.6, label: gt.medium }, { value: 0.8, label: gt.large }]) },
      { id: 'muted', label: gt.mute, value: gs.off, control: toggle('muted', false) },
      { id: 'volume', label: gs.volume, value: '70 %', control: { type: 'range', key: 'volume', value: 70, min: 0, max: 100, step: 5 } },
      { id: 'screen', label: gt.screen, value: '1 / 1 — 1920×1080', control: select('displayId', 7, [{ value: 7, label: '1 — 1920×1080' }], off(gs.oneScreen)) },
      { id: 'follow', label: gt.follow, value: gs.on, control: toggle('follow', true) },
      { id: 'render', label: gt.display, value: gt.displayAuto, control: select('render', 'auto', [
        { value: 'auto', label: gt.displayAuto }, { value: 'gl', label: gt.displayGl }, { value: 'software', label: gt.displaySoftware }], { note: gs.restartNote }) },
    ] },
    { id: 'behavior', title: gs.behavior, fromMenu: false, rows: [
      { id: 'motion', label: gt.motion, value: gt.motionAuto, control: select('motion', 'auto', [
        { value: 'auto', label: gt.motionAuto }, { value: 'full', label: gt.motionFull }, { value: 'reduced', label: gt.motionReduced }]) },
      { id: 'rest', label: gt.rest, value: gt.restCorner, control: select('rest', 'corner', [
        { value: 'corner', label: gt.restCorner }, { value: 'taskbar', label: gt.restTaskbar }]) },
      { id: 'initiative', label: gt.initiative, value: gt.initiativeNormal, control: select('initiative', 'normal', [
        { value: 'quiet', label: gt.initiativeQuiet }, { value: 'normal', label: gt.initiativeNormal }, { value: 'active', label: gt.initiativeActive }], { note: gs.initiativeNote }) },
      { id: 'wander', label: gt.wander, value: gs.on, control: toggle('wander', true) },
      { id: 'possess', label: gt.possess, value: gt.unavailable, control: toggle('possess', false, off(gt.unavailable)) },
      { id: 'jealous', label: gt.jealous, value: gs.on, control: toggle('jealous', true) },
      { id: 'pcReact', label: gt.pcReact, value: gs.on, control: toggle('pcReact', true) },
      { id: 'watchScreen', label: gt.lookAuto, value: gs.off, control: toggle('watchScreen', false, { note: gs.watchAsks }) },
    ] },
    { id: 'ai', title: gs.ai, fromMenu: false, rows: [
      { id: 'assistant', label: gt.watch, value: 'Claude Code', control: select('assistant', 'claude', [
        { value: 'claude', label: 'Claude Code' }, { value: 'codex', label: 'Codex' }, { value: 'agy', label: 'Antigravity' }, { value: 'none', label: gt.watchNone }]) },
      { id: 'hooks', label: `${gs.hooks} Claude Code`, value: gs.on },
      { id: 'provider', label: gs.provider, value: 'Ollama (local)', control: select('provider', 'ollama', [{ value: 'ollama', label: 'Ollama (local)' }]) },
      { id: 'model', label: gs.model, value: 'llama3.2', control: select('chatModel', 'llama3.2', [{ value: 'llama3.2', label: 'llama3.2' }]) },
    ] },
    { id: 'about', title: gs.about, fromMenu: false, rows: [
      { id: 'version', label: gs.version, value: '0.4.3' },
      { id: 'system', label: gs.system, value: 'Linux · x64 · wayland' },
      { id: 'electron', label: gs.electron, value: '44.9.3' },
      { id: 'license', label: gs.license, value: 'PolyForm Noncommercial 1.0.0' },
    ] },
  ],
};

test('the four sections, in order, each with rows; the note on her menu at the top of General', () => {
  const view = settingsView(facts());
  assert.deepEqual(view.sections.map((s) => s.id), SECTIONS);
  assert.deepEqual(SECTIONS, ['general', 'behavior', 'ai', 'about']);
  for (const s of view.sections) {
    assert.ok(s.rows.length > 0, s.id);
    for (const r of s.rows) assert.equal(typeof r.value, 'string', `${s.id}.${r.id}`);
  }
  assert.deepEqual(view.sections.map((s) => s.fromMenu), [true, false, false, false]);
});

test('every language has every settings text, and the menu item', () => {
  const keys = Object.keys(SETTINGS.en).sort();
  for (const code of LANGS) {
    assert.deepEqual(Object.keys(SETTINGS[code]).sort(), keys, code);
    for (const key of keys) assert.ok(SETTINGS[code][key], `${code}.${key}`);
    assert.ok(TRAY[code].settings, `${code} menu item`);
    const view = settingsView(facts({ lang: code }));
    assert.equal(view.title, SETTINGS[code].title);
    assert.equal(view.lang, code);
  }
});

test('the view is plain data: it crosses IPC as it is', () => {
  const view = settingsView(facts());
  assert.deepEqual(structuredClone(view), view);
  assert.equal(JSON.stringify(view).includes('apiKeys'), false);
});

test('language: Auto names the language it gives, a choice names itself', () => {
  assert.equal(row(settingsView(facts({ lang: 'ru', autoLang: 'ru' })), 'general', 'lang').value, 'Автоматически: русский');
  assert.equal(row(settingsView(facts({ langSetting: 'fr', lang: 'fr' })), 'general', 'lang').value, 'Français');
  // an unknown language falls back to English texts
  assert.equal(settingsView(facts({ lang: 'zz' })).lang, 'en');
});

test('unavailable features say so instead of showing a state', () => {
  const t = TRAY.en;
  const off = settingsView(facts({ features: { autostart: false, windowTracking: false } }));
  assert.equal(row(off, 'general', 'autostart').value, t.unavailable);
  assert.equal(row(off, 'behavior', 'possess').value, t.unavailable);
  const on = settingsView(facts({ features: { autostart: true, windowTracking: true }, autostart: true }));
  assert.equal(row(on, 'general', 'autostart').value, SETTINGS.en.on);
  assert.equal(row(on, 'behavior', 'possess').value, SETTINGS.en.on);
});

test('size, sound, the assistant watched and no assistant', () => {
  const view = settingsView(facts({ cfg: { ...DEFAULTS, scale: 0.8, muted: true } }));
  assert.equal(row(view, 'general', 'scale').value, TRAY.en.large);
  assert.equal(row(view, 'general', 'muted').value, SETTINGS.en.on);
  assert.equal(row(view, 'general', 'muted').control.value, true);
  assert.equal(row(settingsView(facts({ cfg: { ...DEFAULTS, scale: 0.7 } })), 'general', 'scale').value, '70 %');
  assert.equal(row(settingsView(facts()), 'general', 'volume').value, '70 %');
  assert.equal(row(settingsView(facts()), 'general', 'volume').control.value, 70);
  const codex = settingsView(facts({ assistant: { id: 'codex', name: 'Codex' } }));
  assert.equal(row(codex, 'ai', 'assistant').value, 'Codex');
  assert.equal(row(codex, 'ai', 'hooks').label, 'Hooks Codex');
  const none = settingsView(facts({ assistant: null }));
  assert.equal(row(none, 'ai', 'assistant').value, TRAY.en.watchNone);
  assert.equal(row(none, 'ai', 'hooks'), undefined);
  assert.equal(row(settingsView(facts({ model: null })), 'ai', 'model').value, SETTINGS.en.none);
  assert.equal(row(settingsView(facts()), 'about', 'system').value, 'Linux · x64 · wayland');
  // Linux-only: an OS we no longer know is shown as it comes, not dressed up as Windows
  assert.equal(row(settingsView(facts({ about: { platform: 'win32', arch: 'x64' } })), 'about', 'system').value, 'win32 · x64');
});

// A stand-in for Electron's BrowserWindow: enough of it for settings-window.js.
function fakeElectron() {
  const made = [];
  class FakeWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.destroyed = false;
      this.visible = false;
      this.focused = false;
      this.minimized = false;
      this.sent = [];
      this.webContents = Object.assign(new EventEmitter(), {
        setWindowOpenHandler: (fn) => { this.openHandler = fn; },
        send: (channel, payload) => this.sent.push([channel, payload]),
      });
      made.push(this);
    }
    isDestroyed() { return this.destroyed; }
    isMinimized() { return this.minimized; }
    restore() { this.minimized = false; }
    show() { this.visible = true; }
    focus() { this.focused = true; }
    setTitle(title) { this.title = title; }
    loadURL(url) { this.url = url; }
    removeMenu() { this.menuRemoved = true; }
    close() {
      this.destroyed = true;
      this.emit('closed');
    }
  }
  return { FakeWindow, made };
}

function makeSettings(extra = {}) {
  const { FakeWindow, made } = fakeElectron();
  let closed = 0;
  const settings = createSettingsWindow({
    BrowserWindow: FakeWindow,
    preload: '/app/src/settings-preload.js',
    url: 'capri://app/src/renderer/settings.html',
    view: () => ({ title: 'Capri — Settings' }),
    area: () => ({ x: 100, y: 50, width: 1440, height: 900 }),
    onClosed: () => { closed++; },
    ...extra,
  });
  return { settings, made, counts: () => ({ closed }) };
}

test('one window: opening again brings the same one forward with the focus', () => {
  const { settings, made } = makeSettings();
  const win = settings.open();
  assert.equal(made.length, 1);
  assert.equal(win.visible, false); // shown once its page is ready, not blank
  win.emit('ready-to-show');
  assert.equal(win.visible, true);
  assert.equal(win.focused, true);
  win.focused = false;
  win.minimized = true;
  assert.equal(settings.open(), win);
  assert.equal(made.length, 1);
  assert.equal(win.minimized, false);
  assert.equal(win.focused, true);
});

test('a secure, ordinary window in the middle of the screen', () => {
  const { settings } = makeSettings();
  const win = settings.open();
  const { webPreferences: web, ...options } = win.options;
  assert.equal(web.contextIsolation, true);
  assert.equal(web.sandbox, true);
  assert.equal(web.nodeIntegration, false);
  assert.equal(web.preload, '/app/src/settings-preload.js');
  assert.equal(options.x, 100 + (1440 - options.width) / 2);
  assert.equal(options.y, 50 + (900 - options.height) / 2);
  // nothing that would make it an overlay: no click-through, no always-on-top, focusable, in the taskbar
  for (const key of ['transparent', 'alwaysOnTop', 'skipTaskbar', 'frame', 'focusable']) assert.equal(key in options, false, key);
  assert.equal(win.menuRemoved, true);
  assert.deepEqual(win.openHandler(), { action: 'deny' });
  let prevented = false;
  win.webContents.emit('will-navigate', { preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
});

test('fits a small screen', () => {
  const { settings } = makeSettings({ area: () => ({ x: 0, y: 0, width: 600, height: 400 }) });
  const { options } = settings.open();
  assert.deepEqual([options.x, options.y, options.width, options.height], [0, 0, 600, 400]);
});

test('closed: gone for good, the next open makes a new one; update only reaches an open window', () => {
  const { settings, made, counts } = makeSettings();
  settings.update(); // nothing open: nothing to do
  const win = settings.open();
  assert.equal(settings.owns(win.webContents), true);
  assert.equal(settings.owns({}), false);
  settings.update();
  assert.deepEqual(win.sent, [['settings:view', { title: 'Capri — Settings' }]]);
  assert.equal(win.title, 'Capri — Settings');
  settings.close();
  assert.equal(settings.isOpen(), false);
  assert.equal(settings.window(), null);
  assert.equal(settings.owns(win.webContents), false);
  assert.equal(counts().closed, 1);
  settings.close(); // twice: no harm
  win.emit('ready-to-show'); // late event from the old window: ignored
  assert.equal(win.visible, false);
  const next = settings.open();
  assert.notEqual(next, win);
  assert.equal(made.length, 2);
});

test('the settings page reaches main only through its own preload', () => {
  const root = path.join(__dirname, '..');
  const preload = fs.readFileSync(path.join(root, 'src/settings-preload.js'), 'utf8');
  const channels = [...preload.matchAll(/ipcRenderer\.(?:invoke|send)\('([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(channels)].sort(), [
    'settings:close', 'settings:key', 'settings:menu', 'settings:ready', 'settings:reset', 'settings:restart', 'settings:set', 'settings:view',
    'updates:check', 'updates:download', 'updates:install', 'updates:page',
  ]);
  // and what main sends it
  const heard = [...preload.matchAll(/ipcRenderer\.on\('([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(heard)].sort(), ['settings:section', 'settings:view', 'updates:status']);
  const html = fs.readFileSync(path.join(root, 'src/renderer/settings.html'), 'utf8');
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /script-src 'self'/);
  // The sender check is the registry's `from` role, declared per channel. Every channel the
  // settings preload calls must be declared for the settings window only — the registry refuses
  // any other role (tests/ipc-registry.test.js drives that refusal for real).
  const { registerSettingsChannels } = require('../src/main/app/ipc/channels/settings');
  const { registerUpdatesChannels } = require('../src/main/app/ipc/channels/updates');
  const specs = new Map();
  const define = (spec) => specs.set(spec.name, spec);
  const stub = new Proxy({}, { get: () => () => {} });
  registerSettingsChannels(define, stub);
  registerUpdatesChannels(define, stub);
  for (const channel of channels) {
    const spec = specs.get(channel);
    assert.ok(spec, `${channel} is declared`);
    assert.deepEqual(spec.from, ['settings'], channel);
  }
});

test('update while the page is already gone (closing, quitting): nothing sent, no throw', () => {
  const { settings } = makeSettings();
  const win = settings.open();
  win.webContents.isDestroyed = () => true;
  win.webContents.send = () => { throw new Error('Object has been destroyed'); };
  assert.doesNotThrow(() => settings.update());
  assert.equal(settings.isOpen(), false);
  assert.equal(settings.owns(win.webContents), false);
});

test('settingsView: the default config, whole view (golden)', () => {
  assert.deepEqual(settingsView(goldenFacts()), GOLDEN_VIEW);
});

test('settingsView: no secret in the view, and it crosses IPC as it is', () => {
  const view = settingsView(goldenFacts());
  const json = JSON.stringify(view);
  assert.equal(json.includes('sk-never-leaves-main'), false);
  assert.equal(json.includes('apiKeys'), false);
  assert.deepEqual(structuredClone(view), view);
});
