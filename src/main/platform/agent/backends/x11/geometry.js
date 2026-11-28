'use strict';

// The X11 backend's coordinate boundary (R5): a watcher's snapshot is in X-screen pixels;
// everything above the backend speaks global DIPs. The conversion is core/geometry's pxToDip,
// applied per window by the display holding its centre — the same arithmetic the legacy
// adapter used, so frames are identical. No displays known: the numbers pass through.

const { pxToDip } = require('../../../../core/geometry');

/** @typedef {import('../../../../core/ports').DisplayInfo} DisplayInfo */
/** @typedef {import('./ewmh').Snapshot} Snapshot */

/**
 * A snapshot in X pixels -> the same snapshot with every window rect in global DIPs.
 * Everything else in it (fg, taskbar, ai, game, usb, plug) rides along untouched.
 * @param {Snapshot} snap
 * @param {DisplayInfo[]} displays
 * @returns {Snapshot}
 */
function snapshotToDip(snap, displays) {
  if (!displays || !displays.length) return snap;
  return { ...snap, wins: (snap.wins || []).map((w) => ({ ...w, ...pxToDip(w, displays) })) };
}

module.exports = { snapshotToDip };