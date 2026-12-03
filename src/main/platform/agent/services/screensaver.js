'use strict';

// The screen lock, as the session's screensaver says it: org.freedesktop.ScreenSaver (KDE) and
// org.gnome.ScreenSaver (GNOME) both signal ActiveChanged(boolean) and answer GetActive. Only the
// name's real owner may speak for it — a signal from anyone else is ignored, and the owner is
// looked up again when a different sender shows up (at most once per OWNER_RECHECK_MS, so a
// restarted screensaver is picked up without a lookup per signal). The current value is read on
// every (re)start, so a host that subscribes late — or an agent that restarted — still learns it.
// The bus connection and the clock are handed in; nothing here opens a connection itself.

const { supervise } = require('../../../core/supervisor');

/** @typedef {import('../../../core/ports').Clock} Clock */
/** @typedef {import('../../../core/ports').Logger} Logger */
/** @typedef {{ stopped: boolean, failed: boolean, bus: any, owners: Map<string, string|null>, resolvedAt: number }} Session */

const SCREENSAVERS = [
  { name: 'org.freedesktop.ScreenSaver', path: '/org/freedesktop/ScreenSaver' },
  { name: 'org.gnome.ScreenSaver', path: '/org/gnome/ScreenSaver' },
];
const OWNER_RECHECK_MS = 5000;
const CALL_MS = 2000; // two names at most: the probe stays inside the supervisor's start window

/** @param {unknown} err @param {string} code @returns {Error & { code: string }} */
const typed = (err, code) => {
  const e = /** @type {Error & { code?: string }} */ (err instanceof Error ? err : new Error(String(err)));
  if (!e.code) e.code = code;
  return /** @type {Error & { code: string }} */ (e);
};

/**
 * The watch as a supervise() component: start() connects, subscribes and reads the current value;
 * stop(session) closes the connection. A bus that cannot be had or goes away is a typed failure
 * (onFailed) — the supervisor retries; there is no give-up latch.
 * @param {{ connect: () => Promise<any>, clock: Clock,
 *           onLock: (locked: boolean) => void, onFailed: (err: Error & { code: string }) => void }} o
 */
function createScreensaverWatch({ connect, clock, onLock, onFailed }) {
  /** @param {Session} s @param {unknown} err */
  const fail = (s, err) => {
    if (s.stopped || s.failed) return;
    s.failed = true;
    onFailed(typed(err, 'bus-gone'));
  };

  // GetActive from whichever screensaver answers; null when neither is there (a machine whose
  // lock cannot be seen — the subscriptions below still work if one appears later).
  /** @param {any} bus @returns {Promise<boolean|null>} */
  const current = async (bus) => {
    for (const { name, path } of SCREENSAVERS) {
      try {
        const [on] = await bus.call({ destination: name, path, iface: name, member: 'GetActive', timeout: CALL_MS });
        return Boolean(on);
      } catch {
        // intentional: this name is not on the bus or not answering; the other one may be
      }
    }
    return null;
  };

  /** @param {Session} s @param {any} bus @param {string} name */
  const onActive = (s, bus, name) => async (/** @type {any} */ msg) => {
    if (s.stopped || s.failed) return;
    if (msg.signature !== 'b' || msg.buf.length < msg.bodyStart + 4) return;
    let owner = s.owners.get(name);
    if (owner === undefined || (owner !== msg.sender && clock.now() - s.resolvedAt > OWNER_RECHECK_MS)) {
      s.resolvedAt = clock.now();
      // the bus answers with the owner's name, or null when there is none. It is typed `any`, and
      // assigning `any` widens back to the declaration, so its contract is said here.
      owner = /** @type {string | null} */ (await bus.getNameOwner(name).catch(() => null));
      s.owners.set(name, owner);
    }
    if (s.stopped || s.failed) return; // the lookup may have outlived the session
    if (owner && msg.sender !== owner) return; // someone else speaking for the screensaver
    onLock(Boolean(msg.buf.readUInt32LE(msg.bodyStart)));
  };

  /** @param {Session} s */
  const close = (s) => {
    const bus = s.bus;
    s.bus = null;
    if (bus) { try { bus.close(); } catch { /* intentional: the connection may already be gone */ } }
  };

  return {
    async start() {
      /** @type {Session} */
      const s = { stopped: false, failed: false, bus: null, owners: new Map(), resolvedAt: 0 };
      try {
        const bus = await connect();
        s.bus = bus;
        bus.onClose = (/** @type {any} */ err) => fail(s, err || new Error('the session bus is gone'));
        for (const { name } of SCREENSAVERS) {
          await bus.subscribe({ iface: name, member: 'ActiveChanged' }, onActive(s, bus, name));
        }
        const locked = await current(bus);
        if (!s.stopped && !s.failed && locked !== null) onLock(locked);
        return s;
      } catch (err) {
        s.stopped = true;
        close(s);
        throw typed(err, 'bus-gone');
      }
    },
    
    /** @param {Session} s */
    async stop(s) {
      if (s.stopped) return;
      s.stopped = true;
      close(s);
    },
  };
}

/**
 * The watch under its own supervisor, started at once: what the agent (or a test) holds. A failed
 * connect is retried with the usual backoff; every successful (re)start reads GetActive again.
 * @param {{ connect: () => Promise<any>, clock: Clock, log: Logger, onLock: (locked: boolean) => void }} o
 * @returns {{ stop: () => Promise<void> }}
 */
function createScreensaver({ connect, clock, log, onLock }) {
  /** @type {ReturnType<typeof supervise>|null} */ let sup = null;
  const watch = createScreensaverWatch({ connect, clock, onLock, onFailed: (err) => sup?.failed(err) });
  const runner = supervise({ name: 'screensaver', start: watch.start, stop: watch.stop, clock, log });
  sup = runner;
  runner.start();
  return { stop: () => runner.stop() };
}

module.exports = { createScreensaverWatch, createScreensaver, OWNER_RECHECK_MS };