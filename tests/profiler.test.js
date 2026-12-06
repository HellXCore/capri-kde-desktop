'use strict';

// The dev profiler without Electron: a fake app, a fake loop monitor, a manual timer. What is
// checked is what it counts and how it reports it, not the clock.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createProfiler, summaryLine, table } = require('../src/main/app/profiler');

function rig({ delays = { p50: 12e6, p99: 15e6, max: 30e6 } } = {}) {
  let t = 0;
  const handlers = {};
  const app = {
    on: (event, fn) => { handlers[event] = fn; },
    getAppMetrics: () => [
      { pid: 10, type: 'Browser', cpu: { percentCPUUsage: 3.456 }, memory: { workingSetSize: 204800 } },
      { pid: 11, type: 'GPU', cpu: { percentCPUUsage: 12 }, memory: { workingSetSize: 102400 } },
    ],
  };
  const monitor = () => ({
    enable() {}, disable() {}, reset() {}, percentile: (p) => (p === 50 ? delays.p50 : delays.p99), get max() { return delays.max; },
  });
  let tickFn = null;
  const timers = { every: (fn) => { tickFn = fn; return { unref() {} }; }, stop() { tickFn = null; } };
  const lines = [];
  const profiler = createProfiler({
    app, now: () => t, log: { log: (l) => lines.push(l) }, monitor, timers, resolutionMs: 10, logEvery: 2,
  });
  return { profiler, app, handlers, lines, delays, advance: (ms) => { t += ms; }, tick: () => tickFn() };
}

test('the loop delay is what is left after the timer resolution is taken off', () => {
  const { profiler, advance, tick } = rig();
  profiler.start();
  advance(1000); tick();
  const [rec] = profiler.history();
  assert.deepEqual(rec.loop, { p50: 2, p99: 5, max: 20 });
});

test('a tick record holds the processes: cpu rounded, memory in MB', () => {
  const { profiler, advance, tick } = rig();
  profiler.start();
  advance(1000); tick();
  assert.deepEqual(profiler.history()[0].metrics.map((m) => [m.type, m.cpu, m.memMB, m.self]),
    [['Browser', 3.46, 200, false], ['GPU', 12, 100, false]]);
});

test('wrapIpc counts both kinds, passes calls and results through, and marks renderer:ready once', async () => {
  const { profiler, advance, tick } = rig();
  profiler.start();
  const seen = {};
  const real = { handle: (ch, fn) => { seen[ch] = fn; }, on: (ch, fn) => { seen[ch] = fn; } };
  const wrapped = profiler.wrapIpc(real);
  wrapped.handle('config:get', async () => 'cfg');
  wrapped.on('renderer:ready', () => {});
  assert.equal(await seen['config:get']({}, { a: 1 }), 'cfg');
  seen['renderer:ready']({}, undefined);
  seen['renderer:ready']({}, undefined);
  advance(1000); tick();
  const rec = profiler.history()[0];
  assert.equal(rec.ipcIn['config:get'].n, 1);
  assert.equal(rec.ipcIn['config:get'].bytes, 7);       // {"a":1}
  assert.equal(rec.ipcIn['renderer:ready'].n, 2);
  assert.equal(typeof profiler.snapshot().marks['renderer-ready'], 'number');
});

test('wrapIpc: a handler that throws is still counted, and the throw is not swallowed', async () => {
  const { profiler } = rig();
  profiler.start();
  const seen = {};
  const wrapped = profiler.wrapIpc({ handle: (ch, fn) => { seen[ch] = fn; }, on() {} });
  wrapped.handle('x', async () => { throw new Error('boom'); });
  await assert.rejects(() => seen.x({}, null), /boom/);
  assert.equal(profiler.snapshot().ipcIn[0].key, 'x');
});

test('wrapLauncher counts envelopes each way, keeps the rest of the handle, marks the agent ready', async () => {
  const { profiler } = rig();
  profiler.start();
  let deliver = null;
  const sent = [];
  const launcher = {
    start: async () => ({
      kill: () => 'killed',
      transport: { send: (m) => sent.push(m), onMessage: (fn) => { deliver = fn; }, onClose() {}, close() {} },
    }),
  };
  const handle = await profiler.wrapLauncher(launcher).start('entry');
  const got = [];
  handle.transport.onMessage((m) => got.push(m));
  handle.transport.send({ kind: 'cmd', type: 'hello', payload: {} });
  deliver({ kind: 'evt', type: 'beat', payload: { t: 1 } });
  deliver({ kind: 'evt', type: 'ready', payload: {} });
  assert.equal(handle.kill(), 'killed');
  assert.equal(sent.length, 1);
  assert.equal(got.length, 2);
  const snap = profiler.snapshot();
  assert.deepEqual(snap.agentIn.map((r) => r.key).sort(), ['evt:beat', 'evt:ready']);
  assert.equal(snap.agentOut[0].key, 'cmd:hello');
  assert.ok('agent-ready' in snap.marks && 'agent-spawn' in snap.marks && 'agent-process-up' in snap.marks);
});

test('snapshot gives rates over the time since the reset, and reset starts over', () => {
  const { profiler, advance } = rig();
  profiler.start();
  const seen = {};
  const wrapped = profiler.wrapIpc({ handle() {}, on: (ch, fn) => { seen[ch] = fn; } });
  wrapped.on('pointer', () => {});
  for (let i = 0; i < 50; i++) seen.pointer({}, null);
  advance(5000);
  const first = profiler.snapshot({ reset: true });
  assert.equal(first.ipcIn[0].perSec, 10);
  assert.equal(first.windowMs, 5000);
  advance(1000);
  assert.deepEqual(profiler.snapshot().ipcIn, []);
});

test('the console line: every logEvery ticks, with rates and the busiest names', () => {
  const { profiler, advance, tick, lines } = rig();
  profiler.start();
  const seen = {};
  const wrapped = profiler.wrapIpc({ handle() {}, on: (ch, fn) => { seen[ch] = fn; } });
  wrapped.on('overlay:pointer', () => {});
  for (let i = 0; i < 20; i++) seen['overlay:pointer']({}, null);
  advance(1000); tick();
  assert.equal(lines.length, 0);
  advance(1000); tick();
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^\[perf\] loop p99 5 max 20 ms \| ipc in 10\/s \(overlay:pointer 10\/s\)/);
  assert.match(lines[0], /cpu Browser 3\.5% GPU 12%/);
});

test('summaryLine and table: empty input, and rows busiest first with the limit', () => {
  assert.equal(summaryLine([], 1000), '');
  const rows = table(new Map([['a', { n: 1, ms: 1, bytes: 0 }], ['b', { n: 9, ms: 9, bytes: 2048 }], ['c', { n: 5, ms: 0, bytes: 0 }]]), 2, 2);
  assert.deepEqual(rows.map((r) => r.key), ['b', 'c']);
  assert.deepEqual(rows[0], { key: 'b', n: 9, perSec: 4.5, avgMs: 1, kbPerSec: 1 });
});

test('stop disables the timer', () => {
  const { profiler, tick } = rig();
  profiler.start();
  profiler.stop();
  assert.throws(() => tick(), TypeError); // the manual timer is gone: nothing is scheduled
});

test('profileFlags: only under --dev; the window flag implies counting', () => {
  const { profileFlags } = require('../src/main/app/profiler');
  assert.deepEqual(profileFlags(['--dev', '--profile'], true), { on: true, window: false });
  assert.deepEqual(profileFlags(['--dev', '--profile-window'], true), { on: true, window: true });
  assert.deepEqual(profileFlags(['--profile', '--profile-window'], false), { on: false, window: false });
  assert.deepEqual(profileFlags(['--dev'], true), { on: false, window: false });
});

test('openWindow: its own window is not counted, each tick is sent to it, closing stops the sending', () => {
  const { profiler, handlers, advance, tick } = rig();
  profiler.start();
  const sent = [];
  const loaded = [];
  let closed = null;
  class FakeWindow {
    constructor(opts) {
      this.opts = opts;
      this.id = 7;
      this.webContents = { send: (...a) => sent.push(a), getOSProcessId: () => 11, once() {} };
      handlers['browser-window-created']({}, this); // the event comes while the constructor runs
    }
    isDestroyed() { return false; }
    on(event, fn) { if (event === 'closed') closed = fn; }
    loadFile(f) { loaded.push(f); }
    show() {}
  }
  const win = profiler.openWindow({ BrowserWindow: FakeWindow, root: '/app' });
  assert.equal(profiler.snapshot().marks['window-7-created'], undefined);   // not marked: it is the profiler's own
  assert.equal(win.opts.webPreferences.contextIsolation, true);
  assert.equal(win.opts.webPreferences.sandbox, true);
  assert.equal(win.opts.webPreferences.preload, '/app/src/profile-preload.js');
  assert.deepEqual(loaded, ['/app/src/renderer/profile.html']);
  advance(1000); tick();
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], 'perf:tick');
  assert.deepEqual(sent[0][1].metrics.filter((m) => m.self).map((m) => m.type), ['GPU']); // pid 11 is this window's
  assert.equal(profiler.openWindow({ BrowserWindow: FakeWindow, root: '/app' }), win);    // asked again: the same window, shown
  closed();
  advance(1000); tick();
  assert.equal(sent.length, 1);
});

test('snapshot loop: the median of the ticks, the worst of them, and a reset starts over', () => {
  const { profiler, advance, tick, delays } = rig();
  profiler.start();
  const ms = (n) => n * 1e6;
  for (const [p99, max] of [[ms(12), ms(15)], [ms(14), ms(40)], [ms(70), ms(90)]]) {
    delays.p50 = ms(11); delays.p99 = p99; delays.max = max;
    advance(1000); tick();
  }
  assert.deepEqual(profiler.snapshot({ reset: true }).loop, { p50: 1, p99: 4, p99Worst: 60, max: 80, ticks: 3 });
  assert.deepEqual(profiler.snapshot().loop, { p50: 0, p99: 0, p99Worst: 0, max: 0, ticks: 0 });
});

test('the profiler runs one loop monitor, and a coarse one: its own wakeups are not what it measures', () => {
  let made = 0;
  let resolution = null;
  const { profiler } = rig();
  const real = require('../src/main/app/profiler');
  const monitor = (opts) => { made += 1; resolution = opts.resolution; return { enable() {}, disable() {}, reset() {}, percentile: () => 0, max: 0 }; };
  real.createProfiler({ app: { on() {}, getAppMetrics: () => [] }, monitor, timers: { every: () => ({ unref() {} }), stop() {} } }).start();
  assert.equal(made, 1);
  assert.ok(resolution >= 20);
  assert.ok(profiler);
});

test('a window is marked when it starts loading, when its DOM is ready and when it has loaded', () => {
  const { profiler, handlers } = rig();
  profiler.start();
  const once = {};
  handlers['browser-window-created']({}, { id: 3, webContents: { send() {}, once: (ev, fn) => { once[ev] = fn; } } });
  once['did-start-loading'](); once['dom-ready'](); once['did-finish-load']();
  const marks = profiler.snapshot().marks;
  for (const k of ['window-3-created', 'window-3-start-loading', 'window-3-dom-ready', 'window-3-loaded']) assert.equal(typeof marks[k], 'number', k);
});