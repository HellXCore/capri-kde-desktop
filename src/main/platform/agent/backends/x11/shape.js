'use strict';

// The overlay's exact input shape on X11/XWayland, agent side (XShape ShapeInput), by the
// XID the host names in overlay.identity. Only the input shape is set, so the window is drawn
// in full and only the given rectangles take the pointer. The agent does not know the window's
// pixel size, so rects are not clipped to it — the X server clips the shape to the window.
// An empty set is an empty region (click-through).
//
// The bindings are a memoized function table; the display connection is per-instance, closed
// with the backend. Without koffi/libXext this returns null and the backend ignores zones.

const SHAPE_INPUT = 2;
const SHAPE_SET = 0;
const UNSORTED = 0;

/** @typedef {{ x: number, y: number, width: number, height: number }} ZoneRect */

/** @type {any} */
let bindings;

function loadShape() {
  if (bindings !== undefined) return bindings;
  bindings = false;
  if (process.platform !== 'linux') return bindings;
  try {
    const koffi = require('koffi');
    const x11 = koffi.load('libX11.so.6');
    const xext = koffi.load('libXext.so.6');
    koffi.struct('XRectangle', { x: 'int16', y: 'int16', width: 'uint16', height: 'uint16' });
    bindings = {
      XOpenDisplay: x11.func('void *XOpenDisplay(const char *name)'),
      XCloseDisplay: x11.func('int XCloseDisplay(void *display)'),
      XFlush: x11.func('int XFlush(void *display)'),
      XShapeQueryExtension: xext.func('int XShapeQueryExtension(void *display, _Out_ int *eventBase, _Out_ int *errorBase)'),
      XShapeCombineRectangles: xext.func(
        'void XShapeCombineRectangles(void *display, unsigned long window, int kind, int xOff, int yOff, '
        + 'const XRectangle *rects, int count, int op, int ordering)',
      ),
    };
  } catch {
    // intentional: koffi/libXext not available; zones are ignored
    bindings = false;
  }
  return bindings;
}

/**
 * CSS px -> window pixels (floor/ceil so a zone's edges are covered), empties dropped.
 * @param {ZoneRect[]} rects
 * @param {number} dpr
 * @returns {ZoneRect[]}
 */
function toDevice(rects, dpr) {
  /** @type {ZoneRect[]} */
  const out = [];
  for (const r of rects || []) {
    const x0 = Math.max(0, Math.floor(r.x * dpr));
    const y0 = Math.max(0, Math.floor(r.y * dpr));
    const x1 = Math.ceil((r.x + r.width) * dpr);
    const y1 = Math.ceil((r.y + r.height) * dpr);
    if (x1 > x0 && y1 > y0) out.push({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
  }
  return out;
}

/**
 * @param {{ log?: { warn(msg: string): void }, load?: () => any }} [o]
 * @returns {{ set(xid: number, rects: ZoneRect[], dpr?: number): void, close(): void }|null}
 */
function createShape({ log = console, load = loadShape } = {}) {
  const x = load();
  if (!x) return null;
  const display = x.XOpenDisplay(null);
  if (!display) {
    log.warn('x11 shape: XOpenDisplay failed (no DISPLAY?)');
    return null;
  }
  if (!x.XShapeQueryExtension(display, [0], [0])) {
    log.warn('x11 shape: no SHAPE extension');
    x.XCloseDisplay(display);
    return null;
  }
  let appliedKey = '';
  let closed = false;
  return {
    set(xid, rects, dpr = 1) {
      if (closed || !xid) return;
      const rs = toDevice(Array.isArray(rects) ? rects : [], Number(dpr) || 1);
      const key = `${xid}|${JSON.stringify(rs)}`;
      if (key === appliedKey) return;
      appliedKey = key;
      x.XShapeCombineRectangles(display, xid, SHAPE_INPUT, 0, 0, rs.length ? rs : null, rs.length, SHAPE_SET, UNSORTED);
      x.XFlush(display);
    },
    close() {
      if (closed) return;
      closed = true;
      x.XCloseDisplay(display);
    },
  };
}

module.exports = { createShape, toDevice, loadShape };