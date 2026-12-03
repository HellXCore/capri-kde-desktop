'use strict';

// D2: the screen lock lives in the agent now. L1: the screensaver watch on the FakeBus — the
// ActiveChanged signal becomes a fact, a foreign sender is ignored, a new owner is looked up
// again after the throttle, GetActive is read on every start. L2: the lock fact crosses the
// agent protocol, and an agent restart restores the state (the new watch reads GetActive again,
// no signal needed). Host: the power watch over FakeShell — lock facts drive it, devices facts
// do not disturb the remembered lock.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createScreensaverWatch, createScreensaver, OWNER_RECHECK_MS } = require('../src/main/platform/agent/services/screensaver');
const { createServices } = require('../src/main/platform/agent/services');
const { startAgent } = require('../src/main/platform/agent/agent-main');
const { memoryPair } = require('../src/main/platform/agent/transport/memory');
const { encode } = require('../src/main/platform/agent/protocol');
const { createPowerWatch } = require('../src/main/app/power');
const { createFakeBus } = require('./fakes/fake-bus');
const { createFakeClock } = require('./fakes/fake-clock');
const { createFakeShell } = require('./fakes/fake-shell');

const FDO = 'org.freedesktop.ScreenSaver';
const GNOME = 'org.gnome.ScreenSaver';
const silent = { debug() {}, info() {}, warn() {}, error() {} };
const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r)); };

function busWith({ name = FDO, owner = ':1.50', active = false } = {}) {
  const bus = createFakeBus({ owner: null });
  if (owner) bus.owners.set(name, owner);
  bus.active.set(name, active);
  return bus;
}

function watchOn(bus) {
  const clock = createFakeClock();
  const facts = [];
  const failures = [];
  const watch = createScreensaverWatch({
    connect: async () => bus, clock,
    onLock: (l) => facts.push(l), onFailed: (e) => failures.push(e),
  });
  return { clock, facts, failures, watch };
}

// ---------- L1: the watch on the FakeBus ----------

test('screensaver: GetActive is the first fact; the owner\'s ActiveChanged follows', async () => {
  const bus = busWith({ active: true });
  const m = watchOn(bus);
  const s = await m.watch.start();
  assert.deepEqual(m.facts, [true]); // the current value, before any signal
  bus.signal({ iface: FDO, member: 'ActiveChanged', sender: ':1.50', value: false });
  await settle();
  assert.deepEqual(m.facts, [true, false]);
  await m.watch.stop(s);
  assert.equal(bus.closed, true);
  assert.equal(m.clock.pending, 0);
});

test('screensaver: a signal from anyone but the name\'s owner is ignored', async () => {
  const bus = busWith({ active: false });
  const m = watchOn(bus);
  const s = await m.watch.start();
  bus.signal({ iface: FDO, member: 'ActiveChanged', sender: ':1.50', value: false });
  await settle(); // the owner is cached now
  const before = m.facts.length;
  bus.signal({ iface: FDO, member: 'ActiveChanged', sender: ':1.999', value: true });
  await settle();
  assert.equal(m.facts.length, before);
  await m.watch.stop(s);
});

test('screensaver: a restarted screensaver (a new owner) is picked up after the lookup throttle', async () => {
  const bus = busWith({ active: false });
  const m = watchOn(bus);
  const s = await m.watch.start();
  bus.signal({ iface: FDO, member: 'ActiveChanged', sender: ':1.50', value: false });
  await settle();
  bus.owners.set(FDO, ':1.77');
  bus.signal({ iface: FDO, member: 'ActiveChanged', sender: ':1.77', value: true });
  await settle();
  assert.equal(m.facts.at(-1), false); // within the throttle: the new sender is not trusted yet
  m.clock.advance(OWNER_RECHECK_MS + 1);
  bus.signal({ iface: FDO, member: 'ActiveChanged', sender: ':1.77', value: true });
  await settle();
  assert.equal(m.facts.at(-1), true); // looked up again: the new owner speaks
  await m.watch.stop(s);
});

test('screensaver: the GNOME name answers when the freedesktop one is absent', async () => {
  const bus = busWith({ name: GNOME, owner: ':1.60', active: true });
  const m = watchOn(bus);
  const s = await m.watch.start();
  assert.deepEqual(m.facts, [true]); // GetActive fell through to the GNOME name
  bus.signal({ iface: GNOME, member: 'ActiveChanged', sender: ':1.60', value: false });
  await settle();
  assert.deepEqual(m.facts, [true, false]);
  await m.watch.stop(s);
});

test('screensaver: a signal that is not a boolean is dropped', async () => {
  const bus = busWith();
  const m = watchOn(bus);
  const s = await m.watch.start();
  const before = m.facts.length;
  const base = { sender: ':1.50', iface: FDO, member: 'ActiveChanged', le: true, bodyStart: 16 };
  bus.signal({ iface: FDO, member: 'ActiveChanged', sender: ':1.50', msg: { ...base, signature: 's', buf: Buffer.alloc(24) } });
  bus.signal({ iface: FDO, member: 'ActiveChanged', sender: ':1.50', msg: { ...base, signature: 'b', buf: Buffer.alloc(18) } });
  await settle();
  assert.equal(m.facts.length, before);
  await m.watch.stop(s);
});

test('screensaver: a lost bus is a typed failure; stop closes quietly', async () => {
  const bus = busWith();
  const m = watchOn(bus);
  const s = await m.watch.start();
  bus.close();
  assert.equal(m.failures.length, 1);
  assert.equal(m.failures[0].code, 'bus-gone');
  await m.watch.stop(s); // already failed: no second failure, no throw
  assert.equal(m.failures.length, 1);
});

test('screensaver: no bus yet is a retry, not a latch; the state arrives when it appears (R8)', async () => {
  const clock = createFakeClock();
  let bus = null;
  const facts = [];
  const runner = createScreensaver({
    connect: async () => { if (!bus) throw new Error('no session bus to connect to'); return bus; },
    clock, log: silent, onLock: (l) => facts.push(l),
  });
  await settle();
  assert.deepEqual(facts, []);
  assert.equal(clock.pending, 1); // the retry is armed; nothing given up
  bus = busWith({ active: true });
  clock.advance(250);
  await settle();
  assert.deepEqual(facts, [true]);
  await runner.stop();
  assert.equal(clock.pending, 0);
  assert.equal(bus.closed, true);
});

// ---------- L2: the fact crosses the wire; a restart restores the state ----------

test('agent: the lock fact crosses the wire; an agent restart reads the state again', async () => {
  const clock = createFakeClock();
  let currentBus = busWith({ active: false });
  const services = createServices({ exec: async () => '', connectBus: async () => currentBus, clock, log: silent });
  const env = { server: 'wayland', desktop: 'other', plasma: null, ozone: null, kwinUnits: 'system' };
  const hello = () => encode({ kind: 'cmd', type: 'hello', payload: { env, displays: [], overlay: { pid: 4242, title: 'capri-overlay', xid: null } } });
  const run = async () => {
    const [host, far] = memoryPair();
    const seen = [];
    host.onMessage((m) => seen.push(m));
    const agent = startAgent({ transport: far, clock, log: silent, services, onExit: () => {} });
    host.send(hello());
    await settle();
    return { host, seen, agent };
  };
  const factsOf = (seen) => seen.filter((m) => m.type === 'fact').map((m) => m.payload);

  const first = await run();
  assert.ok(first.seen.some((m) => m.type === 'ready'));
  assert.deepEqual(factsOf(first.seen), [{ kind: 'lock', locked: false }]); // GetActive on start
  currentBus.signal({ iface: FDO, member: 'ActiveChanged', sender: ':1.50', value: true });
  await settle();
  assert.deepEqual(factsOf(first.seen), [{ kind: 'lock', locked: false }, { kind: 'lock', locked: true }]);

  // the agent goes away; the supervisor's next attempt is a new process with a fresh connection
  first.host.send(encode({ kind: 'cmd', type: 'shutdown', payload: {} }));
  await settle();
  assert.equal(first.agent.state(), 'stopped');
  assert.equal(currentBus.closed, true);
  currentBus = busWith({ active: true }); // the screen got locked while the agent was away

  const second = await run();
  assert.deepEqual(factsOf(second.seen), [{ kind: 'lock', locked: true }]); // no signal needed
  second.host.send(encode({ kind: 'cmd', type: 'shutdown', payload: {} }));
  await settle();
  assert.equal(clock.pending, 0);
});

// ---------- the host: the power watch over FakeShell ----------

function hostWatch(t) {
  t.mock.method(globalThis, 'setTimeout', () => 0); // the rearm hooks; nothing to wait for here
  const fake = createFakeShell();
  const power = new EventEmitter();
  const changes = [];
  const watch = createPowerWatch({
    powerMonitor: power, shell: fake.shell,
    onChange: (s) => changes.push(s), onRearm: () => {},
  });
  t.after(() => watch.stop());
  return { fake, power, changes, watch };
}

test('power: lock facts drive the watch; devices facts do not disturb the lock', (t) => {
  const m = hostWatch(t);
  m.fake.emitFact({ kind: 'devices', usb: ['STICK'], plug: null });
  assert.equal(m.watch.away, false);
  m.fake.emitFact({ kind: 'lock', locked: true });
  assert.equal(m.watch.away, true);
  assert.deepEqual(m.watch.state().why, ['locked']);
  m.fake.emitFact({ kind: 'devices', usb: [], plug: null });
  assert.equal(m.watch.away, true); // the lock is remembered, not read off the newest fact
  m.fake.emitFact({ kind: 'lock', locked: false });
  assert.equal(m.watch.away, false);
  assert.deepEqual(m.changes.map((s) => s.away), [true, false]);
});

test('power: the probe after a wake reads the agent\'s last lock word', async (t) => {
  const m = hostWatch(t);
  m.fake.emitFact({ kind: 'lock', locked: true });
  m.power.emit('suspend');
  assert.deepEqual(m.watch.state().why, ['asleep', 'locked']);
  m.power.emit('resume'); // isLocked: still locked per the agent
  await settle();
  assert.equal(m.watch.away, true);
  assert.deepEqual(m.watch.state().why, ['locked']);
  m.fake.emitFact({ kind: 'lock', locked: false });
  assert.equal(m.watch.away, false);
});

test('power: a watch created after the first fact learns it from last()', (t) => {
  t.mock.method(globalThis, 'setTimeout', () => 0);
  const fake = createFakeShell();
  fake.emitFact({ kind: 'lock', locked: true });
  const watch = createPowerWatch({
    powerMonitor: new EventEmitter(), shell: fake.shell,
    onChange: () => {}, onRearm: () => {},
  });
  t.after(() => watch.stop());
  assert.equal(watch.away, true);
});

test('power: stop() leaves the fact channel and the power events', (t) => {
  const m = hostWatch(t);
  m.watch.stop();
  m.fake.emitFact({ kind: 'lock', locked: true });
  assert.equal(m.watch.away, false);
  assert.equal(m.power.listenerCount('suspend'), 0);
});