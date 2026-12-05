'use strict';

// A clock moved by hand. advance(ms) walks time forward and fires every timer that comes due on
// the way, each at its own deadline and in deadline order; ties fire in the order they were
// scheduled. A callback may schedule more timers: ones due inside the same advance still fire,
// ones past its end wait for the next one. Nothing fires while time stands still.
//
// Intervals behave as Node's: due, fired, armed again one period on. The period is at least 1 ms,
// so an interval of 0 cannot spin advance() forever. clearTimeout and clearInterval both cancel
// either kind, as Node's handles do. `pending` counts everything armed; `timeouts` and `intervals`
// count each kind apart.

function createFakeClock(start = 0) {
  let now = start;
  let nextId = 0;
  const timers = new Map(); // id -> { at, fn, every }; insertion order breaks deadline ties

  const arm = (fn, ms, every) => {
    const id = ++nextId;
    timers.set(id, { at: now + Math.max(0, Number(ms) || 0), fn, every });
    return id;
  };

  return {
    now: () => now,

    setTimeout(fn, ms) { return arm(fn, ms, 0); },
    setInterval(fn, ms) { return arm(fn, ms, Math.max(1, Number(ms) || 1)); },
    clearTimeout(id) { timers.delete(id); },
    clearInterval(id) { timers.delete(id); },

    get pending() { return timers.size; },
    get timeouts() { let n = 0; for (const t of timers.values()) if (!t.every) n += 1; return n; },
    get intervals() { let n = 0; for (const t of timers.values()) if (t.every) n += 1; return n; },

    // Drop everything armed: a harness tearing down a world it never intends to advance.
    clear() { timers.clear(); },

    advance(ms) {
      if (!(ms >= 0)) throw new RangeError('advance needs a non-negative span');
      const end = now + ms;
      for (;;) {
        let due = null;
        let dueId = 0;
        for (const [id, t] of timers) {
          if (t.at <= end && (due === null || t.at < due.at)) {
            due = t;
            dueId = id;
          }
        }
        if (due === null) break;
        const at = due.at;
        if (due.every) due.at = at + due.every; else timers.delete(dueId);
        now = at;
        due.fn();
      }
      now = end;
    },
  };
}

module.exports = { createFakeClock };