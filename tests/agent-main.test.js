'use strict';

// The agent skeleton in one process: a memory pair, a clock moved by hand, a backend the test
// drives. Every wait is the test's to see (clock.pending), every outcome its to choose. The real
// process boundary is the contract suite's business (tests/contract/agent-main.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { startAgent, BEAT_MS } = require('../src/main/platform/agent/agent-main');
const { PROTO, encode } = require('../src/main/platform/agent/protocol');
const { BACKENDS } = require('../src/main/platform/agent/backends');
const { describeGeneric } = require('../src/main/platform/agent/backends/generic');
const { memoryPair } = require('../src/main/platform/agent/transport/memory');
const { createFakeClock } = require('./fakes/fake-clock');
const { createFakeBackend } = require('./fakes/agent-backend');
const { CAPS } = require('./fakes/agent-fake');
const { ENV, DISPLAY, FRAME, FACT } = require('./fakes/agent-messages');
const { recordingLog } = require('./fakes/helpers');

const flush = () => new Promise((r) => setImmediate(r));
const cmd = (type, payload) => encode({ kind: 'cmd', type, payload });
const req = (id, type, payload) => encode({ kind: 'req', type, id, payload });
const HELLO = { env: ENV, displays: [DISPLAY], overlay: { pid: 4242, title: 'capri-overlay', xid: null } };
const GENERIC_ENV = { server: 'wayland', desktop: 'other', plasma: null, ozone: null, kwinUnits: 'system' };

function make({ backend = createFakeBackend(), backends, ...opts } = {}) {
  const clock = createFakeClock();
  const [host, far] = memoryPair();
  const { log, lines } = recordingLog();
  const seen = [];
  let closed = null;
  host.onMessage((raw) => seen.push(raw));
  host.onClose((r) => { closed = r; });
  const exits = [];
  const agent = startAgent({
    transport: far, clock, log,
    backends: backends || { kwin: () => backend.backend, x11: () => backend.backend, generic: () => backend.backend },
    onExit: () => exits.push(1),
    ...opts,
  });
  return {
    agent, clock, host, fb: backend, seen, lines, exits,
    closed: () => closed,
    send: (m) => host.send(m),
    of: (type) => seen.filter((m) => m && m.type === type),
  };
}

test('hello: the selected backend starts with the facts; ready carries its report', async () => {
  const m = make();
  m.send(cmd('hello', HELLO));
  await flush();
  assert.equal(m.fb.calls[0].op, 'start');
  assert.deepEqual(m.of('ready')[0].payload, { proto: PROTO, caps: CAPS });
  const ctx = m.fb.ctx();
  assert.deepEqual(ctx.env, ENV);
  assert.deepEqual(ctx.displays(), [DISPLAY]);
  assert.deepEqual(ctx.identity(), HELLO.overlay);
  assert.equal(m.agent.state(), 'ready');
  await m.agent.stop();
});

test('nothing before hello is acted on; the agent waits', async () => {
  const m = make();
  m.send(cmd('displays', { list: [DISPLAY] }));
  m.send(req(1, 'os.media', { action: 'pause' }));
  await flush();
  assert.equal(m.fb.calls.length, 0);
  assert.equal(m.of('ready').length, 0);
  assert.equal(m.of('os.media').length, 0);
  m.send(cmd('hello', HELLO));
  await flush();
  assert.equal(m.of('ready').length, 1);
  await m.agent.stop();
});

test('the beat says the process is alive every two seconds', async () => {
  const m = make();
  m.send(cmd('hello', HELLO));
  await flush();
  assert.equal(m.of('beat').length, 0);
  m.clock.advance(BEAT_MS);
  await flush();
  m.clock.advance(BEAT_MS);
  await flush();
  assert.deepEqual(m.of('beat').map((b) => b.payload.t), [2000, 4000]);
  await m.agent.stop();
  assert.equal(m.clock.pending, 0);
});

test('frames coalesce: first at once, the latest at the window edge, a lone one never waits', async () => {
  const m = make();
  m.send(cmd('hello', HELLO));
  await flush();
  const revs = () => m.of('frame').map((f) => f.payload.rev);
  m.fb.emit('frame', { ...FRAME, rev: 1 });
  await flush();
  assert.deepEqual(revs(), [1]);
  m.fb.emit('frame', { ...FRAME, rev: 2 });
  m.fb.emit('frame', { ...FRAME, rev: 3 });
  await flush();
  assert.deepEqual(revs(), [1]); // within the window: held, latest wins
  m.clock.advance(1000 / 60);
  await flush();
  assert.deepEqual(revs(), [1, 3]);
  m.clock.advance(100);
  m.fb.emit('frame', { ...FRAME, rev: 4 });
  await flush();
  assert.deepEqual(revs(), [1, 3, 4]); // quiet channel: immediate again
  await m.agent.stop();
  assert.equal(m.clock.pending, 0);
});

test('a steady stream leaves at most sixty frames a second; pointer is its own channel', async () => {
  const m = make();
  m.send(cmd('hello', HELLO));
  await flush();
  m.fb.emit('pointer', { x: 1, y: 2 });
  m.fb.emit('frame', { ...FRAME, rev: 0 });
  await flush();
  assert.equal(m.of('pointer').length, 1); // not held behind the frame channel
  for (let t = 8; t < 1000; t += 8) {
    m.fb.emit('frame', { ...FRAME, rev: t });
    m.clock.advance(8);
  }
  await flush();
  const n = m.of('frame').length;
  assert.ok(n >= 55 && n <= 61, `frames in 1 s: ${n}`); // sixty windows and the leading one
  await m.agent.stop();
});

test('rare events pass straight through', async () => {
  const m = make();
  m.send(cmd('hello', HELLO));
  await flush();
  m.fb.emit('fact', FACT);
  m.fb.emit('health', { state: 'degraded', reason: 'bus lost' });
  m.fb.emit('hotkey', { id: 'stow' });
  await flush();
  assert.deepEqual(m.of('fact')[0].payload, FACT);
  assert.deepEqual(m.of('health')[0].payload, { state: 'degraded', reason: 'bus lost' });
  assert.deepEqual(m.of('hotkey')[0].payload, { id: 'stow' });
  await m.agent.stop();
});

test('requests are answered; a refusal carries its code; nothing becomes null', async () => {
  const m = make();
  m.send(cmd('hello', HELLO));
  await flush();
  m.send(req(7, 'os.media', { action: 'pause' }));
  await flush();
  assert.deepEqual(m.of('os.media').at(-1), { v: 1, kind: 'res', type: 'os.media', id: 7, payload: true });
  m.fb.override('os.launch', { err: Object.assign(new Error('no such app'), { code: 'not-found' }) });
  m.send(req(8, 'os.launch', { id: 'x' }));
  await flush();
  const refusal = m.of('os.launch').at(-1);
  assert.equal(refusal.kind, 'res');
  assert.equal(refusal.id, 8);
  assert.deepEqual(refusal.err, { code: 'not-found', msg: 'no such app' });
  m.fb.override('os.terminal', { payload: undefined });
  m.send(req(9, 'os.terminal', { command: ['true'] }));
  await flush();
  assert.equal(m.of('os.terminal').at(-1).payload, null);
  await m.agent.stop();
});

test('a reply that does not fit the protocol is refused, not silence; the agent lives', async () => {
  const m = make();
  m.send(cmd('hello', HELLO));
  await flush();
  m.fb.override('os.media', { payload: 'x'.repeat(4 * 1024 * 1024 + 1) });
  m.send(req(11, 'os.media', { action: 'pause' }));
  await flush();
  const refused = m.of('os.media').at(-1);
  assert.equal(refused?.kind, 'res', 'the caller was left without an answer');
  assert.equal(refused.id, 11);
  assert.equal(refused.err.code, 'reply-invalid');
  assert.ok(m.lines.some(([l, msg]) => l === 'error' && /reply to os\.media failed/.test(msg)));
  assert.equal(m.agent.state(), 'ready');
  m.send(req(12, 'os.terminal', { command: ['true'] }));
  await flush();
  assert.equal(m.of('os.terminal').at(-1).payload, true);
  await m.agent.stop();
});

test('commands reach the backend; a refused command is logged and the agent lives', async () => {
  const m = make();
  m.send(cmd('hello', HELLO));
  await flush();
  m.send(cmd('overlay.focus', { on: true }));
  await flush();
  assert.deepEqual(m.fb.calls.find((c) => c.op === 'command').args, ['overlay.focus', { on: true }]);
  m.fb.override('overlay.stack', { err: new Error('no') });
  m.send(cmd('overlay.stack', {}));
  await flush();
  assert.ok(m.lines.some(([l, msg]) => l === 'warn' && /overlay.stack refused/.test(msg)));
  assert.equal(m.agent.state(), 'ready');
  m.send(req(3, 'os.media', { action: 'pause' }));
  await flush();
  assert.equal(m.of('os.media').at(-1).payload, true);
  await m.agent.stop();
});

test('displays said again reach the context', async () => {
  const m = make();
  m.send(cmd('hello', HELLO));
  await flush();
  m.send(cmd('displays', { list: [DISPLAY, { ...DISPLAY, id: 2 }] }));
  await flush();
  assert.deepEqual(m.fb.ctx().displays().map((d) => d.id), [1, 2]);
  await m.agent.stop();
});

test('what arrives while the backend is starting waits, then runs in order', async () => {
  let openStart;
  const fb = createFakeBackend({ start: () => new Promise((r) => { openStart = r; }) });
  const m = make({ backend: fb });
  m.send(cmd('hello', HELLO));
  await flush();
  assert.equal(m.agent.state(), 'starting');
  assert.equal(m.of('ready').length, 0);
  m.send(cmd('overlay.focus', { on: true }));
  m.send(req(9, 'os.media', { action: 'pause' }));
  await flush();
  assert.deepEqual(m.fb.calls.map((c) => c.op), ['start']);
  openStart();
  await flush();
  assert.equal(m.of('ready').length, 1);
  assert.deepEqual(m.fb.calls.map((c) => c.op), ['start', 'command', 'command']);
  assert.equal(m.of('os.media').at(-1).payload, true);
  await m.agent.stop();
});

test('shutdown: the backend stops, the wire closes, the process lets go, no timers left', async () => {
  const m = make();
  m.send(cmd('hello', HELLO));
  await flush();
  m.send(cmd('shutdown', {}));
  await flush();
  assert.ok(m.fb.calls.some((c) => c.op === 'stop'));
  assert.deepEqual(m.exits, [1]);
  assert.equal(m.agent.state(), 'stopped');
  assert.equal(m.clock.pending, 0);
  assert.ok(m.closed());
  m.send(cmd('hello', HELLO));
  await flush();
  assert.equal(m.fb.calls.filter((c) => c.op === 'start').length, 1); // nothing after the end
});

test('the host going away is a shutdown too', async () => {
  const m = make();
  m.send(cmd('hello', HELLO));
  await flush();
  m.host.close();
  await flush();
  assert.ok(m.fb.calls.some((c) => c.op === 'stop'));
  assert.deepEqual(m.exits, [1]);
  assert.equal(m.clock.pending, 0);
});

test('a backend that cannot start: typed, said, let go — never an unhandled crash', async () => {
  const fb = createFakeBackend({ start: () => Promise.reject(Object.assign(new Error('no bus'), { code: 'bus-gone' })) });
  const m = make({ backend: fb });
  m.send(cmd('hello', HELLO));
  await flush();
  assert.deepEqual(m.of('health').at(-1).payload, { state: 'degraded', reason: 'no bus' });
  assert.ok(m.lines.some(([l, msg]) => l === 'error' && /no bus/.test(msg)));
  m.clock.advance(0); // the last words have crossed: now it lets go
  await flush();
  assert.equal(m.agent.state(), 'stopped');
  assert.deepEqual(m.exits, [1]);
  assert.ok(m.closed());
  assert.equal(m.clock.pending, 0);
});

test('the build registry: generic env serves Tier 2; a backend not in the build is a typed refusal', async () => {
  const m = make({ backends: BACKENDS });
  m.send(cmd('hello', { ...HELLO, env: GENERIC_ENV }));
  await flush();
  assert.deepEqual(m.of('ready')[0].payload.caps, describeGeneric(GENERIC_ENV));
  m.send(req(1, 'os.media', { action: 'pause' }));
  await flush();
  assert.equal(m.of('os.media').at(-1).err.code, 'unsupported');
  m.send(req(2, 'observe.workArea', { displayId: 1 }));
  await flush();
  assert.equal(m.of('observe.workArea').at(-1).payload, null);
  await m.agent.stop();

  // ENV selects kwin; a registry without it is a typed refusal, never a silent fallback
  const k = make({ backends: { generic: BACKENDS.generic, x11: BACKENDS.x11 } });
  k.send(cmd('hello', HELLO));
  await flush();
  assert.match(k.of('health').at(-1).payload.reason, /no kwin backend/);
  k.clock.advance(0);
  await flush();
  assert.equal(k.agent.state(), 'stopped');
  assert.deepEqual(k.exits, [1]);
});

test('junk is refused and counted; the next message still works', async () => {
  const m = make();
  m.send(cmd('hello', HELLO));
  await flush();
  m.host.send({ v: 1, kind: 'cmd', type: 'nope', payload: {} });
  m.host.send({ v: 2, kind: 'cmd', type: 'shutdown', payload: {} });
  await flush();
  const refused = m.lines.filter(([l, msg]) => l === 'warn' && /protocol\.invalid/.test(msg));
  assert.equal(refused.length, 2);
  assert.equal(m.agent.state(), 'ready');
  m.send(req(3, 'os.media', { action: 'pause' }));
  await flush();
  assert.equal(m.of('os.media').at(-1).payload, true);
  await m.agent.stop();
});

test('the host may only send what is its to send', async () => {
  const m = make();
  m.send(cmd('hello', HELLO));
  await flush();
  m.host.send(encode({ kind: 'evt', type: 'beat', payload: { t: 1 } }));
  m.host.send({ v: 1, kind: 'res', type: 'os.media', id: 5, payload: true });
  await flush();
  assert.equal(m.fb.calls.filter((c) => c.op === 'command').length, 0);
  assert.ok(m.lines.some(([l, msg]) => l === 'warn' && /not the host's to send/.test(msg)));
  assert.equal(m.agent.state(), 'ready');
  await m.agent.stop();
});

test('hello said twice starts one backend', async () => {
  const m = make();
  m.send(cmd('hello', HELLO));
  await flush();
  m.send(cmd('hello', HELLO));
  await flush();
  assert.equal(m.fb.calls.filter((c) => c.op === 'start').length, 1);
  assert.ok(m.lines.some(([l, msg]) => l === 'warn' && /hello ignored/.test(msg)));
  await m.agent.stop();
});

test('shutdown while the backend is starting: nothing is adopted afterwards', async () => {
  let openStart;
  const fb = createFakeBackend({ start: () => new Promise((r) => { openStart = r; }) });
  const m = make({ backend: fb });
  m.send(cmd('hello', HELLO));
  await flush();
  m.send(cmd('shutdown', {}));
  await flush();
  assert.ok(fb.calls.some((c) => c.op === 'stop'));
  assert.deepEqual(m.exits, [1]);
  openStart();
  await flush();
  assert.equal(m.of('ready').length, 0);
  assert.equal(m.agent.state(), 'stopped');
  assert.equal(m.clock.pending, 0);
});

test('stop is idempotent', async () => {
  const m = make();
  m.send(cmd('hello', HELLO));
  await flush();
  await m.agent.stop();
  await m.agent.stop();
  assert.deepEqual(m.exits, [1]);
  assert.equal(m.fb.calls.filter((c) => c.op === 'stop').length, 1);
});