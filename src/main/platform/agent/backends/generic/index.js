'use strict';

// Tier 2 as data: what this desktop cannot do is simply absent from the report, and the report is
// the same on every desktop that lands here. There is no watcher to start and no bus to hold. The
// // overlay is seen, not clicked (passthrough), XWayland included: this backend sets no input
// shape, so promising one would leave a window that takes every click.

/** @typedef {import('../../../../core/env').EnvFacts} EnvFacts */
/** @typedef {import('../../../../core/ports').Capabilities} Capabilities */
/** @typedef {import('../index').Backend} Backend */
/** @typedef {import('../index').BackendContext} BackendContext */

/** What each server can capture on its own, in order. @type {Record<EnvFacts['server'], Capabilities['screenshot']>} */
const SCREENSHOT = { wayland: ['portal'], xwayland: ['capturer'], x11: ['capturer'], none: [] };

/** @param {EnvFacts} env @returns {Capabilities} */
function describeGeneric(env) {
  return {
    tier: 2,
    backend: 'generic',
    windows: false,
    pointer: false,
    apps: { list: false, close: false },
    hotkey: false,
    screenshot: [...SCREENSHOT[env.server]],
    overlay: { place: 'client', stacking: 'client', focus: 'client', input: 'passthrough' },
  };
}

/** @param {string} what */
const unsupported = (what) => Object.assign(new Error(`${what} is not available here (Tier 2)`), { code: 'unsupported' });

/** @returns {Backend} */
function createGenericBackend() {
  /** @type {EnvFacts|null} */
  let env = null;
  return {
    id: 'generic',
    // before start there are no facts yet: the display-less row, the most honest nothing
    describe: () => describeGeneric(env || { server: 'none', desktop: 'other', plasma: null, ozone: null, kwinUnits: 'system' }),
    /** @param {BackendContext} ctx */
    async start(ctx) { env = ctx.env; },
    async stop() { env = null; },
    async command(cmd) {
      switch (cmd) {
        // the host says these whatever the capabilities; here they are the client's own business
        case 'overlay.focus':
        case 'overlay.stack':
        case 'overlay.zones':
          return null;
        // no answer is an answer: the caller falls back to Electron's own work area
        case 'observe.workArea':
          return null;
        default:
          throw unsupported(cmd);
      }
    },
  };
}

module.exports = { describeGeneric, createGenericBackend };