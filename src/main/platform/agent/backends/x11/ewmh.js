'use strict';

// The pure half of X11 window tracking, agent side: what `xprop` and `xwininfo` print.
// No X connection here, so it is tested on recorded output; watch.js runs the tools or
// the native reads. Ported from linux/x11.js unchanged in behaviour; the px->DIP conversion
// lives in geometry.js (R5), and the overlay's XID comes from the host (overlay.identity),
// so selfXid is not needed here.

/** @typedef {{ x: number, y: number, w: number, h: number }} PxRect */
/** @typedef {{ left: number, right: number, top: number, bottom: number }} Extents */
/** @typedef {{ types: string[], state: string[], desktop: number|null, frame: Extents|null, csd: Extents|null, pid: number|null }} WinInfo */
/** @typedef {{ active: number|null, stacking: number[], desktop: number|null }} RootInfo */
/** @typedef {{ id: number, x: number, y: number, w: number, h: number, max: boolean }} SeatWin */
/** @typedef {{ fg: number, taskbar: boolean, ai: string[], game: null, usb: string[], plug: null, wins: SeatWin[] }} Snapshot */

const ROOT_PROPS = ['_NET_ACTIVE_WINDOW', '_NET_CLIENT_LIST_STACKING', '_NET_CURRENT_DESKTOP'];
const WINDOW_PROPS = ['_NET_WM_WINDOW_TYPE', '_NET_WM_STATE', '_NET_WM_DESKTOP', '_NET_FRAME_EXTENTS', '_GTK_FRAME_EXTENTS', '_NET_WM_PID'];

const ALL_DESKTOPS = 0xFFFFFFFF;
const MAX_WINDOWS = 40;
const MIN_W = 200;
const MIN_H = 120;

const SEATS = new Set(['NORMAL', 'DIALOG']);

/**
 * "0x3a00007" -> 60817415; anything else -> null.
 * @param {unknown} text
 * @returns {number|null}
 */
function xid(text) {
  const m = /^0x([0-9a-f]+)$/i.exec(String(text).trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return n > 0 ? n : null;
}

/**
 * xprop's output as { NAME: string[] | null } (null: not set).
 * @param {string} text
 * @returns {Record<string, string[]|null>}
 */
function parseXprop(text) {
  /** @type {Record<string, string[]|null>} */
  const props = {};
  for (const raw of String(text).split('\n')) {
    const line = raw.trim();
    const m = /^([A-Z0-9_]+)(?:\([^)]*\))?\s*(?::\s*window id #\s*|=\s*|:\s*)(.*)$/i.exec(line);
    if (!m) continue;
    const [, name, rest] = m;
    if (/^not found\.?$/i.test(rest) || /^no such atom/i.test(rest)) {
      props[name] = null;
      continue;
    }
    props[name] = rest.trim() === '' ? [] : rest.split(',').map((v) => v.trim()).filter(Boolean);
  }
  return props;
}

/**
 * @param {string[]|null|undefined} values
 * @returns {number[]}
 */
const numbers = (values) => (values || []).map((v) => Number(v)).filter((n) => Number.isFinite(n));

/**
 * @param {string} text
 * @returns {RootInfo|null}
 */
function parseRoot(text) {
  const p = parseXprop(text);
  if (!Array.isArray(p._NET_CLIENT_LIST_STACKING)) return null;
  const desktop = numbers(p._NET_CURRENT_DESKTOP)[0];
  return {
    active: p._NET_ACTIVE_WINDOW ? xid(p._NET_ACTIVE_WINDOW[0]) : null,
    stacking: /** @type {number[]} */ (p._NET_CLIENT_LIST_STACKING.map(xid).filter(Boolean)).reverse(),
    desktop: Number.isFinite(desktop) ? desktop : null,
  };
}

/**
 * @param {string} text
 * @returns {WinInfo}
 */
function parseWindow(text) {
  const p = parseXprop(text);
  const atoms = (/** @type {string} */ name, /** @type {string|RegExp} */ prefix) => (p[name] || []).map((a) => a.replace(prefix, ''));
  const types = (p._NET_WM_WINDOW_TYPE || []).filter((a) => a.startsWith('_NET_WM_WINDOW_TYPE_'));
  const extents = (/** @type {string} */ name) => {
    const [left, right, top, bottom] = numbers(p[name]);
    return [left, right, top, bottom].every(Number.isFinite) ? { left, right, top, bottom } : null;
  };
  const desktop = numbers(p._NET_WM_DESKTOP)[0];
  const pid = numbers(p._NET_WM_PID)[0];
  return {
    types: types.map((a) => a.replace(/^_NET_WM_WINDOW_TYPE_/, '')),
    state: atoms('_NET_WM_STATE', /^_NET_WM_STATE_/),
    desktop: Number.isFinite(desktop) ? desktop : null,
    frame: extents('_NET_FRAME_EXTENTS'),
    csd: extents('_GTK_FRAME_EXTENTS'),
    pid: Number.isFinite(pid) ? pid : null,
  };
}

/**
 * @param {string} text
 * @returns {Map<number, PxRect>}
 */
function parseTree(text) {
  /** @type {Map<number, PxRect>} */
  const rects = new Map();
  const re = /^\s*(0x[0-9a-f]+)\b.*?\s(\d+)x(\d+)[+-]-?\d+[+-]-?\d+\s+([+-]-?\d+)([+-]-?\d+)\s*$/i;
  const coord = (/** @type {string} */ s) => (s.startsWith('+') ? Number(s.slice(1)) : Number(s));
  for (const line of String(text).split('\n')) {
    const m = re.exec(line);
    if (!m) continue;
    const id = xid(m[1]);
    if (id) rects.set(id, { x: coord(m[4]), y: coord(m[5]), w: Number(m[2]), h: Number(m[3]) });
  }
  return rects;
}

/**
 * @param {PxRect} rect
 * @param {WinInfo} info
 * @returns {PxRect}
 */
function outerRect(rect, info) {
  let { x, y, w, h } = rect;
  const f = info.frame;
  if (f) {
    x -= f.left; y -= f.top; w += f.left + f.right; h += f.top + f.bottom;
  }
  const c = info.csd;
  if (c) {
    x += c.left; y += c.top; w -= c.left + c.right; h -= c.top + c.bottom;
  }
  return { x, y, w, h };
}

/** @param {WinInfo} info */
const typeOf = (info) => (info.types.length ? info.types[0] : 'NORMAL');

/**
 * @param {WinInfo} info
 * @param {{ desktop: number|null }} o
 */
function isSeat(info, { desktop }) {
  if (!SEATS.has(typeOf(info))) return false;
  if (info.state.includes('HIDDEN') || info.state.includes('SKIP_TASKBAR')) return false;
  const onDesktop = info.desktop == null || desktop == null || info.desktop === ALL_DESKTOPS
    || info.desktop === desktop || info.state.includes('STICKY');
  return onDesktop;
}

/**
 * @param {{ root: RootInfo, infos: Map<number, WinInfo>, rects: Map<number, PxRect>, self?: { id?: number|null } }} o
 * @returns {Snapshot}
 */
function buildSnapshot({ root, infos, rects, self = {} }) {
  /** @type {SeatWin[]} */
  const wins = [];
  for (const id of root.stacking) {
    if (wins.length >= MAX_WINDOWS) break;
    if (id === self.id) continue;
    const info = infos.get(id);
    const rect = rects.get(id);
    if (!info || !rect || !isSeat(info, { desktop: root.desktop })) continue;
    const r = outerRect(rect, info);
    if (r.w < MIN_W || r.h < MIN_H) continue;
    const max = info.state.includes('FULLSCREEN')
      || (info.state.includes('MAXIMIZED_VERT') && info.state.includes('MAXIMIZED_HORZ'));
    wins.push({ id, x: r.x, y: r.y, w: r.w, h: r.h, max });
  }
  const front = root.active ? infos.get(root.active) : null;
  return {
    fg: root.active || 0,
    taskbar: Boolean(front && typeOf(front) === 'DOCK'),
    ai: [], game: null, usb: [], plug: null,
    wins,
  };
}

module.exports = {
  ROOT_PROPS, WINDOW_PROPS, ALL_DESKTOPS,
  xid, parseXprop, parseRoot, parseWindow, parseTree, outerRect, isSeat, buildSnapshot,
};