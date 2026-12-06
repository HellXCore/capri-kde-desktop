'use strict';

// Idle benchmark: CPU/RSS per process type, rAF rate, startup milestones and
// window-move -> renderer latency. Drives a private app instance through the
// existing --dev HTTP routes; the app's own code is never modified.
//
//   npm run bench                                    # writes docs/baseline.json
//   npm run bench -- --out docs/baseline.x11.json    # one file per session
//   npm run bench -- --scenario sleep                # her asleep: the floor
//   npm run bench -- --scenario active               # a synthetic pointer sweeping over her
//   npm run bench -- --profile                       # the app's own counters (app/profiler.js) in the report
//
// Linux only: per-process CPU/RSS are sampled from /proc (there is no main-process
// debug route, and /proc needs no app changes). Run once per session you want to
// pin (X11, KDE Wayland) and commit the JSONs.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const PKG = require('../package.json');
const SCENARIOS = ['idle', 'sleep', 'active'];
const MOVE_WAIT_MS = 3000; // a move not seen by then is missed, not slow
const HZ = 100;          // USER_HZ on Linux
const PAGE = 4096;       // bytes per page
const MB = 1024 * 1024;
const SETTLE_MS = 10000; // let the entrance, panels and first polls settle
const RAF_MS = 5000;

const round = (n) => Math.round(n * 100) / 100;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- pure helpers (unit-tested) ----------

function parseArgs(argv) {
  const out = { out: 'docs/baseline.json', seconds: 60, reps: 100, scenario: 'idle', profile: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--out') out.out = String(argv[++i] || '');
    else if (a === '--seconds') out.seconds = Number(argv[++i]);
    else if (a === '--reps') out.reps = Number(argv[++i]);
    else if (a === '--scenario') out.scenario = String(argv[++i] || '');
    else if (a === '--profile') out.profile = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  if (!out.out) throw new Error('--out needs a file name');
  if (!(out.seconds >= 5 && out.seconds <= 600)) throw new Error('--seconds must be 5..600');
  if (!(out.reps >= 0 && out.reps <= 1000)) throw new Error('--reps must be 0..1000');
  if (!SCENARIOS.includes(out.scenario)) throw new Error(`--scenario must be one of ${SCENARIOS.join(', ')}`);
  return out;
}

// Chromium marks its child processes with --type=; the browser process has none.
function classify(cmdline) {
  const m = /--type=([a-z-]+)/.exec(cmdline);
  if (!m) return 'browser';
  if (m[1] === 'gpu-process') return 'gpu';
  if (['renderer', 'utility', 'zygote'].includes(m[1])) return m[1];
  return 'other';
}

// /proc/<pid>/stat, read from the end of the (possibly parenthesised) comm field:
// ppid is field 4, utime 14, stime 15, rss 24 (pages).
function statFields(text) {
  const close = text.lastIndexOf(')');
  if (close < 0) return null;
  const f = text.slice(close + 2).trim().split(/\s+/);
  if (f.length < 22) return null;
  const n = (i) => Number(f[i]);
  if (!Number.isFinite(n(1)) || !Number.isFinite(n(11)) || !Number.isFinite(n(21))) return null;
  return { ppid: n(1), jiffies: n(11) + n(12), rssPages: n(21) };
}

// The root pid and every descendant, from a flat [{pid, ppid}] list.
function family(root, procs) {
  const kids = new Map();
  for (const p of procs) {
    if (!kids.has(p.ppid)) kids.set(p.ppid, []);
    kids.get(p.ppid).push(p.pid);
  }
  const out = [];
  const stack = [root];
  while (stack.length) {
    const pid = stack.pop();
    out.push(pid);
    for (const k of kids.get(pid) || []) stack.push(k);
  }
  return out;
}

function percentile(values, p) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))];
}

// /proc/<pid>/smaps_rollup: the proportional set size, in kB. Unlike RSS it counts a page shared
// by several processes once (split between them), so the sum over the tree is not inflated.
function pssKB(text) {
  const m = /^Pss:\s+(\d+) kB/m.exec(text);
  return m ? Number(m[1]) : null;
}

// /proc/<pid>/task/<tid>/status: the times this thread went to sleep by itself (it waited for
// something: a timer, a message) and the times it was taken off the CPU. The first is a wakeup count.
function ctxtSwitches(text) {
  const v = /^voluntary_ctxt_switches:\s+(\d+)/m.exec(text);
  const n = /^nonvoluntary_ctxt_switches:\s+(\d+)/m.exec(text);
  return v ? { vol: Number(v[1]), invol: n ? Number(n[1]) : 0 } : null;
}

// samples: [{t, procs:[{pid,type,jiffies,rssPages, pssKB?, vol?, threads?}]}] over windowMs.
// CPU: per pid, last-minus-first jiffies (a pid born mid-window counts from its
// first sample). RSS: per-sample sums per type, averaged and maxed.
// Beyond the averages: PSS (when sampled), the busiest second (p95 and max of the per-second CPU,
// because an average hides a spike) and wakeups per second (voluntary context switches, summed
// second by second so a thread that ended does not take its count with it).
function summarize(samples, windowMs) {
  const first = new Map();
  const last = new Map();
  const rssSum = {};
  const rssMax = {};
  const pssSum = {};
  const pssMax = {};
  const pssSeen = {};
  const threadSum = {};
  for (const s of samples) {
    const per = { total: 0 };
    const pss = { total: 0 };
    const threads = { total: 0 };
    let anyPss = false;
    for (const p of s.procs) {
      if (!first.has(p.pid)) first.set(p.pid, p);
      last.set(p.pid, p);
      const bytes = p.rssPages * PAGE;
      per[p.type] = (per[p.type] || 0) + bytes;
      per.total += bytes;
      if (typeof p.pssKB === 'number') {
        anyPss = true;
        pss[p.type] = (pss[p.type] || 0) + p.pssKB * 1024;
        pss.total += p.pssKB * 1024;
      }
      if (typeof p.threads === 'number') {
        threads[p.type] = (threads[p.type] || 0) + p.threads;
        threads.total += p.threads;
      }
    }
    for (const [t, bytes] of Object.entries(per)) {
      rssSum[t] = (rssSum[t] || 0) + bytes;
      rssMax[t] = Math.max(rssMax[t] || 0, bytes);
    }
    if (anyPss) {
      for (const [t, bytes] of Object.entries(pss)) {
        pssSum[t] = (pssSum[t] || 0) + bytes;
        pssMax[t] = Math.max(pssMax[t] || 0, bytes);
        pssSeen[t] = (pssSeen[t] || 0) + 1;
      }
    }
    for (const [t, n] of Object.entries(threads)) threadSum[t] = (threadSum[t] || 0) + n;
  }
  const cpu = { total: 0 };
  for (const [pid, a] of first) {
    const b = last.get(pid);
    const d = Math.max(0, b.jiffies - a.jiffies);
    cpu[b.type] = (cpu[b.type] || 0) + d;
    cpu.total += d;
  }
  // second by second: CPU per interval and wakeups, by type, from consecutive samples
  const perSecond = {};
  const wakeups = {};
  let wakeSeen = false;
  for (let i = 1; i < samples.length; i++) {
    const prev = new Map(samples[i - 1].procs.map((p) => [p.pid, p]));
    const dt = (samples[i].t - samples[i - 1].t) / 1000;
    if (!(dt > 0)) continue;
    const jiffies = { total: 0 };
    for (const p of samples[i].procs) {
      const q = prev.get(p.pid);
      if (!q) continue;
      const dj = Math.max(0, p.jiffies - q.jiffies);
      jiffies[p.type] = (jiffies[p.type] || 0) + dj;
      jiffies.total += dj;
      if (typeof p.vol === 'number' && typeof q.vol === 'number') {
        wakeSeen = true;
        const dv = Math.max(0, p.vol - q.vol);
        wakeups[p.type] = (wakeups[p.type] || 0) + dv;
        wakeups.total = (wakeups.total || 0) + dv;
     }
    }
    for (const [t, dj] of Object.entries(jiffies)) (perSecond[t] ||= []).push((dj / HZ / dt) * 100);
  }
  const sec = windowMs / 1000;
  const n = samples.length || 1;
  const out = {};
  for (const t of new Set([...Object.keys(cpu), ...Object.keys(rssSum)])) {
    out[t] = {
      cpuPct: round(((cpu[t] || 0) / HZ / sec) * 100),
      rssAvgMB: round((rssSum[t] || 0) / n / MB),
      rssMaxMB: round((rssMax[t] || 0) / MB),
    };
    const series = perSecond[t];
    if (series && series.length) {
      out[t].cpuP95Pct = round(percentile(series, 95));
      out[t].cpuMaxPct = round(Math.max(...series));
    }
    if (pssSeen[t]) {
      out[t].pssAvgMB = round(pssSum[t] / pssSeen[t] / MB);
      out[t].pssMaxMB = round(pssMax[t] / MB);
    }
    if (wakeSeen) out[t].wakeupsPerSec = round((wakeups[t] || 0) / sec, 1);
    if (threadSum[t]) out[t].threadsAvg = round(threadSum[t] / n, 1);
  }
  return out;
}

// What the app's log says about its own health during the run: an agent that had to start again
// (attempt 2 and on) or reported itself degraded or failed. A move that was never seen is often one of these.
function parseHealth(log) {
  const restarts = [...log.matchAll(/agent process: starting \((?:attempt|try) (\d+)\)/g)].filter((m) => Number(m[1]) > 1).length;
  const lines = log.split('\n');
  const count = (re) => lines.filter((l) => re.test(l)).length;
  return {
    agentRestarts: restarts,
    degraded: count(/\bdegraded\b/i),
    failed: count(/\bfailed\b/i),
    errors: count(/\b(error|uncaught|unhandled)\b/i),
  };
}

// The startup line main.js writes: "[capri] display: wayland-kde (server=...)".
function parseMode(log) {
  const m = /\[capri\] display: ([a-z0-9-]+) \(/i.exec(log);
  return m ? m[1] : null;
}

// ---------- runtime ----------

function request(port, method, route, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = http.request({
      host: '127.0.0.1', port, path: route, method, timeout: 15000,
      headers: data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {},
    }, (res) => {
      let buf = '';
      res.on('data', (c) => { buf += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(buf)); } catch { reject(new Error(`bad reply from ${route}`)); }
      });
    });
    req.on('timeout', () => req.destroy(new Error(`${route} timed out`)));
    req.on('error', reject);
    req.end(data);
  });
}
const post = (port, route, body) => request(port, 'POST', `/debug/${route}`, body);
async function evalJs(port, js) {
  const r = await post(port, 'eval', { js });
  if (!r || r.ok !== true) throw new Error(`eval failed: ${r && r.error}`);
  return r.value;
}
async function until(fn, ms, step = 200) {
  const t0 = performance.now();
  for (;;) {
    if (await fn()) return;
    if (performance.now() - t0 > ms) throw new Error('timed out waiting for the app');
    await sleep(step);
  }
}
const freePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.once('error', reject);
  srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
});

function procTree(rootPid, typeCache) {
  const entries = [];
  for (const name of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const st = statFields(fs.readFileSync(`/proc/${name}/stat`, 'utf8'));
      if (st) entries.push({ pid: Number(name), ...st });
    } catch {
      // intentional: a process exited between readdir and read
    }
  }
  const mine = new Set(family(rootPid, entries));
  const out = [];
  for (const e of entries) {
    if (!mine.has(e.pid)) continue;
    let type = typeCache.get(e.pid);
    if (!type) {
      try { type = classify(fs.readFileSync(`/proc/${e.pid}/cmdline`, 'utf8')); } catch {
        // intentional: gone meanwhile; it still counts, as 'other'
        type = 'other';
      }
      typeCache.set(e.pid, type);
    }
    const extra = procExtra(e.pid);
    out.push({ pid: e.pid, type, jiffies: e.jiffies, rssPages: e.rssPages, ...extra });
  }
  return out;
}

// PSS, wakeups and thread count of one process; whatever is unreadable is left out, and the
// summary then leaves its figure out rather than report a zero.
function procExtra(pid) {
  const extra = {};
  try {
    const kb = pssKB(fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'));
    if (kb !== null) extra.pssKB = kb;
  } catch {
    // intentional: gone meanwhile, or smaps_rollup is not readable here
  }
  try {
    const tids = fs.readdirSync(`/proc/${pid}/task`);
    let vol = 0;
    for (const tid of tids) {
      try {
        const c = ctxtSwitches(fs.readFileSync(`/proc/${pid}/task/${tid}/status`, 'utf8'));
        if (c) vol += c.vol;
      } catch {
        // intentional: a thread ended between readdir and read
      }
    }
    extra.vol = vol;
    extra.threads = tids.length;
  } catch {
    // intentional: the process is gone
  }
  return extra;
}

const READY = 'Boolean(window.dev && window.dev.capri && !window.dev.capri.busy && window.dev.capri.p.alpha > 0.9)';
// Every requestAnimationFrame callback of every loop is counted, and so are the distinct
// timestamps among them: callbacks that ran in one frame share one, so the second is how many
// frames the page actually drew. Callbacks per frame says how many separate loops are running.
const RAF_INSTALL = `(() => {
  if (window.__rafProbe) return false;
  const orig = window.requestAnimationFrame.bind(window);
  let calls = 0, frames = 0, lastT = -1;
  window.requestAnimationFrame = (fn) => orig((t) => { calls += 1; if (t !== lastT) { frames += 1; lastT = t; } fn(t); });
  window.__rafProbe = { count: () => ({ calls, frames }), stop: () => { window.requestAnimationFrame = orig; delete window.__rafProbe; } };
  return true;
})()`;

async function measureRaf(port) {
  await evalJs(port, RAF_INSTALL);
  try {
    await sleep(RAF_MS);
    const got = await evalJs(port, 'window.__rafProbe ? window.__rafProbe.count() : null');
    const callbacks = got ? got.calls : null;
    const frames = got ? got.frames : null;
    const sec = RAF_MS / 1000;
    return {
      windowMs: RAF_MS, callbacks, perSecond: round(callbacks / sec),
      frames, framesPerSecond: round(frames / sec), callbacksPerFrame: frames ? round(callbacks / frames) : null,
    };
  } finally {
    await evalJs(port, 'window.__rafProbe && window.__rafProbe.stop()').catch(() => {});
  }
}

// A window moved by the bench, and how long until the renderer is told. The test window is told apart
// by its id (the one that was not there before), and only its own x moving counts: another window
// changing, or her own windows list being re-sent, is not the move. A move not seen within
// MOVE_WAIT_MS is missed; if the first few are all missed the moves are taken to have no effect
// (a client cannot place its own window on native Wayland) and the test says so instead of
// timing out a hundred times.
async function measureMove(port, reps) {
  if (reps === 0) return { reps: 0, skipped: 'disabled (--reps 0)' };
  const tracked = await evalJs(port, 'Boolean(window.dev.brain.caps && window.dev.brain.caps.windows)');
  if (!tracked) return { reps: 0, skipped: 'windowTracking unavailable in this mode' };
  const ids = await evalJs(port, 'window.dev.capri.windows.wins.map((w) => w.id)');
  await post(port, 'testwin', { open: true, id: 'bench', w: 720, h: 380 });
  let benchId = null;
  try {
    await until(async () => {
      const now = await evalJs(port, 'window.dev.capri.windows.wins.map((w) => w.id)');
      benchId = now.find((id) => !ids.includes(id)) ?? null;
      return benchId !== null;
    }, 6000, 150);
  } catch {
    await post(port, 'testwin', { open: false }).catch(() => {});
    return { reps: 0, skipped: 'the test window never showed up in the frame' };
  }
  await evalJs(port, `(() => {
    const id = ${benchId};
    const find = () => window.dev.capri.windows.wins.find((w) => w.id === id);
    window.__benchNext = () => new Promise((res) => {
      const x0 = find() ? find().x : null;
      const stop = setTimeout(() => { off(); res(null); }, ${MOVE_WAIT_MS});
      const off = window.host.onWindows((d) => {
        const w = d.wins.find((it) => it.id === id);
        if (!w || w.x === x0) return;
        clearTimeout(stop); off(); res(true);
      });
    });
    return true;
  })()`);
  const lat = [];
  let missed = 0;
  for (let i = 0; i < reps; i++) {
    try {
      await evalJs(port, 'window.__benchPending = window.__benchNext(); true');
      const t0 = performance.now();
      await post(port, 'movewin', { id: 'bench', dx: i % 2 ? -24 : 24 });
      const seen = await evalJs(port, 'window.__benchPending');
      if (seen) lat.push(performance.now() - t0);
      else missed += 1;
    } catch {
      // intentional: a failed round trip is a missed repetition, not a dead benchmark
      missed += 1;
    }
    if (i === 4 && !lat.length) break; // five in a row unseen: the moves do nothing here
  }
  await post(port, 'testwin', { open: false }).catch(() => {});
  const attempts = lat.length + missed;
  if (!lat.length) return { reps: 0, missed, attempts, skipped: `moves had no visible effect (${missed}/${attempts} missed): a client may not place its window on native Wayland` };
  return {
    reps: lat.length, missed, attempts, criterion: 'test window x changed',
    p50Ms: round(percentile(lat, 50)), p95Ms: round(percentile(lat, 95)), maxMs: round(Math.max(...lat)),
  };
}

// A pointer sweeping over the overlay at about 30 Hz with a click now and then, until told to stop:
// the same every run, which a hand poking at her is not. It drives the renderer's input and main's
// share of it; the path through the window agent is the move test's.
async function sweep(port, stopped) {
  const size = await evalJs(port, '({ w: innerWidth, h: innerHeight })');
  for (let t = 0; !stopped(); t += 0.2) {
    const x = size.w * (0.5 + 0.4 * Math.sin(t));
    const y = size.h * (0.55 + 0.35 * Math.sin(t * 0.7 + 1));
    await post(port, 'mouse', { x, y, click: Math.round(t * 5) % 150 === 0 }).catch(() => {});
    await sleep(33);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('usage: node scripts/bench-idle.js [--out file] [--seconds 60] [--reps 100] [--scenario idle|sleep|active] [--profile]');
    return;
  }
  if (process.platform !== 'linux') throw new Error('the benchmark reads /proc: Linux only');
  const electron = process.env.ELECTRON_PATH || require('electron');
  const port = await freePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-bench-'));
  const appDir = path.join(profile, PKG.productName || PKG.name);
  fs.mkdirSync(appDir, { recursive: true });
  // A settled profile: no welcome guide, no assistant events, no audio CPU.
  fs.writeFileSync(path.join(appDir, 'config.json'), JSON.stringify({ welcomed: true, claude: false, muted: true }));

  const env = { ...process.env, XDG_CONFIG_HOME: profile, CAPRI_PORT: String(port) };
  delete env.ELECTRON_RUN_AS_NODE;
  const tSpawn = performance.now();
  const child = spawn(electron, [ROOT, '--dev', ...(args.profile ? ['--profile'] : [])], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = new Promise((r) => child.once('exit', r));
  let log = '';
  let mode = null;
  const tap = (c) => { log += c; if (!mode) mode = parseMode(log); if (log.length > 200000) log = log.slice(-100000); };
  child.stdout.on('data', tap);
  child.stderr.on('data', tap);

  try {
    await until(async () => (await request(port, 'GET', '/health').catch(() => null))?.ok === true, 30000);
    const tBridge = performance.now();
    console.log(`[bench] mode: ${mode || '?'} (port ${port})`);
    await until(() => evalJs(port, 'Boolean(window.dev)').catch(() => false), 30000);
    const tBoot = performance.now();
    await until(() => evalJs(port, READY).catch(() => false), 45000);
    const tReady = performance.now();
    console.log(`[bench] ready in ${round(tReady - tSpawn)} ms; settling ${SETTLE_MS / 1000} s`);
    await sleep(SETTLE_MS);

    // The scenario decides what happens during the sampled window; the figures are named
    // `idle` in the report whichever it is (the schema is the same), `scenario` says which.
    if (args.scenario === 'sleep') await post(port, 'power', { away: true });
    if (args.profile) await post(port, 'perf', { reset: true });
    let sampling = true;
    const sweeping = args.scenario === 'active' ? sweep(port, () => !sampling) : null;

    const typeCache = new Map();
    const samples = [];
    for (let i = 0; i <= args.seconds; i++) {
      samples.push({ t: i * 1000, procs: procTree(child.pid, typeCache) });
      if (i < args.seconds) await sleep(1000);
    }
    sampling = false;
    await sweeping;
    const perf = args.profile ? (await post(port, 'perf', {})).value : null;
    if (args.scenario === 'sleep') await post(port, 'power', { away: false }).catch(() => {});
    const idle = { windowMs: args.seconds * 1000, sampleMs: 1000, processes: summarize(samples, args.seconds * 1000) };
    const tot = idle.processes.total;
    console.log(`[bench] ${args.scenario}: total cpu ${tot.cpuPct}% (busiest second ${tot.cpuMaxPct ?? '-'}%), `
      + `rss avg ${tot.rssAvgMB} MB, pss avg ${tot.pssAvgMB ?? '-'} MB, wakeups ${tot.wakeupsPerSec ?? '-'}/s`);

    const raf = await measureRaf(port);
    const move = await measureMove(port, args.reps);
    console.log(`[bench] rAF ${raf.callbacks === null ? '-' : `${raf.perSecond} callbacks/s in ${raf.framesPerSecond} frames/s`}; `
      + `move p50=${move.p50Ms ?? '-'} p95=${move.p95Ms ?? '-'} ms, missed ${move.missed ?? 0}${move.skipped ? ` (${move.skipped})` : ''}`);
    const health = parseHealth(log);
    if (health.agentRestarts || health.failed) console.log(`[bench] the app's log shows trouble: ${JSON.stringify(health)}`);

    let electronVersion = null;
    try { electronVersion = require('electron/package.json').version; } catch {
      // intentional: the devDependency may be pruned; the report says null then
    }
    const report = {
      schema: 1,
      capturedAt: new Date().toISOString(),
      machine: { cpu: os.cpus()[0]?.model || null, cores: os.cpus().length, ramGB: round(os.totalmem() / 1e9), kernel: os.release(), arch: process.arch },
      app: { version: PKG.version, electron: electronVersion, runnerNode: process.versions.node },
      session: {
        mode, xdgSessionType: process.env.XDG_SESSION_TYPE ?? null, desktop: process.env.XDG_CURRENT_DESKTOP ?? null,
        waylandDisplay: Boolean(process.env.WAYLAND_DISPLAY), display: process.env.DISPLAY ?? null,
        forcedMode: process.env.CAPRI_FORCE_MODE ?? null,
      },
      profile: { isolated: true, welcomed: true, claude: false, muted: true },
      startup: { toBridgeMs: round(tBridge - tSpawn), toBootMs: round(tBoot - tSpawn), toReadyMs: round(tReady - tSpawn) },
      scenario: args.scenario,
      idle, raf, move, health,
      ...(perf ? { perf } : {}),
      notes: [
        'CPU/RSS/PSS/wakeups sampled from /proc per process type; the app code is unmodified (except under --profile).',
        'rAF: callbacks are every loop\'s calls, frames the distinct draw times among them.',
        'wakeups = voluntary context switches per second: how often threads were woken, not how long they ran.',
        'toReadyMs approximates renderer:ready (entrance finished: busy=false, alpha>0.9).',
        'Idle includes her own wander and animation; compare like-for-like sessions only.',
      ],
    };
    const out = path.resolve(ROOT, args.out);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
    // The app's own output next to the report: what to read first when a figure looks wrong.
    const logFile = out.replace(/\.json$/, '') + '.log';
    fs.writeFileSync(logFile, log);
    console.log(`[bench] written: ${path.relative(ROOT, out)} (+ ${path.relative(ROOT, logFile)})`);
  } finally {
    child.kill('SIGTERM');
    await Promise.race([exited, sleep(5000).then(() => child.kill('SIGKILL'))]);
    fs.rmSync(profile, { recursive: true, force: true });
  }
}

module.exports = { parseArgs, classify, statFields, family, percentile, summarize, parseMode, pssKB, ctxtSwitches, parseHealth };
if (require.main === module) {
  main().catch((err) => { console.error('[bench] failed:', err.message); process.exitCode = 1; });
}