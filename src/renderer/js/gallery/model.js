// The gallery's logic that does not touch the page: what an act is made of at a given moment, and
// where the buttons take you. Plain functions of the acts, so they are tested without a browser.

import { actTimeline, SETUP_BASE } from '../dev/capri-setups.js';

const FRAME_MS = (act) => 1000 / (act.fps || 12);

// The stance an act of the stance kind (loop: true) is previewed in; null: it needs the app
// (held, flying, pointing: they depend on being grabbed, thrown or aimed).
export const SETUP_OF = Object.fromEntries(Object.entries(SETUP_BASE).map(([setup, base]) => [base, setup]).reverse());

export function summarize(ACTS, sources, name) {
  const act = ACTS[name];
  const src = sources[name] ?? {};
  const timeline = actTimeline(ACTS, name);
  const note = Array.isArray(src.note) ? src.note : src.note ? [src.note] : [];
  return {
    name,
    group: src.group ?? '',
    note,
    priority: act.priority ?? 0,
    fps: act.fps || 12,
    loop: Boolean(act.loop),
    directional: Boolean(act.directional),
    flip: Boolean(act.flip),
    keeps: Boolean(act.keeps),
    draw: act.draw ?? null,
    totalMs: timeline.totalMs,
    frames: act.keys.reduce((n, [hold]) => n + hold, 0),
    keys: act.keys.map(([hold, pose, cue], i) => ({ index: i, hold, pose, cue: cue ?? null, ...timeline.keys[i] })),
    previewable: !act.loop || name in SETUP_OF,
  };
}

// The drawing that is on at time t (ms): its index, or the last one when t is past the end.
export function keyAt(keys, t) {
  if (!keys.length) return -1;
  for (let i = 0; i < keys.length; i++) if (t < keys[i].endMs) return Math.max(0, i);
  return keys.length - 1;
}

// Where "next drawing" and "previous drawing" go from t: the start of that drawing.
export function stepKey(keys, t, direction) {
  const at = keyAt(keys, t);
  const into = t - keys[at].startMs;
  if (direction > 0) return at < keys.length - 1 ? keys[at + 1].startMs : keys[at].startMs;
  if (into > 1) return keys[at].startMs;          // first back to the start of this one
  return at > 0 ? keys[at - 1].startMs : 0;
}

// One frame of the act's own grid forward or back from t, kept inside the act.
export function stepFrame(act, totalMs, t, direction) {
  const frame = FRAME_MS(act);
  const here = Math.floor(t / frame + 1e-6);
  const next = Math.min(Math.max(here + direction, 0), Math.max(0, Math.ceil(totalMs / frame) - 1));
  return next * frame + 0.001; // just inside the frame, so the grid rounds down to it
}

// the time the middle of a drawing is, for clicking a row of the table
export const keyMiddle = (key) => (key.startMs + key.endMs) / 2;

// Playback: the next t after `dt` real milliseconds at `speed`; what happens at the end.
export function advance({ t, totalMs, loop, speed }, dt) {
  const next = t + dt * speed;
  if (next < totalMs) return { t: next, ended: false };
  return loop ? { t: next % Math.max(totalMs, 1), ended: false, wrapped: true } : { t: totalMs, ended: true };
}

// How a pose differs from standing: the fields that are not at their neutral value, for the table.
export function changedFields(values, neutral) {
  return Object.entries(values).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(neutral[k]) && k in neutral).map(([k]) => k);
}

export const hashOf = (text) => {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return h;
};
