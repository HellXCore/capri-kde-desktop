'use strict';

// The agent's kwin backend: payload parity with the legacy bridge on the same fixtures,
// the golden report, the command mailbox (ttl, confirm-on-next-Poll), the sender guard,
// the watch's recovery (a restarted KWin, a late KWin, silence — no give-up latch), and
// // the whole thing over the agent protocol in one process. The script speaks the JSON wire (v2);
// the receiver still reads the legacy comma-joined strings, and both dialects are pinned here.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const payload = require('../src/main/platform/agent/backends/kwin/payload');
const { toXPixels, logicalToDip } = require('../src/main/platform/agent/backends/kwin/geometry');
const { createKwinWatch, ZONE_PAD, ZONE_STEP, SCRIPT_NAME, FIRST_UPDATE_MS } = require('../src/main/platform/agent/backends/kwin/bridge');
const { createKwinBackend, describeKwin } = require('../src/main/platform/agent/backends/kwin');
const { createMailbox } = require('../src/main/platform/agent/backends/kwin/mailbox');
const { createFakeBus, KWIN_OWNER } = require('./fakes/fake-bus');
const { createFakeClock } = require('./fakes/fake-clock');
const { DISPLAYS } = require('./fakes/x11-fixtures');
const { startAgent } = require('../src/main/platform/agent/agent-main');
const { memoryPair } = require('../src/main/platform/agent/transport/memory');
const { encode, decode } = require('../src/main/platform/agent/protocol');
const { silentLog } = require('./fakes/helpers'); 

const ROOT = path.resolve(__dirname, '..');
const flush = () => new Promise((r) => setImmediate(r));
const KWIN_ENV = { server: 'wayland', desktop: 'kde', plasma: 6, ozone: null, kwinUnits: 'system' };
const XWAYLAND_ENV = { server: 'xwayland', desktop: 'kde', plasma: 6, ozone: 'x11', kwinUnits: 'system' };

const dirs = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-kwin-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

// `self` rides along as KWin sent it whatever
// the scaling; only the seat rectangles are converted.
const SELF_RECT = { x: 0, y: 0, w: 1920, h: 1040 };
const SNAP = { fg: 10, taskbar: false, ai: ['chatgpt'], game: null, usb: [], plug: null, wins: [], self: SELF_RECT };
const seat = (x, y, w, h) => ({ id: 10, x, y, w, h, max: false });
const snapWith = (wins) => ({ ...SNAP, wins });

// What the script sends now: protocol v2. The legacy dialect (v1) carries the same picture.
const PAYLOAD = {
  v: 2,
  root: { active: 10, stacking: [10, 11], desktop: null },
  infos: {
    10: { types: [], state: [], desktop: null, pid: 5, cls: 'org.kde.konsole', app: 'org.kde.konsole.desktop' },
    11: { types: ['DOCK'], state: [], desktop: null, pid: 6 },
  },
  rects: { 10: { x: 100, y: 80, w: 800, h: 600 }, 11: { x: 0, y: 0, w: 1920, h: 40 } },
  outputs: [{ x: 0, y: 0, w: 1920, h: 1080, s: 1 }],
  self: { x: 0, y: 0, w: 1920, h: 1040 },
  ai: ['chatgpt', 5],
  front: { pid: 5, cls: 'org.kde.konsole' },
};
const V1 = { ...PAYLOAD, v: 1 }; // the legacy dialect, still accepted during the transition

// ---------- payload parity: the frozen legacy answers ----------

test('payload: fromPayload equals the frozen legacy answers on the v1 fixtures, both scalings', () => {
  const outputs2x = [{ x: 0, y: 0, w: 1920, h: 1080, s: 2 }];
  const variants = [
    ['v1-system', { ...V1 }, { xwaylandScale: 'system' }, snapWith([seat(100, 80, 800, 600)])],
    // 'system': KWin scaled the legacy clients itself — the output's scale is not applied again
    ['v1-system-2x', { ...V1, outputs: outputs2x }, { xwaylandScale: 'system' }, snapWith([seat(100, 80, 800, 600)])],
    ['v1-client-2x', { ...V1, outputs: outputs2x }, { xwaylandScale: 'client' }, snapWith([seat(200, 160, 1600, 1200)])],
    ['v1-client-mixed', { ...V1, rects: { 10: { x: 100, y: 100, w: 400, h: 400 } },
       outputs: [{ x: -1920, y: 0, w: 1920, h: 1080, s: 1 }, { x: 0, y: 0, w: 1920, h: 1080, s: 1.25 }] },
     { xwaylandScale: 'client' }, snapWith([seat(125, 125, 500, 500)])],
    ['v1-client-no-outputs', { ...V1, outputs: undefined }, { xwaylandScale: 'client' }, snapWith([seat(100, 80, 800, 600)])],
    ['v1-malformed', { ...V1, infos: { ...V1.infos, oops: 'x' }, rects: { ...V1.rects, 10: { x: 'a', y: 0, w: 800, h: 600 } } }, {}, snapWith([])],
  ];
  for (const [name, p, o, want] of variants) {
    assert.deepEqual(payload.fromPayload(p, o), want, name);
  }
  assert.throws(() => payload.fromPayload(null), /unknown payload/);
  assert.throws(() => payload.fromPayload({ v: 3 }), /unknown payload/);
});

test('payload: v2 is the same picture as v1 — both dialects give one snapshot (golden)', () => {
  assert.deepEqual(payload.fromPayload(PAYLOAD), snapWith([seat(100, 80, 800, 600)]));
  assert.deepEqual(payload.fromPayload(V1), payload.fromPayload(PAYLOAD)); // the old dialect still read
  const scaled = { ...PAYLOAD, outputs: [{ x: 0, y: 0, w: 1920, h: 1080, s: 2 }] };
  assert.deepEqual(payload.fromPayload(scaled, { xwaylandScale: 'client' }), snapWith([seat(200, 160, 1600, 1200)]));
});

test('payload: applyMove, windowsOf and the parsers equal the frozen legacy answers', () => {
  const snap = payload.fromPayload(PAYLOAD); // v2, what the script sends
  const outputs = [{ x: 0, y: 0, w: 1920, h: 1080, s: 2 }];
  assert.deepEqual(payload.applyMove(snap, { id: 10, x: 50, y: 40, w: 800, h: 600 }, outputs, 'client'),
    snapWith([seat(100, 80, 1600, 1200)]));
  // no change is null — compared after the scaling, not before it
  assert.equal(payload.applyMove(snap, { id: 10, x: 50, y: 40, w: 400, h: 300 }, outputs, 'client'), null);
  assert.equal(payload.applyMove(snap, { id: 10, x: 100, y: 80, w: 800, h: 600 }, outputs, 'system'), null);
  assert.equal(payload.applyMove(snap, { id: 99, x: 0, y: 0, w: 10, h: 10 }, outputs, 'system'), null);
  assert.deepEqual(payload.windowsOf(PAYLOAD), [
    { id: 10, pid: 5, cls: 'org.kde.konsole', app: 'org.kde.konsole.desktop', types: [], state: [] },
    { id: 11, pid: 6, cls: '', app: '', types: ['DOCK'], state: [] },
  ]);
  assert.deepEqual(payload.windowsOf({ infos: { oops: 'x', 11: { pid: 'x', cls: null, types: 'no' } } }),
    [{ id: 11, pid: null, cls: '', app: '', types: [], state: [] }]);
  const CURSORS = {
    '123,456': { x: 123, y: 456 },
    '-10,-20,30,40': { x: -10, y: -20, rel: { x: 30, y: 40 } },
    '': null, '1,2,3': null, 'a,b': null, '1,2,3,4,5': null, '1234567,1': null,
  };
  for (const [text, want] of Object.entries(CURSORS)) assert.deepEqual(payload.parseCursor(text), want, text);
  const MOVES = {
    '10,-5,6,800,600': { id: 10, x: -5, y: 6, w: 800, h: 600 },
    '10,0,0,0,600': null, 'nope': null,
  };
  for (const [text, want] of Object.entries(MOVES)) assert.deepEqual(payload.parseMove(text), want, text);
  assert.deepEqual(toXPixels({ x: 100, y: 100, w: 400, h: 300 }, outputs, 'client'), { x: 200, y: 200, w: 800, h: 600 });
});

test('parseCursor: the v2 JSON point, with and without rel; garbage is null', () => {
  assert.deepEqual(payload.parseCursor('{"x":123,"y":456}'), { x: 123, y: 456 });
  assert.deepEqual(payload.parseCursor('{"x":-10,"y":-20,"rel":{"x":30,"y":40}}'),
    { x: -10, y: -20, rel: { x: 30, y: 40 } });
  // the two dialects agree on the same point
  assert.deepEqual(payload.parseCursor('{"x":123,"y":456}'), payload.parseCursor('123,456'));
  assert.deepEqual(payload.parseCursor('{"x":-10,"y":-20,"rel":{"x":30,"y":40}}'),
    payload.parseCursor('-10,-20,30,40'));
  for (const bad of [
    '{broken', '[]', '{}', '{"x":1}', '{"x":1.5,"y":2}', '{"x":"1","y":2}',
    '{"x":1,"y":2,"rel":{"x":3}}', '{"x":1,"y":2,"rel":null}', '{"x":1,"y":2,"rel":{"x":3,"y":4,"z":5}}',
    '{"x":1,"y":2,"extra":1}', '{"x":1000000,"y":0}', 'null', 'true',
  ]) assert.equal(payload.parseCursor(bad), null, bad);
});

test('parseMove: the v2 JSON rectangle; garbage is null', () => {
  assert.deepEqual(payload.parseMove('{"id":10,"x":-5,"y":6,"w":800,"h":600}'),
    { id: 10, x: -5, y: 6, w: 800, h: 600 });
  assert.deepEqual(payload.parseMove('{"id":10,"x":-5,"y":6,"w":800,"h":600}'),
    payload.parseMove('10,-5,6,800,600'));
  for (const bad of [
    '{broken', '{}', '{"id":0,"x":0,"y":0,"w":1,"h":1}', '{"id":1.5,"x":0,"y":0,"w":1,"h":1}',
    '{"id":10,"x":0,"y":0,"w":0,"h":600}', '{"id":10,"x":0,"y":0,"w":800,"h":-1}',
    '{"id":10,"x":0,"y":0,"w":800}', '{"id":10,"x":0,"y":0,"w":800,"h":600,"max":false}',
    '{"id":10,"x":1000000,"y":0,"w":800,"h":600}',
  ]) assert.equal(payload.parseMove(bad), null, bad);
});

// ---------- the report ----------

const NATIVE_ROW = {
  tier: 1, backend: 'kwin', windows: true, pointer: true,
  apps: { list: true, close: true }, hotkey: true,
  screenshot: ['spectacle', 'portal'],
  overlay: { place: 'compositor', stacking: 'compositor', focus: 'compositor', input: 'toggle' },
};
const XWAYLAND_ROW = {
  ...NATIVE_ROW,
  screenshot: ['spectacle', 'capturer'],
  overlay: { place: 'client', stacking: 'client', focus: 'compositor', input: 'xshape' },
};

test('describe: the golden report per server, fitting the wire, a fresh copy each time', () => {
  assert.deepEqual(describeKwin(KWIN_ENV), NATIVE_ROW);
  assert.deepEqual(describeKwin(XWAYLAND_ENV), XWAYLAND_ROW);
  for (const caps of [NATIVE_ROW, XWAYLAND_ROW]) {
    const wire = encode({ kind: 'evt', type: 'ready', payload: { proto: 1, caps } });
    assert.deepEqual(decode(wire).payload.caps, caps);
  }
  const a = describeKwin(KWIN_ENV);
  a.screenshot.push('capturer');
  a.overlay.input = 'xshape';
  assert.deepEqual(describeKwin(KWIN_ENV), NATIVE_ROW);
});

// ---------- the mailbox ----------

test('mailbox: delivered once, confirmed by the next Poll, expired before delivery is dropped', () => {
  const clock = createFakeClock();
  const lines = [];
  const box = createMailbox({ clock, log: { ...silentLog, debug: (m) => lines.push(m) }, ttlMs: 1000 });
  box.push({ op: 'focus', on: true });
  assert.deepEqual(box.take(), [{ id: 1, op: 'focus', on: true }]);
  assert.deepEqual(box.take(), []); // the next Poll confirms it: never handed over twice
  box.push({ op: 'close', pids: [7] });
  clock.advance(1000);
  assert.deepEqual(box.take(), []); // expired undelivered
  assert.ok(lines.some((m) => /expired/.test(m)));
  box.push({ op: 'focus', on: false });
  assert.equal(box.waiting(), 1);
  assert.deepEqual(box.take(), [{ id: 3, op: 'focus', on: false }]);
  assert.equal(box.waiting(), 0);
});

// ---------- the watch, on the fake bus ----------

function watchHarness({ native = true, owner = KWIN_OWNER, loaded = false, log = silentLog, ...opts } = {}) {
  const clock = createFakeClock();
  const state = { owner };
  const buses = [];
  // A session owns its connection: stop() closes it and the next start connects again, as
  // the real bus does. The owner of org.kde.KWin is the desktop's, shared by all of them.
  const connect = async () => {
    const b = createFakeBus({ owner: state.owner, loaded: buses.length ? false : loaded });
    buses.push(b);
    return b;
  };
  const snaps = [], pointers = [], hotkeys = [], failures = [];
  const watch = createKwinWatch({
    connect, clock, log,
    native, scriptDir: tmp(),
    identity: () => ({ pid: 4242, title: 'capri-overlay', xid: null }),
    displays: () => [], want: () => null,
    onSnapshot: (s) => snaps.push(s),
    onPointer: (p) => pointers.push(p),
    onHotkey: (n) => hotkeys.push(n),
    onFailed: (e) => failures.push(e),
    ...opts,
  });
  return {
    clock, buses, state, snaps, pointers, hotkeys, failures, watch,
    get bus() { return buses[buses.length - 1]; },
    // what every connection of this watch did, in order
    get calls() { return buses.flatMap((b) => b.calls); },
    get files() { return buses.flatMap((b) => b.files); },
    get runs() { return buses.flatMap((b) => b.runs); },
    setOwner(id) { state.owner = id; buses.at(-1)?.setOwner('org.kde.KWin', id); },
  };
}

const ready = async (h) => {
  const started = h.watch.start();
  await flush();
  await h.bus.deliver('Update', [JSON.stringify(PAYLOAD)]);
  return started;
};

test('watch: unloaded first, written, loaded, run; the first Update makes it ready', async () => {
  const h = watchHarness({ loaded: true });
  const started = h.watch.start();
  await flush();
  assert.deepEqual(h.calls.map((c) => c.member), ['isScriptLoaded', 'unloadScript', 'loadDeclarativeScript', 'run']);
  const [load] = h.files;
  assert.equal(load.there, true);
  assert.equal(load.name, 'capri-windows');
  const written = fs.readFileSync(load.file, 'utf8');
  assert.equal(written.includes('"@BUILD@"'), false);
  assert.ok(written.includes(`"${path.basename(path.dirname(load.file))}"`));
  assert.equal(h.runs[0], '/Scripting/Script7');
  assert.equal(h.snaps.length, 0); // still handshaking
  const [reply] = await h.bus.deliver('Update', [JSON.stringify(PAYLOAD)]);
  const s = await started;
  assert.equal(h.snaps.length, 1);
  assert.equal(h.snaps[0].fg, 10);
  assert.deepEqual(h.snaps[0].ai, ['chatgpt']);
  const self = JSON.parse(reply);
  assert.equal(self.selfPid, 4242);
  assert.equal(self.selfTitle, 'capri-overlay');
  assert.deepEqual(h.watch.windows().map((w) => w.id), [10, 11]);
  await h.watch.stop(s);
  assert.equal(h.clock.pending, 0);
});

test('watch: only KWin may call; a restarted KWin is re-resolved by the guard', async () => {
  const h = watchHarness();
  const started = h.watch.start();
  await flush();
  await assert.rejects(() => h.bus.deliver('Update', [JSON.stringify(PAYLOAD)], ':1.999'), /only KWin/);
  assert.equal(h.snaps.length, 0);
  h.bus.owners.set('org.kde.KWin', ':1.77'); // the signal never reached us: the guard looks again
  await h.bus.deliver('Update', [JSON.stringify(PAYLOAD)], ':1.77');
  const s = await started;
  assert.equal(h.snaps.length, 1);
  await h.watch.stop(s);
});

test('watch: a bad update is dropped and logged; the next one still works (scenario 6)', async () => {
  const lines = [];
  const h = watchHarness({ log: { ...silentLog, warn: (m) => lines.push(m) } });
  const started = h.watch.start();
  await flush();
  await h.bus.deliver('Update', ['not json']);
  await h.bus.deliver('Update', [JSON.stringify({ v: 3 })]); // v2 is a valid version now
  await h.bus.deliver('Move', ['nope']);
  await h.bus.deliver('Move', ['{"id":10,"x":0,"y":0,"w":0,"h":600}']);
  await h.bus.deliver('Cursor', ['a,b']);
  await h.bus.deliver('Cursor', ['{"x":1}']);
  await h.bus.deliver('Command', ['{broken']);
  assert.equal(h.snaps.length, 0);
  assert.equal(h.failures.length, 0);
  assert.equal(h.bus.closed, false);
  assert.equal(lines.length, 2); // the two bad updates, said out loud
  await h.bus.deliver('Update', [JSON.stringify(PAYLOAD)]);
  const s = await started;
  assert.equal(h.snaps.length, 1);
  await h.watch.stop(s);
  assert.equal(h.clock.pending, 0);
});

test('watch: a new owner of org.kde.KWin is a typed failure; a lost owner too', async () => {
  const h = watchHarness();
  const s = await ready(h);
  h.setOwner(':1.77');
  assert.equal(h.failures.length, 1);
  assert.equal(h.failures[0].code, 'kwin-restarted');
  await h.watch.stop(s);        // this connection is over, as the supervisor's stop
  const again = await ready(h); // a fresh session connects and loads the script again
  assert.equal(h.buses.length, 2);
  assert.equal(h.files.length, 2);
  h.setOwner('');
  assert.equal(h.failures.length, 2);
  assert.equal(h.failures[1].code, 'kwin-gone');
  await h.watch.stop(again);
  assert.equal(h.clock.pending, 0);
});

test('watch: no KWin on the bus and no bus at all are different failures', async () => {
  const late = watchHarness({ owner: null });
  await assert.rejects(late.watch.start(), (e) => e.code === 'no-kwin');
  assert.equal(late.clock.pending, 0);

  // the connection itself is gone: saying "KWin is not running yet" would name the wrong cause
  const clock = createFakeClock();
  const bus = createFakeBus({});
  bus.close();
  const watch = createKwinWatch({
    connect: async () => bus, clock, log: silentLog, native: true, scriptDir: tmp(),
    onSnapshot() {}, onFailed() {},
  });
  await assert.rejects(watch.start(), (e) => e.code === 'bus-gone');
  assert.equal(clock.pending, 0);
});

test('watch: a script that never speaks fails the attempt, typed; silence after ready too', async () => {
  const h = watchHarness({ firstUpdateMs: 50 });
  const started = h.watch.start();
  await flush();
  h.clock.advance(50);
  await assert.rejects(started, (e) => e.code === 'script-silent');
  assert.equal(h.bus.closed, true);
  assert.equal(h.clock.pending, 0);

  const q = watchHarness({ quietMs: 1000 });
  const s = await ready(q);
  q.clock.advance(1000);
  assert.equal(q.failures.length, 1);
  assert.equal(q.failures[0].code, 'script-silent');
  await q.watch.stop(s);
  assert.equal(q.clock.pending, 0);
});

test('watch: the bus going away is a typed failure', async () => {
  const h = watchHarness();
  const s = await ready(h);
  h.bus.close();
  assert.equal(h.failures.length, 1);
  assert.equal(h.failures[0].code, 'bus-gone');
  await h.watch.stop(s);
  assert.equal(h.clock.pending, 0);
});

test('watch: the first Update arriving while run() is in flight still completes the handshake', async () => {
  const clock = createFakeClock();
  const bus = createFakeBus({});
  const call = bus.call.bind(bus);
  bus.call = async (o) => {
    const out = await call(o);
    if (o.member === 'run') await bus.deliver('Update', [JSON.stringify(PAYLOAD)]); // before start() arms its timer
    return out;
  };
  const failures = [];
  const watch = createKwinWatch({
    connect: async () => bus, clock, log: silentLog, native: true, scriptDir: tmp(),
    onSnapshot() {}, onFailed: (e) => failures.push(e),
  });
  const started = watch.start();
  await flush();
  clock.advance(FIRST_UPDATE_MS);
  const s = await started; // without the guard this rejects 'script-silent' although ready was logged
  assert.equal(s.ready, true);
  assert.deepEqual(failures, []);
  await watch.stop(s);
  assert.equal(clock.pending, 0);
});

test('watch: commands ride the Poll once; the pace follows them; close pids are sanitized', async () => {
  const h = watchHarness();
  const s = await ready(h);
  const poll = async () => JSON.parse((await h.bus.deliver('Poll', []))[0]);
  assert.equal((await poll()).next, 500); // nothing going on: the slow beat
  h.watch.focus(true);
  const first = await poll();
  assert.deepEqual(first.commands, [{ id: 1, op: 'focus', on: true }]);
  assert.equal(first.next, 150); // her chat holds the keyboard: the fast beat
  assert.deepEqual((await poll()).commands, []); // a command is given once
  h.watch.closeApps([1, 2, 2, 0, -3, 9]);
  const close = (await poll()).commands.find((c) => c.op === 'close');
  assert.deepEqual(close.pids, [2, 9]);
  await h.bus.deliver('Command', [JSON.stringify({ name: 'toggle' })]);
  await h.bus.deliver('Command', [JSON.stringify({ name: 'anything else' })]);
  assert.deepEqual(h.hotkeys, ['toggle']);
  await h.watch.stop(s);
});

test('watch: zones and the wanted rect ride self; unchanged self is not re-sent', async () => {
  const h = watchHarness({ want: () => ({ x: 0, y: 0, w: 1920, h: 1040 }) });
  const started = h.watch.start();
  await flush();
  h.watch.setZones([{ x: 10, y: 20, width: 100, height: 80 }]);
  const [reply] = await h.bus.deliver('Update', [JSON.stringify(PAYLOAD)]);
  const s = await started;
  const told = JSON.parse(reply);
  assert.deepEqual(told.selfRect, { x: 0, y: 0, w: 1920, h: 1040 });
  assert.deepEqual(told.zone, {
    x: 10 - ZONE_PAD, y: 20 - ZONE_PAD, w: 100 + 2 * ZONE_PAD, h: 80 + 2 * ZONE_PAD, step: ZONE_STEP,
  });
  const poll = async () => JSON.parse((await h.bus.deliver('Poll', []))[0]);
  assert.equal((await poll()).self, undefined); // the Update's reply already said all of it
  h.watch.setZones([{ x: 40, y: 60, width: 120, height: 90 }]); // changed: said again
  assert.deepEqual((await poll()).self.zone, {
    x: 40 - ZONE_PAD, y: 60 - ZONE_PAD, w: 120 + 2 * ZONE_PAD, h: 90 + 2 * ZONE_PAD, step: ZONE_STEP,
  });
  assert.equal((await poll()).self, undefined);
  await h.watch.stop(s);
  assert.equal(h.clock.pending, 0);
});

test('watch: the cursor is reported in global DIPs, both servers', async () => {
  const n = watchHarness();
  const s = await ready(n);
  await n.bus.deliver('Cursor', ['{"x":100,"y":200,"rel":{"x":10,"y":20}}']);
  assert.deepEqual(n.pointers.at(-1), { x: 100, y: 200 });
  assert.deepEqual(n.watch.cursor(), { x: 100, y: 200 });
  await n.bus.deliver('Cursor', ['150,250']); // the legacy dialect still lands
  assert.deepEqual(n.pointers.at(-1), { x: 150, y: 250 });
  await n.watch.stop(s);

  const x = watchHarness({ native: false, displays: () => DISPLAYS });
  const s2 = await ready(x);
  await x.bus.deliver('Cursor', ['{"x":3000,"y":150,"rel":{"x":0,"y":0}}']); // the second monitor at 150 %
  assert.deepEqual(x.pointers.at(-1), { x: 2000, y: 100 });
  await x.watch.stop(s2);
});

test('watch: Move is the light channel; the full Update wins over a pending one', async () => {
  const h = watchHarness();
  const s = await ready(h);
  const win = () => h.snaps.at(-1).wins.find((w) => w.id === 10);
  await h.bus.deliver('Move', [JSON.stringify({ id: 10, x: 5, y: 6, w: 800, h: 600 })]);
  h.clock.advance(8); await flush();
  assert.deepEqual(win(), { id: 10, x: 5, y: 6, w: 800, h: 600, max: false });
  await h.bus.deliver('Move', [JSON.stringify({ id: 10, x: 9, y: 9, w: 800, h: 600 })]); // within the window: pending
  assert.equal(win().x, 5);
  h.clock.advance(8); await flush();
  assert.equal(win().x, 9);
  await h.bus.deliver('Move', [JSON.stringify({ id: 10, x: 7, y: 7, w: 800, h: 600 })]); // pending again
  await h.bus.deliver('Update', [JSON.stringify(PAYLOAD)]); // the full picture overrides it
  h.clock.advance(8); await flush();
  assert.equal(win().x, 100);
  await h.bus.deliver('Move', ['10,20,30,800,600']); // the legacy dialect still moves it
  h.clock.advance(8); await flush();
  assert.equal(win().x, 20);
  await h.watch.stop(s);
  assert.equal(h.clock.pending, 0);
});

// ---------- the backend: recovery under supervise ----------

function backendHarness({ env = KWIN_ENV, owner = KWIN_OWNER, displays = [] } = {}) {
  const clock = createFakeClock();
  const state = { owner };
  const buses = [];
  const connect = async () => { const b = createFakeBus({ owner: state.owner }); buses.push(b); return b; };
  const events = [];
  const backend = createKwinBackend({ connect, scriptDir: tmp(), env: {} });
  const ctx = {
    env, clock, log: silentLog, exec: async () => '',
    connectBus: connect, displays: () => displays,
    identity: () => ({ pid: 4242, title: 'capri-overlay', xid: 0x4400002 }),
    emit: (t, p) => events.push([t, p]),
  };
  const bus = () => buses[buses.length - 1];
  const startReady = async () => {
    await backend.start(ctx);
    await flush();
    await bus().deliver('Update', [JSON.stringify(PAYLOAD)], state.owner);
    await flush();
  };
  return { clock, backend, ctx, events, buses, bus, state, startReady };
}

test('backend: KWin not on the bus yet — backoff retries, no give-up (scenario 4)', async () => {
  const h = backendHarness({ owner: null });
  await h.backend.start(h.ctx);
  await flush();
  assert.ok(h.events.some(([t, p]) => t === 'health' && p.state === 'degraded'));
  for (const wait of [250, 1000, 4000]) { h.clock.advance(wait); await flush(); }
  assert.ok(h.buses.length >= 4); // kept trying
  assert.equal(h.bus().files.length, 0); // never reached Scripting
  assert.equal(h.events.filter(([t, p]) => t === 'health' && p.state === 'ready').length, 0);
  h.state.owner = KWIN_OWNER; // KWin appears
  h.clock.advance(15000); await flush();
  assert.equal(h.bus().files.length, 1);
  await h.bus().deliver('Update', [JSON.stringify(PAYLOAD)]);
  await flush();
  assert.ok(h.events.some(([t, p]) => t === 'health' && p.state === 'ready'));
  assert.ok(h.events.some(([t]) => t === 'frame'));
  await h.backend.stop();
  assert.equal(h.clock.pending, 0);
});

test('backend: KWin restarted — the script reloads without restarting the backend (scenario 3)', async () => {
  const h = backendHarness();
  await h.startReady();
  const readies = () => h.events.filter(([t, p]) => t === 'health' && p.state === 'ready').length;
  assert.equal(readies(), 1);
  h.state.owner = ':1.77';
  h.bus().setOwner('org.kde.KWin', ':1.77');
  await flush();
  assert.ok(h.events.some(([t, p]) => t === 'health' && p.state === 'degraded' && /new owner/.test(p.reason || '')));
  h.clock.advance(250); await flush();
  assert.equal(h.bus().files.length, 1); // the fresh session loaded the script into the new KWin
  await h.bus().deliver('Update', [JSON.stringify(PAYLOAD)], ':1.77');
  await flush();
  assert.equal(readies(), 2);
  assert.ok(h.events.filter(([t]) => t === 'frame').length >= 2);
  await h.backend.stop();
  assert.equal(h.clock.pending, 0);
});

test('backend: the wanted place is confirmed through overlay.actual', async () => {
  const h = backendHarness();
  await h.startReady();
  const actuals = () => h.events.filter(([t]) => t === 'overlay.actual');
  assert.deepEqual(actuals()[0][1], { rect: { x: 0, y: 0, w: 1920, h: 1040 } });
  await h.backend.command('overlay.want', { rect: { x: 0, y: 0, w: 1920, h: 1040 } });
  assert.equal(actuals().length, 2); // already there: confirmed at once
  await h.backend.command('overlay.want', { rect: { x: 5, y: 6, w: 800, h: 600 } });
  assert.equal(actuals().length, 2); // not there yet: the script has to move her
  await h.bus().deliver('Update', [JSON.stringify({ ...PAYLOAD, self: { x: 5, y: 6, w: 800, h: 600 } })]);
  assert.deepEqual(actuals().at(-1)[1], { rect: { x: 5, y: 6, w: 800, h: 600 } });
  await h.backend.stop();
});

test('backend: on XWayland the zones also reach the exact input shape by XID', async () => {
  const setCalls = [];
  const clock = createFakeClock();
  const bus = createFakeBus({});
  const backend = createKwinBackend({
    connect: async () => bus, scriptDir: tmp(), env: {},
    shapeFactory: () => ({ set: (...a) => setCalls.push(a), close() {} }),
  });
  await backend.start({
    env: XWAYLAND_ENV, clock, log: silentLog, exec: async () => '',
    connectBus: async () => bus, displays: () => [],
    identity: () => ({ pid: 4242, title: 'capri-overlay', xid: 0x4400002 }),
    emit() {},
  });
  await flush();
  await bus.deliver('Update', [JSON.stringify(PAYLOAD)]);
  await flush();
  await backend.command('overlay.zones', { rects: [{ x: 1, y: 2, w: 3, h: 4 }], dpr: 2 });
  assert.equal(setCalls.length, 1);
  assert.equal(setCalls[0][0], 0x4400002);
  assert.deepEqual(setCalls[0][1], [{ x: 1, y: 2, width: 3, height: 4 }]);
  await backend.stop();
  assert.equal(clock.pending, 0);
});

test('backend: OS services are a typed refusal until they arrive; the client words are no-ops', async () => {
  const h = backendHarness();
  await h.startReady();
  await assert.rejects(h.backend.command('os.media', { action: 'pause' }), { code: 'unsupported' });
  await assert.rejects(h.backend.command('os.windows', {}), { code: 'unsupported' });
  assert.equal(await h.backend.command('observe.workArea', { displayId: 1 }), null);
  assert.equal(await h.backend.command('hotkey.set', { id: 'stow', accel: 'Ctrl+Alt+C' }), null);
  assert.equal(await h.backend.command('overlay.stack', {}), null);
  await h.backend.stop();
});

// ---------- the whole agent, in one process ----------

test('agent: hello selects kwin, ready carries its report, a frame crosses, shutdown is clean', async () => {
  const clock = createFakeClock();
  const [host, far] = memoryPair();
  const seen = [];
  host.onMessage((raw) => seen.push(raw));
  const bus = createFakeBus({});
  const exits = [];
  const agent = startAgent({
    transport: far, clock, log: silentLog,
    backends: { kwin: () => createKwinBackend({ connect: async () => bus, scriptDir: tmp(), env: {} }) },
    onExit: () => exits.push(1),
  });
  host.send(encode({
    kind: 'cmd', type: 'hello',
    payload: { env: KWIN_ENV, displays: [], overlay: { pid: 4242, title: 'capri-overlay', xid: null } },
  }));
  await flush(); await flush();
  const readyMsg = seen.find((m) => m.type === 'ready');
  assert.equal(readyMsg.payload.caps.backend, 'kwin');
  assert.equal(readyMsg.payload.caps.tier, 1);
  await bus.deliver('Update', [JSON.stringify(PAYLOAD)]);
  await flush();
  assert.ok(seen.some((m) => m.type === 'frame' && m.payload.wins.length));
  assert.ok(seen.some((m) => m.type === 'health' && m.payload.state === 'ready'));
  host.send(encode({ kind: 'cmd', type: 'shutdown', payload: {} }));
  await flush();
  assert.deepEqual(exits, [1]);
  assert.equal(clock.pending, 0);
  void agent;
});

// ---------- the scaling policy: a fact from hello, not the process env ----------

// The kwin-units golden: one 800x600 window at 100,80 on a 2x output. 'system' keeps KWin's
// logical pixels (they are the X screen's); 'client' multiplies by the output's scale.
const UNITS_PAYLOAD = {
  v: 2,
  root: { active: 10, stacking: [10], desktop: null },
  infos: { 10: { types: [], state: [], desktop: null, pid: 5 } },
  rects: { 10: { x: 100, y: 80, w: 800, h: 600 } },
  outputs: [{ x: 0, y: 0, w: 1920, h: 1080, s: 2 }],
  self: { x: 0, y: 0, w: 1920, h: 1040 },
  ai: [],
};
const SYSTEM_RECT = { x: 100, y: 80, w: 800, h: 600 };
const CLIENT_RECT = { x: 200, y: 160, w: 1600, h: 1200 };

// One whole agent in this process, its kwin backend on the fake bus, the factory left at its
// production default (the process env). The knob and the fact in hello are set independently:
// the fact is the policy; the knob must not reach the backend on its own.
async function unitsFrame({ env, knob }) {
  const had = Object.hasOwn(process.env, 'CAPRI_KWIN_UNITS');
  const was = process.env.CAPRI_KWIN_UNITS;
  if (knob === undefined) delete process.env.CAPRI_KWIN_UNITS;
  else process.env.CAPRI_KWIN_UNITS = knob;
  const clock = createFakeClock();
  const [host, far] = memoryPair();
  const seen = [];
  host.onMessage((raw) => seen.push(raw));
  const bus = createFakeBus({});
  const agent = startAgent({
    transport: far, clock, log: silentLog,
    backends: { kwin: () => createKwinBackend({ connect: async () => bus, scriptDir: tmp() }) },
    onExit: () => {},
  });
  try {
    host.send(encode({
      kind: 'cmd', type: 'hello',
      payload: { env: { ...XWAYLAND_ENV, ...env }, displays: [], overlay: { pid: 4242, title: 'capri-overlay', xid: null } },
    }));
    await flush(); await flush();
    await bus.deliver('Update', [JSON.stringify(UNITS_PAYLOAD)]);
    await flush();
    const frame = seen.find((m) => m.type === 'frame');
    assert.ok(frame, 'the agent reported no frame');
    return frame.payload.wins[0].rect;
  } finally {
    host.send(encode({ kind: 'cmd', type: 'shutdown', payload: {} }));
    await flush();
    await agent.stop();
    if (had) process.env.CAPRI_KWIN_UNITS = was;
    else delete process.env.CAPRI_KWIN_UNITS;
  }
}

test('units through the agent: hello says client — rects scaled by the output, knob unset', async () => {
  assert.deepEqual(await unitsFrame({ env: { kwinUnits: 'client' }, knob: undefined }), CLIENT_RECT);
});

test('units through the agent: hello says system — rects pass through even with the knob set', async () => {
  assert.deepEqual(await unitsFrame({ env: { kwinUnits: 'system' }, knob: 'physical' }), SYSTEM_RECT);
});

test('units through the agent: native Wayland logical pixels are DIPs, never scaled', async () => {
  assert.deepEqual(
    await unitsFrame({ env: { server: 'wayland', ozone: null, kwinUnits: 'client' }, knob: 'physical' }),
    SYSTEM_RECT,
  );
});

// ---------- the agent script ----------
// It has diverged from the legacy copy on purpose (the JSON wire), so the structural pins the
// legacy suite applies are made here directly, next to the pins of the new wire itself.

const AGENT_QML = path.join(ROOT, 'src/main/platform/agent/backends/kwin/script/capri-windows.qml');
const qml = fs.readFileSync(AGENT_QML, 'utf8');

test('the agent script speaks the JSON wire: v2 picture, JSON point and rectangle', () => {
  assert.match(qml, /v: 2,/);                                       // collect() declares the version
  assert.doesNotMatch(qml, /v: 1,/);
  assert.match(qml, /const json = JSON\.stringify\(at\)/);          // the cursor point
  assert.match(qml, /cursorCall\.arguments = \[json\]/);
  assert.match(qml, /moveCall\.arguments = \[JSON\.stringify\(\{/); // the dragged rectangle
  assert.doesNotMatch(qml, /Math\.round\(p\.x\) \+ ","/);           // the comma-joined point is gone
  assert.doesNotMatch(qml, /root\.idOf\(w\) \+ ","/);               // the comma-joined rectangle is gone
  assert.ok(/root\.zone\.step/.test(qml), 'the sampling step is the receiver\'s to decide');
});

const dbusCalls = [...qml.matchAll(/DBusCall\s*\{([\s\S]*?)\n\s*\}/g)].map((m) => m[1]);
const receiverCalls = dbusCalls.filter((b) => b.includes('service: "org.capri.WindowBridge"'));
const callId = (b) => (/\bid:\s*(\w+)/.exec(b) || [, '(unnamed)'])[1];
const failureFn = (b) => (/\bonFailed:\s*(?:root\.)?(\w+)\s*\(\s*\)/.exec(b) || [])[1] || null;

test('the agent script: every receiver call reports to one liveness supervisor', () => {
  assert.ok(receiverCalls.length >= 4, `only ${receiverCalls.length} calls to the receiver found`);
  const wired = receiverCalls.map((b) => ({ id: callId(b), fn: failureFn(b) }));
  assert.deepEqual(wired.filter((c) => !c.fn).map((c) => c.id), []);
  assert.equal(new Set(wired.map((c) => c.fn)).size, 1);
});

test('the agent script: every function it calls is defined', () => {
  const defined = new Set([
    ...[...qml.matchAll(/function\s+(\w+)\s*\(/g)].map((m) => m[1]),
    ...[...qml.matchAll(/property\s+var\s+(\w+)\s*:\s*function\b/g)].map((m) => m[1]),
  ]);
  const called = [...qml.matchAll(/\broot\.(\w+)\s*\(/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(called.filter((n) => !defined.has(n)))], []);
});

test('the agent script: self-unload stops every timer, names this script, the build is told once', () => {
  const timers = [...qml.matchAll(/id:\s*(\w+Timer)\b/g)].map((m) => m[1]);
  assert.ok(timers.length >= 5, `only ${timers.length} timers found`);
  assert.deepEqual(timers.filter((id) => !new RegExp(`\\b${id}\\.stop\\s*\\(`).test(qml)), []);
  assert.ok(qml.includes(`arguments: ["${SCRIPT_NAME}"]`), 'unloadScript must name the script the receiver loads');
  assert.equal([...qml.matchAll(/unloadCall\.call\s*\(/g)].length, 1);
  assert.equal([...qml.matchAll(/"@BUILD@"/g)].length, 1);
  assert.ok(/root\.build/.test(qml), 'the log must name the build');
});

function findQmlFormat() {
  const names = ['qmlformat-qt6', 'qmlformat6', 'qmlformat'];
  const dirsToTry = [...(process.env.PATH || '').split(path.delimiter), '/usr/lib/qt6/bin', '/usr/lib64/qt6/bin'];
  for (const dir of dirsToTry) {
    for (const name of names) {
      const file = path.join(dir, name);
      try { fs.accessSync(file, fs.constants.X_OK); return file; } catch { /* not here */ }
    }
  }
  return null;
}
const qmlformat = findQmlFormat();
const qmlRequired = process.env.CAPRI_REQUIRE_QML === '1';

test('the agent script parses as QML', { skip: !qmlformat && !qmlRequired }, () => {
  if (!qmlformat) assert.fail('CAPRI_REQUIRE_QML=1 but no qmlformat found (Debian/Ubuntu: qt6-declarative-dev-tools)');
  try {
    execFileSync(qmlformat, [AGENT_QML], { stdio: ['ignore', 'ignore', 'pipe'], timeout: 30000 });
  } catch (err) {
    assert.fail(`qmlformat could not parse the agent capri-windows.qml:\n${err.stderr?.toString() || err.message}`);
  }
});

// ---------- the work area ----------

// What the script reports: KWin's logical pixels, the second output already less its panel.
const AREAS = [
  { output: { x: 0, y: 0, w: 1920, h: 1080 }, area: { x: 0, y: 0, w: 1920, h: 1040 } },
  { output: { x: 1920, y: 0, w: 1280, h: 720 }, area: { x: 1920, y: 0, w: 1280, h: 680 } },
];
const areasJson = (areas = AREAS) => JSON.stringify({ areas });

test('parseWorkAreas: every output with its usable rectangle; garbage is null', () => {
  assert.deepEqual(payload.parseWorkAreas(areasJson()), AREAS);
  assert.deepEqual(payload.parseWorkAreas(areasJson([{ output: { x: 0, y: 0, w: 1920, h: 1080 }, area: null }])),
    [{ output: { x: 0, y: 0, w: 1920, h: 1080 }, area: null }]);
  assert.deepEqual(payload.parseWorkAreas('{"areas":[]}'), []);
  const out = { x: 0, y: 0, w: 1920, h: 1080 };
  for (const bad of [
    '{broken', '[]', '{}', 'null', 'true', '{"areas":{}}', '{"areas":[],"extra":1}',
    JSON.stringify({ areas: [{ output: out }] }),                            // no area said at all
    JSON.stringify({ areas: [{ output: out, area: null, extra: 1 }] }),      // an unknown key
    JSON.stringify({ areas: [{ output: { ...out, w: 0 }, area: null }] }),   // no output rectangle
    JSON.stringify({ areas: [{ output: { ...out, x: 0.5 }, area: null }] }), // fractions
    JSON.stringify({ areas: [{ output: out, area: { ...out, h: 0 } }] }),    // no usable rectangle
    JSON.stringify({ areas: Array.from({ length: 17 }, () => ({ output: out, area: null })) }),
  ]) assert.equal(payload.parseWorkAreas(bad), null, bad);
});

test('logicalToDip: native and client-scaled logical pixels are DIPs, system-scaled ones are X pixels', () => {
  const r = { x: 2880, y: 0, w: 1920, h: 1020 }; // the second monitor of DISPLAYS, in X pixels
  assert.deepEqual(logicalToDip(r, DISPLAYS, { native: true, xwaylandScale: 'system' }), r);
  assert.deepEqual(logicalToDip(r, DISPLAYS, { native: false, xwaylandScale: 'client' }), r);
  assert.deepEqual(logicalToDip(r, DISPLAYS, { native: false, xwaylandScale: 'system' }), { x: 1920, y: 0, w: 1280, h: 680 });
  assert.deepEqual(logicalToDip(r, [], { native: false, xwaylandScale: 'system' }), r);
  assert.notEqual(logicalToDip(r, DISPLAYS, { native: true, xwaylandScale: 'system' }), r); // a copy
});

test('watch: workArea rides the Poll once for every caller; only KWin may answer it', async () => {
  const h = watchHarness();
  const s = await ready(h);
  const first = h.watch.workArea();
  const second = h.watch.workArea();
  const poll = JSON.parse((await h.bus.deliver('Poll', []))[0]);
  assert.deepEqual(poll.commands, [{ id: 1, op: 'workArea' }]); // one command for both callers
  assert.equal(poll.next, 150);                                 // the fast beat while it waits
  await assert.rejects(() => h.bus.deliver('WorkArea', [areasJson()], ':1.999'), /only KWin/);
  await h.bus.deliver('WorkArea', [areasJson()]);
  assert.deepEqual(await first, AREAS);
  assert.deepEqual(await second, AREAS);
  assert.deepEqual(JSON.parse((await h.bus.deliver('Poll', []))[0]).commands, []); // handed over once
  await h.watch.stop(s);
  assert.equal(h.clock.pending, 0);
});

test('watch: no answer in time is null; before the script is up it is null at once', async () => {
  const idle = watchHarness();
  assert.equal(await idle.watch.workArea(), null); // nothing running: nothing to ask
  assert.equal(idle.clock.pending, 0);

  const h = watchHarness({ workAreaMs: 1000 });
  const s = await ready(h);
  let settled = false;
  const asked = h.watch.workArea().then((v) => { settled = true; return v; });
  h.clock.advance(999); await flush();
  assert.equal(settled, false);
  h.clock.advance(1);
  assert.equal(await asked, null);
  await h.watch.stop(s);
  assert.equal(h.clock.pending, 0);
});

test('watch: a bad report is dropped and logged; a lost session answers null', async () => {
  const lines = [];
  const h = watchHarness({ log: { ...silentLog, warn: (m) => lines.push(m) } });
  const s = await ready(h);
  const asked = h.watch.workArea();
  await h.bus.deliver('WorkArea', ['not json']);
  assert.equal(lines.length, 1);
  await h.bus.deliver('WorkArea', [areasJson()]);
  assert.deepEqual(await asked, AREAS);

  const again = h.watch.workArea();
  h.bus.close(); // the bus is gone: nobody is left to answer
  assert.equal(await again, null);
  await h.watch.stop(s);
  assert.equal(h.clock.pending, 0);
});

test('backend: observe.workArea is the display\'s usable rectangle, in global DIPs', async () => {
  const h = backendHarness({ displays: DISPLAYS });
  assert.equal(await h.backend.command('observe.workArea', { displayId: 1 }), null); // no watch yet
  await h.startReady();
  const asked = h.backend.command('observe.workArea', { displayId: 2 });
  assert.deepEqual(JSON.parse((await h.bus().deliver('Poll', []))[0]).commands, [{ id: 1, op: 'workArea' }]);
  await h.bus().deliver('WorkArea', [areasJson()]);
  assert.deepEqual(await asked, { x: 1920, y: 0, w: 1280, h: 680 });
  await h.backend.stop();
  assert.equal(h.clock.pending, 0);
});

test('backend: through XWayland the report is in X pixels and comes back as DIPs', async () => {
  const h = backendHarness({ env: XWAYLAND_ENV, displays: DISPLAYS });
  await h.startReady();
  const asked = h.backend.command('observe.workArea', { displayId: 2 });
  await h.bus().deliver('Poll', []);
  await h.bus().deliver('WorkArea', [areasJson([
    { output: { x: 2880, y: 0, w: 1920, h: 1080 }, area: { x: 2880, y: 0, w: 1920, h: 1020 } },
  ])]);
  assert.deepEqual(await asked, { x: 1920, y: 0, w: 1280, h: 680 });
  await h.backend.stop();
  assert.equal(h.clock.pending, 0);
});

test('backend: an unknown display, an unreported output or an unknown area is null, never a guess', async () => {
  const h = backendHarness({ displays: DISPLAYS });
  await h.startReady();
  assert.equal(await h.backend.command('observe.workArea', { displayId: 99 }), null);
  const unknown = h.backend.command('observe.workArea', { displayId: 1 });
  await h.bus().deliver('Poll', []);
  await h.bus().deliver('WorkArea', [areasJson([{ output: { x: 0, y: 0, w: 1920, h: 1080 }, area: null }])]);
  assert.equal(await unknown, null);
  const elsewhere = h.backend.command('observe.workArea', { displayId: 2 });
  await h.bus().deliver('Poll', []);
  await h.bus().deliver('WorkArea', [areasJson([AREAS[0]])]); // only the first output reported
  assert.equal(await elsewhere, null);
  await h.backend.stop();
  assert.equal(h.clock.pending, 0);
});

test('agent: observe.workArea crosses the wire as a request and comes back as a rect', async () => {
  const clock = createFakeClock();
  const [host, far] = memoryPair();
  const seen = [];
  host.onMessage((raw) => seen.push(raw));
  const bus = createFakeBus({});
  const agent = startAgent({
    transport: far, clock, log: silentLog,
    backends: { kwin: () => createKwinBackend({ connect: async () => bus, scriptDir: tmp(), env: {} }) },
    onExit: () => {},
  });
  host.send(encode({
    kind: 'cmd', type: 'hello',
    payload: { env: KWIN_ENV, displays: DISPLAYS, overlay: { pid: 4242, title: 'capri-overlay', xid: null } },
  }));
  await flush(); await flush();
  await bus.deliver('Update', [JSON.stringify(PAYLOAD)]);
  await flush();
  host.send(encode({ kind: 'req', type: 'observe.workArea', id: 7, payload: { displayId: 1 } }));
  await flush();
  await bus.deliver('Poll', []);
  await bus.deliver('WorkArea', [areasJson([AREAS[0]])]);
  await flush(); await flush();
  const answer = seen.find((m) => m.kind === 'res' && m.type === 'observe.workArea');
  assert.equal(answer.id, 7);
  assert.deepEqual(answer.payload, { x: 0, y: 0, w: 1920, h: 1040 });
  host.send(encode({ kind: 'cmd', type: 'shutdown', payload: {} }));
  await flush();
  assert.equal(clock.pending, 0);
  void agent;
});

test('the agent script answers workArea from KWin and reports it on the receiver\'s own method', () => {
  assert.match(qml, /queued\[i\]\.op === "workArea"\) root\.sendWorkAreas\(\)/);
  assert.match(qml, /Workspace\.clientArea\(Workspace\.MaximizeArea, screen, Workspace\.currentDesktop\)/);
  assert.match(qml, /method: "WorkArea"/);
  assert.match(qml, /areaCall\.arguments = \[JSON\.stringify\(\{ areas: list \}\)\]/);
});