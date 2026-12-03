'use strict';

// L3: the agent's kwin backend against a real session bus and a forked stand-in
// org.kde.KWin. Skipped where there is no session bus, or a real KWin / a running Capri
// owns the names: CI runs it under dbus-run-session (the build job).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fork } = require('node:child_process');
const { Bus } = require('../src/main/platform/agent/lib/dbus-mini');
const { createKwinBackend } = require('../src/main/platform/agent/backends/kwin');

const FAKE = path.join(__dirname, 'fakes', 'kwin-fake.js');
const ENV = { server: 'wayland', desktop: 'kde', plasma: 6, ozone: null, kwinUnits: 'system' };
const clock = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h) };
const silent = { debug() {}, info() {}, warn() {}, error() {} };

const until = async (fn, ms = 15000) => {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error('timed out waiting for the kwin agent');
    await new Promise((r) => setTimeout(r, 20));
  }
};

async function skipReason() {
  let bus = null;
  try { bus = await Bus.connect(); } catch { return 'no session bus'; }
  for (const name of ['org.kde.KWin', 'org.capri.WindowBridge']) {
    try { await bus.getNameOwner(name); bus.close(); return `${name} is already owned`; } catch { /* unowned: good */ }
  }
  bus.close();
  return null;
}

function makeCtx(events) {
  return {
    env: ENV, clock, log: silent, exec: async () => '',
    connectBus: () => Bus.connect(), displays: () => [],
    identity: () => ({ pid: 4242, title: 'capri-overlay', xid: null }),
    emit: (type, p) => events.push([type, p]),
  };
}

function forkFake(t, messages) {
  const fake = fork(FAKE, [], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  fake.on('message', (m) => messages.push(m));
  t.after(() => { try { fake.send('exit'); } catch { /* already gone */ } fake.kill(); });
  return fake;
}

test('kwin e2e: handshake on a real bus; a restarted KWin reloads the script', { timeout: 60000 }, async (t) => {
  const skip = await skipReason();
  if (skip) return t.skip(skip);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-kwin-e2e-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const messages = [];
  const fake = forkFake(t, messages);
  await until(() => messages.some((m) => m.kind === 'owned'));

  const events = [];
  const backend = createKwinBackend({ scriptDir: dir });
  await backend.start(makeCtx(events));
  t.after(() => backend.stop());
  await until(() => events.some(([ty, p]) => ty === 'health' && p.state === 'ready'));
  assert.ok(messages.some((m) => m.kind === 'loaded'));
  assert.ok(messages.some((m) => m.kind === 'ran'));
  await until(() => events.some(([ty]) => ty === 'frame'));

  // KWin restarts: the name is lost and taken again from a fresh connection
  const loads = () => messages.filter((m) => m.kind === 'loaded').length;
  const readies = () => events.filter(([ty, p]) => ty === 'health' && p.state === 'ready').length;
  const frames = () => events.filter(([ty]) => ty === 'frame').length;
  const before = { loads: loads(), readies: readies(), frames: frames() };
  fake.send('restart');
  await until(() => loads() > before.loads, 20000);
  await until(() => readies() > before.readies, 20000);
  await until(() => frames() > before.frames);
  assert.ok(events.some(([ty, p]) => ty === 'health' && p.state === 'degraded'));
});

test('kwin e2e: the work area comes from the script, not from the client', { timeout: 60000 }, async (t) => {
  const skip = await skipReason();
  if (skip) return t.skip(skip);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-kwin-e2e-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const messages = [];
  const fake = forkFake(t, messages);
  await until(() => messages.some((m) => m.kind === 'owned'));

  // the client's own work area is the whole screen here; only the script knows the panel
  const display = {
    id: 1,
    bounds: { x: 0, y: 0, w: 1920, h: 1080 },
    workArea: { x: 0, y: 0, w: 1920, h: 1080 },
    scale: 1,
  };
  const events = [];
  const backend = createKwinBackend({ scriptDir: dir });
  await backend.start({ ...makeCtx(events), displays: () => [display] });
  t.after(() => backend.stop());
  await until(() => events.some(([ty, p]) => ty === 'health' && p.state === 'ready'));

  assert.deepEqual(await backend.command('observe.workArea', { displayId: 1 }), { x: 0, y: 0, w: 1920, h: 1040 });
  assert.ok(messages.some((m) => m.kind === 'commands' && m.commands.some((c) => c.op === 'workArea')));
});