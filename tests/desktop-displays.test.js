'use strict';

// P1-1 wiring: the agent must be told the screens before its first frame, and again when they
// change. Electron is stood in for in the require cache (the pattern of ipc-registry.test.js);
// everything downstream is real — desktop.js, AgentShell, the utility-launcher glue, the agent
// and its x11 backend on the recorded fixtures. Without the setDisplays wiring the hello carries
// displays: [] and the backend passes X pixels through as DIPs (this test was red).

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

// Electron, stood in for before anything under src/main loads (launch.js/files.js destructure it).
const electron = {
  app: { getPath: () => '/tmp', exit() {} },
  shell: {},
  screen: {},
  utilityProcess: { fork: () => { throw new Error('fork not wired'); } },
};
require.cache[require.resolve('electron')] = { id: 'electron', filename: 'electron', loaded: true, exports: electron };

const { createDesktop } = require('../src/main/app/desktop');
const { createStore } = require('../src/main/core/store');
const { startAgent } = require('../src/main/platform/agent/agent-main');
const { createX11Backend } = require('../src/main/platform/agent/backends/x11');
const { createFakeClock } = require('./fakes/fake-clock');
const { createFakeWindow } = require('./fakes/fake-window');
const { tools, freshState } = require('./fakes/x11-fixtures');

const silent = { debug() {}, info() {}, warn() {}, error() {} };
const flush = () => new Promise((r) => setImmediate(r));
const ENV = { server: 'x11', desktop: 'other', plasma: null, ozone: null, kwinUnits: 'system' };

// Two monitors, Electron's shape: 1920x1080 at 100 %, then 1280x720 DIP at 150 %.
const screenOf = (id, x, w, h, scale, panel) => ({
  id,
  bounds: { x, y: 0, width: w, height: h },
  workArea: { x, y: 0, width: w, height: h - panel },
  size: { width: w, height: h },
  scaleFactor: scale,
});
const SCREEN_1 = screenOf(1, 0, 1920, 1080, 1, 40);
const SCREEN_2 = screenOf(2, 1920, 1280, 720, 1.5, 40);
// The port's shape of the same pair: the golden the hello must carry.
const INFO_1 = { id: 1, bounds: { x: 0, y: 0, w: 1920, h: 1080 }, workArea: { x: 0, y: 0, w: 1920, h: 1040 }, scale: 1 };
const INFO_2 = { id: 2, bounds: { x: 1920, y: 0, w: 1280, h: 720 }, workArea: { x: 1920, y: 0, w: 1280, h: 680 }, scale: 1.5 };

// The fixtures with the browser moved onto the second monitor: 900x600 at +3000+150 in X pixels,
// no frame, no CSD shadow. The golden conversion (px-to-dip.test.js): {2000, 100, 600, 400} DIP.
function stateOnSecondMonitor() {
  const state = freshState();
  state.tree = state.tree.replace('2000x1200+-40+-30  +-40+-30', '900x600+3000+150  +3000+150');
  state.props[0x3a00007] = state.props[0x3a00007]
    .replace('_NET_WM_STATE_MAXIMIZED_VERT, _NET_WM_STATE_MAXIMIZED_HORZ, _NET_WM_STATE_FOCUSED', '_NET_WM_STATE_FOCUSED')
    .replace('_GTK_FRAME_EXTENTS(CARDINAL) = 40, 40, 30, 90', '_GTK_FRAME_EXTENTS:  not found.');
  return state;
}

function make(t, { useAgent = true } = {}) {
  const clock = createFakeClock();
  const state = stateOnSecondMonitor();
  const screenEvents = new EventEmitter();
  let list = [SCREEN_1, SCREEN_2];
  const screen = {
    getAllDisplays: () => list,
    getPrimaryDisplay: () => list[0],
    getDisplayNearestPoint: () => list[0],
    on: (e, fn) => screenEvents.on(e, fn),
  };
  const store = createStore({
    config: {},
    session: { env: ENV, frame: null, devices: { usb: [], plug: null }, windows: null, render: null },
    ui: {},
  });
  const cfg = { displayId: null, rest: 'corner' };
  const configRepo = { load: () => cfg, save: (p) => Object.assign(cfg, p) };
  const made = [];
  const BrowserWindow = function (opts) {
    const f = createFakeWindow(opts);
    f.win.getNativeWindowHandle = () => { const b = Buffer.alloc(8); b.writeUInt32LE(0x4400002, 0); return b; };
    made.push(f);
    return f.win;
  };
  const host = { refreshSessionFacts() {}, broadcastConfig() {}, sendCommand() {}, toggleVisible() {} };
  // The agent path wires the stow shortcut through globalShortcut; a stub stands in here.
  const accel = new Map();
  const globalShortcut = {
    register: (a, fn) => { accel.set(a, fn); return true; },
    unregister: (a) => { accel.delete(a); },
    isRegistered: (a) => accel.has(a),
  };
  // The agent behind the utility-process glue: a real startAgent with the real x11 backend.
  const sent = []; // everything the host posted to the agent, in order
  electron.utilityProcess.fork = () => {
    const child = new EventEmitter();
    let deliver = null;
    const agent = startAgent({
      transport: {
        send: (m) => queueMicrotask(() => child.emit('message', m)),
        onMessage: (fn) => { deliver = fn; },
        onClose: () => {},
        close: () => {},
      },
      clock, log: silent, exec: tools(state),
      backends: { x11: () => createX11Backend({ preferTools: true }) },
      onExit: () => {},
    });
    child.postMessage = (m) => { sent.push(m); deliver(m); };
    child.kill = () => { void agent.stop(); };
    return child;
  };

  const desktop = createDesktop({
    app: electron.app, BrowserWindow, screen, globalShortcut, nativeTheme: null,
    clock, store, configRepo, envFacts: ENV,
    caps: { facts: ENV, mechanisms: () => ({ input: 'xshape' }) },
    useAgent, dev: false, smoke: false, host: () => host,
  });
  t.after(async () => { await desktop.stop(); await flush(); });
  return { desktop, store, clock, sent, made, screenEvents, setScreens: (l) => { list = l; } };
}

test('the first hello carries the screens; the x11 frame arrives in global DIPs', async (t) => {
  const m = make(t);
  m.desktop.create();
  m.desktop.wire();
  await m.desktop.start();
  await flush();

  // was []: the backend had nothing to convert by and passed X pixels through
  const hello = m.sent.find((x) => x.type === 'hello');
  assert.deepEqual(hello.payload.displays, [INFO_1, INFO_2]);

  const frame = m.store.get().session.frame;
  const win = frame.wins.find((w) => w.id === 0x3a00007);
  assert.deepEqual(win.rect, { x: 2000, y: 100, w: 600, h: 400 }); // 3000,150 900x600 px @1.5 -> DIP

  await m.desktop.stop();
  await flush();
  assert.equal(m.clock.pending, 0);
});

test('a screen change tells the agent again, before the frame is re-projected', async (t) => {
  const m = make(t);
  m.desktop.create();
  m.desktop.wire();
  await m.desktop.start();
  await flush();
  const cmds = () => m.sent.filter((x) => x.type === 'displays');
  const before = cmds().length; // the ready replay already said them once

  m.setScreens([SCREEN_1, SCREEN_2, screenOf(3, 3200, 2560, 1440, 1, 0)]);
  m.screenEvents.emit('display-added');
  assert.equal(cmds().length, before + 1, 'the screen change never reached the agent'); // was red
  assert.deepEqual(cmds().at(-1).payload.list, [INFO_1, INFO_2, {
    id: 3, bounds: { x: 3200, y: 0, w: 2560, h: 1440 }, workArea: { x: 3200, y: 0, w: 2560, h: 1440 }, scale: 1,
  }]);
});

test('shellDisplay: the port\'s shape for the agent, Electron\'s own for the legacy shell', (t) => {
  const agent = make(t, { useAgent: true });
  assert.deepEqual(agent.desktop.shellDisplay(), INFO_1);
  const legacy = make(t, { useAgent: false });
  assert.equal(legacy.desktop.shellDisplay(), SCREEN_1); // the very object the legacy screenshot stack reads
});