'use strict';

// The pure half of the kwin backend: what the KWin script's JSON becomes. The payload
// arrives in the shapes the x11 watcher's tools produce (root / infos / rects), so the
// shared snapshot builder does the seat filtering exactly as it does for X11 — one
// behaviour, pinned by the parity tests against the legacy bridge. No bus, no fs here:
// everything is tested on recorded payloads.

const { buildSnapshot } = require('../x11/ewmh');
const { toXPixels } = require('./geometry');

/** @typedef {import('../x11/ewmh').Snapshot} Snapshot */
/** @typedef {import('../x11/ewmh').WinInfo} WinInfo */
/** @typedef {import('../x11/ewmh').PxRect} PxRect */
/** @typedef {import('../x11/ewmh').RootInfo} RootInfo */
/** @typedef {Snapshot & { self: PxRect|null }} KwinSnapshot */
/** @typedef {{ id: number, pid: number|null, cls: string, app: string, types: string[], state: string[] }} AppWin */
/** @typedef {{ id: number, x: number, y: number, w: number, h: number }} MoveRect */
/** @typedef {{ output: PxRect, area: PxRect|null }} OutputArea */

/** @param {unknown} n @returns {n is number} */
const isNum = (n) => typeof n === 'number' && Number.isFinite(n);
/** @param {unknown} v @returns {any[]} */
const list = (v) => (Array.isArray(v) ? v : []);
// Whole pixels within the legacy wire's six digits: one acceptance domain for both dialects.
/** @param {unknown} n @returns {n is number} */
const isCoord = (n) => typeof n === 'number' && Number.isInteger(n) && Math.abs(n) <= 999999;

/** A JSON object off the wire, or null: garbage never throws past this boundary. */
/** @param {string} text @returns {Record<string, any>|null} */
function jsonObject(text) {
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null; // intentional: not JSON — the report is dropped, never half-read
  }
}

/**
 * The script's update -> the snapshot in the watcher's pixels (KWin's logical pixels;
 * the X screen's through XWayland). `self` rides along as KWin sent it; the overlay is
 * already left out by the script, so the builder gets no self id.
 * @param {any} payload
 * @param {{ xwaylandScale?: 'system'|'client' }} [o]
 * @returns {KwinSnapshot}
 */
function fromPayload(payload, { xwaylandScale = 'system' } = {}) {
  // v1 and v2 carry the same picture; only the point/rectangle channels changed shape. Both read.
  if (!payload || typeof payload !== 'object' || (payload.v !== 1 && payload.v !== 2)) throw new Error('unknown payload');
  const r = payload.root || {};
  /** @type {RootInfo} */
  const root = {
    active: isNum(r.active) ? r.active : null,
    stacking: list(r.stacking).filter(isNum), // front first, as the x11 watcher gives it
    desktop: isNum(r.desktop) ? r.desktop : null,
  };

  /** @type {Map<number, WinInfo>} */
  const infos = new Map();
  for (const [key, v] of Object.entries(payload.infos || {})) {
    const id = Number(key);
    if (!isNum(id) || !v || typeof v !== 'object') continue;
    const w = /** @type {any} */ (v);
    infos.set(id, {
      types: list(w.types).filter((t) => typeof t === 'string'),
      state: list(w.state).filter((t) => typeof t === 'string'),
      desktop: isNum(w.desktop) ? w.desktop : null,
      frame: null, // KWin's frameGeometry already is the outer rectangle, title bar included
      csd: null,   // and without the shadow a client-side-decorated window draws around itself
      pid: isNum(w.pid) ? w.pid : null,
    });
  }

  /** @type {Map<number, PxRect>} */
  const rects = new Map();
  for (const [key, v] of Object.entries(payload.rects || {})) {
    const id = Number(key);
    if (!isNum(id) || !v || ![v.x, v.y, v.w, v.h].every(isNum)) continue;
    rects.set(id, toXPixels({ x: v.x, y: v.y, w: v.w, h: v.h }, payload.outputs, xwaylandScale));
  }

  const snap = /** @type {KwinSnapshot} */ (buildSnapshot({ root, infos, rects, self: {} }));
  // what only the KWin side knows: the AIs the window in front is (keys only, no titles)
  snap.ai = list(payload.ai).filter((k) => typeof k === 'string').slice(0, 8);
  // where KWin holds the overlay (its frame, KWin's pixels): a native Wayland client does not know
  const s = payload.self;
  snap.self = s && [s.x, s.y, s.w, s.h].every(isNum) ? { x: s.x, y: s.y, w: s.w, h: s.h } : null;
  return snap;
}

/**
 * The windows of an update, for the list of open apps. cls: the window class, app: its
 * desktop file. Never a title.
 * @param {any} payload
 * @returns {AppWin[]}
 */
function windowsOf(payload) {
  /** @type {AppWin[]} */
  const out = [];
  for (const [key, v] of Object.entries((payload && payload.infos) || {})) {
    const id = Number(key);
    if (!isNum(id) || !v || typeof v !== 'object') continue;
    const w = /** @type {any} */ (v);
    out.push({
      id,
      pid: isNum(w.pid) ? w.pid : null,
      cls: typeof w.cls === 'string' ? w.cls : '',
      app: typeof w.app === 'string' ? w.app : '',
      types: list(w.types).filter((t) => typeof t === 'string'),
      state: list(w.state).filter((t) => typeof t === 'string'),
    });
  }
  return out;
}

/**
 * The script's cursor report -> the global point (KWin's logical pixels), or null. Two dialects:
 * the JSON point { x, y, rel? } and the legacy "x,y[,rx,ry]". `rel` is the same point from the
 * overlay's top left, once the script has found it. Whole pixels only, in both.
 * @param {unknown} text
 * @returns {{ x: number, y: number, rel?: { x: number, y: number } }|null}
 */
function parseCursor(text) {
  const s = String(text);
  if (s.startsWith('{')) {
    const v = jsonObject(s);
    if (!v || !isCoord(v.x) || !isCoord(v.y)) return null;
    if (Object.keys(v).some((k) => !['x', 'y', 'rel'].includes(k))) return null;
    if (v.rel === undefined) return { x: v.x, y: v.y };
    if (!v.rel || typeof v.rel !== 'object' || Array.isArray(v.rel)
      || !isCoord(v.rel.x) || !isCoord(v.rel.y) || Object.keys(v.rel).length !== 2) return null;
    return { x: v.x, y: v.y, rel: { x: v.rel.x, y: v.rel.y } };
  }
  const m = /^(-?\d{1,6}),(-?\d{1,6})(?:,(-?\d{1,6}),(-?\d{1,6}))?$/.exec(s);
  if (!m) return null;
  const at = { x: Number(m[1]), y: Number(m[2]) };
  if (m[3] !== undefined) return { ...at, rel: { x: Number(m[3]), y: Number(m[4]) } };
  return at;
}

/**
 * The script's light channel -> the rectangle of a window being dragged or resized, or null.
 * Two dialects: the JSON { id, x, y, w, h } and the legacy "id,x,y,w,h" (KWin's logical pixels,
 * whole numbers; the id is the script's own counter, up to twelve digits as before).
 * @param {unknown} text
 * @returns {MoveRect|null}
 */
function parseMove(text) {
  const s = String(text);
  if (s.startsWith('{')) {
    const v = jsonObject(s);
    if (!v) return null;
    if (Object.keys(v).some((k) => !['id', 'x', 'y', 'w', 'h'].includes(k))) return null;
    if (!Number.isInteger(v.id) || v.id < 1 || v.id > 999999999999) return null;
    if (!isCoord(v.x) || !isCoord(v.y) || !isCoord(v.w) || !isCoord(v.h) || v.w < 1 || v.h < 1) return null;
    return { id: v.id, x: v.x, y: v.y, w: v.w, h: v.h };
  }
  const m = /^(\d{1,12}),(-?\d{1,6}),(-?\d{1,6}),(\d{1,6}),(\d{1,6})$/.exec(s);
  if (!m) return null;
  const [id, x, y, w, h] = m.slice(1).map(Number);
  return w > 0 && h > 0 ? { id, x, y, w, h } : null;
}

/**
 * The snapshot with one window's rectangle replaced; null when there is nothing to change
 * (the window is not in the last snapshot, or it did not move).
 * @param {KwinSnapshot} snap
 * @param {MoveRect} mv
 * @param {any} outputs
 * @param {'system'|'client'} xwaylandScale
 * @returns {KwinSnapshot|null}
 */
function applyMove(snap, mv, outputs, xwaylandScale) {
  const i = snap.wins.findIndex((w) => w.id === mv.id);
  if (i < 0) return null;
  const r = toXPixels({ x: mv.x, y: mv.y, w: mv.w, h: mv.h }, outputs, xwaylandScale);
  const old = snap.wins[i];
  if (old.x === r.x && old.y === r.y && old.w === r.w && old.h === r.h) return null;
  const wins = snap.wins.slice();
  wins[i] = { ...old, ...r, max: false }; // a window being dragged is not maximized
  return { ...snap, wins };
}

// One report is every output of the desktop, never an unbounded list: the same ceiling the
// protocol carries displays under.
const MAX_OUTPUTS = 16;

/** A whole-pixel rectangle off the wire, or null: garbage never becomes half a rectangle. */
/** @param {any} v @returns {PxRect|null} */
const wireRect = (v) => (v && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).length === 4 && [v.x, v.y, v.w, v.h].every(isCoord) && v.w > 0 && v.h > 0
  ? { x: v.x, y: v.y, w: v.w, h: v.h }
  : null);

/**
 * The script's answer to the workArea command -> what it knows of every output: the output's own
 * rectangle and the usable one inside it (its panels taken off), both in KWin's logical pixels.
 * `area: null` is an output this KWin would not answer for — the caller uses the client's own work
 * area for it. Anything malformed is null: a report is read whole or not at all.
 * @param {unknown} text
 * @returns {OutputArea[]|null}
 */
function parseWorkAreas(text) {
  const v = jsonObject(String(text));
  if (!v || Object.keys(v).some((k) => k !== 'areas')) return null;
  if (!Array.isArray(v.areas) || v.areas.length > MAX_OUTPUTS) return null;
  /** @type {OutputArea[]} */
  const out = [];
  for (const entry of v.areas) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
    if (Object.keys(entry).some((k) => !['output', 'area'].includes(k))) return null;
    const output = wireRect(entry.output);
    const area = entry.area === null ? null : wireRect(entry.area);
    if (!output || (entry.area !== null && !area)) return null;
    out.push({ output, area });
  }
  return out;
}

module.exports = { fromPayload, windowsOf, parseCursor, parseMove, parseWorkAreas, applyMove };