'use strict';

// The kwin backend's coordinate boundary (R5). KWin speaks its own global logical pixels:
// on native Wayland those are Electron's DIPs; through XWayland they are the X screen's
// pixels when the system scales legacy clients ('system'), or need the output's scale
// applied when the clients scale themselves ('client'). Everything above the backend
// speaks global DIPs: the snapshot conversion is core/geometry's pxToDip, per window by
// the display holding its centre — the same arithmetic the legacy adapter used.

const { pxToDip } = require('../../../../core/geometry');

/** @typedef {import('../../../../core/ports').DisplayInfo} DisplayInfo */
/** @typedef {import('../../../../core/ports').DipRect} DipRect */
/** @typedef {import('./payload').KwinSnapshot} KwinSnapshot */
/** @typedef {{ x: number, y: number, w: number, h: number }} Rect */
/** @typedef {{ x: number, y: number, w: number, h: number, s: number }} Output */

/**
 * KWin's logical pixels -> the X screen's pixels, for the XWayland strategy. 'system':
 * KWin scales legacy X clients, its logical pixels already are the X screen's pixels.
 * 'client': each rectangle is multiplied by the scale of the output holding its centre.
 * @param {Rect} rect
 * @param {Output[]|null|undefined} outputs
 * @param {'system'|'client'} xwaylandScale
 * @returns {Rect}
 */
function toXPixels(rect, outputs, xwaylandScale) {
  if (xwaylandScale !== 'client') return rect;
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const out = (Array.isArray(outputs) ? outputs : []).find((o) => cx >= o.x && cx < o.x + o.w && cy >= o.y && cy < o.y + o.h);
  const s = (out && out.s) || 1;
  return { x: Math.round(rect.x * s), y: Math.round(rect.y * s), w: Math.round(rect.w * s), h: Math.round(rect.h * s) };
}

/**
 * A snapshot in the watcher's pixels -> global DIPs. No displays (native Wayland): the
 * numbers pass through untouched — KWin's logical pixels are DIPs there.
 * @param {KwinSnapshot} snap
 * @param {DisplayInfo[]} displays
 * @returns {KwinSnapshot}
 */
function snapshotToDip(snap, displays) {
  if (!displays || !displays.length) return snap;
  return { ...snap, wins: (snap.wins || []).map((w) => ({ ...w, ...pxToDip(w, displays) })) };
}

/**
 * One rectangle of the script's own (KWin's logical pixels) -> global DIPs. Natively those pixels
 * are DIPs already; through XWayland they are the X screen's pixels when the system scales legacy
 * clients ('system'), and DIPs again when the clients scale themselves ('client'). The same
 * reading the snapshot conversion and the overlay's place go by, so a work area and the windows
 * it is measured against never disagree.
 * @param {Rect} rect
 * @param {DisplayInfo[]} displays
 * @param {{ native: boolean, xwaylandScale: 'system'|'client' }} space
 * @returns {DipRect}
 */
function logicalToDip(rect, displays, { native, xwaylandScale }) {
  if (native || xwaylandScale === 'client') return { ...rect };
  return pxToDip(rect, displays);
}

module.exports = { toXPixels, snapshotToDip, logicalToDip };