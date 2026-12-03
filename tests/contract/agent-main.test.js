'use strict';

// The real agent-main in a forked process, under the same DesktopShell contract every implementation
// passes: AgentShell on one side, the entry + FakeBackend on the other, the whole protocol over a
// genuine process boundary. Then the build's own generic backend, forked the same way: its report
// is the golden Tier 2 policy, its refusals are typed, and shutdown lets the process go.

const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { runShellContract } = require('./shell.contract');
const { createAgentShell } = require('../../src/main/platform/shell/agent-shell');
const { describeGeneric } = require('../../src/main/platform/agent/backends/generic');
const { forkLauncher } = require('../fakes/agent-launcher');
const { CAPS } = require('../fakes/agent-fake');
const { ENV } = require('../fakes/agent-messages');

const ENTRY = path.join(__dirname, '..', 'fakes', 'agent-main-entry.js');
const realClock = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h) };
const silent = { debug() {}, info() {}, warn() {}, error() {} };
const until = async (fn, ms = 5000) => {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error('timed out waiting for the agent');
    await new Promise((r) => setTimeout(r, 10));
  }
};

runShellContract('AgentShell + forked agent-main (FakeBackend)', (t) => {
  const launcher = forkLauncher(ENTRY, ['--fake']);
  const shell = createAgentShell({ launcher, entry: ENTRY, env: ENV, expected: CAPS, clock: realClock, log: silent });
  t.after(() => shell.stop());
  return {
    shell,
    drive: {
      frame: (f) => launcher.say('fake.emit', { type: 'frame', payload: f }),
      stall: () => { launcher.say('fake.stall'); return () => launcher.say('fake.release'); },
    },
  };
});

test('the forked agent: a burst leaves first and last, the beat runs, shutdown lets go', { timeout: 15000 }, async (t) => {
  const launcher = forkLauncher(ENTRY, ['--fake']);
  const shell = createAgentShell({ launcher, entry: ENTRY, env: ENV, expected: CAPS, clock: realClock, log: silent });
  t.after(() => shell.stop());
  const frames = [];
  shell.observe.frames.subscribe((f) => frames.push(f));
  await shell.start();
  assert.equal(await shell.os.media('pause'), true); // a request crosses and comes back
  const child = launcher.children[0];
  const beats = [];
  child.on('message', (m) => { if (m && m.type === 'beat') beats.push(m); });
  launcher.say('fake.burst', { n: 30 }); // thirty frames in one synchronous breath
  await until(() => frames.length >= 2);
  await new Promise((r) => setTimeout(r, 150));
  assert.deepEqual(frames.map((f) => f.rev), [1, 30]); // coalesced to the first and the latest
  await until(() => beats.length >= 2);
  const exited = new Promise((r) => child.once('exit', (code) => r(code)));
  child.send({ v: 1, kind: 'cmd', type: 'shutdown', payload: {} });
  assert.equal(await exited, 0);
});

test('the build\'s generic backend, forked: the Tier 2 report, typed refusals, a clean let-go', { timeout: 15000 }, async (t) => {
  const env = { server: 'wayland', desktop: 'other', plasma: null, ozone: null, kwinUnits: 'system' };
  const expected = describeGeneric(env);
  const launcher = forkLauncher(ENTRY);
  const shell = createAgentShell({ launcher, entry: ENTRY, env, expected, clock: realClock, log: silent });
  t.after(() => shell.stop());
  assert.deepEqual(shell.caps(), expected); // the host's expectation before ready
  await shell.start();
  assert.deepEqual(shell.caps(), expected); // and the agent's own report after
  assert.equal(await shell.observe.workArea(1), null);
  await assert.rejects(shell.os.media('pause'), { code: 'unsupported' });
  const child = launcher.children[0];
  const exited = new Promise((r) => child.once('exit', (code) => r(code)));
  child.send({ v: 1, kind: 'cmd', type: 'shutdown', payload: {} });
  assert.equal(await exited, 0);
});