'use strict';

// What the shell adds on top of the contract: the wishes replayed after a restart, the requests in
// flight refused with a code that says what happened, the beat watchdog, and the two refusals that
// retrying cannot fix. Everything on a clock moved by hand.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAgentShell, SHUTDOWN_GRACE_MS } = require('../src/main/platform/shell/agent-shell');
const { createFakeClock } = require('./fakes/fake-clock');
const { memoryLauncher } = require('./fakes/agent-launcher');
const { memoryPair } = require('../src/main/platform/agent/transport/memory');
const { encode } = require('../src/main/platform/agent/protocol');
const { CAPS } = require('./fakes/agent-fake');
const { ENV, DISPLAY } = require('./fakes/agent-messages');
const { recordingLog, silentLog } = require('./fakes/helpers');

const flush = () => new Promise((r) => setImmediate(r));
const back = async (clock, ms = 250) => { clock.advance(ms); await flush(); await flush(); };

function make({ caps = CAPS, ...opts } = {}) {
  const clock = createFakeClock();
  const launcher = memoryLauncher({ caps, beatMs: 0 });
  const { log, lines } = recordingLog();
  const shell = createAgentShell({ launcher, entry: 'memory', env: ENV, expected: CAPS, clock, log, ...opts });
  return { shell, clock, launcher, lines, control: (t, p) => launcher.made.at(-1).control(t, p) };
}

test('the wishes are replayed on every ready, in the order the agent needs them', async () => {
  const m = make();
  m.shell.setDisplays([DISPLAY]);
  m.shell.overlay.identity({ pid: 4242, title: 'capri-overlay', xid: null });
  m.shell.overlay.zones({ rects: [{ x: 1, y: 2, w: 3, h: 4 }], dpr: 2 });
  m.shell.overlay.focus(true);
  assert.equal(await m.shell.control.hotkey('stow', 'Ctrl+Alt+C'), true);
  await m.shell.start();
  const order = ['hello', 'displays', 'overlay.zones', 'overlay.focus', 'hotkey.set'];
  assert.deepEqual(m.launcher.made[0].received.map((x) => x.type), order);
  assert.deepEqual(m.launcher.made[0].received[0].payload.overlay, { pid: 4242, title: 'capri-overlay', xid: null });
  m.control('fake.exit');
  await back(m.clock);
  assert.equal(m.launcher.made.length, 2);
  assert.deepEqual(m.launcher.made[1].received.map((x) => x.type), order);
  assert.equal(m.shell.health.last().state, 'ready');
  await m.shell.stop();
});

test('a request in flight when the agent dies is refused, and the next one is answered', async () => {
  const m = make();
  await m.shell.start();
  m.control('fake.stall');
  const shot = m.shell.os.screenshot({ display: DISPLAY, multi: false });
  const refused = assert.rejects(shot, (err) => err instanceof Error && err.code === 'agent-restarted');
  m.control('fake.exit');
  await refused;
  assert.equal(m.shell.health.last().state, 'degraded');
  await back(m.clock);
  assert.equal(m.shell.health.last().state, 'ready');
  assert.ok(Buffer.isBuffer(await m.shell.os.screenshot({ display: DISPLAY, multi: false })));
  await m.shell.stop();
});

test('the beat watchdog: an agent that goes silent is replaced', async () => {
  const m = make();
  await m.shell.start();
  m.control('fake.mute');
  m.clock.advance(5999);
  assert.equal(m.launcher.made.length, 1);
  m.clock.advance(1);
  assert.equal(m.shell.health.last().state, 'degraded');
  await back(m.clock);
  assert.equal(m.launcher.made.length, 2);
  assert.equal(m.shell.health.last().state, 'ready');
  await m.shell.stop();
});

test('a protocol version this build does not speak is fatal, not a retry loop', async () => {
  const m = make();
  await m.shell.start();
  m.control('fake.raw', { v: 2, kind: 'evt', type: 'beat', payload: { t: 1 } });
  await flush(); // the wire delivers on a microtask: nothing is refused synchronously
  assert.equal(m.shell.health.last().state, 'failed');
  await assert.rejects(m.shell.os.windows(), { code: 'protocol-version' });
  m.clock.advance(600000);
  await flush();
  assert.equal(m.launcher.made.length, 1);
  await m.shell.stop();
});

test('a backend that is not the one this build expects is fatal at the handshake', async () => {
  const m = make({ caps: { ...CAPS, backend: 'x11' } });
  await assert.rejects(m.shell.start(), { code: 'backend-mismatch' });
  assert.equal(m.shell.health.last().state, 'failed');
  m.clock.advance(600000);
  await flush();
  assert.equal(m.launcher.made.length, 1);
});

test('junk from the agent is dropped and counted; the next message still arrives', async () => {
  const m = make();
  await m.shell.start();
  const seen = [];
  m.shell.observe.frames.subscribe((f) => seen.push(f));
  m.control('fake.raw', { v: 1, kind: 'evt', type: 'nope', payload: {} });
  m.control('fake.raw', { v: 1, kind: 'evt', type: 'beat', payload: { t: 'now' } });
  m.control('fake.frame', { rev: 1, fg: 0, dock: false, front: { ai: [], game: null }, wins: [], self: null });
  await flush();
  assert.equal(seen.length, 1);
  // the refusals belong to the shell's own reader, which counts and logs them; the fake's
  // codec counts what arrives on the agent's side, and nothing invalid does
  const refused = m.lines.filter(([level, msg]) => level === 'warn' && /protocol\.invalid/.test(msg));
  assert.equal(refused.length, 2);
  assert.match(refused[0][1], /protocol\.invalid #1 \(unknown\)/);
  assert.match(refused[1][1], /protocol\.invalid #2 \(invalid\)/);
  assert.equal(m.shell.health.last().state, 'ready');
  await m.shell.stop();
});

test('a request that is never answered times out, and the next one is answered', async () => {
  const m = make();
  await m.shell.start();
  m.control('fake.stall');
  const slow = m.shell.os.media('pause');
  m.clock.advance(5000);
  await assert.rejects(slow, { code: 'timeout' });
  m.control('fake.release');
  assert.equal(await m.shell.os.media('pause'), true);
  await m.shell.stop();
});

// A picture is not a quick question: the agent may try spectacle (up to 15 s) and then the
// portal (up to 10 s) inside one request. Its wait covers the whole stack; the rest keep the default.
test('screenshot: the wait covers the tool stack; other requests keep the 5 s default', async () => {
  const m = make();
  await m.shell.start();
  m.control('fake.stall');
  let settled = null;
  const shot = m.shell.os.screenshot({ display: DISPLAY, multi: false });
  shot.then((png) => { settled = { png }; }, (err) => { settled = { err }; });
  const refused = assert.rejects(m.shell.os.media('pause'), { code: 'timeout' });
  m.clock.advance(5000);
  await refused; // everything else still times out at the default
  await flush();
  assert.equal(settled, null, 'the picture was refused at 5 s while its tools may take 25');
  m.control('fake.release');
  assert.ok(Buffer.isBuffer(await shot)); // the picture that took its time still arrives
  await m.shell.stop();
});

test('screenshot: a picture that never comes times out at 30 s, and the message says so', async () => {
  const m = make();
  await m.shell.start();
  m.control('fake.stall');
  let settled = null;
  const shot = m.shell.os.screenshot({ display: DISPLAY, multi: false });
  shot.then((png) => { settled = { png }; }, (err) => { settled = { err }; });
  // a live agent keeps beating while its tools work (the watchdog has its own test)
  for (let left = 29999; left > 0; left -= 2000) {
    m.clock.advance(Math.min(2000, left));
    m.control('fake.beat', { t: m.clock.now() });
    await flush();
  }
  assert.equal(settled, null);
  m.clock.advance(1);
  await assert.rejects(shot, { code: 'timeout', message: /os\.screenshot: no answer in 30000 ms/ });
  m.control('fake.release');
  await m.shell.stop();
});

test("the agent's error is the caller's code; a wrong result shape is refused", async () => {
  const m = make();
  await m.shell.start();
  m.control('fake.override', { type: 'os.launch', err: { code: 'not-found', msg: 'no such app' } });
  await assert.rejects(m.shell.os.launch('x'), { code: 'not-found' });
  m.control('fake.override', { type: 'os.media', payload: 'yes' });
  await assert.rejects(m.shell.os.media('pause'), { code: 'invalid-result' });
  assert.equal(await m.shell.os.terminal(['true']), true);
  await m.shell.stop();
});

test('a picture crosses as base64 and reaches the caller as a Buffer', async () => {
  const m = make();
  await m.shell.start();
  const png = await m.shell.os.screenshot({ display: DISPLAY, multi: false });
  assert.ok(Buffer.isBuffer(png));
  assert.deepEqual([...png], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  await m.shell.stop();
});

test('a big picture (6 MiB of base64) crosses memoryPair whole and becomes a Buffer', async () => {
  const m = make();
  await m.shell.start();
  // while it is ready: the beat watchdog and the supervisor's stability window
  const armed = m.clock.pending;
  const bytes = Buffer.alloc(4.5 * 1024 * 1024, 7); // 6 MiB once base64-encoded
  let settled = null;
  const shot = m.shell.os.screenshot({ display: DISPLAY, multi: false });
  shot.then((b) => { settled = b; }, (e) => { settled = e; });
  // the request above is id 1; the reply rides raw, as the agent's own encode would send it
  m.control('fake.raw', { v: 1, kind: 'res', type: 'os.screenshot', id: 1, payload: bytes.toString('base64') });
  await flush();
  assert.ok(Buffer.isBuffer(settled), 'the 6 MiB picture never arrived');
  assert.equal(settled.length, bytes.length);
  assert.equal(settled[0], 7);
  assert.equal(m.clock.pending, armed); // answered without the clock moving, its timer gone
  await m.shell.stop();
  assert.equal(m.clock.pending, 0);
});

test('a reply over the picture bound is refused at once (invalid-result), not by the timeout', async () => {
  const m = make();
  await m.shell.start();
  const armed = m.clock.pending; // the beat watchdog and the stability window
  let settled = null;
  const shot = m.shell.os.screenshot({ display: DISPLAY, multi: false });
  shot.then((b) => { settled = b; }, (e) => { settled = e; });
  m.control('fake.raw', { v: 1, kind: 'res', type: 'os.screenshot', id: 1, payload: 'x'.repeat(48 * 1024 * 1024 + 1) });
  await flush();
  assert.ok(settled instanceof Error, 'the oversized reply was dropped in silence');
  assert.equal(settled.code, 'invalid-result');
  assert.match(settled.message, /os\.screenshot/);
  assert.ok(m.lines.some(([l, msg]) => l === 'warn' && /protocol\.invalid/.test(msg))); // still counted and logged
  assert.equal(m.clock.pending, armed); // refused without the clock moving, its timer gone
  assert.equal(await m.shell.os.media('pause'), true); // the shell goes on serving
  await m.shell.stop();
  assert.equal(m.clock.pending, 0);
});

test("caps: the host's expectation before ready, the agent's report after", async () => {
  const m = make();
  assert.deepEqual(m.shell.caps(), CAPS);
  const taken = m.shell.caps();
  taken.apps.list = false;
  assert.equal(m.shell.caps().apps.list, true); // a copy, not the shell's state
  await m.shell.start();
  assert.deepEqual(m.shell.caps(), CAPS);
  await m.shell.stop();
  assert.equal(m.shell.caps().backend, 'kwin');
});

test('requests never throw synchronously; before the agent they are refused', async () => {
  const m = make();
  let p;
  assert.doesNotThrow(() => { p = m.shell.os.windows(); });
  await assert.rejects(p, { code: 'agent-unavailable' });
  await assert.rejects(m.shell.overlay.request({ x: 0, y: 0, w: 10, h: 10 }), { code: 'agent-unavailable' });
  await m.shell.stop();
});

test("the agent's own degraded health is surfaced, and its recovery", async () => {
  const m = make();
  await m.shell.start();
  const seen = [];
  m.shell.health.subscribe((h) => seen.push(h.state));
  m.control('fake.health', { state: 'degraded', reason: 'the session bus is gone' });
  await flush();
  assert.deepEqual(m.shell.health.last(), { state: 'degraded', reason: 'the session bus is gone' });
  assert.equal(await m.shell.os.media('pause'), true); // services still answer
  m.control('fake.health', { state: 'ready' });
  await flush();
  assert.deepEqual(seen, ['degraded', 'ready']);
  await m.shell.stop();
});

test('placement resolves when the compositor confirms it, and is replayed after a restart', async () => {
  const m = make();
  await m.shell.start();
  const rect = { x: 10, y: 20, w: 300, h: 200 };
  const asked = m.shell.overlay.request(rect);
  m.control('fake.actual', { rect: { x: 0, y: 0, w: 1, h: 1 } }); // somewhere else: still waiting
  m.control('fake.actual', { rect });
  assert.deepEqual(await asked, rect);
  m.control('fake.exit');
  await back(m.clock);
  const types = m.launcher.made[1].received.map((x) => x.type);
  assert.ok(types.includes('overlay.want'));
  await m.shell.stop();
});

// Confirming a placement. KWin rounds a fractional placement by a pixel, and that is still
// the place asked for; two pixels away is somewhere else. Red before the tolerance: an answer off
// by one never matched, so every fractional placement waited out the 5 s timeout (the controller
// had already fallen back at its own 1500 ms) and was never confirmed.
test('placement: a confirmation rounded by a pixel resolves; two pixels away times out', async () => {
  const m = make();
  await m.shell.start();
  const rect = { x: 10, y: 20, w: 300, h: 200 };

  // ±1 on every field: the promise resolves, and with the confirmed rect — the real place
  const rounded = { x: 11, y: 19, w: 299, h: 201 };
  let confirmed = null;
  const near = m.shell.overlay.request(rect).then((r) => { confirmed = r; return r; });
  m.control('fake.actual', { rect: rounded });
  await flush();
  assert.deepEqual(confirmed, rounded); // was null: strict equality refused the rounded place
  await near;

  // ±2 on one field: not the place asked for — the wait goes on and ends in timeout
  const far = m.shell.overlay.request(rect);
  m.control('fake.actual', { rect: { x: 12, y: 20, w: 300, h: 200 } });
  await flush();
  m.clock.advance(5000);
  await assert.rejects(far, { code: 'timeout' });
  await m.shell.stop();
});

test('stop() is final: everything after it is refused with stopped', async () => {
  const m = make();
  await m.shell.start();
  m.control('fake.stall');
  const pending = m.shell.os.windows();
  await m.shell.stop();
  await assert.rejects(pending, { code: 'stopped' });
  await m.shell.stop();
  await assert.rejects(m.shell.os.windows(), { code: 'stopped' });
  await assert.rejects(m.shell.control.hotkey('stow', 'Ctrl+Alt+C'), { code: 'stopped' });
  await assert.rejects(m.shell.start(), { code: 'stopped' });
  assert.equal(m.clock.pending, 0);
});

test('stop(): the agent is told to shut down, and the kill waits for its let-go', async () => {
  const clock = createFakeClock();
  const order = [];
  const told = [];
  const launcher = {
    async start() {
      const [host, far] = memoryPair();
      far.onMessage((raw) => {
        if (!raw || typeof raw !== 'object') return;
        if (raw.type === 'hello') far.send(encode({ kind: 'evt', type: 'ready', payload: { proto: 1, caps: CAPS } }));
        if (raw.type === 'shutdown') { told.push(raw); clock.setTimeout(() => far.close(), 200); } // lets go in 200 ms
      });
      host.onClose(() => order.push('closed'));
      return { transport: host, kill: () => { order.push('kill'); host.close(); } };
    },
  };
  const shell = createAgentShell({ launcher, entry: 'memory', env: ENV, expected: CAPS, clock, log: silentLog });
  await shell.start();
  let stopped = false;
  const stopping = shell.stop().then(() => { stopped = true; });
  await flush();
  assert.equal(told.length, 1, 'the catalog shutdown was sent');
  assert.equal(stopped, false, 'the agent is still letting go');
  assert.deepEqual(order, [], 'nothing killed while the agent cleans up');
  clock.advance(200);
  await stopping;
  assert.deepEqual(order, ['closed', 'kill'], 'the kill waits for the agent\'s own let-go');
  assert.equal(clock.pending, 0); // the grace timer was dropped, not waited out
});

test('stop(): an agent that never lets go is killed after the grace, not held forever', async () => {
  const clock = createFakeClock();
  const kills = [];
  const launcher = {
    async start() {
      const [host, far] = memoryPair();
      // answers the handshake, then goes deaf: nothing it is told makes it let go
      far.onMessage((raw) => {
        if (raw && raw.type === 'hello') far.send(encode({ kind: 'evt', type: 'ready', payload: { proto: 1, caps: CAPS } }));
      });
      return { transport: host, kill: () => { kills.push(1); host.close(); } };
    },
  };
  const shell = createAgentShell({ launcher, entry: 'wedged', env: ENV, expected: CAPS, clock, log: silentLog });
  await shell.start();
  let stopped = false;
  const stopping = shell.stop().then(() => { stopped = true; });
  await flush();
  assert.equal(stopped, false, 'the grace is still running');
  assert.deepEqual(kills, []);
  clock.advance(SHUTDOWN_GRACE_MS - 1);
  await flush();
  assert.equal(stopped, false);
  clock.advance(1);
  await stopping;
  assert.deepEqual(kills, [1]);
  assert.equal(clock.pending, 0);
});

test('stop(): a channel already closed is not waited for', async () => {
  const m = make();
  await m.shell.start();
  m.control('fake.exit'); // the agent let go on its own; the retry is armed
  await flush();
  await m.shell.stop();
  assert.equal(m.clock.pending, 0); // no grace timer for a transport that is already gone
});

test('health says starting until the agent itself says ready; requests are refused meanwhile', async () => {
  const clock = createFakeClock();
  const [host] = memoryPair(); // nobody on the far end: hello is never answered
  const launcher = { async start() { return { transport: host, kill: () => host.close() }; } };
  const log = { debug() {}, info() {}, warn() {}, error() {} };
  const shell = createAgentShell({ launcher, entry: 'silent', env: ENV, expected: CAPS, clock, log });
  const started = shell.start();
  await flush();
  assert.equal(shell.health.last().state, 'starting'); // was 'ready': the process being up is not the handshake
  await assert.rejects(shell.os.windows(), { code: 'agent-unavailable' });
  const stopping = shell.stop();
  clock.advance(SHUTDOWN_GRACE_MS); // nobody on the far end: the grace runs out, then the kill
  await stopping;
  await assert.rejects(started, { code: 'stopped' });
  assert.equal(clock.pending, 0);
});

// The process is up but the agent never answers hello. The supervisor's own
// start window ended when launcher.start resolved, so nothing retried: the shell sat in
// 'starting' forever. A handshake deadline turns the silence into a failed attempt + retry.
test('an agent that never answers hello: the handshake deadline turns it into a retry', async () => {
  const clock = createFakeClock();
  const made = [];
  const launcher = {
    async start() {
      const [host] = memoryPair(); // nobody on the far end: hello is never answered
      made.push(host);
      return { transport: host, kill: () => host.close() };
    },
  };
  const log = { debug() {}, info() {}, warn() {}, error() {} };
  const policy = { backoffMs: [10, 20, 40], stableAfterMs: 1000, startTimeoutMs: 50 };
  const shell = createAgentShell({ launcher, entry: 'silent', env: ENV, expected: CAPS, clock, log, policy });
  const started = shell.start();
  await flush();
  assert.equal(shell.health.last().state, 'starting');
  clock.advance(policy.startTimeoutMs - 1);
  assert.equal(shell.health.last().state, 'starting'); // was: starting forever, no retry
  assert.equal(made.length, 1);
  clock.advance(1);
  assert.equal(shell.health.last().state, 'degraded');
  clock.advance(policy.backoffMs[0]);
  await flush();
  assert.equal(made.length, 2); // a fresh process, a fresh hello
  assert.equal(shell.health.last().state, 'starting');
  const stopping = shell.stop();
  clock.advance(SHUTDOWN_GRACE_MS); // both silent attempts are killed after their grace
  await stopping;
  await assert.rejects(started, { code: 'stopped' });
  assert.equal(clock.pending, 0);
});

// kwin/x11 emit health:degraded ("watch is starting") BEFORE the agent's ready.
// The ready handler cleared agentReason, so the shell reported 'ready' while the watch was down.
test('the watch starting before ready: the shell stays degraded until the watch says ready', async () => {
  const clock = createFakeClock();
  const [host, far] = memoryPair();
  const launcher = { async start() { return { transport: host, kill: () => host.close() }; } };
  const log = { debug() {}, info() {}, warn() {}, error() {} };
  const shell = createAgentShell({ launcher, entry: 'manual', env: ENV, expected: CAPS, clock, log });
  const started = shell.start();
  await flush();
  far.send(encode({ kind: 'evt', type: 'health', payload: { state: 'degraded', reason: 'the kwin watch is starting' } }));
  await flush();
  assert.equal(shell.health.last().state, 'starting'); // the handshake has not happened yet
  far.send(encode({ kind: 'evt', type: 'ready', payload: { proto: 1, caps: CAPS } }));
  await flush();
  await started;
  // was { state: 'ready' }: the handshake clobbered the watch's own degraded word
  assert.deepEqual(shell.health.last(), { state: 'degraded', reason: 'the kwin watch is starting' });
  far.send(encode({ kind: 'evt', type: 'health', payload: { state: 'ready' } }));
  await flush();
  assert.deepEqual(shell.health.last(), { state: 'ready' });
  const stopping = shell.stop();
  clock.advance(SHUTDOWN_GRACE_MS); // the stand-in peer never lets go on its own
  await stopping;
  assert.equal(clock.pending, 0);
});

test('cursor(): null before any pointer, then the last global DIP point', async () => {
  const m = make();
  assert.equal(m.shell.cursor(), null);
  await m.shell.start();
  m.control('fake.pointer', { x: 12, y: 34 });
  await flush();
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
  await flush();
  m.shell.refresh();
  assert.deepEqual(seen, [7, 7]);
  await m.shell.stop();
});