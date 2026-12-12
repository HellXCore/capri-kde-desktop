// Development support, not loaded by the app. What the animation tests play, and how they record it.
// Shared by the Node trace test (no browser: Capri gets a sprite that only counts), the browser
// harness (the real sprite, for pixels) and the gallery. All run the same scenarios on the same
// fake clock and the same seeded dice, so the runs can be compared with each other and with what was
// recorded before a change.
//
// A scenario is stepped like a screen would: STEP_MS at a time. Each step draws a frame; what
// she is (every pose field and her placement) is written down when it changes, and every effect
// and sound an act asks for, with the time it asked. Numbers are rounded to 5 places: a refactor
// that multiplies in another order must not fail on the 12th digit.

import { actTimeline, resetBody, SETUPS, SETUP_BASE, VIEW } from './capri-setups.js';

export const STEP_MS = 1000 / 120;
const DIGITS = 1e5;

const round = (v) => (Number.isFinite(v) ? Math.round(v * DIGITS) / DIGITS + 0 : v);

// Plain JSON of anything an effect was called with: numbers rounded, callbacks and DOM named.
function plain(v, depth = 0) {
  if (typeof v === 'number') return round(v);
  if (v === null || typeof v === 'string' || typeof v === 'boolean' || v === undefined) return v ?? null;
  if (typeof v === 'function') return '[fn]';
  if (depth > 3) return '[deep]';
  if (Array.isArray(v)) return v.map((x) => plain(x, depth + 1));
  if (Object.getPrototypeOf(v) === Object.prototype) {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x, depth + 1)]));
  }
  return `[${v.constructor?.name ?? 'object'}]`;
}

// The clock and dice she reads (performance.now and Math.random), replaced for as long as a
// scenario runs. Returns { set(ms), seed(n), restore() }.
export function installClock() {
  const real = { now: performance.now, random: Math.random };
  let t = 0;
  let s = 1;
  performance.now = () => t;
  Math.random = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  return {
    set(ms) { t = ms; },
    seed(n) { s = n; },
    get now() { return t; },
    restore() { performance.now = real.now; Math.random = real.random; },
  };
}

// Her, built on whatever the caller draws with. `io`: { root, canvas, sprite, alphaMap, image, poses }.
export function createRig(Capri, io, clock) {
  const log = [];
  const record = (prefix) => new Proxy({}, {
    get: (_, name) => (...args) => { log.push({ t: round(clock.now), call: `${prefix}.${String(name)}`, args: plain(args) }); },
  });
  const capri = new Capri({ ...io, fx: record('fx'), voice: record('voice') });
  capri.looping = false; // the tests draw the frames; no loop of her own
  capri.nextFrame?.(); // and no frame already waiting
  capri.nextFrame = null;
  return { capri, log, root: io.root, canvas: io.canvas };
}

// ---------- the scenarios ----------

const COMBOS = [['curious', 'lie'], ['talk', 'lie'], ['talk', 'sit'], ['curious', 'sleep-sit'], ['hop', 'hip'], ['alarm', 'sit']];

export function scenarioList(ACTS) {
  const list = [];
  for (const [name, act] of Object.entries(ACTS)) {
    if (act.loop) continue;
    if (act.directional) {
      for (const dir of [1, -1]) for (const facing of [1, -1]) list.push({ id: `act/${name}/d${dir > 0 ? '+' : '-'}1f${facing > 0 ? '+' : '-'}1`, kind: 'act', name, dir, facing });
    } else {
      list.push({ id: `act/${name}`, kind: 'act', name, dir: 0, facing: 1 });
    }
  }
  for (const setup of Object.keys(SETUPS)) list.push({ id: `stance/${setup}`, kind: 'stance', setup });
  for (const [name, setup] of COMBOS) list.push({ id: `combo/${name}@${setup}`, kind: 'combo', name, setup, dir: ACTS[name]?.directional ? 1 : 0, facing: 1 });
  return list.filter((s) => s.kind === 'stance' || ACTS[s.name]);
}

// the pose and placement she is in, without the dice (seed and glitchSeed change every drawing)
function snapshot({ capri, root, canvas }) {
  const { seed, glitchSeed, ...p } = capri.p;
  return plain({ p, bob: capri.bob, tilt: capri.tilt, sx: capri.sx, sy: capri.sy, facing: capri.facing, root: root.style.transform ?? null, canvas: canvas.style.transform ?? null });
}

// Play one scenario. `onFrame(frame, rig)` is called right after the drawing of each frame in
// `frames` (pixels are read there). Returns { id, steps, trace: [[t, snapshot]], cues, frames: [{ id, t }] }.
export function runScenario(rig, clock, ACTS, scenario, { onFrame = null } = {}) {
  const { capri, log } = rig;
  clock.seed(1);
  clock.set(0);
  log.length = 0;
  resetBody(capri);

  let timeline;
  if (scenario.kind === 'stance') {
    SETUPS[scenario.setup](capri);
    timeline = actTimeline(ACTS, SETUP_BASE[scenario.setup]);
    timeline = { ...timeline, totalMs: Math.min(timeline.totalMs * 2, 9000) };
  } else {
    if (scenario.kind === 'combo') SETUPS[scenario.setup](capri);
    capri.facing = scenario.facing;
    capri.perform(scenario.name, scenario.dir);
    timeline = actTimeline(ACTS, scenario.name);
  }

  // the frames to keep as pictures: the middle of each drawing of an act, or the start and the middle of a cycle
  // (facing only turns her canvas on the page, which the trace holds; the pixels are the same, so those are skipped)
  const marks = scenario.facing === -1 ? []
    : scenario.kind === 'stance' ? [0, timeline.totalMs / 4]
    : timeline.keys.map((k) => (k.startMs + k.endMs) / 2);
  const stepOf = (ms) => Math.round(ms / STEP_MS);
  const markAt = new Map(marks.map((ms, i) => [stepOf(ms), `${scenario.id}#${i}`]));

  const steps = stepOf(timeline.totalMs) + 3;
  const trace = [];
  const frames = [];
  let last = '';
  for (let i = 0; i <= steps; i++) {
    const t = i * STEP_MS;
    clock.set(t);
    const mark = markAt.get(i);
    rig.drawing = Boolean(mark); // a real sprite is slow in software: the harness draws only the frames it keeps
    capri.drawFrame(t);
    const snap = snapshot(rig);
    const text = JSON.stringify(snap);
    if (text !== last) { trace.push([round(t), snap]); last = text; }
    if (mark) {
      frames.push({ id: mark, t: round(t) });
      onFrame?.({ id: mark, t }, rig);
    }
  }
  return { id: scenario.id, steps: steps + 1, view: VIEW, trace, cues: log.map((c) => ({ ...c })), frames };
}

// first place two recorded results differ, in words, or null
export function firstDifference(a, b, path = '') {
  if (a === b) return null;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return `${path || 'value'}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`;
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  for (const k of keys) {
    const d = firstDifference(a[k], b[k], path ? `${path}.${k}` : k);
    if (d) return d;
  }
  return null;
}
