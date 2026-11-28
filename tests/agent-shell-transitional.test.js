'use strict';
// The transitional accessors main.js still consumes must behave like LegacyShell's,
// so CAPRI_AGENT=1 is a drop-in for the soak. Removed with their callers in S5.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAgentShell } = require('../src/main/platform/shell/agent-shell');
const { createFakeClock } = require('./fakes/fake-clock');
const { memoryLauncher } = require('./fakes/agent-launcher');
const { CAPS } = require('./fakes/agent-fake');
const { ENV } = require('./fakes/agent-messages');

const silent = { debug() {}, info() {}, warn() {}, error() {} };
const make = () => {
  const clock = createFakeClock();
  const launcher = memoryLauncher({ beatMs: 0 });
  const shell = createAgentShell({ launcher, entry: 'memory', env: ENV, expected: CAPS, clock, log: silent });
  return { shell, clock, control: (t, p) => launcher.made.at(-1).control(t, p) };
};

test('cursor(): null before any pointer, then the last global DIP point', async () => {
  const m = make();
  assert.equal(m.shell.cursor(), null);
  await m.shell.start();
  m.control('fake.pointer', { x: 12, y: 34 });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(m.shell.cursor(), { x: 12, y: 34 });
  await m.shell.stop();
});

test('refresh(): re-publishes the last frame at the same revision; nothing before the first frame', async () => {
  const m = make();
  const seen = [];
  m.shell.observe.frames.subscribe((f) => seen.push(f.rev));
  m.shell.refresh();
  assert.deepEqual(seen, []);
  await m.shell.start();
  m.control('fake.frame', { rev: 7, fg: 0, dock: false, front: { ai: [], game: null }, wins: [], self: null });
  await new Promise((r) => setImmediate(r));
  m.shell.refresh();
  assert.deepEqual(seen, [7, 7]);
  await m.shell.stop();
});

test('inputKind(): the expected overlay input before ready, the reported one after', async () => {
  const m = make();
  assert.equal(m.shell.inputKind(), CAPS.overlay.input);
  await m.shell.start();
  assert.equal(m.shell.inputKind(), CAPS.overlay.input);
  await m.shell.stop();
});
