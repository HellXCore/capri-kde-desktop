'use strict';

// The kwin backend: Plasma 6 on Wayland/XWayland, as a Backend the agent runs. The watch
// (bridge.js) is a component under supervise(): its health is the backend's health, its
// snapshots become typed WindowsFrames in global DIPs, its cursor reports become pointer
// events. On native Wayland the compositor owns placement and stacking: the script keeps
// her above and where the host wants her, and the place is confirmed back through
// overlay.actual. On XWayland the overlay is an X client: placement is Electron's, and the
// exact input shape is set here by the XID the host names. OS services arrive later.

const os = require('node:os');
const path = require('node:path');
const { supervise } = require('../../../../core/supervisor');
const { contains } = require('../../../../core/geometry');
const { createKwinWatch } = require('./bridge');
const { snapshotToDip, logicalToDip } = require('./geometry');
const { createShape } = require('../x11/shape');

/** @typedef {import('../../../../core/env').EnvFacts} EnvFacts */
/** @typedef {import('../../../../core/ports').Capabilities} Capabilities */
/** @typedef {import('../../../../core/ports').DipRect} DipRect */
/** @typedef {import('../index').Backend} Backend */
/** @typedef {import('../index').BackendContext} BackendContext */
/** @typedef {import('./payload').KwinSnapshot} KwinSnapshot */

/** @param {EnvFacts} env @returns {Capabilities} */
function describeKwin(env) {
  const native = env.server !== 'xwayland';
  return {
    tier: 1,
    backend: 'kwin',
    windows: true,
    pointer: true,
    apps: { list: true, close: true },
    hotkey: true, // the script's ShortcutHandler owns Ctrl+Alt+C
    screenshot: native ? ['spectacle', 'portal'] : ['spectacle', 'capturer'],
    overlay: {
      place: native ? 'compositor' : 'client',
      stacking: native ? 'compositor' : 'client',
      focus: 'compositor',
      input: native ? 'toggle' : 'xshape',
    },
  };
}

/** @param {string} what */
const unsupported = (what) => Object.assign(new Error(`${what} is not available on the kwin backend yet`), { code: 'unsupported' });

/** @param {DipRect|null} a @param {DipRect|null} b */
const sameRect = (a, b) => Boolean(a && b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h);

/**
 * @param {{ connect?: () => Promise<any>, scriptDir?: string,
 *           shapeFactory?: (o: { log: any }) => any|null,
 *           env?: Record<string, string|undefined> }} [options]
 * @returns {Backend}
 */
function createKwinBackend({ connect, scriptDir, shapeFactory = createShape, env = process.env } = {}) {
  /** @type {BackendContext|null} */ let ctx = null;
  /** @type {EnvFacts|null} */ let facts = null;
  /** @type {ReturnType<typeof supervise>|null} */ let sup = null;
  /** @type {ReturnType<typeof createKwinWatch>|null} */ let watch = null;
  /** @type {any|null} */ let shape = null;
  let shapeWarned = false;
  let rev = 0;
  /** @type {any|null} */ let devicesWatch = null;
  /** @type {'system'|'client'} */ let xwaylandScale = 'system';
  /** @type {DipRect|null} */ let want = null;
  /** @type {DipRect|null} */ let lastActual = null;

  /** @param {KwinSnapshot} snap @param {{ front?: any }} [meta] */
  const emitFrame = (snap, meta) => {
    if (!ctx) return;
    const native = ctx.env.server !== 'xwayland';
    const dip = native ? snap : snapshotToDip(snap, ctx.displays());
    // through XWayland the client knows its own place; only the compositor's word is news
    const self = native ? (dip.self || null) : null;
    const front = meta?.front || null;
    const games = ctx.services?.games;
    const game = games && front ? games.watcher(front.pid || 0, front.cls || '') : null;
    ctx.emit('frame', {
      rev: ++rev,
      fg: dip.fg || 0,
      dock: Boolean(dip.taskbar),
      front: { ai: Array.isArray(dip.ai) ? dip.ai : [], game },
      wins: (dip.wins || []).map((w) => ({ id: w.id, rect: { x: w.x, y: w.y, w: w.w, h: w.h }, max: Boolean(w.max) })),
      self,
    });
    if (self && !sameRect(self, lastActual)) {
      lastActual = { ...self };
      ctx.emit('overlay.actual', { rect: { ...self } });
    }
  };

  const emitDevices = () => {
    if (!ctx || !devicesWatch) return;
    const s = devicesWatch.snapshot();
    ctx.emit('fact', { kind: 'devices', usb: s.usb.slice(0, 64), plug: s.plug });
  };

  return {
    id: 'kwin',
    // before start there are no facts yet: the native row, the default strategy
    describe: () => {
      const caps = describeKwin(facts || { server: 'wayland', desktop: 'kde', plasma: 6, ozone: null, kwinUnits: 'system' });
      if (shapeWarned) caps.overlay.input = 'passthrough';
      return caps;
    },
    /** @param {BackendContext} c */
    async start(c) {
      if (c.env.server === 'xwayland') {
        shape = shapeFactory({ log: c.log });
        shapeWarned = !shape;
        if (!shape) c.log.warn('kwin: the exact input shape cannot be had here; the overlay lets clicks through');
      }
      ctx = c;
      facts = c.env;
      // The scaling policy is a fact from hello (core/env.js reads the knob); the process env
      // handed to this factory carries only debug toggles. It applies through XWayland only:
      // natively KWin's logical pixels are DIPs already, whatever the knob says.
      xwaylandScale = c.env.server === 'xwayland' && c.env.kwinUnits === 'client' ? 'client' : 'system';
      watch = createKwinWatch({
        connect: connect || c.connectBus,
        clock: c.clock,
        log: c.log,
        native: c.env.server !== 'xwayland',
        xwaylandScale,
        scriptDir: scriptDir || path.join(os.tmpdir(), `capri-kwin-${process.pid}`),
        identity: c.identity,
        displays: c.displays,
        want: () => want,
        onSnapshot: emitFrame,
        onPointer: (p) => ctx?.emit('pointer', p),
        onHotkey: (name) => { if (name === 'toggle') ctx?.emit('hotkey', { id: 'stow' }); },
        onFailed: (err) => sup?.failed(err),
        env,
      });
      if (c.services?.devices) {
        devicesWatch = c.services.devices(emitDevices);
        devicesWatch.start();
        emitDevices(); // the host learns the drives already mounted, not only the next change
      }
      sup = supervise({ name: 'kwin', start: watch.start, stop: watch.stop, clock: c.clock, log: c.log });
      sup.on((state, why) => {
        if (!ctx) return;
        if (state === 'ready') ctx.emit('health', { state: 'ready' });
        else if (state === 'degraded') ctx.emit('health', { state: 'degraded', reason: (why || 'the kwin watch is down').slice(0, 300) });
      });
      // Until the watch is up the backend offers no tracking; the host's availability gates on this.
      c.emit('health', { state: 'degraded', reason: 'the kwin watch is starting' });
      sup.start();
    },
    async stop() {
      await sup?.stop();
      sup = null;
      watch = null;
      devicesWatch?.stop();
      devicesWatch = null;
      shape?.close();
      shape = null;
      ctx = null;
      facts = null;
      want = null;
      lastActual = null;
    },
    async command(cmd, payload) {
      switch (cmd) {
        case 'overlay.focus':
          watch?.focus(Boolean(payload.on));
          return null;
        case 'overlay.stack':
          return null; // the script keeps her above the other windows on its own
        case 'overlay.zones': {
          const rects = /** @type {Array<{ x: number, y: number, w: number, h: number }>} */ (payload.rects) || [];
          const zones = rects.map((r) => ({ x: r.x, y: r.y, width: r.w, height: r.h }));
          watch?.setZones(zones);
          const c = ctx;
          if (c && c.env.server === 'xwayland') {
            const xid = c.identity().xid;
            if (!xid) {
              c.log.debug('kwin: zones before the overlay identity: ignored');
              return null;
            }
            if (!shape && !shapeWarned) {
              shape = shapeFactory({ log: c.log });
              if (!shape) {
                shapeWarned = true;
                c.log.warn('kwin: the exact input shape cannot be had here; zones are ignored');
              }
            }
            shape?.set(xid, zones, payload.dpr);
          }
          return null;
        }
        case 'overlay.want': {
          want = { .../** @type {DipRect} */ (payload.rect) };
          // already there: confirm at once, the script will not send a new picture for it
          if (lastActual && sameRect(lastActual, want)) ctx?.emit('overlay.actual', { rect: { ...lastActual } });
          return null;
        }
        case 'observe.workArea': {
          const c = ctx;
          if (!c || !watch) return null;
          const displays = c.displays();
          const id = /** @type {number} */ (payload.displayId);
          const display = displays.find((d) => d.id === id);
          if (!display) return null; // a display we cannot name: the client's own work area
          const report = await watch.workArea();
          if (!report) return null;
          const space = { native: c.env.server !== 'xwayland', xwaylandScale };
          const at = { x: display.bounds.x + display.bounds.w / 2, y: display.bounds.y + display.bounds.h / 2 };
          for (const { output, area } of report) {
            // the output holding the display's centre: the same reading the frames convert by
            if (area && contains(logicalToDip(output, displays, space), at)) return logicalToDip(area, displays, space);
          }
          return null; // this KWin did not say: Electron's own work area
        }
        case 'hotkey.set':
          return null; // the script's ShortcutHandler owns Ctrl+Alt+C; the wish is the shell's
        case 'os.windows': {
          if (!ctx?.services) throw unsupported(cmd);
          return ctx.services.apps.list({ windows: () => watch?.windows() || [] });
        }
        case 'control.closeApps': {
          if (!ctx?.services) throw unsupported(cmd);
          let running = false;
          const names = /** @type {string[]} */ (payload.names || []);
          for (const name of names) {
            const r = await ctx.services.apps.close(name, {
              force: Boolean(payload.force),
              windows: () => watch?.windows() || [],
              closeApps: (/** @type {number[]} */ pids) => watch?.closeApps(pids),
            });
            running = running || Boolean(r.running);
          }
          return { running };
        }
          default:
          throw unsupported(cmd);
      }
    },
  };
}

module.exports = { createKwinBackend, describeKwin };