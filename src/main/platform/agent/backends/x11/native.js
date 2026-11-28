'use strict';

// Native X11 reads for the agent's x11 backend: one persistent libX11 connection per
// instance (koffi lives only in the agent, R3). Returns the same shapes ewmh.js parses
// the tools' text into, so buildSnapshot() and everything after it are untouched.
//
// The bindings are a memoized, immutable function table (the koffi error-trap callback is
// registered once, so reconnects do not leak it); the display connection is per-instance
// state, opened in createNativeX11 and closed with it. A failed X connection is a typed
// failure the watch reports; the supervisor reconnects.
//
// Protocol errors (a window gone between the list and the read: BadWindow) are trapped
// between begin()/end(), the way GDK's error traps do.

/** @typedef {import('./ewmh').WinInfo} WinInfo */
/** @typedef {import('./ewmh').Extents} Extents */
/** @typedef {import('./ewmh').PxRect} PxRect */
/** @typedef {import('./ewmh').RootInfo} RootInfo */

/** @type {any} */
let bindings; // undefined: not tried; false: unavailable; object: the function table

function loadX11() {
  if (bindings !== undefined) return bindings;
  bindings = false;
  if (process.platform !== 'linux') return bindings;
  try {
    const koffi = require('koffi');
    const lib = koffi.load('libX11.so.6');

    const XOpenDisplay = lib.func('void *XOpenDisplay(const char *name)');
    const XCloseDisplay = lib.func('int XCloseDisplay(void *display)');
    const XDefaultRootWindow = lib.func('unsigned long XDefaultRootWindow(void *display)');
    const XInternAtom = lib.func('unsigned long XInternAtom(void *display, const char *name, int onlyIfExists)');
    const XGetWindowProperty = lib.func(
      'int XGetWindowProperty(void *display, unsigned long w, unsigned long property, long offset, long length, '
      + 'int delete, unsigned long reqType, Out unsigned long *actualType, Out int *actualFormat, '
      + 'Out unsigned long *nItems, Out unsigned long *bytesAfter, Out void **data)',
    );
    const XGetGeometry = lib.func(
      'int XGetGeometry(void *display, unsigned long drawable, Out unsigned long *root, Out int *x, Out int *y, '
      + 'Out unsigned int *w, Out unsigned int *h, Out unsigned int *border, Out unsigned int *depth)',
    );
    const XTranslateCoordinates = lib.func(
      'int XTranslateCoordinates(void *display, unsigned long src, unsigned long dst, int srcX, int srcY, '
      + 'Out int *dstX, Out int *dstY, Out unsigned long *child)',
    );
    const XFree = lib.func('int XFree(void *data)');
    const XSync = lib.func('int XSync(void *display, int discard)');
    const XSetErrorHandler = lib.func('void *XSetErrorHandler(void *handler)');

    const proto = koffi.proto('int CapriXErrorHandler(void *display, void *event)');
    const trap = koffi.register(() => 0, koffi.pointer(proto));

    bindings = {
      koffi, XOpenDisplay, XCloseDisplay, XDefaultRootWindow, XInternAtom, XGetWindowProperty,
      XGetGeometry, XTranslateCoordinates, XFree, XSync, XSetErrorHandler, trap,
    };
  } catch {
    // intentional: koffi/libX11 not available here; the watch falls back to the tools
    bindings = false;
  }
  return bindings;
}

const TYPES = ['DESKTOP', 'DOCK', 'TOOLBAR', 'MENU', 'UTILITY', 'SPLASH', 'DIALOG', 'DROPDOWN_MENU',
  'POPUP_MENU', 'TOOLTIP', 'NOTIFICATION', 'COMBO', 'DND', 'NORMAL'];
const STATES = ['MODAL', 'STICKY', 'MAXIMIZED_VERT', 'MAXIMIZED_HORZ', 'SHADED', 'SKIP_TASKBAR',
  'SKIP_PAGER', 'HIDDEN', 'FULLSCREEN', 'ABOVE', 'BELOW', 'DEMANDS_ATTENTION', 'FOCUSED'];
const ROOT_PROPS = ['_NET_ACTIVE_WINDOW', '_NET_CLIENT_LIST_STACKING', '_NET_CURRENT_DESKTOP'];
const WINDOW_PROPS = ['_NET_WM_WINDOW_TYPE', '_NET_WM_STATE', '_NET_WM_DESKTOP',
  '_NET_FRAME_EXTENTS', '_GTK_FRAME_EXTENTS', '_NET_WM_PID'];

/**
 * The first value of a property as a finite number, or null. Not set, empty, or not a number
 * all read the same way here as they did through the tools' text: nothing is known about it.
 * @param {number[]|null|undefined} values
 * @returns {number|null}
 */
const firstNumber = (values) => {
  const n = values && values.length ? values[0] : null;
  return n !== null && Number.isFinite(n) ? n : null;
};

/**
 * @param {{ log?: { warn(msg: string): void }, load?: () => any }} [o]
 * @returns {any|null} null when libX11 or the display cannot be had (the caller keeps the tools)
 */
function createNativeX11({ log = console, load = loadX11 } = {}) {
  const x = load();
  if (!x) return null;
  const display = x.XOpenDisplay(null);
  if (!display) {
    log.warn('x11 native: XOpenDisplay failed (no DISPLAY?)');
    return null;
  }
  const rootWindow = x.XDefaultRootWindow(display);
  const atom = (/** @type {string} */ name) => x.XInternAtom(display, name, 0);
  const rootAtoms = Object.fromEntries(ROOT_PROPS.map((n) => [n, atom(n)]));
  const winAtoms = WINDOW_PROPS.map((n) => atom(n));
  const typeNames = new Map(TYPES.map((n) => [atom(`_NET_WM_WINDOW_TYPE_${n}`), n]));
  const stateNames = new Map(STATES.map((n) => [atom(`_NET_WM_STATE_${n}`), n]));

  /**
   * @param {number} w
   * @param {number} a
   * @returns {number[]|null}
   */
  const numbers = (w, a) => {
    const type = [0]; const format = [0]; const n = [0]; const after = [0]; const data = [null];
    const rc = x.XGetWindowProperty(display, w, a, 0, 4096, 0, 0, type, format, n, after, data);
    if (rc !== 0 || !data[0]) return null;
    /** @type {number[]|null} */
    let out = null;
    if (format[0] === 32 && n[0] > 0) out = x.koffi.decode(data[0], 'unsigned long', n[0]);
    x.XFree(data[0]);
    return out;
  };

  const g = { root: [0], x: [0], y: [0], w: [0], h: [0], border: [0], depth: [0], dx: [0], dy: [0], child: [0] };
  const geometry = (/** @type {number} */ id) => x.XGetGeometry(display, id, g.root, g.x, g.y, g.w, g.h, g.border, g.depth);

  let trapping = false;
  /** @type {any} */
  let previous = null;
  let closed = false;

  return {
    begin() {
      if (closed || trapping) return;
      previous = x.XSetErrorHandler(x.trap);
      x.XSync(display, 0);
      trapping = true;
    },
    end() {
      if (!trapping) return;
      x.XSync(display, 0);
      x.XSetErrorHandler(previous);
      previous = null;
      trapping = false;
    },
    /** @returns {RootInfo|null} */
    root() {
      if (closed) return null;
      const list = numbers(rootWindow, rootAtoms._NET_CLIENT_LIST_STACKING);
      if (!list) return null;
      const active = firstNumber(numbers(rootWindow, rootAtoms._NET_ACTIVE_WINDOW));
      const desktop = firstNumber(numbers(rootWindow, rootAtoms._NET_CURRENT_DESKTOP));
      return {
        active: active !== null && active > 0 ? active : null,
        stacking: list.filter((id) => id > 0).reverse(),
        desktop,
      };
    },
    /**
     * @param {number[]} ids
     * @returns {Map<number, PxRect>}
     */
    rects(ids) {
      /** @type {Map<number, PxRect>} */
      const out = new Map();
      if (closed) return out;
      for (const id of ids) {
        if (!id || out.has(id)) continue;
        if (!geometry(id)) continue;
        if (!x.XTranslateCoordinates(display, id, rootWindow, 0, 0, g.dx, g.dy, g.child)) continue;
        out.set(id, { x: g.dx[0], y: g.dy[0], w: g.w[0], h: g.h[0] });
      }
      return out;
    },
    /**
     * @param {number} id
     * @returns {WinInfo|null}
     */
    window(id) {
      if (closed || !geometry(id)) return null;
      const [types, state, desktop, frame, csd, pid] = winAtoms.map((a) => numbers(id, a));
      const names = (/** @type {number[]|null} */ list, /** @type {Map<any, string>} */ map) =>
        /** @type {string[]} */ ((list || []).map((a) => map.get(a)).filter(Boolean));
      const extents = (/** @type {number[]|null} */ v) => (v && v.length >= 4 ? { left: v[0], right: v[1], top: v[2], bottom: v[3] } : null);
      return {
        types: names(types, typeNames),
        state: names(state, stateNames),
        desktop: firstNumber(desktop),
        frame: extents(frame),
        csd: extents(csd),
        pid: firstNumber(pid),
      };
    },
    close() {
      if (closed) return;
      this.end();
      closed = true;
      x.XCloseDisplay(display);
    },
  };
}

module.exports = { createNativeX11, loadX11 };