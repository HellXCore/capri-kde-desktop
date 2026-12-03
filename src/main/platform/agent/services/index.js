'use strict';

// The OS services the agent answers with: media, the installed apps and launching one, the file
// index, a picture of the screen, a terminal window. The window-bound ones (the open-app list and
// closing) live on the backend that has the window source; the games and devices lookups are handed
// to the backend that reports them. Everything here takes its world in arguments.

const os = require('node:os');
const fs = require('node:fs');
const { createDesktopEntries } = require('./desktop-entries');
const { createGames } = require('./games');
const { createDevices } = require('./devices');
const { createApps } = require('./apps');
const { createFiles } = require('./files');
const { createScreenshot } = require('./screenshot');
const { createScreensaver } = require('./screensaver');
const { createTerminal } = require('./terminal');
const media = require('./media');

/** @param {string} what */
const unsupported = (what) => Object.assign(new Error(`${what} is not available here`), { code: 'unsupported' });

/**
 * @param {{
 *   exec: import('../../../core/ports').Exec,
 *   connectBus: () => Promise<any>, // the bus client is opaque at this seam; each service names its slice
 *   clock: import('../../../core/ports').Clock,
 *   log: import('../../../core/ports').Logger,
 *   env?: Record<string, string | undefined>, home?: string, tmpdir?: string,
 *   start?: (cmd: string, args: string[]) => Promise<void>,
 *   which?: (cmd: string) => string | null,
 *   fs?: typeof fs,
 * }} o
 * @returns {{ entries: any, games: any, apps: any,
 *   devices: (onChange: () => void) => { start(): void, stop(): void, poll(): void, snapshot(): any },
 *   screensaver: (onLock: (locked: boolean) => void) => { stop: () => Promise<void> },
 *   command: (cmd: string, payload?: Record<string, any>, opts?: { methods?: Array<'spectacle' | 'portal' | 'capturer'> }) => Promise<unknown> }}
 */
function createServices({
  exec, connectBus, clock, log, env = process.env, home = os.homedir(), tmpdir = os.tmpdir(), start, which, fs: f = fs,
}) {
  const entries = createDesktopEntries({ env, home, fs: f, now: () => clock.now() });
  const games = createGames({ fs: f, env, home });
  const apps = createApps({
    entries,
    wait: (ms) => new Promise((r) => clock.setTimeout(r, ms)),
  });
  const files = createFiles({ fs: f, exec, home, env });
  const screenshot = createScreenshot({ exec, connect: connectBus, clock, tmpdir });
  const terminal = createTerminal({ ...(which ? { which } : {}), ...(start ? { start } : {}) });
  const devices = (/** @type {() => void} */ onChange) => createDevices({ onChange, clock });
  // The lock watch: the agent's own (any desktop with a session bus), not a backend's.
  const screensaver = (/** @type {(locked: boolean) => void} */ onLock) => createScreensaver({ connect: connectBus, clock, log, onLock });

  return {
    entries, games, apps, devices, screensaver,
    async command(cmd, payload = {}, opts = {}) {
      switch (cmd) {
        case 'os.media':
          return media.media(payload.action, { connect: connectBus, exec });
        case 'os.launchables':
          // a game's own entry first: it wins over a desktop shortcut to the same game
          return [
            ...games.launchables(),
            ...entries.list().map((/** @type {{ id: string, name: string, generic: string }} */ e) => ({ id: e.id, name: e.name, generic: e.generic, kind: 'app' })),
          ];
        case 'os.launch':
          await entries.launch(payload.id);
          return null;
        case 'os.search':
          return files.search(String(payload.query), /** @type {string[]} */ (payload.exts));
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