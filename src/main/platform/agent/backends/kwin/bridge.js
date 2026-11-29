'use strict';

// The running half of the kwin backend: one session on the session bus, shaped as a
// supervise() component (no give-up latch). A session connects, owns the bridge's bus
// name, loads the script into KWin and waits for its first Update. Any failure — the bus
// gone, KWin restarted (NameOwnerChanged), the script silent — is a typed failure the
// supervisor answers with a backoff and a fresh session, which reloads the script.
//
// Only KWin's own bus connection may call the exported methods: the script runs inside
// KWin and calls through it. Commands for the script wait in a mailbox it empties on its
// Poll; the script's own liveness supervisor unloads it when the bridge goes away.

const { bodyValues } = require('../../lib/dbus-mini');
const { pxToDip, dipToPx } = require('../../../../core/geometry');
const { createMailbox } = require('./mailbox');
const { writeScript, SCRIPT_NAME } = require('./loader');
const { fromPayload, windowsOf, parseCursor, parseMove, parseWorkAreas, applyMove } = require('./payload');

/** @typedef {import('../../../../core/ports').Clock} Clock */
/** @typedef {import('../../../../core/ports').Logger} Logger */
/** @typedef {import('../../../../core/ports').DisplayInfo} DisplayInfo */
/** @typedef {import('../../../../core/ports').DipRect} DipRect */
/** @typedef {import('./payload').KwinSnapshot} KwinSnapshot */
/** @typedef {import('./payload').MoveRect} MoveRect */
/** @typedef {import('./payload').AppWin} AppWin */
/** @typedef {import('./payload').OutputArea} OutputArea */
/** @typedef {{ x: number, y: number, width: number, height: number }} ZoneRect */
/** @typedef {{
 *   stopped: boolean, failed: boolean, ready: boolean, bus: any, owner: string|null,
 *   handshaken: { resolve: () => void, reject: (e: Error) => void }|null,
 *   firstTimer: any, quietTimer: any, moveTimer: any,
 *   lastSeen: number, lastJson: string, lastSnap: KwinSnapshot|null, lastSelfKey: string,
 *   windows: AppWin[], outputs: any[], cursor: { x: number, y: number }|null,
 *   pendingMove: MoveRect|null, lastMoveAt: number,
 *   front: any|null,
 * }} Session */

const BUS_NAME = 'org.capri.WindowBridge';
const OBJECT_PATH = '/org/capri/WindowBridge';
const KWIN = { destination: 'org.kde.KWin', path: '/Scripting', iface: 'org.kde.kwin.Scripting' };
const FIRST_UPDATE_MS = 6000; // the script says nothing in this time: the attempt failed
const QUIET_MS = 15000;       // after ready: no word from the script for this long = it is gone
const WORK_AREA_MS = 2000;    // no answer to a workArea command by then: the client's own area
const MOVE_MIN_MS = 8;        // the light channel: at most one Move per this many ms
const POLL_FAST_MS = 150;
const POLL_SLOW_MS = 500;
const POLL_HOT_MS = 3000;
// Cursor sampling contract: the zone is the interactive rects padded by ZONE_PAD; outside
// it the script reports every ZONE_STEP px. ZONE_STEP <= ZONE_PAD - the toggle's padding (6)
// guarantees a report inside the zone before the pointer can reach an interactive rect.
const ZONE_PAD = 48;
const ZONE_STEP = 32;
const MAX_PIDS = 64;
const COMMANDS = new Set(['toggle']);

/** @param {unknown} err @param {string} [code] @returns {Error & { code: string }} */
const typed = (err, code) => {
  const e = /** @type {Error & { code?: string }} */ (err instanceof Error ? err : new Error(String(err)));
  if (!e.code) e.code = code || 'kwin-failed';
  return /** @type {Error & { code: string }} */ (e);
};

// The bus says "no such name" when nothing owns org.kde.KWin. A stand-in bus names it on
// the error; dbus-mini prefixes the D-Bus error name to the message. Anything else the
// lookup throws is the connection itself, not a desktop without KWin on it.
/** @param {any} err */
const noSuchName = (err) => err?.dbusName === 'org.freedesktop.DBus.Error.NameHasNoOwner'
  || /NameHasNoOwner/.test(String(err?.message ?? err));

/**
 * @param {{
 *   connect: () => Promise<any>, clock: Clock, log: Logger,
 *   native: boolean, xwaylandScale?: 'system'|'client', scriptDir: string,
 *   identity?: () => { pid: number, title: string, xid?: number|null },
 *   displays?: () => DisplayInfo[], want?: () => DipRect|null,
 *   onSnapshot: (snap: KwinSnapshot, meta?: { front: Record<string, unknown> | null }) => void,
 *   onPointer?: (p: { x: number, y: number }) => void,
 *   onHotkey?: (name: string) => void,
 *   onFailed: (err: Error & { code: string }) => void,
 *   firstUpdateMs?: number, quietMs?: number, commandTtlMs?: number,
 *   workAreaMs?: number,
 *   env?: Record<string, string|undefined>,
 * }} o
 */
function createKwinWatch({
  connect, clock, log, native, xwaylandScale = 'system', scriptDir,
  identity = () => ({ pid: 0, title: '' }), displays = () => [], want = () => null,
  onSnapshot, onPointer = () => {}, onHotkey = () => {}, onFailed,
  firstUpdateMs = FIRST_UPDATE_MS, quietMs = QUIET_MS, commandTtlMs,
  workAreaMs = WORK_AREA_MS,
  env = process.env,
}) {
  const mailbox = createMailbox({ clock, log, ttlMs: commandTtlMs });
  /** @type {{ x: number, y: number, w: number, h: number, step: number }|null} */
  let zones = null;
  let focusOn = false;
  let hotUntil = 0;
  /** @type {Session|null} */ let live = null;
  const hot = () => { hotUntil = clock.now() + POLL_HOT_MS; };
  const pollMs = () => (focusOn || mailbox.waiting() || clock.now() < hotUntil ? POLL_FAST_MS : POLL_SLOW_MS);

  // The work area: the host asks, the script answers on one of its next Polls. One command serves
  // every caller waiting for it, and one report settles them all. So does the session going away:
  // null is the honest "the script did not say", which the host reads as "use the client's own
  // work area" — never a guess, and never a wait without an end.
  /** @type {Array<{ resolve: (v: OutputArea[]|null) => void, timer: any }>} */
  const areaWaiters = [];
  /** @param {OutputArea[]|null} report */
  const settleAreas = (report) => {
    for (const w of areaWaiters.splice(0)) {
      if (w.timer !== null) clock.clearTimeout(w.timer);
      w.resolve(report);
    }
  };

  // The wanted place in the script's own pixels: native Wayland's logical pixels are DIPs;
  // XWayland's are the X screen's pixels when the system scales clients, and nothing the
  // script could place by when clients scale themselves (the host places the window itself).
  const scriptRect = () => {
    const r = want();
    if (!r || !(r.w > 0 && r.h > 0)) return null;
    if (native) return r;
    if (xwaylandScale === 'client') return null;
    return dipToPx(r, displays());
  };

  const selfReply = () => {
    const id = identity();
    /** @type {Record<string, unknown>} */
    const reply = { selfPid: id.pid || 0, selfTitle: id.title || '' };
    if (zones) reply.zone = zones;
    const rect = scriptRect();
    if (rect) reply.selfRect = rect;
    if (env.CAPRI_TRACE_KWIN === '1') reply.trace = true;
    if (env.CAPRI_KWIN_NO_GIVEBACK === '1') reply.noGiveBack = true;
    if (env.CAPRI_KWIN_NO_RAISE === '1') reply.noRaise = true;
    const off = String(env.CAPRI_KWIN_TUNE_OFF || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (off.length) reply.tuneOff = off;
    return reply;
  };

  /** @param {Session} s @param {unknown} err */
  const fail = (s, err) => {
    if (s.stopped || s.failed) return;
    s.failed = true;
    settleAreas(null); // nobody is left to answer: the client's own work area is the fallback
    const e = typed(err);
    if (s.handshaken) { s.handshaken.reject(e); s.handshaken = null; }
    onFailed(e);
  };

  /** @param {Session} s */
  const armQuiet = (s) => {
    if (s.stopped || s.failed || s.quietTimer !== null) return;
    const wait = Math.max(1, quietMs - (clock.now() - s.lastSeen));
    s.quietTimer = clock.setTimeout(() => {
      s.quietTimer = null;
      if (s.stopped || s.failed) return;
      const idle = clock.now() - s.lastSeen;
      if (idle >= quietMs) { fail(s, typed(new Error(`the kwin script has been silent for ${idle} ms`), 'script-silent')); return; }
      armQuiet(s);
    }, wait);
  };

  /** @param {Session} s */
  const seen = (s) => {
    s.lastSeen = clock.now();
    if (s.ready) armQuiet(s);
  };

  /** @param {Session} s @param {any} msg */
  const ownerChanged = (s, msg) => {
    if (s.stopped || s.failed) return;
    if (msg.sender !== 'org.freedesktop.DBus' || msg.signature !== 'sss') return;
    let name = '', oldOwner = '', newOwner = '';
    try { [name, oldOwner, newOwner] = bodyValues(msg, 'sss'); } catch { return; }
    if (name !== 'org.kde.KWin') return;
    if (!newOwner) fail(s, typed(new Error('org.kde.KWin left the bus (KWin stopped?)'), 'kwin-gone'));
    else if (newOwner !== s.owner) fail(s, typed(new Error(`org.kde.KWin has a new owner (${newOwner}): KWin restarted`), 'kwin-restarted'));
  };

  // The script already dedups its updates; this catches payloads that differ only in what
  // the snapshot drops (the window list's classes, the front's flags).
  /** @param {Session} s @param {KwinSnapshot} snap */
  const emit = (s, snap) => {
    const json = JSON.stringify(snap);
    if (json === s.lastJson) return;
    s.lastJson = json;
    onSnapshot(snap, { front: s.front });
  };

  /** @param {Session} s @param {unknown} text */
  const update = (s, text) => {
    try {
      const payload = JSON.parse(String(text));
      const snap = fromPayload(payload, { xwaylandScale });
      s.lastSnap = snap;
      // a full snapshot always overrides a Move still waiting
      if (s.moveTimer !== null) { clock.clearTimeout(s.moveTimer); s.moveTimer = null; }
      s.pendingMove = null;
      s.windows = windowsOf(payload);
      s.outputs = Array.isArray(payload.outputs) ? payload.outputs : [];
      s.front = payload.front && typeof payload.front === 'object' ? payload.front : null;
      if (!s.ready) {
        s.ready = true;
        if (s.firstTimer !== null) { clock.clearTimeout(s.firstTimer); s.firstTimer = null; }
        s.handshaken?.resolve();
        s.handshaken = null;
        armQuiet(s);
      }
      emit(s, snap);
    } catch (err) {
      log.warn(`kwin: bad update: ${err instanceof Error ? err.message : String(err)}`);
    }
    s.lastSelfKey = JSON.stringify(selfReply()); // the script has it now: the next Poll need not say it
    return s.lastSelfKey;
  };

  /** @param {Session} s */
  const flushMove = (s) => {
    s.moveTimer = null;
    const mv = s.pendingMove;
    s.pendingMove = null;
    s.lastMoveAt = clock.now();
    if (!mv || !s.lastSnap) return;
    const next = applyMove(s.lastSnap, mv, s.outputs, xwaylandScale);
    if (!next) return;
    s.lastSnap = next; // so a full Update in between does not bring the old place back
    emit(s, next);
  };

  /** @param {Session} s @param {unknown} text */
  const move = (s, text) => {
    const mv = parseMove(text);
    if (!mv) return;
    s.pendingMove = mv;
    if (s.moveTimer !== null) return;
    s.moveTimer = clock.setTimeout(() => flushMove(s), Math.max(0, MOVE_MIN_MS - (clock.now() - s.lastMoveAt)));
  };

  /** @param {Session} s @param {unknown} text */
  const cursor = (s, text) => {
    const next = parseCursor(text);
    if (!next) return;
    s.cursor = { x: next.x, y: next.y };
    hot();
    // The port's pointer is global DIPs: the script's logical pixels are DIPs natively,
    // X-screen pixels through XWayland. (The overlay-local form is the controller's to derive.)
    const p = native ? { x: next.x, y: next.y } : pxToDip({ x: next.x, y: next.y, w: 0, h: 0 }, displays());
    onPointer({ x: p.x, y: p.y });
  };

  /** @param {Session} s @param {unknown} text */
  const command = (s, text) => {
    try {
      const { name } = JSON.parse(String(text));
      if (COMMANDS.has(name)) onHotkey(name);
    } catch {
      // intentional: not a command of ours
    }
  };

  /** @param {unknown} text */
  const workAreas = (text) => {
    const report = parseWorkAreas(text);
    if (!report) { log.warn('kwin: bad work area report'); return; }
    settleAreas(report);
  };

  /** @param {Session} s */
  const poll = (s) => {
    /** @type {Record<string, unknown>} */
    const reply = { next: pollMs() };
    const self = JSON.stringify(selfReply());
    if (self !== s.lastSelfKey) { s.lastSelfKey = self; reply.self = JSON.parse(self); }
    reply.commands = mailbox.take();
    return JSON.stringify(reply);
  };

  /** @param {Session} s */
  const exportMethods = (s) => {
    // The guard's own cache: s.owner stays the owner the script was loaded under, so a
    // re-resolution here cannot mask the NameOwnerChanged that says KWin restarted.
    let guardOwner = s.owner;
    let refused = false;
    const fromKWin = async (/** @type {string} */ sender) => {
      if (env.CAPRI_KWIN_ANY_SENDER === '1' || sender === guardOwner) return true;
      try { guardOwner = await s.bus.getNameOwner('org.kde.KWin'); } catch { /* intentional: KWin is gone */ }
      if (sender === guardOwner) return true;
      if (!refused) {
        refused = true;
        log.error(`kwin: refused a call from ${sender}, org.kde.KWin is ${guardOwner} (CAPRI_KWIN_ANY_SENDER=1 lifts the check)`);
      }
      return false;
    };
    const guarded = (/** @type {string} */ inSig, /** @type {string} */ outSig, /** @type {(args: any[]) => any[]} */ fn) => ({
      in: inSig,
      out: outSig,
      fn: async (/** @type {any[]} */ args, /** @type {{ sender: string }} */ meta) => {
        if (!(await fromKWin(meta.sender))) {
          throw Object.assign(new Error('only KWin may call this'), { dbusName: 'org.freedesktop.DBus.Error.AccessDenied' });
        }
        seen(s);
        return fn(args);
      },
    });
    s.bus.export(OBJECT_PATH, BUS_NAME, {
      Update: guarded('s', 's', ([text]) => [update(s, text)]),
      Move: guarded('s', '', ([text]) => { move(s, text); return []; }),
      Cursor: guarded('s', '', ([text]) => { cursor(s, text); return []; }),
      Command: guarded('s', '', ([text]) => { command(s, text); return []; }),
      Poll: guarded('', 's', () => [poll(s)]),
      WorkArea: guarded('s', '', ([text]) => { workAreas(text); return []; }),
    });
  };

  /** @returns {Promise<Session>} */
  const start = async () => {
    /** @type {Session} */
    const s = {
      stopped: false, failed: false, ready: false, bus: null, owner: null,
      handshaken: null, firstTimer: null, quietTimer: null, moveTimer: null,
      lastSeen: clock.now(), lastJson: '', lastSnap: null, lastSelfKey: '',
      windows: [], outputs: [], cursor: null, pendingMove: null, lastMoveAt: 0,
      front: null,
    };
    const cleanup = async () => {
      s.stopped = true;
      settleAreas(null);
      for (const h of [s.firstTimer, s.quietTimer, s.moveTimer]) if (h !== null) clock.clearTimeout(h);
      s.firstTimer = s.quietTimer = s.moveTimer = null;
      const bus = s.bus;
      s.bus = null;
      if (bus) {
        try { await bus.call({ ...KWIN, member: 'unloadScript', args: [['s', SCRIPT_NAME]], timeout: 1000 }); } catch { /* intentional: KWin may be gone */ }
        bus.close();
      }
    };
    try {
      const bus = await connect();
      s.bus = bus;
      bus.onClose = (/** @type {any} */ err) => fail(s, typed(err || new Error('the session bus is gone'), 'bus-gone'));
      s.owner = await bus.getNameOwner('org.kde.KWin').catch((/** @type {any} */ err) => {
        throw noSuchName(err)
          ? typed(new Error('org.kde.KWin is not on the bus (KWin not running yet?)'), 'no-kwin')
          : typed(err, 'bus-gone');
      });
      const owned = await bus.requestName(BUS_NAME, 4); // 4: DO_NOT_QUEUE; reply 1: you own it
      if (owned !== 1) throw typed(new Error(`${BUS_NAME} is taken (another Capri running?)`), 'name-taken');
      exportMethods(s);
      await bus.subscribe({ iface: 'org.freedesktop.DBus', member: 'NameOwnerChanged' }, (/** @type {any} */ msg) => ownerChanged(s, msg));
      // Unload first, write second, load third: writeScript clears older builds, and nothing
      // it removes may still be loaded. A leftover from a crashed Capri is unloaded here too.
      const [loaded] = await bus.call({ ...KWIN, member: 'isScriptLoaded', args: [['s', SCRIPT_NAME]] });
      if (loaded) await bus.call({ ...KWIN, member: 'unloadScript', args: [['s', SCRIPT_NAME]] });
      const { file, build } = writeScript(scriptDir);
      // The build id is what the journal and the failure messages name; the path is debug detail.
      log.info(`kwin: script ${build}`);
      log.debug(`kwin: script file ${file}`);
      const [id] = await bus.call({ ...KWIN, member: 'loadDeclarativeScript', args: [['s', file], ['s', SCRIPT_NAME]] });
      if (id < 0) throw typed(new Error('KWin did not load the script'), 'load-failed');
      await bus.call({ destination: 'org.kde.KWin', path: `/Scripting/Script${id}`, iface: 'org.kde.kwin.Script', member: 'run' });
      await new Promise((resolve, reject) => {
        // The script runs the moment KWin is told to run it, so its first Update can arrive while
        // run() is still in flight — before this handshake is armed. Already ready: nothing to wait for.
        if (s.ready) { resolve(undefined); return; }
        s.handshaken = { resolve: () => resolve(undefined), reject };
        s.firstTimer = clock.setTimeout(() => {
          s.firstTimer = null;
          reject(typed(new Error(`the KWin script sent nothing within ${firstUpdateMs} ms (${file}); `
            + 'if the journal says "Component failed to load", the QML never started'), 'script-silent'));
        }, firstUpdateMs);
      });
      live = s;
      return s;
    } catch (err) {
      await cleanup();
      throw typed(err);
    }
  };

  /** @param {Session} s */
  const stop = async (s) => {
    if (s.stopped) return;
    s.stopped = true;
    for (const h of [s.firstTimer, s.quietTimer, s.moveTimer]) if (h !== null) clock.clearTimeout(h);
    s.firstTimer = s.quietTimer = s.moveTimer = null;
    if (live === s) live = null;
    const bus = s.bus;
    s.bus = null;
    if (bus) {
      // Best effort, and quick: the supervisor is already retrying, and the bridge's bus
      // name must not be held by a connection on its way out.
      try { await bus.call({ ...KWIN, member: 'unloadScript', args: [['s', SCRIPT_NAME]], timeout: 1000 }); } catch { /* intentional: KWin may be gone */ }
      bus.close();
    }
  };

  return {
    start, stop,
    focus(/** @type {boolean} */ on) { focusOn = Boolean(on); mailbox.push({ op: 'focus', on: focusOn }); hot(); },
    closeApps(/** @type {number[]} */ pids) {
      const ids = [...new Set((Array.isArray(pids) ? pids : []).filter((n) => Number.isInteger(n) && n > 1))].slice(0, MAX_PIDS);
      if (ids.length) { mailbox.push({ op: 'close', pids: ids }); hot(); }
    },
    setZones(/** @type {ZoneRect[]} */ rects) {
      const rs = (Array.isArray(rects) ? rects : []).filter((r) => r && r.width > 0 && r.height > 0);
      if (!rs.length) { zones = null; return; }
      const x = Math.min(...rs.map((r) => r.x)) - ZONE_PAD;
      const y = Math.min(...rs.map((r) => r.y)) - ZONE_PAD;
      zones = {
        x, y,
        w: Math.max(...rs.map((r) => r.x + r.width)) + ZONE_PAD - x,
        h: Math.max(...rs.map((r) => r.y + r.height)) + ZONE_PAD - y,
        step: ZONE_STEP,
      };
    },
    // the last update's windows and cursor: the OS services consume these when they arrive
    windows: () => (live ? live.windows.slice() : []),
    cursor: () => (live && live.cursor ? { ...live.cursor } : null),
    // Where a maximized window goes on each output, in the script's own pixels, or null: no script
    // running, or no answer in time. The host asks again when the shell comes up, so a null here is
    // a fallback for this moment, not a latch.
    /** @returns {Promise<OutputArea[]|null>} */
    workArea() {
      if (!live) return Promise.resolve(null);
      return /** @type {Promise<OutputArea[]|null>} */ (new Promise((resolve) => {
        const first = areaWaiters.length === 0;
        /** @type {{ resolve: (v: OutputArea[]|null) => void, timer: any }} */
        const waiter = { resolve, timer: null };
        waiter.timer = clock.setTimeout(() => {
          const i = areaWaiters.indexOf(waiter);
          if (i >= 0) areaWaiters.splice(i, 1);
          resolve(null);
        }, workAreaMs);
        areaWaiters.push(waiter);
        if (first) { mailbox.push({ op: 'workArea' }); hot(); }
      }));
    },
  };
}

module.exports = {
  createKwinWatch, BUS_NAME, OBJECT_PATH, SCRIPT_NAME, ZONE_PAD, ZONE_STEP, FIRST_UPDATE_MS, QUIET_MS, WORK_AREA_MS,
};