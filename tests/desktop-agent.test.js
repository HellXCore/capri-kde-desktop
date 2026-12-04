'use strict';

// D5 characterization: the collapsed desktop assembly (agent-only) keeps the behaviour the
// useAgent:true branch had — displays in the hello, local re-projection on move (no frame re-read),
// the pointer from the port, the DisplayInfo shape for screenshots, the stow-shortcut handover,
// and no client-side bounding shape. Runs without Electron: a fake launcher pairs the real
// AgentShell with an in-process agent over the memory transport.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createStore } = require('../src/main/core/store');
const { createDesktop } = require('../src/main/app/desktop');
const { memoryPair } = require('../src/main/platform/agent/transport/memory');
const { createCodec, encode } = require('../src/main/platform/agent/protocol');
const { selectBackend, createBackend } = require('../src/main/platform/agent/backends');
const { createFakeClock } = require('./fakes/fake-clock');
const { createFakeWindow } = require('./fakes/fake-window');

const settle = () => new Promise((r) => setImmediate(r));
const X11 = { server: 'x11', desktop: 'other', plasma: null, ozone: null, kwinUnits: 'system' };
const KWIN = { server: 'wayland', desktop: 'kde', plasma: 6, ozone: 'wayland', kwinUnits: 'system' };

function fakeLauncher() {
  const codec = createCodec({ log: { debug() {}, info() {}, warn() {}, error() {} } });
  const seen = { hello: null, cmds: [] };
  let agent = null;
  return {
    seen,
    async start() {
      const [host, peer] = memoryPair();
      agent = peer;
      peer.onMessage((raw) => {
        const msg = codec.read(raw);
        if (!msg) return;
        if (msg.type === 'hello') {
          seen.hello = msg.payload;
          const caps = createBackend(selectBackend(msg.payload.env)).describe();
          peer.send(encode({ kind: 'evt', type: 'ready', payload: { proto: 1, caps } }));
        } else if (msg.kind === 'cmd') seen.cmds.push(msg);
      });
      return { transport: host, kill() { host.close(); } };
    },
    emit(type, payload) { agent.send(encode({ kind: 'evt', type, payload })); },
  };
}

async function setup(envFacts) {
  const clock = createFakeClock();
  const launcher = fakeLauncher();
  let made = null;
  function BrowserWindow(opts) {
    made = createFakeWindow(opts);
    made.win.getNativeWindowHandle = () => { const b = Buffer.alloc(8); b.writeUInt32LE(0x4400002, 0); return b; };
    return made.win;
  }
  const displays = [
    { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 }, scaleFactor: 1, size: { width: 1920, height: 1080 } },
    { id: 2, bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, workArea: { x: 1920, y: 0, width: 1920, height: 1040 }, scaleFactor: 1, size: { width: 1920, height: 1080 } },
  ];
  const screen = { getAllDisplays: () => displays, getPrimaryDisplay: () => displays[0], getDisplayNearestPoint: () => displays[0], on() {}, removeListener() {} };
  const cfg = { displayId: null, rest: 'corner' };
  const configRepo = { load: () => cfg, save: (p) => Object.assign(cfg, p), commit: (p) => Object.assign(cfg, p) };
  const store = createStore({ config: {}, session: { env: envFacts, frame: null, devices: { usb: [], plug: null }, windows: null, render: null }, ui: {} });
  const registered = new Map();
  const globalShortcut = { register: (a, fn) => (registered.set(a, fn), true), unregister: (a) => registered.delete(a), isRegistered: (a) => registered.has(a) };
  const calls = { toggle: 0, commands: [] };
  const host = () => ({ sendCommand: (name, p) => calls.commands.push({ name, ...p }), toggleVisible: () => { calls.toggle += 1; }, broadcastConfig() {}, refreshSessionFacts() {} });
  const desktop = createDesktop({
    app: { getPath: () => '/tmp', exit() {} }, BrowserWindow, screen, globalShortcut,
    nativeTheme: { on() {}, removeListener() {} }, clock, store, configRepo,
    envFacts, dev: false, smoke: false, host, launcher,
  });
  desktop.create();
  desktop.wire();
  const framesSeen = { n: 0 };
  desktop.shell().observe.frames.subscribe(() => { framesSeen.n += 1; });
  await desktop.start();
  await settle();
  return { desktop, launcher, made, store, registered, calls, framesSeen };
}

const frame = (over = {}) => ({ rev: 1, fg: 7, dock: false, front: { ai: [], game: null }, wins: [{ id: 7, rect: { x: 100, y: 80, w: 400, h: 300 }, max: false }], self: null, ...over });
const windowsSent = (made) => made.calls
.filter((c) => c.op === 'send' && c.args[0] === 'windows:update').map((c) => c.args[1]);

test('x11: hello carries DisplayInfo displays and the overlay identity', async () => {
  const { desktop, launcher } = await setup(X11);
  const hello = launcher.seen.hello;
  assert.equal(hello.displays.length, 2);
  assert.equal(hello.displays[0].bounds.w, 1920);
  assert.equal(hello.displays[0].scale, 1);
  assert.equal(hello.overlay.title, 'capri-overlay');
  assert.equal(hello.overlay.xid, 0x4400002);
  await desktop.stop();
});

test('x11: a frame becomes windows:update in local DIPs', async () => {
  const { desktop, launcher, made } = await setup(X11);
  launcher.emit('frame', frame());
  await settle();
  const sent = windowsSent(made);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].wins, [{ id: 7, x: 100, y: 80, w: 400, h: 300, max: false }]);
  assert.equal(sent[0].self, null);
  await desktop.stop();
});

test('x11: moving the overlay re-projections locally, without re-publishing a frame', async () => {
  const { desktop, launcher, made, store, framesSeen } = await setup(X11);
  launcher.emit('frame', frame());
  await settle();
  const rev = store.get().session.frame.rev;
  desktop.moveOverlay(2);
  await settle();
  assert.equal(windowsSent(made).length, 2);
  assert.equal(framesSeen.n, 1);                 // no frame re-read/re-publish
  assert.equal(store.get().session.frame.rev, rev);
  await desktop.stop();
});

test('x11: cursor() is the port pointer; shellDisplay() is DisplayInfo', async () => {
  const { desktop, launcher } = await setup(X11);
  assert.equal(desktop.cursor(), null);
  launcher.emit('pointer', { x: 500, y: 300 });
  await settle();
  assert.deepEqual(desktop.cursor(), { x: 500, y: 300 });
  const d = desktop.shellDisplay();
  assert.equal(d.bounds.w, 1920);
  assert.equal(d.scale, 1);
  await desktop.stop();
});

test('x11: Electron owns the stow shortcut (hotkey:false); stop() frees it', async () => {
  const { desktop, registered, calls } = await setup(X11);
  assert.equal(registered.has('Ctrl+Alt+C'), true);
  registered.get('Ctrl+Alt+C')();
  assert.equal(calls.toggle, 1);
  await desktop.stop();
  assert.equal(registered.has('Ctrl+Alt+C'), false);
});

test('x11: zones go to the agent; the client never sets a bounding shape', async () => {
  const { desktop, launcher, made } = await setup(X11);
  desktop.ctl().setZones({ rects: [{ x: 1, y: 2, width: 3, height: 4 }], dpr: 1 });
  await settle();
  assert.ok(launcher.seen.cmds.some((m) => m.type === 'overlay.zones'));
  assert.equal(made.count('setShape'), 0);
  await desktop.stop();
});

test('kwin: toggle input ignores the mouse; the platform owns the shortcut when ready', async () => {
  const { desktop, made, registered } = await setup(KWIN);
  assert.equal(made.last('setIgnoreMouseEvents')?.args[0], true);
  assert.equal(registered.has('Ctrl+Alt+C'), false);
  await desktop.stop();
});

test('kwin: the compositor-confirmed place rides along as self', async () => {
  const { desktop, launcher, made } = await setup(KWIN);
  launcher.emit('frame', frame({ self: { x: 0, y: 0, w: 1920, h: 1040 } }));
  await settle();
  assert.deepEqual(windowsSent(made)[0].self, { x: 0, y: 0, w: 1920, h: 1040 });
  await desktop.stop();
});