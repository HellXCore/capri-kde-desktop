'use strict';

// The running half of X11 tracking, agent side: a poll loop shaped as a supervise() component.
// There is no GIVE_UP latch: a run of failed polls (or a missing tool) is a typed failure
// reported through onFailed; the supervisor stops this session, waits a backoff, and starts a
// fresh one — a new X connection included.
//
// Reads go through the native persistent connection when it can be had, else through
// xprop/xwininfo (the injected exec). Snapshots are emitted only when the picture changed,
// compared field by field (never by serialising).

const x11 = require('./ewmh');
const { createNativeX11 } = require('./native');

/** @typedef {import('./ewmh').Snapshot} Snapshot */
/** @typedef {import('./ewmh').RootInfo} RootInfo */
/** @typedef {import('./ewmh').PxRect} PxRect */
/** @typedef {import('./ewmh').WinInfo} WinInfo */
/** @typedef {{
 *   stopped: boolean, timer: any, native: any|null, failures: number, unchanged: number,
 *   last: Snapshot|null, lastActive: number|null, lastDesktop: number|null, rollAt: number,
 *   cache: Map<number, { info: WinInfo, key: string }>,
 * }} Session */

const INTERVAL = 250;
const IDLE_INTERVAL = 1500;
const IDLE_AFTER = 12;
const FULL_EVERY = 4000;
const READ_AT_ONCE = 8;
const FAIL_LIMIT = 5;

/**
 * @param {unknown} err
 * @returns {Error & { code: string }}
 */
const typed = (err) => {
  const e = /** @type {Error & { code?: string, ewmh?: boolean }} */ (err instanceof Error ? err : new Error(String(err)));
  return e.code
    ? /** @type {Error & { code: string }} */ (e)
    : Object.assign(e, { code: e.ewmh === false ? 'no-ewmh' : 'x11-read-failed' });
};

/**
 * @template T, U
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T) => Promise<U>} fn
 * @returns {Promise<U[]>}
 */
async function mapLimit(items, limit, fn) {
  /** @type {U[]} */
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** @param {PxRect} a @param {PxRect} b */
const sameRect = (a, b) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
/**
 * The x11 snapshot's ai/game/usb/plug are constant (empty); the picture is fg, taskbar and wins.
 * @param {Snapshot|null} a
 * @param {Snapshot|null} b
 */
function sameSnapshot(a, b) {
  return Boolean(a && b && a.fg === b.fg && a.taskbar === b.taskbar
    && a.wins.length === b.wins.length
    && a.wins.every((w, i) => {
      const o = b.wins[i];
      return w.id === o.id && w.max === o.max && sameRect(w, o);
    }));
}

/**
 * @param {{
 *   exec: (cmd: string, args: string[]) => Promise<string>,
 *   clock: import('../../../../core/ports').Clock,
 *   log: import('../../../../core/ports').Logger,
 *   self?: () => { id?: number|null },
 *   onSnapshot: (snap: Snapshot) => void,
 *   onFailed: (err: Error) => void,
 *   nativeFactory?: (o: { log: any }) => any|null,
 *   preferTools?: boolean,
 * }} o
 * @returns {{ start: () => Promise<Session>, stop: (s: Session) => Promise<void> }}
 */
function createX11Watch({
  exec, clock, log, self = () => ({}), onSnapshot, onFailed,
  nativeFactory = createNativeX11, preferTools = false,
}) {
  const every = (/** @type {Session} */ s) => (s.unchanged >= IDLE_AFTER ? IDLE_INTERVAL : INTERVAL);
  const schedule = (/** @type {Session} */ s) => { s.timer = clock.setTimeout(() => tick(s), every(s)); };
  const cleanup = (/** @type {Session} */ s) => {
    s.stopped = true;
    if (s.timer !== null) clock.clearTimeout(s.timer);
    s.timer = null;
    s.native?.close();
  };

  const props = async (/** @type {Session} */ s, /** @type {number} */ id) => {
    if (s.native) return s.native.window(id);
    try {
      return x11.parseWindow(await exec('xprop', ['-id', `0x${id.toString(16)}`, ...x11.WINDOW_PROPS]));
    } catch {
      return null; // intentional: gone meanwhile (BadWindow); left out of this snapshot
    }
  };

  const poll = async (/** @type {Session} */ s) => {
    /** @type {RootInfo|null} */
    let root;
    /** @type {Map<number, PxRect>} */
    let rects;
    if (s.native) {
      root = s.native.root();
      if (!root) throw typed(Object.assign(new Error('no EWMH window manager (_NET_CLIENT_LIST_STACKING missing)'), { ewmh: false }));
      rects = s.native.rects([...root.stacking.slice(0, 80), root.active]);
    } else {
      const [rootOut, treeOut] = await Promise.all([
        exec('xprop', ['-root', ...x11.ROOT_PROPS]),
        exec('xwininfo', ['-root', '-tree']),
      ]);
      root = x11.parseRoot(rootOut);
      if (!root) throw typed(Object.assign(new Error('no EWMH window manager (_NET_CLIENT_LIST_STACKING missing)'), { ewmh: false }));
      rects = x11.parseTree(treeOut);
    }
    const ids = root.stacking.slice(0, 80);
    const desktopChanged = root.desktop !== s.lastDesktop;
    const activeChanged = root.active !== s.lastActive;
    const per = Math.max(1, Math.ceil((ids.length * every(s)) / FULL_EVERY));
    const rolling = new Set();
    for (let n = 0; n < per && n < ids.length; n++) rolling.add(ids[(s.rollAt + n) % ids.length]);
    s.rollAt = ids.length ? (s.rollAt + per) % ids.length : 0;
    const stale = ids.filter((id) => {
      const c = s.cache.get(id);
      const r = rects.get(id);
      const key = r ? `${r.x},${r.y},${r.w},${r.h}` : '';
      return desktopChanged || !c || c.key !== key || rolling.has(id) || (activeChanged && (id === root.active || id === s.lastActive));
    });
    const fresh = await mapLimit(stale, READ_AT_ONCE, (id) => props(s, id));
    if (s.stopped) return;
    stale.forEach((id, i) => {
      const r = rects.get(id);
      if (fresh[i]) s.cache.set(id, { info: fresh[i], key: r ? `${r.x},${r.y},${r.w},${r.h}` : '' });
    });
    for (const id of s.cache.keys()) if (!ids.includes(id)) s.cache.delete(id);
    s.lastActive = root.active;
    s.lastDesktop = root.desktop;

    const infos = new Map([...s.cache].map(([id, c]) => [id, c.info]));
    if (root.active && !infos.has(root.active)) {
      const info = await props(s, root.active);
      if (info) infos.set(root.active, info);
    }
    if (s.stopped) return;
    const snap = x11.buildSnapshot({ root, infos, rects, self: self() });
    if (!sameSnapshot(s.last, snap)) {
      s.last = snap;
      s.unchanged = 0;
      onSnapshot(snap);
    } else {
      s.unchanged += 1;
    }
  };

  const tick = async (/** @type {Session} */ s) => {
    s.timer = null;
    if (s.stopped) return;
    try {
      s.native?.begin();
      await poll(s);
      s.failures = 0;
    } catch (err) {
      if (s.stopped) return;
      s.failures += 1;
      const e = /** @type {Error & { code?: string }} */ (err);
      if (e.code === 'ENOENT' || s.failures >= FAIL_LIMIT) { onFailed(typed(e)); return; }
    } finally {
      s.native?.end();
    }
    if (!s.stopped) schedule(s);
  };

  return {
    async start() {
      /** @type {Session} */
      const s = {
        stopped: false, timer: null, native: null, failures: 0, unchanged: 0,
        last: null, lastActive: null, lastDesktop: null, rollAt: 0, cache: new Map(),
      };
      s.native = preferTools ? null : nativeFactory({ log });
      log.debug(`x11 watch: reads via ${s.native ? 'libX11' : 'xprop/xwininfo'}`);
      try {
        s.native?.begin();
        await poll(s);
      } catch (err) {
        cleanup(s);
        throw typed(err);
      } finally {
        s.native?.end();
      }
      if (!s.stopped) schedule(s);
      return s;
    },
    async stop(s) { cleanup(s); },
  };
}

module.exports = { createX11Watch, INTERVAL, IDLE_INTERVAL, FAIL_LIMIT };