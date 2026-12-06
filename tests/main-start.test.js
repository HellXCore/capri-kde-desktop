'use strict';

// The composition root must survive a platform shell that refuses to start. The agent-backed
// shell rejects its start() on a build mismatch (a protocol version or backend this build does
// not speak) and on a quit before the first ready; left unhandled, that rejection takes the whole
// app down exactly when the health channel already says 'failed' and she is meant to run without
// the platform. main.js is loaded in a vm with Electron and the app services stood in for; the
// desktop's start() is the seam under test. The refusal itself (health 'failed', no retry loop)
// is pinned by the agent-shell tests.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createFakeElectron, loadMainInVm } = require('./fakes/fake-electron');
const { withHermeticHooksEnv, settle } = require('./fakes/helpers');
const { createFakeClock } = require('./fakes/fake-clock');

function loadMain(t, { start, stop = null, createDesktop = null }) {
  const dir = withHermeticHooksEnv(t, { prefix: 'capri-main-start-' });
  const unhandled = [];
  const onUnhandled = (err) => unhandled.push(err);
  process.on('unhandledRejection', onUnhandled);
  t.after(() => process.removeListener('unhandledRejection', onUnhandled));

  const calls = [];
  const desktop = {
    create() { calls.push('create'); },
    wire() { calls.push('wire'); },
    start() { calls.push('start'); return start(); },
    stop() { calls.push('stop'); return stop ? stop() : Promise.resolve(); },
    close() { calls.push('close'); },
    overlay: () => null, ctl: () => null, shell: () => ({ caps: () => ({ backend: 'generic' }) }),
  };
  const host = {
    createSettings: () => ({}), createUpdates: () => ({}), createTray: () => ({}),
    refreshSessionFacts() { calls.push('facts'); },
    sendCommand() {}, sendPower() {}, toggleVisible() {},
  };

  const { electron, state } = createFakeElectron({ dir });
  const lines = [];
  const say = (level) => (...args) => lines.push([level, args.join(' ')]);
  loadMainInVm({
    electron,
    sink: { log: say('log'), info: say('info'), warn: say('warn'), error: say('error'), debug: say('debug') },
    stubs: {
      'src/main/app/desktop': { createDesktop: createDesktop || (() => desktop), PERCH_ON_TOP: true },
      'src/main/app/host': { createHost: () => host },
      'src/main/app/features': { createFeatures: () => ({}) },
      'src/main/app/ipc/handlers': { registerChannels: () => {} },
      'src/main/app/demo': { createDemo: () => ({}) },
      'src/main/app/power': { createPowerWatch: () => ({ stop() {}, state: () => ({ away: false, why: [] }) }) },
      'src/main/features/bridge': { createBridge: () => ({ start: () => Promise.resolve(), stop() {} }) },
    },
  });
  return {
    flush: () => settle(3), calls, unhandled, lines,
    appEvents: state.appEvents,
    quits: () => state.calls.quit + state.calls.exit,
    exits: () => state.calls.exit,
    quitCount: () => state.calls.quit,
  };
}

const REFUSALS = [
  ['a protocol version this build does not speak',
    Object.assign(new Error('the agent speaks protocol 2, this build speaks 1'), { code: 'protocol-version' })],
  ['a quit before the first ready',
    Object.assign(new Error('the shell is stopped'), { code: 'stopped' })],
];

for (const [name, err] of REFUSALS) {
  test(`a shell start refused by ${name}: logged, the app lives, teardown still runs`, async (t) => {
    const m = loadMain(t, { start: () => Promise.reject(err) });
    await m.flush();
    assert.deepEqual(m.unhandled, [], 'the rejection must be handled where start() is called');
    assert.ok(m.lines.some(([level, msg]) => level === 'error'
      && msg.includes('[capri] platform shell:') && msg.includes(err.message)), 'the refusal is said out loud');
    assert.equal(m.quits(), 0, 'she runs without the platform, not quit');
    assert.ok(m.calls.includes('start'));
    m.appEvents.emit('will-quit');
    assert.ok(m.calls.includes('stop'), 'will-quit still stops the shell');
    await m.flush(); // the window closes once the stops settle, not before
    assert.ok(m.calls.includes('close'));
  });
}

test('a shell that starts normally says nothing through the refusal path', async (t) => {
  const m = loadMain(t, { start: () => Promise.resolve() });
  await m.flush();
  assert.deepEqual(m.unhandled, []);
  assert.equal(m.lines.some(([, msg]) => msg.includes('[capri] platform shell:')), false);
  assert.ok(m.calls.includes('start'));
  assert.equal(m.exits(), 0, 'a healthy start must not exit');
});

test('a startup that throws is said and exits, not a windowless zombie', async (t) => {
  const m = loadMain(t, {
    start: () => Promise.resolve(),
    createDesktop: () => { throw new Error('assembly boom'); },
  });
  await m.flush();
  assert.equal(m.exits(), 1, 'a failed assembly must exit the process');
  assert.equal(m.quitCount(), 0, 'exit(1), not a polite quit that runs teardown');
  assert.ok(m.lines.some(([level, msg]) => level === 'error'
    && msg.includes('[capri] startup failed:') && msg.includes('assembly boom')), 'the failure is said out loud');
  assert.deepEqual(m.unhandled, [], 'the rejection is handled where whenReady is chained');
});

test('will-quit: a wedged shell stop never holds the quit past the cap', async (t) => {
  const timers = createFakeClock();
  t.mock.method(globalThis, 'setTimeout', timers.setTimeout);
  t.mock.method(globalThis, 'clearTimeout', timers.clearTimeout);
  const m = loadMain(t, { start: () => Promise.resolve(), stop: () => new Promise(() => {}) });
  await m.flush();
  let prevented = 0;
  m.appEvents.emit('will-quit', { preventDefault: () => { prevented += 1; } });
  assert.equal(prevented, 1, 'the first quit is held while the stops run');
  assert.ok(m.calls.includes('stop'));
  await m.flush();
  assert.equal(m.quitCount(), 0, 'still within the cap');
  timers.advance(3000);
  await m.flush();
  assert.equal(m.quitCount(), 1, 'the quit went through despite the wedged stop');
  assert.equal(m.exits(), 0);
  assert.ok(m.calls.includes('close'));
});