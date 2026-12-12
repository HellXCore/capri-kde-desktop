// Development support, not loaded by the app. The few places where the tests and the gallery know how
// Capri is built inside: how long an act lasts, and how she is put into a stance or a mode without
// playing the sequence that gets her there. When a refactor changes those internals, this is the one
// file that follows; the scenarios, the goldens, the runners and the gallery stay as they are, which
// is what makes the tests a safety net.

import { SHEET_FPS } from '../acting.js';

export const VIEW = { w: 1280, h: 720 }; // the screen the tests run on (her corner, her floor)

// [{ startMs, endMs, cue }] for each drawing of an act, and how long the act lasts
export function actTimeline(ACTS, name) {
  const act = ACTS[name];
  const frameMs = 1000 / (act.fps || SHEET_FPS);
  let at = 0;
  const keys = act.keys.map(([hold, , cue]) => {
    const key = { startMs: at * frameMs, endMs: (at + hold) * frameMs, cue: cue ?? null };
    at += hold;
    return key;
  });
  return { keys, totalMs: at * frameMs, loop: Boolean(act.loop) };
}

// The stances and modes she rests in (the cycles under her acts), set directly.
const asleep = (c) => {
  c.mode = 'sleep';
  Object.assign(c.p, { alpha: 0.55, sparkle: 0.35, boil: 0.4 }); // where the tween in setMode() ends
  c.base = c.restBase();
};
const seat = { id: 1, dx: 0 };

export const SETUPS = {
  stand: (c) => c.setStance('stand'),
  hip: (c) => { c.setStance('stand'); c.lounge = 'hip'; c.base = c.restBase(); },
  sit: (c) => c.setStance('sit', { perch: seat }),
  lie: (c) => { c.setStance('sit', { perch: seat }); c.lounge = 'lie'; c.base = c.restBase(); },
  'peek-left': (c) => c.setStance('peek', { peekSide: 'left', dir: 1 }),
  'peek-top': (c) => c.setStance('peek', { peekSide: 'top', dir: -1 }),
  sleep: (c) => { c.setStance('stand'); asleep(c); },
  'sleep-sit': (c) => { c.setStance('sit', { perch: seat }); asleep(c); },
  fall: (c) => c.setStance('fall'),
  ko: (c) => c.setStance('down'),
};

// The base act each setup rests in, to know how long one cycle of it is.
export const SETUP_BASE = {
  stand: 'stand', hip: 'hip', sit: 'sit', lie: 'lie', 'peek-left': 'peek', 'peek-top': 'peek',
  sleep: 'sleep', 'sleep-sit': 'sit', fall: 'fall', ko: 'ko',
};

// Back to a standing, awake, upright her at the start of the clock, whatever the last scenario left.
export function resetBody(c) {
  c.endAct(false);
  c.pointing = null;
  c.override = null;
  c.debug = null;
  c.mode = 'idle';
  Object.assign(c.p, { alpha: 1, sparkle: 1, boil: 0.9, glitch: 0, split: 0, collapse: 0, dissolve: 0, silAmount: 0 });
  c.facing = 1;
  c.spin = 0;
  c.baseIndex = undefined;
  c.setStance('stand');
}
