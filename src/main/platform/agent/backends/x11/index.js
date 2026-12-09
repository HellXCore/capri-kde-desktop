'use strict';

// The x11 backend: EWMH window tracking for a real X11 session, as a Backend the agent runs.
// The watch is a component under supervise() (no give-up latch); its health is the backend's
// health, and its snapshots become typed WindowsFrames in global DIPs. The overlay's input
// shape is set here by the XID the host names; placement, stacking and focus are the client's
// (Electron's) business on X11, so those commands are no-ops. OS services arrive with S4-T6.

const { supervise } = require('../../../../core/supervisor');
const { createX11Watch } = require('./watch');
const { snapshotToDip } = require('./geometry');
const { createShape } = require('./shape');

/** @typedef {import('../../../../core/ports').Capabilities} Capabilities */
/** @typedef {import('../index').Backend} Backend */
/** @typedef {import('../index').BackendContext} BackendContext */
/** @typedef {import('./ewmh').Snapshot} Snapshot */

/** @returns {Capabilities} */
function describeX11() {
  return {
    tier: 1,
    backend: 'x11',
    windows: true,
    pointer: false,
    apps: { list: false, close: false },
    hotkey: false, // the host's Electron globalShortcut owns it on X11, not the agent
    screenshot: ['capturer'],
    overlay: { place: 'client', stacking: 'client', focus: 'client', input: 'xshape' },
  };
}

/** @param {string} what */
const unsupported = (what) => Object.assign(new Error(`${what} is not available on the x11 backend yet`), { code: 'unsupported' });

/**
 * @param {{ preferTools?: boolean, nativeFactory?: (o: { log: any }) => any|null,
 *           shapeFactory?: (o: { log: any }) => any|null }} [options]
 * @returns {Backend}
 */
function createX11Backend({ preferTools = false, nativeFactory, shapeFactory = createShape } = {}) {
  /** @type {BackendContext|null} */ let ctx = null;
  /** @type {ReturnType<typeof supervise>|null} */ let sup = null;
  /** @type {any|null} */ let shape = null;
  let shapeWarned = false;
  let rev = 0;

  /** @param {Snapshot} snap */
  const emitFrame = (snap) => {
    if (!ctx) return;
    const dip = snapshotToDip(snap, ctx.displays());
    ctx.emit('frame', {
      rev: ++rev,
      fg: dip.fg || 0,
      dock: Boolean(dip.taskbar),
      front: { ai: Array.isArray(dip.ai) ? dip.ai : [], game: dip.game ?? null },
      wins: (dip.wins || []).map((w) => ({ id: w.id, rect: { x: w.x, y: w.y, w: w.w, h: w.h }, max: Boolean(w.max) })),
      self: null,
    });
  };

  return {
    id: 'x11',
    // without a shape the window would take every click: say passthrough instead
    describe: () => {
      const caps = describeX11();
      if (shapeWarned) caps.overlay.input = 'passthrough';
      return caps;
    },
    /** @param {BackendContext} c */
    async start(c) {
      ctx = c;
      shape = shapeFactory({ log: c.log });
      shapeWarned = !shape;
      if (!shape) c.log.warn('x11: the exact input shape cannot be had here; the overlay lets clicks through');
      const watch = createX11Watch({
        exec: c.exec,
        clock: c.clock,
        log: c.log,
        self: () => ({ id: c.identity().xid }),
        onSnapshot: emitFrame,
        onFailed: (err) => sup?.failed(err),
        preferTools,
        ...(nativeFactory ? { nativeFactory } : {}),
      });
      sup = supervise({ name: 'x11 session', start: watch.start, stop: watch.stop, clock: c.clock, log: c.log });
      sup.on((state, why) => {
        if (!ctx) return;
        if (state === 'ready') ctx.emit('health', { state: 'ready' });
        else if (state === 'degraded') ctx.emit('health', { state: 'degraded', reason: (why || 'the x11 watch is down').slice(0, 300) });
      });
      // Until the watch is up the backend offers no tracking, as the legacy adapter did before
      // its first snapshot; the host's availability gates on this health.
      c.emit('health', { state: 'degraded', reason: 'the x11 watch is starting' });
      sup.start();
    },
    async stop() {
      await sup?.stop();
      sup = null;
      shape?.close();
      shape = null;
      ctx = null;
    },
    async command(cmd, payload) {
      switch (cmd) {
        case 'overlay.zones': {
          const c = ctx;
          const xid = c?.identity().xid;
          if (!c || !xid) {
            c?.log.debug('x11: zones before the overlay identity: ignored');
            return null;
          }
          if (!shape && !shapeWarned) {
            shape = shapeFactory({ log: c.log });
            if (!shape) {
              shapeWarned = true;
              c.log.warn('x11: the exact input shape cannot be had here; zones are ignored');
            }
          }
          // The wire's Rect {x,y,w,h} -> the shape service's {x,y,width,height}, as the kwin backend does.
          const rects = /** @type {Array<{ x: number, y: number, w: number, h: number }>} */ (payload.rects) || [];
          shape?.set(xid, rects.map((r) => ({ x: r.x, y: r.y, width: r.w, height: r.h })), payload.dpr);
          return null;
        }
        // the client's own business on X11: accepted, nothing for the agent to do
        case 'overlay.focus':
        case 'overlay.stack':
          return null;
        case 'observe.workArea':
          return null; // Electron's own work area is right on X11
        default:
          throw unsupported(cmd);
      }
    },
  };
}

module.exports = { createX11Backend, describeX11 };