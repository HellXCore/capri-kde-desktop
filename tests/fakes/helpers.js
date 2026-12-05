'use strict';

// The boilerplate the suites repeat: a silent logger, a turn of the event loop, a wait that fails
// instead of hanging, a profile of the test's own, the renderer's ES modules loaded in Node, and a
// screen whose refreshes are the test's to drive. Node builtins only — the kde-plasma CI job runs
// the fakes without node_modules.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// The ports' Logger (core/ports.js), and the input strategies' own log shape.
const silentLog = { debug() {}, info() {}, warn() {}, error() {} };
const silentConsole = { log() {}, warn() {}, error() {} };

// A recorder with the Logger's four levels: what a component said, in order.
function recordingLog() {
  const lines = [];
  const log = {};
  for (const level of ['debug', 'info', 'warn', 'error']) log[level] = (msg) => lines.push([level, msg]);
  return { log, lines };
}

const flush = () => new Promise((r) => setImmediate(r));
const settle = async (turns = 4) => { for (let i = 0; i < turns; i++) await flush(); };

// Wait for a condition on real timers; fail with `message` rather than hang the runner. Not for
// suites that mock globalThis.setTimeout — there, wait with flush()/settle().
async function until(fn, ms = 5000, step = 10, message = 'timed out waiting') {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error(message);
    await new Promise((r) => setTimeout(r, step));
  }
}

// A profile of the test's own: the assistants' hook status is read from disk on every refresh, and
// it must never be the machine's ~/.claude, ~/.codex or ~/.gemini. `env` sets more variables,
// `unset` removes some; everything is put back and the directory removed after the test.
function withHermeticHooksEnv(t, { prefix = 'capri-test-', env = {}, unset = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const next = { CLAUDE_CONFIG_DIR: dir, CODEX_HOME: dir, AGY_CONFIG_DIR: dir, ...env };
  const keys = [...new Set([...Object.keys(next), ...unset])];
  const prev = new Map(keys.map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(next)) process.env[k] = String(v);
  for (const k of unset) delete process.env[k];
  t.after(() => {
    for (const [k, v] of prev) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

// The renderer's ES modules, loaded in Node: browser code (src/renderer/package.json says
// type: module), and util.js reads matchMedia the moment it is imported.
function importRenderer(file) {
  globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
  return import(pathToFileURL(path.resolve(__dirname, '..', '..', 'src', 'renderer', 'js', file)).href);
}

// requestAnimationFrame on a clock the test moves: the frames wait until refresh() is called.
function fakeScreen(t, timers) {
  let id = 0;
  const frames = new Map();
  t.mock.method(globalThis, 'setTimeout', timers.setTimeout);
  t.mock.method(globalThis, 'clearTimeout', timers.clearTimeout);
  t.mock.method(performance, 'now', timers.now);
  globalThis.requestAnimationFrame = (fn) => { frames.set(++id, fn); return id; };
  globalThis.cancelAnimationFrame = (key) => frames.delete(key);
  t.after(() => { delete globalThis.requestAnimationFrame; delete globalThis.cancelAnimationFrame; });
  return {
    get pending() { return frames.size + timers.timeouts; },
    refresh() { const due = [...frames.values()]; frames.clear(); for (const fn of due) fn(timers.now()); },
  };
}

// A 60 Hz screen with its own clock: run(until) interleaves the timers that come due with the
// refreshes, so a loop drawn on twos is measured in drawings and in frame requests.
function fakeRefreshScreen(t) {
  const REFRESH = 1000 / 60;
  let now = 0;
  let id = 0;
  const timers = new Map();
  const frames = new Map();
  const stats = { rafs: 0, timers: 0 };
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => { stats.timers++; timers.set(++id, { fn, at: now + ms }); return id; });
  t.mock.method(globalThis, 'clearTimeout', (key) => timers.delete(key));
  globalThis.requestAnimationFrame = (fn) => { stats.rafs++; frames.set(++id, fn); return id; };
  globalThis.cancelAnimationFrame = (key) => frames.delete(key);
  t.after(() => { delete globalThis.requestAnimationFrame; delete globalThis.cancelAnimationFrame; });
  let refreshes = 0; // counted, so the refresh times never get stuck on a rounding error
  const run = (to) => {
    while (now < to) {
      const nextRefresh = (refreshes + 1) * REFRESH;
      const timer = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (timer && timer[1].at <= nextRefresh) {
        now = Math.max(now, timer[1].at);
        timers.delete(timer[0]);
        timer[1].fn();
        continue;
      }
      now = nextRefresh;
      refreshes++;
      const due = [...frames.entries()];
      frames.clear();
      for (const [, fn] of due) fn(now);
    }
  };
  return { run, stats, now: () => now, REFRESH };
}

module.exports = {
  silentLog, silentConsole, recordingLog, flush, settle, until,
  withHermeticHooksEnv, importRenderer, fakeScreen, fakeRefreshScreen,
};