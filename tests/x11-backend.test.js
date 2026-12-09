'use strict';

// The agent's x11 backend (S4-T4): parsing and geometry parity with the legacy watcher on the
// same fixtures — frozen as data before the legacy removal (D4: golden/fixtures/x11-parity.json) —
// the watch's recovery (no give-up latch), the input shape, the backend's report and commands,
// and the whole thing over the agent protocol in one process.

const test = require('node:test');
const assert = require('node:assert/strict');
const ewmh = require('../src/main/platform/agent/backends/x11/ewmh');
const { snapshotToDip } = require('../src/main/platform/agent/backends/x11/geometry');
const { createX11Watch, FAIL_LIMIT } = require('../src/main/platform/agent/backends/x11/watch');
const { createShape, toDevice } = require('../src/main/platform/agent/backends/x11/shape');
const { createX11Backend, describeX11 } = require('../src/main/platform/agent/backends/x11/index');
const { createNativeX11 } = require('../src/main/platform/agent/backends/x11/native');
const { createFakeClock } = require('./fakes/fake-clock');
const { ROOT, TREE, PROPS, DISPLAYS, tools, freshState, infosOf } = require('./fakes/x11-fixtures');
const { startAgent } = require('../src/main/platform/agent/agent-main');
const { memoryPair } = require('../src/main/platform/agent/transport/memory');
const { encode } = require('../src/main/platform/agent/protocol');
const { silentLog } = require('./fakes/helpers'); 

const env = (server, desktop) => ({ server, desktop, plasma: desktop === 'kde' ? 6 : null, ozone: null, kwinUnits: 'system' });

// The recorded fixtures above as the old parser and the old adapter read them.
// Window ids in hex — the numbers the fixtures print.
const ROOT_INFO = {
  active: 0x3a00007,
  stacking: [0x4400002, 0x3a00007, 0x2400006, 0x2c00001, 0x1e00004, 0x1a00003],
  desktop: 1,
};
const TREE_RECTS = {
  [0x1a00003]: { x: 0, y: 0, w: 1920, h: 1080 },
  [0x1c0000a]: { x: 0, y: 0, w: 1920, h: 1080 },
  [0x1e00004]: { x: 101, y: 87, w: 800, h: 600 },
  [0x2c00001]: { x: 0, y: 0, w: 1920, h: 32 },
  [0x1c0000c]: { x: 300, y: 200, w: 1022, h: 768 },
  [0x2400006]: { x: 311, y: 257, w: 1000, h: 700 },
  [0x3a00007]: { x: -40, y: -30, w: 2000, h: 1200 },
  [0x4400002]: { x: 0, y: 32, w: 1920, h: 1048 },
  [0x5000001]: { x: 50, y: 50, w: 120, h: 30 },
};
const WINDOW_INFOS = {
  [0x1a00003]: { types: ['DESKTOP'], state: [], desktop: ewmh.ALL_DESKTOPS, frame: null, csd: null, pid: 900 },
  [0x1e00004]: { types: ['NORMAL'], state: ['FOCUSED'], desktop: 1, frame: { left: 1, right: 1, top: 37, bottom: 1 }, csd: null, pid: 1200 },
  [0x2400006]: { types: ['NORMAL'], state: ['HIDDEN'], desktop: 1, frame: { left: 11, right: 11, top: 57, bottom: 11 }, csd: null, pid: 1300 },
  [0x2c00001]: { types: ['DOCK'], state: ['STICKY', 'SKIP_TASKBAR'], desktop: ewmh.ALL_DESKTOPS, frame: null, csd: null, pid: 950 },
  [0x3a00007]: { types: ['NORMAL'], state: ['MAXIMIZED_VERT', 'MAXIMIZED_HORZ', 'FOCUSED'], desktop: 1, frame: { left: 0, right: 0, top: 0, bottom: 0 }, csd: { left: 40, right: 40, top: 30, bottom: 90 }, pid: 1400 },
  [0x4400002]: { types: ['NORMAL'], state: ['ABOVE', 'SKIP_TASKBAR'], desktop: 1, frame: { left: 0, right: 0, top: 0, bottom: 0 }, csd: null, pid: 4242 },
};
// the browser maximized (its CSD shadow taken off), then the terminal with the title bar she sits on
const SNAPSHOT = {
  fg: 0x3a00007, taskbar: false, ai: [], game: null, usb: [], plug: null,
  wins: [
    { id: 0x3a00007, x: 0, y: 0, w: 1920, h: 1080, max: true },
    { id: 0x1e00004, x: 100, y: 50, w: 802, h: 638, max: false },
  ],
};
const frameOf = (rev, terminalX) => ({
  rev, fg: 0x3a00007, dock: false, front: { ai: [], game: null },
  wins: [
    { id: 0x3a00007, rect: { x: 0, y: 0, w: 1920, h: 1080 }, max: true },
    { id: 0x1e00004, rect: { x: terminalX, y: 50, w: 802, h: 638 }, max: false },
  ],
  self: null,
});
const FRAMES = [frameOf(1, 100), frameOf(2, 200)]; // the recorded move: the terminal 100 px right

const flush = () => new Promise((r) => setImmediate(r));

// ---------- parsing parity: the frozen legacy answers ----------

test('ewmh: parseRoot/parseWindow/parseTree/buildSnapshot equal the frozen legacy answers', () => {
  assert.deepEqual(ewmh.parseRoot(ROOT), ROOT_INFO);
  assert.deepEqual(Object.fromEntries(ewmh.parseTree(TREE)), TREE_RECTS);
  for (const id of Object.keys(PROPS)) {
    assert.deepEqual(ewmh.parseWindow(PROPS[id]), WINDOW_INFOS[id], id);
  }
  const args = { root: ewmh.parseRoot(ROOT), infos: infosOf(ewmh), rects: ewmh.parseTree(TREE), self: { id: 0x4400002 } };
  const snap = ewmh.buildSnapshot(args);
  assert.deepEqual(snap, SNAPSHOT);
  assert.deepEqual(Object.keys(snap).sort(), ['ai', 'fg', 'game', 'plug', 'taskbar', 'usb', 'wins']);
});

// [name, snapshot, displays, expected wins] — everything but the windows rides along untouched
const DIP_CASES = [
  ['fixtures', SNAPSHOT, DISPLAYS, SNAPSHOT.wins],
  ['mixed-scales', {
    fg: 7, taskbar: false, ai: ['chatgpt'], game: null, usb: [], plug: null,
    wins: [{ id: 7, x: 300, y: 150, w: 900, h: 600, max: false }, { id: 8, x: 3000, y: 150, w: 900, h: 600, max: true }],
  }, DISPLAYS, [
    { id: 7, x: 300, y: 150, w: 900, h: 600, max: false },
    { id: 8, x: 2000, y: 100, w: 600, h: 400, max: true },
  ]],
  ['fractions', {
    fg: 0, taskbar: false, ai: [], game: null, usb: [], plug: null,
    wins: [{ id: 1, x: 100, y: 100, w: 300, h: 200, max: false }],
  }, [{ id: 1, bounds: { x: 0, y: 0, w: 1280, h: 720 }, workArea: { x: 0, y: 0, w: 1280, h: 720 }, scale: 1.5 }],
  [{ id: 1, x: 100 / 1.5, y: 100 / 1.5, w: 200, h: 200 / 1.5, max: false }]],
  ['native', {
    fg: 3, taskbar: false, ai: [], game: null, usb: [], plug: null,
    wins: [{ id: 3, x: 1.5, y: 2.5, w: 3, h: 4, max: false }],
  }, null, [{ id: 3, x: 1.5, y: 2.5, w: 3, h: 4, max: false }]],
];

test('geometry: snapshotToDip equals the frozen adapter conversion (fractions, mixed scales, native)', () => {
  for (const [name, snap, displays, wins] of DIP_CASES) {
    assert.deepEqual(snapshotToDip(snap, displays), { ...snap, wins }, name);
  }
  // the scaled pair from the retired x11 suite: two monitors at 150 %, fractional DIP bounds
  const d = (x, w, h) => ({ id: 1, bounds: { x, y: 0, w, h }, workArea: { x, y: 0, w, h }, scale: 1.5 });
  assert.deepEqual(snapshotToDip({
    fg: 0, taskbar: false, ai: [], game: null, usb: [], plug: null,
    wins: [{ id: 9, x: 2100, y: 150, w: 600, h: 300, max: false }],
  }, [d(0, 1920 / 1.5, 720), d(1920 / 1.5, 2560 / 1.5, 960)]).wins,
  [{ id: 9, x: 1400, y: 100, w: 400, h: 200, max: false }]);
});

// ---------- the watch: frames, dedup, recovery ----------

function watchHarness({ preferTools = true, nativeFactory } = {}) {
  const clock = createFakeClock();
  const state = freshState();
  const frames = [];
  const failures = [];
  const watch = createX11Watch({
    exec: tools(state), clock, log: silentLog,
    self: () => ({ id: 0x4400002 }),
    onSnapshot: (s) => frames.push(s),
    onFailed: (e) => failures.push(e),
    preferTools, nativeFactory,
  });
  return { clock, state, frames, failures, watch };
}

test('watch: first snapshot, dedup, a moved window is a new snapshot', async () => {
  const h = watchHarness();
  const session = await h.watch.start();
  await flush();
  assert.equal(h.frames.length, 1);
  assert.deepEqual(h.frames[0].wins.map((w) => w.id), [0x3a00007, 0x1e00004]);
  h.clock.advance(250); await flush();
  assert.equal(h.frames.length, 1); // nothing changed
  h.state.tree = TREE.replace('+101+87', '+201+87');
  h.clock.advance(250); await flush();
  assert.equal(h.frames.length, 2);
  assert.equal(h.frames[1].wins.find((w) => w.id === 0x1e00004).x, 200);
  await h.watch.stop(session);
  assert.equal(h.clock.pending, 0);
});

test('watch: a run of failures is failed, not latched — the supervisor can reconnect', async () => {
  const clock = createFakeClock();
  const state = freshState();
  const frames = [];
  const failures = [];
  let down = false;
  const exec = async (cmd, args) => {
    if (down) throw Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' });
    return tools(state)(cmd, args);
  };
  const watch = createX11Watch({
    exec, clock, log: silentLog, self: () => ({ id: 0x4400002 }),
    onSnapshot: (s) => frames.push(s), onFailed: (e) => failures.push(e), preferTools: true,
  });
  const session = await watch.start();
  await flush();
  assert.equal(frames.length, 1);
  down = true;
  for (let i = 0; i < FAIL_LIMIT; i++) { clock.advance(250); await flush(); }
  assert.equal(failures.length, 1); // failed once, at the limit — not a permanent stop
  await watch.stop(session);
  // a fresh session (what supervise() starts after the backoff) reads again
  down = false;
  const again = await watch.start();
  await flush();
  assert.equal(frames.length, 2);
  await watch.stop(again);
  assert.equal(clock.pending, 0);
});

test('watch: a missing tool fails the component (ENOENT), recovery is a fresh start', async () => {
  const clock = createFakeClock();
  const failures = [];
  const watch = createX11Watch({
    exec: async () => { throw Object.assign(new Error('spawn xprop ENOENT'), { code: 'ENOENT' }); },
    clock, log: silentLog, onSnapshot() {}, onFailed: (e) => failures.push(e), preferTools: true,
  });
  await assert.rejects(watch.start(), (e) => e.code === 'ENOENT');
  assert.equal(clock.pending, 0);
});

test('watch: no EWMH window manager is a typed start failure, retried by the supervisor', async () => {
  const clock = createFakeClock();
  const watch = createX11Watch({
    exec: async (cmd) => (cmd === 'xwininfo' ? TREE : '_NET_CLIENT_LIST_STACKING:  not found.\n'),
    clock, log: silentLog, onSnapshot() {}, onFailed() {}, preferTools: true,
  });
  await assert.rejects(watch.start(), (e) => e.code === 'no-ewmh');
});

// ---------- the native reads, on a stand-in connection ----------

function fakeNative() {
  const calls = [];
  const rec = (op) => (...a) => { calls.push([op, ...a]); };
  const bindings = {
    koffi: { decode: () => [] },
    XOpenDisplay: () => 'display',
    XCloseDisplay: rec('close'),
    XDefaultRootWindow: () => 1,
    XInternAtom: (d, n) => n.length,
    XGetWindowProperty: () => 1,
    XGetGeometry: () => 1,
    XTranslateCoordinates: () => 1,
    XFree: rec('free'),
    XSync: rec('sync'),
    XSetErrorHandler: rec('handler'),
    trap: 'trap',
  };
  return { bindings, calls };
}

test('native: a connection is opened per instance and closed with it; the trap is set/restored', () => {
  const f = fakeNative();
  const n = createNativeX11({ log: silentLog, load: () => f.bindings });
  assert.ok(n);
  n.begin(); n.end();
  assert.ok(f.calls.some(([op]) => op === 'handler'));
  n.close();
  assert.ok(f.calls.some(([op]) => op === 'close'));
});

test('native: unavailable bindings return null (the watch keeps the tools)', () => {
  assert.equal(createNativeX11({ log: silentLog, load: () => false }), null);
});

// ---------- the input shape ----------

function fakeShape() {
  const calls = [];
  const bindings = {
    XOpenDisplay: () => 'display',
    XCloseDisplay: (...a) => calls.push(['close', ...a]),
    XFlush: (...a) => calls.push(['flush', ...a]),
    XShapeQueryExtension: () => 1,
    XShapeCombineRectangles: (...a) => calls.push(['combine', ...a]),
  };
  return { bindings, calls };
}

test('shape: rects scaled to window pixels, deduped, empty is an empty region', () => {
  const f = fakeShape();
  const shape = createShape({ log: silentLog, load: () => f.bindings });
  assert.ok(shape);
  shape.set(0x4400002, [{ x: 10.4, y: 20.6, width: 30.5, height: 40.5 }], 2);
  const combine = f.calls.filter(([op]) => op === 'combine');
  assert.equal(combine.length, 1);
  // the recorder prepends 'combine': [op, display, xid, kind, xOff, yOff, rects, count, op, ordering]
  assert.deepEqual(combine[0][6], [{ x: 20, y: 41, width: 62, height: 82 }]);
  shape.set(0x4400002, [{ x: 10.4, y: 20.6, width: 30.5, height: 40.5 }], 2);
  assert.equal(f.calls.filter(([op]) => op === 'combine').length, 1); // same: not sent again
  shape.set(0x4400002, [], 1);
  const last = f.calls.filter(([op]) => op === 'combine').at(-1);
  assert.equal(last[7], 0); // count 0: the whole window is click-through
  shape.close();
  assert.ok(f.calls.some(([op]) => op === 'close'));
});

test('shape: toDevice drops empties and covers the edges', () => {
  assert.deepEqual(toDevice([{ x: 0, y: 0, width: 0, height: 10 }, { x: 1, y: 1, width: 2, height: 2 }], 1),
    [{ x: 1, y: 1, width: 2, height: 2 }]);
});

// ---------- the backend: report, commands, frames over the protocol ----------

test('backend: the x11 with no input shape says passthrough once started', async () => {
  const b = createX11Backend({ preferTools: true, shapeFactory: () => null });
  await b.start({ env: env('x11', 'other'), exec: async () => '', clock: { now: Date.now, setTimeout, clearTimeout, setInterval, clearInterval }, log: { debug() {}, warn() {}, info() {}, error() {} }, identity: () => ({}), emit() {}, displays: () => [] });
  assert.equal(b.describe().overlay.input, 'passthrough');
  await b.stop();
});

test('backend: the x11 report is the tier-1 fact; commands are typed', async () => {
  const caps = describeX11();
  assert.equal(caps.backend, 'x11');
  assert.equal(caps.tier, 1);
  assert.equal(caps.windows, true);
  assert.equal(caps.pointer, false);
  assert.deepEqual(caps.overlay, { place: 'client', stacking: 'client', focus: 'client', input: 'xshape' });
  const b = createX11Backend({ preferTools: true });
  const events = [];
  const clock = createFakeClock();
  const state = freshState();
  await b.start({
    env: { server: 'x11', desktop: 'other', plasma: null, ozone: null },
    clock, log: silentLog, exec: tools(state),
    connectBus: async () => { throw new Error('no bus'); },
    displays: () => DISPLAYS,
    identity: () => ({ pid: 4242, title: 'capri-overlay', xid: null }),
    emit: (type, payload) => events.push([type, payload]),
  });
  assert.deepEqual(events[0], ['health', { state: 'degraded', reason: 'the x11 watch is starting' }]);
  await flush();
  assert.ok(events.some(([t, p]) => t === 'health' && p.state === 'ready'));
  assert.ok(events.some(([t]) => t === 'frame'));
  assert.equal(await b.command('overlay.focus', { on: true }), null);
  assert.equal(await b.command('observe.workArea', { displayId: 1 }), null);
  await assert.rejects(b.command('os.media', { action: 'pause' }), { code: 'unsupported' });
  await b.stop();
  assert.equal(clock.pending, 0);
});

test('backend: zones before the identity are ignored; with an XID they reach the shape', async () => {
  const b = createX11Backend({ preferTools: true, shapeFactory: () => null });
  const clock = createFakeClock();
  const state = freshState();
  let xid = null;
  const setCalls = [];
  await b.start({
    env: { server: 'x11', desktop: 'other', plasma: null, ozone: null },
    clock, log: silentLog, exec: tools(state),
    connectBus: async () => { throw new Error('no bus'); },
    displays: () => DISPLAYS,
    identity: () => ({ pid: 4242, title: 'capri-overlay', xid }),
    emit() {},
  });
  await b.command('overlay.zones', { rects: [{ x: 0, y: 0, w: 10, h: 10 }], dpr: 1 }); // no xid: ignored
  xid = 0x4400002;
  // a shape factory that records
  const b2 = createX11Backend({ preferTools: true, shapeFactory: () => ({ set: (...a) => setCalls.push(a), close() {} }) });
  await b2.start({
    env: { server: 'x11', desktop: 'other', plasma: null, ozone: null },
    clock, log: silentLog, exec: tools(state),
    connectBus: async () => { throw new Error('no bus'); },
    displays: () => DISPLAYS,
    identity: () => ({ pid: 4242, title: 'capri-overlay', xid: 0x4400002 }),
    emit() {},
  });
  await b2.command('overlay.zones', { rects: [{ x: 1, y: 2, w: 3, h: 4 }], dpr: 2 });
  assert.equal(setCalls.length, 1);
  assert.deepEqual(setCalls[0][1], [{ x: 1, y: 2, width: 3, height: 4 }]); // the shape service's ZoneRect
  await b.stop();
  await b2.stop();
});

// ---------- frame parity with the legacy pipeline ----------

test('frames: the agent backend equals the frozen LegacyShell feed on the same fixtures', async () => {
  const state = freshState();
  const clock = createFakeClock();
  const events = [];
  const backend = createX11Backend({ preferTools: true });
  await backend.start({
    env: { server: 'x11', desktop: 'other', plasma: null, ozone: null },
    clock, log: silentLog, exec: tools(state),
    connectBus: async () => { throw new Error('no bus'); },
    displays: () => DISPLAYS,
    identity: () => ({ pid: 4242, title: 'capri-overlay', xid: 0x4400002 }),
    emit: (type, payload) => events.push([type, payload]),
  });
  await flush();

  // the recorded move: the terminal one hundred pixels to the right
  state.tree = TREE.replace('+101+87', '+201+87');
  clock.advance(250); await flush();

  const agentFrames = events.filter(([t]) => t === 'frame').map(([, f]) => f);
  assert.deepEqual(agentFrames, FRAMES);
  await backend.stop();
});

// ---------- scenarios transferred from the legacy watcher suite ----------

test('watch: a window closing between the two calls is left out, not fatal', async () => {
  const h = watchHarness();
  delete h.state.props[0x1e00004]; // gone between the tree read and the property read
  const session = await h.watch.start();
  await flush();
  assert.deepEqual(h.frames[0].wins.map((w) => w.id), [0x3a00007]);
  assert.equal(h.failures.length, 0);
  await h.watch.stop(session);
  assert.equal(h.clock.pending, 0);
});

test('watch: failures in a row only count until a poll works again', async () => {
  const clock = createFakeClock();
  const state = freshState();
  const failures = [];
  let fail = 0;
  const watch = createX11Watch({
    exec: async (cmd, args) => {
      if (cmd === 'xwininfo' && fail-- > 0) throw Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' });
      return tools(state)(cmd, args);
    },
    clock, log: silentLog, self: () => ({ id: 0x4400002 }),
    onSnapshot() {}, onFailed: (e) => failures.push(e), preferTools: true,
  });
  const session = await watch.start();
  await flush();
  for (let round = 0; round < 2; round++) {
    fail = FAIL_LIMIT - 1; // one short of the limit, twice: a good poll between resets the count
    for (let i = 0; i < FAIL_LIMIT - 1; i++) { clock.advance(250); await flush(); }
    clock.advance(250); await flush(); // the good poll
  }
  assert.deepEqual(failures, []);
  await watch.stop(session);
  assert.equal(clock.pending, 0);
});

// ---------- the whole agent, in one process ----------

test('agent: hello selects x11, ready carries its report, a frame crosses, shutdown is clean', async () => {
  const clock = createFakeClock();
  const [host, far] = memoryPair();
  const seen = [];
  host.onMessage((raw) => seen.push(raw));
  const state = freshState();
  const exits = [];
  const agent = startAgent({
    transport: far, clock, log: silentLog,
    exec: tools(state),
    backends: { x11: () => createX11Backend({ preferTools: true }) },
    onExit: () => exits.push(1),
  });
  host.send(encode({
    kind: 'cmd', type: 'hello',
    payload: {
      env: { server: 'x11', desktop: 'other', plasma: null, ozone: null, kwinUnits: 'system' },
      displays: DISPLAYS,
      overlay: { pid: 4242, title: 'capri-overlay', xid: 0x4400002 },
    },
  }));
  await flush(); await flush();
  const ready = seen.find((m) => m.type === 'ready');
  assert.equal(ready.payload.caps.backend, 'x11');
  assert.ok(seen.some((m) => m.type === 'frame' && m.payload.wins.length));
  host.send(encode({ kind: 'cmd', type: 'shutdown', payload: {} }));
  await flush();
  assert.deepEqual(exits, [1]);
  assert.equal(clock.pending, 0);
  void agent;
});

test('ewmh: the fixtures read closely — headers, missing atoms, -notype, window ids', () => {
  const p = ewmh.parseXprop(`${ROOT}_NET_WM_STATE(ATOM) =\n_GTK_FRAME_EXTENTS:  not found.\n`);
  assert.deepEqual(p._NET_ACTIVE_WINDOW, ['0x3a00007']);
  assert.equal(p._NET_CLIENT_LIST_STACKING.length, 6);
  assert.deepEqual(p._NET_CURRENT_DESKTOP, ['1']);
  assert.deepEqual(p._NET_WM_STATE, []);
  assert.equal(p._GTK_FRAME_EXTENTS, null);
  const notype = ewmh.parseXprop('_NET_ACTIVE_WINDOW: window id # 0x0\n_NET_FRAME_EXTENTS = 2, 2, 30, 2\n');
  assert.deepEqual(notype._NET_FRAME_EXTENTS, ['2', '2', '30', '2']);
  assert.equal(ewmh.xid(notype._NET_ACTIVE_WINDOW[0]), null); // no window in front
  assert.equal(ewmh.xid('0x3a00007'), 0x3a00007);
  assert.equal(ewmh.xid('nope'), null);
  assert.equal(ewmh.parseRoot('_NET_ACTIVE_WINDOW:  not found.\n_NET_CLIENT_LIST_STACKING:  not found.\n'), null);
  assert.equal(ewmh.parseRoot(''), null);
  assert.deepEqual(ewmh.parseRoot('_NET_CLIENT_LIST_STACKING(WINDOW): window id #\n').stacking, []);
  assert.deepEqual(ewmh.parseWindow('_NET_WM_WINDOW_TYPE:  not found.\n'),
    { types: [], state: [], desktop: null, frame: null, csd: null, pid: null });
  const rects = ewmh.parseTree(TREE);
  assert.equal(rects.has(0x1e3), false); // the header lines are not windows
  assert.equal(rects.size, 9);
});

test('snapshot: other workspaces, sticky windows, minimized ones, own pid, panel in front', () => {
  const infos = infosOf(ewmh);
  const rects = ewmh.parseTree(TREE);
  const other = ewmh.buildSnapshot({ root: { ...ewmh.parseRoot(ROOT), desktop: 2 }, infos, rects });
  assert.deepEqual(other.wins.map((w) => w.id), []);
  infos.set(0x1e00004, { ...infos.get(0x1e00004), desktop: ewmh.ALL_DESKTOPS });
  const sticky = ewmh.buildSnapshot({ root: { ...ewmh.parseRoot(ROOT), desktop: 2 }, infos, rects });
  assert.deepEqual(sticky.wins.map((w) => w.id), [0x1e00004]);
  const overlayInfo = infos.get(0x4400002);
  infos.set(0x4400002, { ...overlayInfo, state: [] });
  const own = ewmh.buildSnapshot({ root: ewmh.parseRoot(ROOT), infos, rects, self: { id: 0x4400002 } });
  assert.equal(own.wins.some((w) => w.id === 0x4400002), false);
  infos.set(0x4400002, overlayInfo);
  assert.equal(ewmh.buildSnapshot({ root: ewmh.parseRoot(ROOT), infos, rects, self: { id: null } })
    .wins.some((w) => w.id === 0x4400002), false); // it skips the taskbar anyway
  const panel = ewmh.buildSnapshot({ root: { ...ewmh.parseRoot(ROOT), active: 0x2c00001 }, infos, rects });
  assert.equal(panel.taskbar, true);
  assert.equal(panel.wins.some((w) => w.id === 0x2c00001), false);
  assert.equal(ewmh.buildSnapshot({ root: { ...ewmh.parseRoot(ROOT), active: 0x7 }, infos, rects }).taskbar, false);
});

test('snapshot: Capri other windows (the demo terminal, same pid) are seats', () => {
  const infos = infosOf(ewmh);
  const rects = ewmh.parseTree(TREE);
  infos.set(0x2400006, { ...infos.get(0x2400006), state: ['ABOVE'], pid: 4242 });
  const snap = ewmh.buildSnapshot({ root: ewmh.parseRoot(ROOT), infos, rects, self: { id: 0x4400002 } });
  assert.deepEqual(snap.wins.map((w) => w.id), [0x3a00007, 0x2400006, 0x1e00004]);
});

test('window type: the first standard EWMH type, vendor types before it skipped', () => {
  const qt = ewmh.parseWindow('_NET_WM_WINDOW_TYPE(ATOM) = _KDE_NET_WM_WINDOW_TYPE_OVERRIDE, _NET_WM_WINDOW_TYPE_NORMAL\n');
  assert.deepEqual(qt.types, ['NORMAL']);
  assert.equal(ewmh.isSeat({ ...qt, state: [], desktop: null }, { desktop: 0 }), true);
  const dock = ewmh.parseWindow('_NET_WM_WINDOW_TYPE(ATOM) = _KDE_NET_WM_WINDOW_TYPE_OVERRIDE, _NET_WM_WINDOW_TYPE_DOCK\n');
  assert.equal(ewmh.isSeat({ ...dock, state: [], desktop: null }, { desktop: 0 }), false);
  assert.deepEqual(ewmh.parseWindow('_NET_WM_WINDOW_TYPE(ATOM) = _KDE_NET_WM_WINDOW_TYPE_OVERRIDE\n').types, []);
});