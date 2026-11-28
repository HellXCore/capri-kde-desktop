'use strict';

// The command mailbox (ADR-006): the script cannot take incoming D-Bus calls, it collects
// what waits for it on its next Poll. Each command carries an id and a time-to-live. The
// Poll that hands it over marks it delivered; the script's NEXT Poll confirms it — the
// script runs the commands synchronously before it polls again, so a second Poll is proof
// they ran. A command whose ttl runs out before any Poll takes it is dropped, not delivered
// late: the host's desired state is replayed after a restart anyway.

/** @typedef {{ op: 'focus', on: boolean } | { op: 'close', pids: number[] } | { op: 'workArea' }} Command */
/** @typedef {Command & { id: number }} Delivered */
/** @typedef {import('../../../../core/ports').Clock} Clock */
/** @typedef {import('../../../../core/ports').Logger} Logger */

const DEFAULT_TTL_MS = 5000;

/**
 * @param {{ clock: Clock, log: Logger, ttlMs?: number }} o
 */
function createMailbox({ clock, log, ttlMs = DEFAULT_TTL_MS }) {
  let nextId = 1;
  /** @type {Array<{ id: number, op: Command, born: number, deliveredAt: number|null }>} */
  const entries = [];
  return {
    /** @param {Command} op */
    push(op) {
      const entry = { id: nextId++, op, born: clock.now(), deliveredAt: null };
      entries.push(entry);
      return entry.id;
    },
    /**
     * One Poll's worth: confirm what the previous Poll delivered, drop the expired,
     * hand over the fresh — each marked delivered, so it is never handed over twice.
     * @returns {Delivered[]}
     */
    take() {
      const now = clock.now();
      /** @type {Delivered[]} */
      const out = [];
      for (let i = 0; i < entries.length;) {
        const e = entries[i];
        if (e.deliveredAt !== null) { entries.splice(i, 1); continue; } // this very Poll confirms it
        if (now - e.born >= ttlMs) {
          entries.splice(i, 1);
          log.debug(`kwin mailbox: command ${e.id} (${e.op.op}) expired before delivery`);
          continue;
        }
        e.deliveredAt = now;
        out.push({ id: e.id, ...e.op });
        i += 1;
      }
      return out;
    },
    // undelivered commands waiting for a Poll: the pace stays fast while there are any
    waiting() { return entries.filter((e) => e.deliveredAt === null).length; },
  };
}

module.exports = { createMailbox, DEFAULT_TTL_MS };