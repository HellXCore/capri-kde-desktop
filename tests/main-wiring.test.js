'use strict';

// The composition root, wired for real. The load test stops at whenReady(), so a root that
// assembles but miswires (the agent never told the screens, nobody owning the stow shortcut,
// a tray handler throwing on click) passes it. This file runs the whole assembly in both modes
// (CAPRI_AGENT=0/1) with only the system boundaries faked: Electron, the session bus, fetch and
// execFile. The desktop is a Wayland one without an adapter of its own, so nothing here needs
// KWin, an X server or bus traffic; the agent path runs the real agent-main in this process
// behind the utilityProcess seam (the pattern of desktop-displays.test.js).
//
// Time never moves: every timer the app schedules lands in a manual queue that is never
// advanced, so no deferred work (the demo chain, the launchables warm-up, a retry) runs on its
// own. What must happen — the agent handshake, the bridge listening — is driven by real I/O
// and microtasks, and waited for explicitly.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const http = require('node:http');
const net = require('node:net');
const { createRequire } = require('node:module');
const { EventEmitter } = require('node:events');
const { createFakeWindow } = require('./fakes/fake-window');
const { startAgent } = require('../src/main/platform/agent/agent-main');
const { createScreensaver } = require('../src/main/platform/agent/services/screensaver');

const ROOT = path.resolve(__dirname, '..');
const MAIN = path.join(ROOT, 'src/main/main.js');
const STOW = 'Ctrl+Alt+C';

// One display at 150 %: the port's shape of it is what the agent must be told.
const SCREEN = {
  id: 7,
  bounds: { x: 0, y: 0, width: 1536, height: 864 },
  workArea: { x: 0, y: 0, width: 1536, height: 824 },
  size: { width: 1536, height: 864 },
  scaleFactor: 1.5,
};
const SCREEN_INFO = {
  id: 7,
  bounds: { x: 0, y: 0, w: 1536, h: 864 },
  workArea: { x: 0, y: 0, w: 1536, h: 824 },
  scale: 1.5,
};

// The Electron fake is one object for the whole file: modules loaded by the first run keep
// references to it, so its per-test parts (the profile dir, the emitters, the fork) are read
// through `shared` at call time, never captured.
const shared = {
  dir: null, displays: [SCREEN], bus: null, fork: null, forkCalls: 0,
  timers: null, clock: null, sent: [], agent: null, child: null,
  lines: [],
  appEvents: new EventEmitter(), screenEvents: new EventEmitter(),
  powerEvents: new EventEmitter(), themeEvents: new EventEmitter(),
  shortcuts: new Map(), trays: [], windows: [], calls: null,
};

const flush = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };

// A clock that never advances: due callbacks wait in the queue until the test discards them.
function manualTimers() {
  let nextId = 0;
  const due = new Map();
  const arm = (fn, ms, interval) => {
    const id = ++nextId;
    due.set(id, { fn, interval });
    return id;
  };
  return {
    now: () => 0,
    setTimeout: (fn, ms) => arm(fn, ms, 0),
    clearTimeout: (id) => due.delete(id),
    setInterval: (fn, ms) => arm(fn, ms, Math.max(1, Number(ms) || 1)),
    clearInterval: (id) => due.delete(id),
    get pending() { return due.size; },
    clear() { due.clear(); },
  };
}

const freePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.once('error', reject);
  srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
});

// The bridge's own health route, over a connection that closes right away (no keep-alive socket
// may hold the server open past its stop).
function probe(port) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/health', method: 'GET', agent: false }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', () => resolve(null));
    req.end();
  });
}
async function healthIs(port, up) {
  for (let i = 0; i < 500; i++) {
    const status = await probe(port);
    if (up ? status === 200 : status === null) return true;
    await new Promise((r) => setImmediate(r));
  }
  return false;
}

// The agent's screensaver bus: GetActive answers "not locked"; no signals are delivered here.
function fakeBus() {
  return {
    closed: false,
    async subscribe() {},
    async getNameOwner() {
      throw Object.assign(new Error('NameHasNoOwner'), { dbusName: 'org.freedesktop.DBus.Error.NameHasNoOwner' });
    },
    async call() { return [false]; }, // ScreenSaver.GetActive: not locked
    close() { this.closed = true; },
  };
}

// A window both the overlay controller and the settings window can own: the shared fake plus
// the few calls the settings side makes that the overlay never does.
let windowId = 0;
function makeWindow(opts) {
  const f = createFakeWindow(opts);
  f.win.setTitle = (t) => { f.win.title = t; };
  f.win.removeMenu = () => {};
  f.win.isMinimized = () => false;
  f.win.restore = () => {};
  f.win.show = () => f.win.emit('show');
  f.win.close = () => f.win.destroy();
  f.win.getNativeWindowHandle = () => { const b = Buffer.alloc(8); b.writeUInt32LE(0x4400002, 0); return b; };
  Object.assign(f.win.webContents, {
    id: ++windowId,
    setWindowOpenHandler: () => {},
    capturePage: async () => ({ isEmpty: () => true, toPNG: () => Buffer.alloc(0) }),
    executeJavaScript: async () => null,
    focus: () => {},
  });
  shared.windows.push(f);
  return f.win;
}

const electron = {
  app: {
    isPackaged: false,
    commandLine: { getSwitchValue: () => '', appendSwitch() {} },
    requestSingleInstanceLock: () => true,
    whenReady: () => Promise.resolve(), // the whole assembly runs, unlike the load test
    on: (e, fn) => shared.appEvents.on(e, fn),
    once: (e, fn) => shared.appEvents.once(e, fn),
    quit: () => { shared.calls.quit += 1; },
    exit: () => { shared.calls.exit += 1; },
    relaunch: () => { shared.calls.relaunch += 1; },
    getVersion: () => '0.0.0-test',
    getAppPath: () => ROOT,
    getPath: (name) => path.join(shared.dir, name),
    setPath() {},
    getPreferredSystemLanguages: () => ['en-US'],
    getSystemLocale: () => 'en-US',
    getLocale: () => 'en-US',
    getLoginItemSettings: () => ({ openAtLogin: false }),
    setLoginItemSettings: (o) => shared.calls.loginItems.push(o),
    disableHardwareAcceleration() {},
    getGPUFeatureStatus: () => ({}),
    getApplicationNameForProtocol: () => '',
  },
  BrowserWindow: function (opts) { return makeWindow(opts); },
  Tray: class {
    constructor() { this.menus = []; this.events = {}; shared.trays.push(this); }
    setToolTip(t) { this.tip = t; }
    on(e, fn) { this.events[e] = fn; }
    setContextMenu(m) { this.menus.push(m); }
    getBounds() { return null; }
    destroy() { this.destroyed = true; }
  },
  Menu: { buildFromTemplate: (items) => ({ items, popup() {} }), setApplicationMenu() {} },
  ipcMain: { on() {}, handle() {} },
  screen: {
    getAllDisplays: () => shared.displays,
    getPrimaryDisplay: () => shared.displays[0],
    getDisplayNearestPoint: () => shared.displays[0],
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    on: (e, fn) => shared.screenEvents.on(e, fn),
  },
  protocol: { registerSchemesAsPrivileged() {}, handle() {} },
  net: { fetch: async () => new Response('') },
  shell: {
    openExternal: async (u) => { shared.calls.external.push(u); },
    openPath: async (p) => { shared.calls.opened.push(p); return ''; },
    showItemInFolder() {},
  },
  globalShortcut: {
    register: (a, fn) => { if (shared.shortcuts.has(a)) return false; shared.shortcuts.set(a, fn); return true; },
    unregister: (a) => shared.shortcuts.delete(a),
    isRegistered: (a) => shared.shortcuts.has(a),
    unregisterAll: () => shared.shortcuts.clear(),
  },
  nativeImage: { createFromPath: () => ({ isEmpty: () => true }) },
  clipboard: { write() {} },
  ClipboardItem: class ClipboardItem {},
  dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
  powerMonitor: {
    on: (e, fn) => shared.powerEvents.on(e, fn),
    removeListener: (e, fn) => shared.powerEvents.removeListener(e, fn),
  },
  nativeTheme: {
    on: (e, fn) => shared.themeEvents.on(e, fn),
    removeListener: (e, fn) => shared.themeEvents.removeListener(e, fn),
  },
  safeStorage: {
    isEncryptionAvailable: () => false,
    getSelectedStorageBackend: () => 'unknown',
    encryptString: (s) => Buffer.from(s),
    decryptString: (b) => b.toString('utf8'),
  },
  utilityProcess: { fork: (...a) => shared.fork(...a) },
};

// Nested requires (launch.js, files.js, agent-launcher.js) must see the same fake.
require.cache[require.resolve('electron')] = { id: 'electron', filename: 'electron', loaded: true, exports: electron };

// The real agent behind the utility-process seam: what the host posts is recorded, the agent's
// own events come back on the child's message channel, kill() stops it for real.
function agentFork() {
  return () => {
    shared.forkCalls += 1;
    const child = new EventEmitter();
    let deliver = null;
    const agent = startAgent({
      transport: {
        send: (m) => queueMicrotask(() => child.emit('message', m)),
        onMessage: (fn) => { deliver = fn; },
        onClose: () => {},
        close: () => {},
      },
      clock: shared.clock,
      log: { debug() {}, info() {}, warn() {}, error() {} },
      services: {
        command: async () => { throw Object.assign(new Error('unsupported here'), { code: 'unsupported' }); },
        // the lock watch the agent owns now: its bus is the fake the quit must close
        screensaver: (onLock) => createScreensaver({ connect: async () => shared.bus, clock: shared.clock, log: { debug() {}, info() {}, warn() {}, error() {} }, onLock }),
      },
      onExit: () => {},
    });
    child.postMessage = (m) => { shared.sent.push(m); deliver(m); };
    child.kill = () => { child.killed = (child.killed || 0) + 1; void agent.stop(); };
    child.stdout = { resume() {} };
    child.stderr = { resume() {} };
    shared.agent = agent;
    shared.child = child;
    return child;
  };
}

function loadMain() {
  const module = { exports: {} };
  const fileRequire = createRequire(MAIN);
  const lines = shared.lines; // the vm's console and the real one fill the same journal
  const say = (level) => (...args) => lines.push([level, args.join(' ')]);
  const context = {
    module, exports: module.exports,
    __dirname: path.dirname(MAIN), __filename: MAIN,
    process, console: { log: say('log'), info: say('info'), warn: say('warn'), error: say('error'), debug: say('debug') },
    Buffer, URL, Response, Blob, TextDecoder, AbortController, AbortSignal, fetch: globalThis.fetch,
    setTimeout: shared.timers.setTimeout, clearTimeout: shared.timers.clearTimeout,
    setInterval: shared.timers.setInterval, clearInterval: shared.timers.clearInterval,
    require: (id) => (id === 'electron' ? electron : fileRequire(id)),
  };
  vm.runInNewContext(fs.readFileSync(MAIN, 'utf8'), context, { filename: MAIN });
  return { lines };
}

async function make(t, { agent }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-wiring-'));
  const port = await freePort();
  const timers = manualTimers();
  Object.assign(shared, {
    dir, timers, sent: [], agent: null, child: null, forkCalls: 0,
    lines: [],
    clock: { now: timers.now, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout },
    appEvents: new EventEmitter(), screenEvents: new EventEmitter(),
    powerEvents: new EventEmitter(), themeEvents: new EventEmitter(),
    shortcuts: new Map(), trays: [], windows: [],
    calls: { quit: 0, exit: 0, relaunch: 0, loginItems: [], opened: [], external: [] },
    bus: fakeBus(),
    fork: agent ? agentFork() : () => { shared.forkCalls += 1; throw new Error('the legacy path must not fork the agent'); },
  });

  // A Wayland desktop with no adapter of its own: no KWin script, no X reads, no bus traffic.
  // Her own empty profile and hook dirs, never the machine's ~/.claude, ~/.codex, ~/.gemini.
  const env = {
    CAPRI_AGENT: agent ? '1' : '0',
    CAPRI_PORT: String(port),
    XDG_SESSION_TYPE: 'wayland',
    WAYLAND_DISPLAY: 'wayland-0',
    XDG_CURRENT_DESKTOP: 'GNOME',
    CLAUDE_CONFIG_DIR: dir, CODEX_HOME: dir, AGY_CONFIG_DIR: dir,
  };
  const unset = ['DISPLAY', 'KDE_SESSION_VERSION', 'CAPRI_FORCE_MODE', 'CAPRI_KWIN_UNITS', 'CAPRI_SCREENS'];
  const prev = {};
  for (const k of [...Object.keys(env), ...unset]) prev[k] = process.env[k];
  for (const [k, v] of Object.entries(env)) process.env[k] = v;
  for (const k of unset) delete process.env[k];

  const unhandled = [];
  const onUnhandled = (err) => unhandled.push(err);
  process.on('unhandledRejection', onUnhandled);

  t.mock.method(globalThis, 'setTimeout', timers.setTimeout);
  t.mock.method(globalThis, 'clearTimeout', timers.clearTimeout);
  t.mock.method(globalThis, 'setInterval', timers.setInterval);
  t.mock.method(globalThis, 'clearInterval', timers.clearInterval);
  // main.js runs in the vm with a console of its own; the modules it requires run outside it and
  // log through the real one. Both are captured, so the desktop's own lines are observable here.
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
    t.mock.method(console, level, (...args) => { shared.lines.push([level, args.join(' ')]); });
  }
  // No provider is reached and no assistant is spawned: the model list fails fast, offline.
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline (the wiring test does no network)'); });
  t.mock.method(require('node:child_process'), 'execFile', (cmd, args, opts, cb) => {
    const done = typeof opts === 'function' ? opts : cb;
    done(Object.assign(new Error(`spawn ${cmd} ENOENT`), { code: 'ENOENT' }));
  });

  t.after(() => {
    // Even when an assertion fails mid-test: the bridge's listening socket and the agent would
    // otherwise keep the whole file's event loop alive.
    shared.appEvents.emit('will-quit');
    process.removeListener('unhandledRejection', onUnhandled);
    for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    timers.clear();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const { lines } = loadMain();
  await flush();
  return { port, lines, unhandled };
}

// Every interactive item of the built menu, submenus included, clicked with the arguments the
// menu really gives. The conditional rows (cloud models, the assistant's folder) are pinned by
// tray-actions.test.js; here the point is that the assembled handlers run without throwing.
const interactive = (items) => items.flatMap((i) => [
  ...(typeof i.click === 'function' ? [i] : []),
  ...(i.submenu ? interactive(i.submenu) : []),
]);
async function sweepTray() {
  const tray = shared.trays[0];
  assert.ok(tray, 'the tray was created');
  const errors = [];
  for (const item of interactive(tray.menus.at(-1).items)) {
    try { await item.click({ checked: true }); } catch (err) { errors.push([item.label, err.message]); }
  }
  assert.deepEqual(errors, [], 'a tray action threw');
  await flush();
}

// What listens on powerMonitor. The watch (power.js watchPower) hears all four events; app/power.js
// adds its own rearm hooks on resume and unlock-screen, and those belong to the app, not to the
// watch: stopping the watch removes its own listeners and leaves the hooks, which live as long as
// the process. So the watch's teardown is measured by what it owns — the two events only it hears
// fall to zero, the two it shares drop back to the hook.
const POWER = ['suspend', 'resume', 'lock-screen', 'unlock-screen'];
const powerListeners = () => Object.fromEntries(POWER.map((e) => [e, shared.powerEvents.listenerCount(e)]));
const POWER_WATCHING = { suspend: 1, resume: 2, 'lock-screen': 1, 'unlock-screen': 2 };
const POWER_AFTER_QUIT = { suspend: 0, resume: 1, 'lock-screen': 0, 'unlock-screen': 1 };

test('legacy path (CAPRI_AGENT=0): the shortcut is owned, the tray runs, will-quit stops everything', async (t) => {
  const m = await make(t, { agent: false });
  // LegacyShell.setDisplays is a deliberate no-op (the legacy feed reads Electron's screen
  // itself), so the screens call is only observable on the agent path below.
  assert.equal(shared.forkCalls, 0, 'the legacy path never forked the agent');
  assert.ok(m.lines.some(([, msg]) => /^\[capri\] display: wayland-generic \(wayland\/other, backend generic, /.test(msg)),
    'the display line names the environment facts and the serving backend');
  assert.ok(m.lines.some(([, msg]) => msg === '[capri] input: passthrough'), 'the input line names the port strategy');
  assert.equal(shared.shortcuts.has(STOW), true, 'nobody owns the stow shortcut');
  assert.equal(await healthIs(m.port, true), true, 'the hooks bridge is not listening');
  assert.deepEqual(powerListeners(), POWER_WATCHING, 'the power watch is not listening');

  await sweepTray();
  assert.ok(shared.calls.relaunch >= 1 && shared.calls.quit >= 1, 'the render action never saved and restarted');

  shared.appEvents.emit('will-quit');
  await flush();
  assert.equal(shared.shortcuts.size, 0, 'the shortcut outlived the quit');
  assert.deepEqual(powerListeners(), POWER_AFTER_QUIT, 'the power watch outlived the quit');
  assert.equal(await healthIs(m.port, false), true, 'the bridge port is still open');
  assert.deepEqual(m.unhandled, []);
  assert.equal(m.lines.some(([l, msg]) => l === 'error' && msg.includes('platform shell:')), false);
});

test('agent path (CAPRI_AGENT=1): the screens reach the agent, the shortcut is owned, the quit kills it', async (t) => {
  const m = await make(t, { agent: true });
  assert.ok(m.lines.some(([, msg]) => /^\[capri\] display: wayland-generic \(wayland\/other, backend generic, /.test(msg)),
    'the display line names the environment facts and the serving backend');
  assert.ok(m.lines.some(([, msg]) => msg === '[capri] input: passthrough'), 'the input line names the port strategy');
  // The first hello carries the screens in the port's shape: with an empty list the backend
  // would pass X pixels through as DIPs.
  const hello = shared.sent.find((x) => x.type === 'hello');
  assert.ok(hello, 'the agent was never told hello');
  assert.deepEqual(hello.payload.displays, [SCREEN_INFO]);
  assert.equal(shared.forkCalls, 1, 'the agent was forked more than once');
  assert.equal(shared.agent.state(), 'ready');

  // A screen change says them again before the frame is re-projected.
  shared.screenEvents.emit('display-added');
  await flush();
  const told = shared.sent.filter((x) => x.type === 'displays');
  assert.ok(told.length >= 1, 'the screen change never reached the agent');
  assert.deepEqual(told.at(-1).payload.list, [SCREEN_INFO]);

  // This backend owns no hotkey: Electron's registration must stand in, not nobody.
  assert.equal(shared.shortcuts.has(STOW), true, 'nobody owns the stow shortcut');
  assert.equal(await healthIs(m.port, true), true, 'the hooks bridge is not listening');
  assert.deepEqual(powerListeners(), POWER_WATCHING, 'the power watch is not listening');

  await sweepTray();
  assert.ok(shared.calls.relaunch >= 1 && shared.calls.quit >= 1, 'the render action never saved and restarted');

  shared.appEvents.emit('will-quit');
  await flush();
  assert.equal(shared.shortcuts.size, 0, 'the shortcut outlived the quit');
  assert.deepEqual(powerListeners(), POWER_AFTER_QUIT, 'the power watch outlived the quit');
  assert.equal(shared.bus.closed, true, 'the agent\'s screensaver bus outlived the quit');
  assert.ok(shared.child.killed >= 1, 'the agent process was never killed');
  assert.equal(shared.agent.state(), 'stopped');
  assert.equal(await healthIs(m.port, false), true, 'the bridge port is still open');
  assert.deepEqual(m.unhandled, []);
  assert.equal(m.lines.some(([l, msg]) => l === 'error' && msg.includes('platform shell:')), false);
});
