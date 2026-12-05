'use strict';

// Electron, stood in for: one factory for the suites that load the composition root or assemble
// the desktop. Every call is journalled, the emitters are the test's to fire, and the windows are
// FakeWindow's plus the few calls the settings window makes that the overlay never does. Nothing
// here requires electron itself: the object is handed to the code under test, or written into the
// require cache by installElectronFake() so nested requires see the same one.

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { EventEmitter } = require('node:events');
const { createFakeWindow } = require('./fake-window');

const ROOT = path.resolve(__dirname, '..', '..');
const MAIN = path.join(ROOT, 'src', 'main', 'main.js');

const DISPLAY = {
  id: 1,
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  size: { width: 1920, height: 1080 },
  scaleFactor: 1,
};

// A window both the overlay controller and the settings window can own.
function makeFakeWindow(opts, state) {
  const f = createFakeWindow(opts);
  f.win.setTitle = (t) => { f.win.title = t; };
  f.win.removeMenu = () => {};
  f.win.isMinimized = () => false;
  f.win.restore = () => {};
  f.win.show = () => f.win.emit('show');
  f.win.close = () => f.win.destroy();
  f.win.getNativeWindowHandle = () => { const b = Buffer.alloc(8); b.writeUInt32LE(0x4400002, 0); return b; };
  Object.assign(f.win.webContents, {
    id: ++state.windowId,
    setWindowOpenHandler: () => {},
    capturePage: async () => ({ isEmpty: () => true, toPNG: () => Buffer.alloc(0) }),
    executeJavaScript: async () => null,
    focus: () => {},
  });
  state.windows.push(f);
  return f.win;
}

/**
 * `state` is the test's handle: dir, displays, fork, windows, trays, shortcuts, calls and the four
 * emitters. Everything is read through it at call time, so a test may rebind any of it; reset()
 * puts the world back for the next test. The electron object itself never changes identity.
 */
function createFakeElectron({ dir = '/tmp', displays = [DISPLAY], fork = null } = {}) {
  const initial = { dir, displays };
  const state = { fork };
  const reset = () => Object.assign(state, {
    dir: initial.dir,
    displays: initial.displays,
    windowId: 0,
    windows: [],
    trays: [],
    shortcuts: new Map(),
    calls: { quit: 0, exit: 0, relaunch: 0, loginItems: [], opened: [], external: [] },
    appEvents: new EventEmitter(),
    screenEvents: new EventEmitter(),
    powerEvents: new EventEmitter(),
    themeEvents: new EventEmitter(),
    ipcEvents: new EventEmitter(),
  });
  // the tests' handle: state.reset() puts the world back for the next test
  state.reset = reset;
  reset();

  const electron = {
    app: {
      isPackaged: false,
      commandLine: { getSwitchValue: () => '', appendSwitch() {} },
      requestSingleInstanceLock: () => true,
      whenReady: () => Promise.resolve(), // the whole assembly runs
      on: (e, fn) => state.appEvents.on(e, fn),
      once: (e, fn) => state.appEvents.once(e, fn),
      quit: () => { state.calls.quit += 1; },
      exit: () => { state.calls.exit += 1; },
      relaunch: () => { state.calls.relaunch += 1; },
      getVersion: () => '0.0.0-test',
      getAppPath: () => ROOT,
      getPath: (name) => path.join(state.dir, name),
      setPath() {},
      getPreferredSystemLanguages: () => ['en-US'],
      getSystemLocale: () => 'en-US',
      getLocale: () => 'en-US',
      getLoginItemSettings: () => ({ openAtLogin: false }),
      setLoginItemSettings: (o) => state.calls.loginItems.push(o),
      disableHardwareAcceleration() {},
      getGPUFeatureStatus: () => ({}),
      getApplicationNameForProtocol: () => '',
    },
    BrowserWindow: function (opts) { return makeFakeWindow(opts, state); },
    Tray: class {
      constructor() { this.menus = []; this.events = {}; state.trays.push(this); }
      setToolTip(t) { this.tip = t; }
      on(e, fn) { this.events[e] = fn; }
      setContextMenu(m) { this.menus.push(m); }
      getBounds() { return null; }
      destroy() { this.destroyed = true; }
    },
    Menu: { buildFromTemplate: (items) => ({ items, popup() {} }), setApplicationMenu() {} },
    ipcMain: { on: (n, f) => state.ipcEvents.on(n, f), handle: (n, f) => state.ipcEvents.on(n, f) },
    screen: {
      getAllDisplays: () => state.displays,
      getPrimaryDisplay: () => state.displays[0],
      getDisplayNearestPoint: () => state.displays[0],
      getCursorScreenPoint: () => ({ x: 0, y: 0 }),
      on: (e, fn) => state.screenEvents.on(e, fn),
      removeListener: (e, fn) => state.screenEvents.removeListener(e, fn),
    },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    net: { fetch: async () => new Response('') },
    shell: {
      openExternal: async (u) => { state.calls.external.push(u); },
      openPath: async (p) => { state.calls.opened.push(p); return ''; },
      showItemInFolder() {},
    },
    globalShortcut: {
      register: (a, fn) => { if (state.shortcuts.has(a)) return false; state.shortcuts.set(a, fn); return true; },
      unregister: (a) => state.shortcuts.delete(a),
      isRegistered: (a) => state.shortcuts.has(a),
      unregisterAll: () => state.shortcuts.clear(),
    },
    nativeImage: { createFromPath: () => ({ isEmpty: () => true }) },
    clipboard: { write() {} },
    ClipboardItem: class ClipboardItem {},
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
    powerMonitor: {
      on: (e, fn) => state.powerEvents.on(e, fn),
      removeListener: (e, fn) => state.powerEvents.removeListener(e, fn),
    },
    nativeTheme: {
      on: (e, fn) => state.themeEvents.on(e, fn),
      removeListener: (e, fn) => state.themeEvents.removeListener(e, fn),
    },
    safeStorage: {
      isEncryptionAvailable: () => false,
      getSelectedStorageBackend: () => 'unknown',
      encryptString: (s) => Buffer.from(s),
      decryptString: (b) => b.toString('utf8'),
    },
    utilityProcess: {
      fork: (...a) => {
        if (!state.fork) throw new Error('utilityProcess.fork is not wired in this test');
        return state.fork(...a);
      },
    },
  };
  return { electron, state, reset };
}

// Nested requires (launch.js, files.js, agent-launcher.js) must see the same fake.
function installElectronFake(electron) {
  const filename = require.resolve('electron');
  require.cache[filename] = { id: filename, filename, loaded: true, exports: electron };
}

/**
 * main.js in a vm with Electron, the timers and the console stood in for. `stubs` replaces whole
 * modules in the require cache before it loads (keys are repo-relative paths, or 'electron'): the
 * composition root is then tested against fake services, the real ones have their own suites.
 */
function loadMainInVm({ electron, timers = null, sink = null, stubs = {} } = {}) {
  const fileRequire = createRequire(MAIN);
  for (const [key, exports] of Object.entries(stubs)) {
    const filename = require.resolve(key === 'electron' ? 'electron' : path.join(ROOT, key));
    require.cache[filename] = { id: filename, filename, loaded: true, exports };
  }
  const module = { exports: {} };
  const t = timers || globalThis;
  const context = {
    module, exports: module.exports,
    __dirname: path.dirname(MAIN), __filename: MAIN,
    process, console: sink || console,
    Buffer, URL, Response, Blob, TextDecoder, AbortController, AbortSignal,
    fetch: (...a) => globalThis.fetch(...a),
    setTimeout: (...a) => t.setTimeout(...a),
    clearTimeout: (...a) => t.clearTimeout(...a),
    setInterval: (...a) => t.setInterval(...a),
    clearInterval: (...a) => t.clearInterval(...a),
    require: (id) => (id === 'electron' ? electron : fileRequire(id)),
  };
  vm.runInNewContext(fs.readFileSync(MAIN, 'utf8'), context, { filename: MAIN });
  return module.exports;
}

module.exports = { createFakeElectron, makeFakeWindow, installElectronFake, loadMainInVm, DISPLAY, ROOT, MAIN };