'use strict';

// The dev profiler (--dev --profile): what the main process is doing, in numbers. It counts, it does
// not decide: the event loop's delay, the IPC in and out per channel, the agent's messages per type,
// the processes' CPU and memory, and the startup milestones. Nothing here is built in a normal run;
// the composition root asks for it only under the flag. The counters live in memory and cost
// a JSON.stringify per message for the sizes, which is why it is a flag and not always on.
//
// It is read three ways: a line in the console every few seconds, snapshot() for the bench through
// the debug bridge, and a window (profile.html) that is sent every tick.

const path = require('node:path');
const { monitorEventLoopDelay } = require('node:perf_hooks');

const RING = 120;
const GROUPS = ['ipcIn', 'ipcOut', 'agentIn', 'agentOut'];

// --profile counts, --profile-window counts and shows it; both only under --dev.
const profileFlags = (argv, dev) => {
  const window = Boolean(dev) && argv.includes('--profile-window');
  return { on: window || (Boolean(dev) && argv.includes('--profile')), window };
};

const round = (n, d = 2) => { const k = 10 ** d; return Math.round(n * k) / k; };

function approxBytes(value) {
  try { return JSON.stringify(value)?.length ?? 0; } catch { return 0; } // intentional: a size is a hint
}

// A Map of { n, ms, bytes } as rows, busiest first. `seconds` turns the counts into rates.
function table(map, seconds, limit = 12) {
  const per = seconds > 0 ? seconds : 1;
  return [...map.entries()]
    .sort((a, b) => b[1].n - a[1].n)
    .slice(0, limit)
    .map(([key, e]) => ({
      key, n: e.n, perSec: round(e.n / per), avgMs: e.n ? round(e.ms / e.n, 3) : 0, kbPerSec: round(e.bytes / 1024 / per),
    }));
}

// The few words that say what the last records held, for the console: the loop's worst, the rates
// of every group and the busiest names in each. `records` are tick records, `tickMs` apart.
function summaryLine(records, tickMs) {
  if (!records.length) return '';
  const seconds = (records.length * tickMs) / 1000;
  const sum = (group) => {
    const all = new Map();
    for (const r of records) {
      for (const [key, e] of Object.entries(r[group])) {
        const into = all.get(key) || { n: 0, ms: 0, bytes: 0 };
        into.n += e.n; into.ms += e.ms; into.bytes += e.bytes;
        all.set(key, into);
      }
    }
    return all;
  };
  const part = (label, group) => {
    const rows = table(sum(group), seconds, 3);
    const total = round(rows.reduce((n, r) => n + r.perSec, 0), 1);
    const top = rows.map((r) => `${r.key} ${r.perSec}/s`).join(', ');
    return `${label} ${total}/s${top ? ` (${top})` : ''}`;
  };
  const p99 = Math.max(...records.map((r) => r.loop.p99));
  const max = Math.max(...records.map((r) => r.loop.max));
  const last = records.at(-1);
  const cpu = {};
  for (const m of last.metrics) cpu[m.type] = round((cpu[m.type] || 0) + m.cpu, 1);
  const cpuText = Object.entries(cpu).map(([t, v]) => `${t} ${v}%`).join(' ');
  return `[perf] loop p99 ${p99} max ${max} ms | ${part('ipc in', 'ipcIn')} | ${part('ipc out', 'ipcOut')}`
    + ` | ${part('agent in', 'agentIn')} | ${part('agent out', 'agentOut')} | cpu ${cpuText}`;
}

/**
 * @param {{
 *   app: { getAppMetrics: () => any[], on: Function },
 *   now?: () => number, log?: { log: Function }, tickMs?: number, logEvery?: number, resolutionMs?: number,
 *   monitor?: typeof monitorEventLoopDelay, timers?: { every: Function, stop: Function },
 * }} deps
 */
function createProfiler({
  app, now = () => performance.now(), log = console, tickMs = 1000, logEvery = 10, resolutionMs = 20,
  monitor = monitorEventLoopDelay, timers = { every: setInterval, stop: clearInterval },
}) {
  const fresh = () => Object.fromEntries(GROUPS.map((g) => [g, new Map()]));
  let cum = fresh();      // since the last reset: what snapshot() reports
  let cur = fresh();      // since the last tick: what a record holds
  let since = now();
  const marks = {};
  const history = [];
  const listeners = new Set();
  // One monitor, and a coarse one: each is a timer that wakes the main thread every `resolutionMs`,
  // and a profiler that adds hundreds of wakeups a second would be measuring itself. What is
  // reported over a longer span is made of the per-tick figures.
  const tickLoop = monitor({ resolution: resolutionMs });
  const ticksSince = []; // the loop figures of each tick since the last reset
  let timer = null;
  let ticks = 0;
  let creatingWindow = false;
  let profilerWin = null;

  const bump = (group, key, bytes = 0, ms = 0) => {
    for (const side of [cum, cur]) {
      const e = side[group].get(key) || { n: 0, ms: 0, bytes: 0 };
      e.n += 1; e.ms += ms; e.bytes += bytes;
      side[group].set(key, e);
    }
  };
  const mark = (name) => { marks[name] = round(now(), 1); };
  const markOnce = (name) => { if (!(name in marks)) mark(name); };

  // What the loop's histogram reports includes the timer's own resolution: take it off, what is
  // left is how late the loop ran. Nanoseconds in, milliseconds out.
  const lateMs = (h, p) => round(Math.max(0, h.percentile(p) / 1e6 - resolutionMs), 2);
  const loopStats = (h) => ({ p50: lateMs(h, 50), p99: lateMs(h, 99), max: round(Math.max(0, h.max / 1e6 - resolutionMs), 2) });

  const plain = (map) => Object.fromEntries(map);

  // Nearest-rank percentile of a list of numbers.
  const rank = (values, q) => {
    if (!values.length) return 0;
    const sorted = values.slice().sort((a, b) => a - b);
    return sorted[Math.max(0, Math.ceil((q / 100) * sorted.length) - 1)];
  };
  // Over many ticks: how the loop usually ran (the median of each tick's p50 and p99) and how badly
  // it ever did (the worst p99 and the worst single delay).
  const loopSpan = () => ({
    p50: rank(ticksSince.map((l) => l.p50), 50),
    p99: rank(ticksSince.map((l) => l.p99), 50),
    p99Worst: Math.max(0, ...ticksSince.map((l) => l.p99)),
    max: Math.max(0, ...ticksSince.map((l) => l.max)),
    ticks: ticksSince.length,
  });

  const tick = () => {
    const metrics = app.getAppMetrics().map((m) => ({
      pid: m.pid, type: m.type, cpu: round(m.cpu?.percentCPUUsage ?? 0), memMB: round((m.memory?.workingSetSize ?? 0) / 1024, 1),
      self: Boolean(profilerWin && !profilerWin.isDestroyed() && m.pid === profilerWin.webContents.getOSProcessId()),
    }));
    const record = { at: round(now(), 0), loop: loopStats(tickLoop), metrics };
    ticksSince.push(record.loop);
    for (const g of GROUPS) record[g] = plain(cur[g]);
    tickLoop.reset();
    cur = fresh();
    history.push(record);
    if (history.length > RING) history.shift();
    ticks += 1;
    for (const fn of listeners) fn(record);
    if (ticks % logEvery === 0) log.log(summaryLine(history.slice(-logEvery), tickMs));
  };

  function start() {
    if (timer) return api;
    tickLoop.enable();
    mark('profiler-start');
    timer = timers.every(tick, tickMs);
    timer.unref?.();
    // Every window that comes up: when, and what main sends it from then on. The profiler's own
    // window is left out: counting what it is sent would be counting itself.
    app.on('browser-window-created', (_e, win) => {
      if (creatingWindow) return;
      const id = win.id;
      mark(`window-${id}-created`);
      win.webContents.once('did-start-loading', () => mark(`window-${id}-start-loading`));
      win.webContents.once('dom-ready', () => mark(`window-${id}-dom-ready`));
      win.webContents.once('did-finish-load', () => mark(`window-${id}-loaded`));
      observeContents(win.webContents);
    });
    return api;
  }

  function stop() {
    if (timer) timers.stop(timer);
    timer = null;
    tickLoop.disable();
  }

  function observeContents(contents) {
    const send = contents.send.bind(contents);
    contents.send = (channel, ...args) => { bump('ipcOut', channel, approxBytes(args)); return send(channel, ...args); };
  }

  // The registry's ipcMain, counted: what comes in per channel, how often, and how long a handler
  // took (an invoke's time includes what it awaited). Handed to the registry in its place.
  function wrapIpc(ipc) {
    return {
      handle(channel, fn) {
        ipc.handle(channel, async (...args) => {
          const t0 = now();
          try { return await fn(...args); } finally { bump('ipcIn', channel, approxBytes(args[1]), now() - t0); }
        });
      },
      on(channel, fn) {
        ipc.on(channel, (...args) => {
          if (channel === 'renderer:ready') markOnce('renderer-ready');
          const t0 = now();
          try { fn(...args); } finally { bump('ipcIn', channel, approxBytes(args[1]), now() - t0); }
        });
      },
    };
  }

  // The agent's launcher, counted: every envelope each way by kind and type, and when it was
  // spawned, up and ready.
  function wrapLauncher(launcher) {
    const key = (msg) => `${msg?.kind}:${msg?.type}`;
    return {
      async start(entry) {
        markOnce('agent-spawn');
        const handle = await launcher.start(entry);
        markOnce('agent-process-up');
        const inner = handle.transport;
        const transport = {
          ...inner,
          send(msg) { bump('agentOut', key(msg), approxBytes(msg)); return inner.send(msg); },
          onMessage(fn) {
            return inner.onMessage((msg) => {
              bump('agentIn', key(msg), approxBytes(msg));
              if (msg && msg.kind === 'evt' && msg.type === 'ready') markOnce('agent-ready');
              fn(msg);
            });
          },
        };
        return { ...handle, transport };
      },
    };
  }

  /** What the bench reads: since the last reset, per name, with rates. */
  function snapshot({ reset = false } = {}) {
    const seconds = (now() - since) / 1000;
    const out = {
      windowMs: round(seconds * 1000, 0),
      loop: loopSpan(),
      marks: { ...marks },
      ipcIn: table(cum.ipcIn, seconds, 15),
      ipcOut: table(cum.ipcOut, seconds, 15),
      agentIn: table(cum.agentIn, seconds, 15),
      agentOut: table(cum.agentOut, seconds, 15),
    };
    if (reset) { cum = fresh(); ticksSince.length = 0; since = now(); }
    return out;
  }

  /**
   * The profiler's window: the same records the console line is made of, drawn. Its own process is
   * counted (it is one) but flagged `self` so it can be told apart.
   */
  function openWindow({ BrowserWindow, root }) {
    if (profilerWin && !profilerWin.isDestroyed()) { profilerWin.show(); return profilerWin; }
    creatingWindow = true;
    try {
      profilerWin = new BrowserWindow({
        width: 600, height: 760, title: 'Capri profiler', backgroundColor: '#14121c',
        webPreferences: { preload: path.join(root, 'src', 'profile-preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false },
      });
    } finally { creatingWindow = false; }
    const win = profilerWin;
    const send = (record) => { if (!win.isDestroyed()) win.webContents.send('perf:tick', record); };
    listeners.add(send);
    win.on('closed', () => { listeners.delete(send); if (profilerWin === win) profilerWin = null; });
    win.loadFile(path.join(root, 'src', 'renderer', 'profile.html'));
    return win;
  }

  const api = { start, stop, mark, markOnce, wrapIpc, wrapLauncher, snapshot, openWindow, history: () => history.slice() };
  return api;
}

module.exports = { createProfiler, profileFlags, summaryLine, table };