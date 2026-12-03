'use strict';

// The agent's x11 backend (S4-T4): parsing and geometry parity with the legacy watcher on the
// same fixtures, the watch's recovery (no give-up latch), the input shape, the backend's report
// and commands, and the whole thing over the agent protocol in one process.

const test = require('node:test');
const assert = require('node:assert/strict');
const ewmh = require('../src/main/platform/agent/backends/x11/ewmh');
const { snapshotToDip } = require('../src/main/platform/agent/backends/x11/geometry');
const { createX11Watch, FAIL_LIMIT } = require('../src/main/platform/agent/backends/x11/watch');
const { createShape, toDevice } = require('../src/main/platform/agent/backends/x11/shape');
const { createX11Backend, describeX11 } = require('../src/main/platform/agent/backends/x11/index');
const { createNativeX11 } = require('../src/main/platform/agent/backends/x11/native');
const legacyX11 = require('../src/main/linux/x11');
const { startX11Watch } = require('../src/main/linux/x11-watch');
const adapters = require('../src/main/adapters');
const { createFrameFeed } = require('../src/main/platform/shell/frames');
const { createFakeClock } = require('./fakes/fake-clock');
const { ROOT, TREE, PROPS, DISPLAYS, tools, freshState, infosOf } = require('./fakes/x11-fixtures');
const { startAgent } = require('../src/main/platform/agent/agent-main');
const { memoryPair } = require('../src/main/platform/agent/transport/memory');
const { encode } = require('../src/main/platform/agent/protocol');

const silent = { debug() {}, info() {}, warn() {}, error() {} };
const flush = () => new Promise((r) => setImmediate(r));
const settle = flush;

// ---------- parsing parity ----------

test('ewmh: parseRoot/parseWindow/parseTree/buildSnapshot equal the legacy on the fixtures', () => {
  assert.deepEqual(ewmh.parseRoot(ROOT), legacyX11.parseRoot(ROOT));
  assert.deepEqual(ewmh.parseTree(TREE), legacyX11.parseTree(TREE));
  for (const id of Object.keys(PROPS)) {
    assert.deepEqual(ewmh.parseWindow(PROPS[id]), legacyX11.parseWindow(PROPS[id]), id);
  }
  const args = { root: ewmh.parseRoot(ROOT), infos: infosOf(ewmh), rects: ewmh.parseTree(TREE), self: { id: 0x4400002 } };
  const legacyArgs = { root: legacyX11.parseRoot(ROOT), infos: infosOf(legacyX11), rects: legacyX11.parseTree(TREE), self: { id: 0x4400002 } };
  assert.deepEqual(ewmh.buildSnapshot(args), legacyX11.buildSnapshot(legacyArgs));
});

test('geometry: snapshotToDip equals the legacy adapter conversion on the fixtures', () => {
  const snap = ewmh.buildSnapshot({ root: ewmh.parseRoot(ROOT), infos: infosOf(ewmh), rects: ewmh.parseTree(TREE), self: { id: 0x4400002 } });
  const legacyDisplays = DISPLAYS.map((d) => ({ id: d.id, bounds: { x: d.bounds.x, y: d.bounds.y, width: d.bounds.w, height: d.bounds.h }, scaleFactor: d.scale }));
  // the legacy adapter converted with Electron-shaped displays; core pxToDip reads DisplayInfo.
  // adapters.snapshotToDip takes DisplayInfo, so both sides use the same shape here.
  assert.deepEqual(snapshotToDip(snap, DISPLAYS), adapters.snapshotToDip(snap, DISPLAYS));
  assert.equal(snapshotToDip(snap, []), snap);
  void legacyDisplays;
});

// ---------- the watch: frames, dedup, recovery ----------

function watchHarness({ preferTools = true, nativeFactory } = {}) {
  const clock = createFakeClock();
  const state = freshState();
  const frames = [];
  const failures = [];
  const watch = createX11Watch({
    exec: tools(state), clock, log: silent,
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
    exec, clock, log: silent, self: () => ({ id: 0x4400002 }),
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
    clock, log: silent, onSnapshot() {}, onFailed: (e) => failures.push(e), preferTools: true,
  });
  await assert.rejects(watch.start(), (e) => e.code === 'ENOENT');
  assert.equal(clock.pending, 0);
});

test('watch: no EWMH window manager is a typed start failure, retried by the supervisor', async () => {
  const clock = createFakeClock();
  const watch = createX11Watch({
    exec: async (cmd) => (cmd === 'xwininfo' ? TREE : '_NET_CLIENT_LIST_STACKING:  not found.\n'),
    clock, log: silent, onSnapshot() {}, onFailed() {}, preferTools: true,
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
  const n = createNativeX11({ log: silent, load: () => f.bindings });
  assert.ok(n);
  n.begin(); n.end();
  assert.ok(f.calls.some(([op]) => op === 'handler'));
  n.close();
  assert.ok(f.calls.some(([op]) => op === 'close'));
});

test('native: unavailable bindings return null (the watch keeps the tools)', () => {
  assert.equal(createNativeX11({ log: silent, load: () => false }), null);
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
  const shape = createShape({ log: silent, load: () => f.bindings });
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
    clock, log: silent, exec: tools(state),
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
    clock, log: silent, exec: tools(state),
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
    clock, log: silent, exec: tools(state),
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

test('frames: the agent backend equals LegacyShell feed on the same fixtures', async () => {
  const state = freshState();
  const run = tools(state);
  // legacy side: watch -> snapshotToDip -> createFrameFeed
  const legacySnaps = [];
  const timer = { queue: [], set(fn) { this.queue.push(fn); return this.queue.length; }, clear() {} };
  const legacy = startX11Watch({
    // the legacy watcher writes through log.log/log.error, not the scoped logger's levels
    session: 'x11', self: { id: 0x4400002 }, run, timer, log: { log() {}, error() {} },
    onState() {}, onSnapshot: (s) => legacySnaps.push(s),
  });
  await settle();
  const legacyFrames = [];
  const feed = createFrameFeed({ self: () => null, onFrame: (f) => legacyFrames.push(f) });
  for (const s of legacySnaps) feed.push(adapters.snapshotToDip(s, DISPLAYS));

  // agent side
  const clock = createFakeClock();
  const events = [];
  const backend = createX11Backend({ preferTools: true });
  await backend.start({
    env: { server: 'x11', desktop: 'other', plasma: null, ozone: null },
    clock, log: silent, exec: run,
    connectBus: async () => { throw new Error('no bus'); },
    displays: () => DISPLAYS,
    identity: () => ({ pid: 4242, title: 'capri-overlay', xid: 0x4400002 }),
    emit: (type, payload) => events.push([type, payload]),
  });
  await flush();

  // move the terminal on both sides
  state.tree = TREE.replace('+101+87', '+201+87');
  timer.queue.shift()();
  await settle();
  for (const s of legacySnaps.slice(1)) feed.push(adapters.snapshotToDip(s, DISPLAYS));
  clock.advance(250); await flush();

  const agentFrames = events.filter(([t]) => t === 'frame').map(([, f]) => f);
  assert.deepEqual(agentFrames, legacyFrames);
  legacy.stop();
  await backend.stop();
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
    transport: far, clock, log: silent,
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