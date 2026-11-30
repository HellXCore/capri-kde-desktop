'use strict';

// The shapes the feature factories share. The store and the config repository are the core's own;
// the host callbacks are what the composition root provides for everything that touches a window
// or the system, so the features themselves stay free of Electron and testable on fakes.

/** @typedef {import('../core/ports').Clock} Clock */
/** @typedef {import('../core/ports').Logger} Logger */
/** @typedef {import('../core/ports').DesktopShell} DesktopShell */
/** @typedef {ReturnType<typeof import('../core/config').createConfigRepo>} ConfigRepo */

/**
 * The store as the features read it: whole slices, shallow-merged updates.
 * @typedef {{
 *   get(): { config: Record<string, any>, session: Record<string, any>, ui: Record<string, any> },
 *   update(slice: string, patch: Record<string, unknown>): void,
 * }} Store
 */

/**
 * A config patch saved the way her menu and windows save it: persisted, then broadcast.
 * @typedef {(patch: Record<string, unknown>, opts?: { strict?: boolean }) => unknown} UpdateConfig
 */

/**
 * A command to the overlay (capri:command).
 * @typedef {(name: string, payload?: Record<string, unknown>) => void} SendCommand
 */

module.exports = {};