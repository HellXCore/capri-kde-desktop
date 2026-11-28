'use strict';

// The OS services the agent answers with: media, the installed apps and launching one, the file
// index, a picture of the screen, a terminal window. The window-bound ones (the open-app list and
// closing) live on the backend that has the window source; the games and devices lookups are handed
// to the backend that reports them. Everything here takes its world in arguments.

const os = require('node:os');
const { createDesktopEntries } = require('./desktop-entries');
const { createGames } = require('./games');
const { createDevices } = require('./devices');
const { createApps } = require('./apps');
const { createScreenshot } = require('./screenshot');
const { createTerminal } = require('./terminal');
const media = require('./media');
const baloo = require('./baloo');

/** @param {string} what */
const unsupported = (what) => Object.assign(new Error(`${what} is not available here`), { code: 'unsupported' });
/** @param {unknown} query */
const words = (query) => String(query || '').toLowerCase().split(/[^\p{L}\p{N}.]+/u).filter((w) => w.length >= 2).slice(0, 5);

/**
 * @param {{
 *   exec: import('../../../core/ports').Exec,
 *   connectBus: () => Promise<any>, // the bus client is opaque at this seam; each service names its slice
 *   clock: import('../../../core/ports').Clock,
 *   log: import('../../../core/ports').Logger,
 *   env?: Record<string, string | undefined>, home?: string, tmpdir?: string,
 *   start?: (cmd: string, args: string[]) => Promise<void>,
 *   which?: (cmd: string) => string | null,
 * }} o
 * @returns {{ entries: any, games: any, apps: any,
 *   devices: (onChange: () => void) => { start(): void, stop(): void, poll(): void, snapshot(): any },
 *   command: (cmd: string, payload?: Record<string, any>, opts?: { methods?: Array<'spectacle' | 'portal' | 'capturer'> }) => Promise<unknown> }}
 */
function createServices({
  exec, connectBus, clock, log, env = process.env, home = os.homedir(), tmpdir = os.tmpdir(), start, which,
}) {
  const entries = createDesktopEntries({ env, home, now: () => clock.now() });
  const games = createGames({ env, home });
  const apps = createApps({
    entries,
    wait: (ms) => new Promise((r) => clock.setTimeout(r, ms)),
  });
  const screenshot = createScreenshot({ exec, connect: connectBus, clock, tmpdir });
  const terminal = createTerminal({ ...(which ? { which } : {}), ...(start ? { start } : {}) });
  const devices = (/** @type {() => void} */ onChange) => createDevices({ onChange, clock });

  return {
    entries, games, apps, devices,
    async command(cmd, payload = {}, opts = {}) {
      switch (cmd) {
        case 'os.media':
          return media.media(payload.action, { connect: connectBus, exec });
        case 'os.launchables':
          return entries.list().map((/** @type {{ id: string, name: string, generic: string }} */ e) => ({ id: e.id, name: e.name, generic: e.generic, kind: 'app' }));
        case 'os.launch':
          await entries.launch(payload.id);
          return null;
        case 'os.search':
          return (await baloo.search(words(payload.query), [], { home, exec })) || [];
        case 'os.screenshot':
          return screenshot.grab({ methods: opts.methods || [], multi: Boolean(payload.multi) });
        case 'os.terminal':
          return terminal.open(payload.command);
        default:
          throw unsupported(cmd);
      }
    },
  };
}

module.exports = { createServices };