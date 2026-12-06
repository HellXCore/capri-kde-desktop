'use strict';

// The desktop assembly (app/desktop.js) on fakes, in two halves:
//   * a stand-in agent behind the launcher seam, speaking the real catalog over the memory pair —
//     the identity in the first hello, frames as local-DIP payloads, the confirmed place, the
//     pointer, the stow-shortcut handover, the teardown;
//   * the real agent-main with its real x11 backend on the recorded fixtures, behind the real
//     utility-launcher glue — the screens must reach the agent before its first frame, and again
//     on every change (with an empty list the backend passes X pixels through as DIPs).
// Electron is stood in for in the require cache: launch.js/files.js destructure it at require time.
// A harness that injects its own launcher never reaches the utility process at all.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const { createFakeElectron, installElectronFake } = require('./fakes/fake-electron');
// One installed fake for the whole file: modules loaded by the first test keep the reference.
const { electron, state: shared } = createFakeElectron({});
installElectronFake(electron);

const { createDesktop } = require('../src/main/app/desktop');
const { createStore } = require('../src/main/core/store');
const { startAgent } = require('../src/main/platform/agent/agent-main');
const { createX11Backend } = require('../src/main/platform/agent/backends/x11');
const { selectBackend, createBackend } = require('../src/main/platform/agent/backends');
const { memoryPair } = require('../src/main/platform/agent/transport/memory');
const { createCodec, encode } = require('../src/main/platform/agent/protocol');
const { createFakeClock } = require('./fakes/fake-clock');
const { tools, freshState } = require('./fakes/x11-fixtures');
const { silentLog } = require('./fakes/helpers');

const flush = () => new Promise((r) => setImmediate(r));
const X11 = { server: 'x11', desktop: 'other', plasma: null, ozone: null, kwinUnits: 'system' };
const XWAYLAND = { ...X11, server: 'xwayland', ozone: 'x11' };
const KWIN = { server: 'wayland', desktop: 'kde', plasma: 6, ozone: 'wayland', kwinUnits: 'system' };

// ==========================================================================================
// The assembly with a stand-in agent (was tests/desktop-agent.test.js)
// ==========================================================================================

const DISPLAY_1 = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 }, scaleFactor: 1, size: { width: 1920, height: 1080 } };
const DISPLAY_2 = { id: 2, bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, workArea: { x: 1920, y: 0, width: 1920, height: 1040 }, scaleFactor: 1, size: { width: 1920, height: 1080 } };

function fakeLauncher() {
  const codec = createCodec({ log: { debug() {}, info() {}, warn() {}, error() {} } });
  const seen = { hello: null, cmds: [] };
  let agent = null;
  const hosts = [];
  return {
    seen,
    // Sever the channel from the agent's side: what a killed agent looks like to the shell.
    die() { for (const h of hosts.splice(0)) h.close(); },
    async start() {
      const [host, peer] = memoryPair();
      hosts.push(host);
      agent = peer;
      peer.onMessage((raw) => {
        const msg = codec.read(raw);
        if (!msg) return;
        if (msg.type === 'hello') {
          seen.hello = msg.payload;
          const caps = createBackend(selectBackend(msg.payload.env)).describe();
          peer.send(encode({ kind: 'evt', type: 'ready', payload: { proto: 1, caps } }));
        } else if (msg.kind === 'cmd') {
          seen.cmds.push(msg);
          if (msg.type === 'shutdown') peer.close(); // a real agent lets go when told to stop
        }
      });
      return { transport: host, kill() { host.close(); } };
    },
    emit(type, payload) { agent.send(encode({ kind: 'evt', type, payload })); },
  };
}

async function agentHarness(envFacts) {
  const clock = createFakeClock();
  const launcher = fakeLauncher();
  const { electron: fakeElectron, state: fakeState } = createFakeElectron({ displays: [DISPLAY_1, DISPLAY_2] });
  const cfg = { displayId: null, rest: 'corner' };
  const configRepo = { load: () => cfg, save: (p) => Object.assign(cfg, p), commit: (p) => Object.assign(cfg, p) };
  const store = createStore({ config: {}, session: { env: envFacts, frame: null, devices: { usb: [], plug: null }, windows: null, render: null }, ui: {} });
  const calls = { toggle: 0, commands: [], broadcasts: 0, destroyOnBroadcast: false };
  const host = () => ({
    sendCommand: (name, p) => calls.commands.push({ name, ...p }),
    toggleVisible: () => { calls.toggle += 1; },
    // her window at will-quit: the reference is still there, what it points at is gone
    broadcastConfig: () => {
      calls.broadcasts += 1;
      if (calls.destroyOnBroadcast) throw new TypeError('Object has been destroyed');
    },
    refreshSessionFacts() {},
  });
  const desktop = createDesktop({
    app: { getPath: () => '/tmp', exit() {} },
    BrowserWindow: fakeElectron.BrowserWindow,
    screen: fakeElectron.screen,
    globalShortcut: fakeElectron.globalShortcut,
    nativeTheme: { on() {}, removeListener() {} }, clock, store, configRepo,
    envFacts, dev: false, smoke: false, host, launcher,
  });
  desktop.create();
  desktop.wire();
  const framesSeen = { n: 0 };
  desktop.shell().observe.frames.subscribe(() => { framesSeen.n += 1; });
  await desktop.start();
  await flush();
  return { desktop, launcher, made: fakeState.windows[0], store, state: fakeState, calls, framesSeen, clock };
}

const frame = (over = {}) => ({ rev: 1, fg: 7, dock: false, front: { ai: [], game: null }, wins: [{ id: 7, rect: { x: 100, y: 80, w: 400, h: 300 }, max: false }], self: null, ...over });
const windowsSent = (made) => made.calls
  .filter((c) => c.op === 'send' && c.args[0] === 'windows:update').map((c) => c.args[1]);

test('x11/xwayland: hello carries the displays and the overlay identity (pid, title, X id)', async () => {
  // The KWin script only tunes/raises a window it can tell apart, and the X input shape needs her
  // X id. Said before start(), so the very first hello already carries it — a hello with pid 0 and
  // an empty title means she is never found, and never kept above other windows.
  for (const env of [X11, XWAYLAND]) {
    const { desktop, launcher } = await agentHarness(env);
    const hello = launcher.seen.hello;
    assert.equal(hello.displays.length, 2);
    assert.equal(hello.displays[0].bounds.w, 1920);
    assert.equal(hello.displays[0].scale, 1);
    assert.deepEqual(hello.overlay, { pid: process.pid, title: 'capri-overlay', xid: 0x4400002 });
    await desktop.stop();
  }
});

test('x11: a frame becomes windows:update in local DIPs', async () => {
  const { desktop, launcher, made } = await agentHarness(X11);
  launcher.emit('frame', frame());
  await flush();
  const sent = windowsSent(made);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].wins, [{ id: 7, x: 100, y: 80, w: 400, h: 300, max: false }]);
  assert.equal(sent[0].self, null);
  await desktop.stop();
});

test('x11: moving the overlay re-projections locally, without re-publishing a frame', async () => {
  const { desktop, launcher, made, store, framesSeen } = await agentHarness(X11);
  launcher.emit('frame', frame());
  await flush();
  const rev = store.get().session.frame.rev;
  desktop.moveOverlay(2);
  await flush();
  assert.equal(windowsSent(made).length, 2);
  assert.equal(framesSeen.n, 1);                 // no frame re-read/re-publish
  assert.equal(store.get().session.frame.rev, rev);
  await desktop.stop();
});

test('x11: cursor() is the port pointer; shellDisplay() is DisplayInfo', async () => {
  const { desktop, launcher } = await agentHarness(X11);
  assert.equal(desktop.cursor(), null);
  launcher.emit('pointer', { x: 500, y: 300 });
  await flush();
  assert.deepEqual(desktop.cursor(), { x: 500, y: 300 });
  const d = desktop.shellDisplay();
  assert.equal(d.bounds.w, 1920);
  assert.equal(d.scale, 1);
  await desktop.stop();
});

test('x11: Electron owns the stow shortcut (hotkey:false); stop() frees it', async () => {
  const { desktop, state, calls } = await agentHarness(X11);
  assert.equal(state.shortcuts.has('Ctrl+Alt+C'), true);
  state.shortcuts.get('Ctrl+Alt+C')();
  assert.equal(calls.toggle, 1);
  await desktop.stop();
  assert.equal(state.shortcuts.has('Ctrl+Alt+C'), false);
});

test('x11: zones go to the agent; the client never sets a bounding shape', async () => {
  const { desktop, launcher, made } = await agentHarness(X11);
  desktop.ctl().setZones({ rects: [{ x: 1, y: 2, width: 3, height: 4 }], dpr: 1 });
  await flush();
  assert.ok(launcher.seen.cmds.some((m) => m.type === 'overlay.zones'));
  assert.equal(made.count('setShape'), 0);
  await desktop.stop();
});

test('x11: frames from a restarted agent are accepted (the revision starts over)', async () => {
  const { desktop, launcher, made, store } = await agentHarness(X11);
  launcher.emit('frame', frame({ rev: 500 }));
  await flush();
  assert.equal(store.get().session.frame.rev, 500);
  // The agent's life cycle: down, then up again. Its next picture counts revisions from zero.
  launcher.emit('health', { state: 'degraded', reason: 'the watch is down' });
  launcher.emit('health', { state: 'ready' });
  launcher.emit('frame', frame({ rev: 1, wins: [{ id: 7, rect: { x: 120, y: 90, w: 400, h: 300 }, max: false }] }));
  await flush();
  assert.equal(store.get().session.frame.rev, 1);
  assert.deepEqual(windowsSent(made).at(-1).wins, [{ id: 7, x: 120, y: 90, w: 400, h: 300, max: false }]);
  await desktop.stop();
});

test('x11: a killed agent comes back, and its first frame reaches the renderer', async () => {
  const { desktop, launcher, made, store, clock } = await agentHarness(X11);
  launcher.emit('frame', frame({ rev: 500 }));
  await flush();
  assert.equal(store.get().session.frame.rev, 500);
  launcher.die(); // the channel goes away: the shell is degraded, a retry is scheduled
  await flush();
  assert.equal(desktop.shell().health.last().state, 'degraded');
  clock.advance(250); // the first backoff step: a fresh agent is launched and says ready
  await flush(); await flush(); await flush();
  assert.equal(desktop.shell().health.last().state, 'ready');
  launcher.emit('frame', frame({ rev: 1, wins: [{ id: 7, rect: { x: 120, y: 90, w: 400, h: 300 }, max: false }] }));
  await flush();
  assert.equal(store.get().session.frame.rev, 1);
  assert.deepEqual(windowsSent(made).at(-1).wins, [{ id: 7, x: 120, y: 90, w: 400, h: 300, max: false }]);
  await desktop.stop();
});

test('kwin: toggle input ignores the mouse; the platform owns the shortcut when ready', async () => {
  const { desktop, made, state, launcher } = await agentHarness(KWIN);
  assert.equal(made.last('setIgnoreMouseEvents')?.args[0], true);
  assert.equal(state.shortcuts.has('Ctrl+Alt+C'), false);
  // native Wayland: no X window to shape, and the identity is in the very first hello all the same
  assert.deepEqual(launcher.seen.hello.overlay, { pid: process.pid, title: 'capri-overlay', xid: null });
  await desktop.stop();
});

test('kwin: the compositor-confirmed place rides along as self', async () => {
  const { desktop, launcher, made } = await agentHarness(KWIN);
  launcher.emit('frame', frame({ self: { x: 0, y: 0, w: 1920, h: 1040 } }));
  await flush();
  assert.deepEqual(windowsSent(made)[0].self, { x: 0, y: 0, w: 1920, h: 1040 });
  await desktop.stop();
});

test('kwin: frames from a restarted agent are accepted (the revision starts over)', async () => {
  const { desktop, launcher, made, store, clock } = await agentHarness(KWIN);
  launcher.emit('frame', frame({ rev: 500 }));
  await flush();
  assert.equal(store.get().session.frame.rev, 500);
  launcher.emit('health', { state: 'degraded', reason: 'the watch is down' });
  launcher.emit('health', { state: 'ready' });
  launcher.emit('frame', frame({ rev: 1, wins: [{ id: 7, rect: { x: 120, y: 90, w: 400, h: 300 }, max: false }] }));
  await flush();
  assert.equal(store.get().session.frame.rev, 1);
  assert.deepEqual(windowsSent(made).at(-1).wins, [{ id: 7, x: 120, y: 90, w: 400, h: 300, max: false }]);
  await desktop.stop();
  assert.equal(clock.pending, 0); // the pointer watchdog must not outlive the desktop
});

test('kwin: a killed agent comes back, and its first frame reaches the renderer', async () => {
  const { desktop, launcher, made, store, clock } = await agentHarness(KWIN);
  launcher.emit('frame', frame({ rev: 500 }));
  await flush();
  assert.equal(store.get().session.frame.rev, 500);
  launcher.die();
  await flush();
  assert.equal(desktop.shell().health.last().state, 'degraded');
  clock.advance(250);
  await flush(); await flush(); await flush();
  assert.equal(desktop.shell().health.last().state, 'ready');
  launcher.emit('frame', frame({ rev: 1, wins: [{ id: 7, rect: { x: 120, y: 90, w: 400, h: 300 }, max: false }] }));
  await flush();
  assert.equal(store.get().session.frame.rev, 1);
  assert.deepEqual(windowsSent(made).at(-1).wins, [{ id: 7, x: 120, y: 90, w: 400, h: 300, max: false }]);
  await desktop.stop();
  assert.equal(clock.pending, 0); // one watchdog per ready, none after stop
});

// Quitting: the shell says 'stopped' from inside stop(), before it unsubscribes anyone. Her window
// is already destroyed by then, so a subscriber that broadcasts unconditionally throws out of
// will-quit. The port's mechanics are pinned on FakeShell (tests/golden/availability.test.js);
// this is the desktop's own guard, exercised rather than read off its source.
test('quit: the shell teardown never broadcasts to her (possibly destroyed) window', async () => {
  const { desktop, calls } = await agentHarness(X11);
  const before = calls.broadcasts;
  assert.ok(before > 0, 'the ready broadcast never happened');
  calls.destroyOnBroadcast = true;
  await desktop.stop(); // 'stopped' must not reach broadcastConfig
  assert.equal(calls.broadcasts, before);
});

// ==========================================================================================
// The screens, through the real agent and its x11 backend (was tests/desktop-displays.test.js)
// ==========================================================================================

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
// no frame, no CSD shadow. The golden conversion (tests/geometry.test.js): {2000, 100, 600, 400} DIP.
function stateOnSecondMonitor() {
  const state = freshState();
  state.tree = state.tree.replace('2000x1200+-40+-30  +-40+-30', '900x600+3000+150  +3000+150');
  state.props[0x3a00007] = state.props[0x3a00007]
    .replace('_NET_WM_STATE_MAXIMIZED_VERT, _NET_WM_STATE_MAXIMIZED_HORZ, _NET_WM_STATE_FOCUSED', '_NET_WM_STATE_FOCUSED')
    .replace('_GTK_FRAME_EXTENTS(CARDINAL) = 40, 40, 30, 90', '_GTK_FRAME_EXTENTS:  not found.');
  return state;
}

function x11Harness(t) {
  const clock = createFakeClock();
  const fixture = stateOnSecondMonitor();
  const store = createStore({
    config: {},
    session: { env: X11, frame: null, devices: { usb: [], plug: null }, windows: null, render: null },
    ui: {},
  });
  const cfg = { displayId: null, rest: 'corner' };
  const configRepo = { load: () => cfg, save: (p) => Object.assign(cfg, p) };
  shared.reset();
  shared.displays = [SCREEN_1, SCREEN_2];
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
  shared.fork = () => {
    const child = new EventEmitter();
    let deliver = null;
    const agent = startAgent({
      transport: {
        send: (m) => queueMicrotask(() => child.emit('message', m)),
        onMessage: (fn) => { deliver = fn; },
        onClose: () => {},
        close: () => {},
      },
      clock, log: silentLog, exec: tools(fixture),
      backends: { x11: () => createX11Backend({ preferTools: true }) },
      onExit: () => child.emit('exit', 0), // a real child's let-go is an exit the host's channel sees
    });
    child.postMessage = (m) => { sent.push(m); deliver(m); };
    child.kill = () => { void agent.stop(); };
    return child;
  };

  const desktop = createDesktop({
    app: electron.app,
    BrowserWindow: electron.BrowserWindow,
    screen: electron.screen,
    globalShortcut, nativeTheme: null,
    clock, store, configRepo, envFacts: X11,
    dev: false, smoke: false, host: () => host,
  });
  t.after(async () => { await desktop.stop(); await flush(); });
  return { desktop, store, clock, sent, screenEvents: shared.screenEvents, setScreens: (l) => { shared.displays = l; } };
}

test('the first hello carries the screens; the x11 frame arrives in global DIPs', async (t) => {
  const m = x11Harness(t);
  m.desktop.create();
  m.desktop.wire();
  await m.desktop.start();
  await flush();

  // was []: the backend had nothing to convert by and passed X pixels through
  const hello = m.sent.find((x) => x.type === 'hello');
  assert.deepEqual(hello.payload.displays, [INFO_1, INFO_2]);

  const picture = m.store.get().session.frame;
  const win = picture.wins.find((w) => w.id === 0x3a00007);
  assert.deepEqual(win.rect, { x: 2000, y: 100, w: 600, h: 400 }); // 3000,150 900x600 px @1.5 -> DIP

  await m.desktop.stop();
  await flush();
  assert.equal(m.clock.pending, 0);
});

test('a screen change tells the agent again, before the frame is re-projected', async (t) => {
  const m = x11Harness(t);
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

test('shellDisplay: the port\'s shape (DisplayInfo), always', (t) => {
  const m = x11Harness(t);
  assert.deepEqual(m.desktop.shellDisplay(), INFO_1);
});