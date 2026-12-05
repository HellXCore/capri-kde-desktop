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

function loadMain(t, { start }) {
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
    stop() { calls.push('stop'); return Promise.resolve(); },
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
      'src/main/app/desktop': { createDesktop: () => desktop, PERCH_ON_TOP: true },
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
    assert.ok(m.calls.includes('close'));
  });
}

test('a shell that starts normally says nothing through the refusal path', async (t) => {
  const m = loadMain(t, { start: () => Promise.resolve() });
  await m.flush();
  assert.deepEqual(m.unhandled, []);
  assert.equal(m.lines.some(([, msg]) => msg.includes('[capri] platform shell:')), false);
  assert.ok(m.calls.includes('start'));
});