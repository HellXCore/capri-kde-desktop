'use strict';

// The open apps and closing one. One app per program, by its desktop file or window class. Closing
// asks for its windows the way the close button does (the app can still ask you to save); forcing
// ends its processes, but never a process another listed app also owns, nor one the desktop keeps.
// The window source, the entries lookup, kill/alive/wait and the own pid are handed in.

const KEEP = new Set([
  'org.kde.plasmashell', 'plasmashell', 'kwin_wayland', 'kwin_x11', 'org.kde.krunner', 'krunner',
  'org.kde.kscreenlocker_greet', 'org.kde.polkit-kde-authentication-agent-1', 'xwaylandvideobridge',
  'org.kde.kded6', 'org.kde.ksmserver', 'capri', 'electron', 'claude', 'codex', 'ollama', 'ollama app',
]);
const SEATS = new Set(['NORMAL', 'DIALOG']);

/** @typedef {{ pid: number|null, cls: string, app: string, types: string[], state: string[] }} AppWin */

/** @param {number} pid */
const defaultAlive = (pid) => {
  try { process.kill(pid, 0); return true; } catch (err) { return /** @type {any} */ (err).code === 'EPERM'; }
};

/**
 * @param {{
 *   entries: { forWindow: (o: { app?: string, cls?: string }) => { name?: string } | null },
 *   kill?: (pid: number, signal?: NodeJS.Signals | number) => void,
 *   alive?: (pid: number) => boolean,
 *   wait?: (ms: number) => Promise<unknown>,
 *   selfPid?: () => number,
 * }} o
 */
function createApps({
  entries, kill = process.kill, alive = defaultAlive, wait = (ms) => new Promise((r) => setTimeout(r, ms)),
  selfPid = () => process.pid,
}) {
  // { apps, keptPids }: one app per program with a window open, and the pids the desktop keeps.
  /** @param {() => AppWin[]} windows */
  function collect(windows) {
    /** @type {Map<string, { name: string, process: string, label: string, ids: number[] }>} */
    const apps = new Map();
    /** @type {Set<number>} */
    const keptPids = new Set();
    for (const w of windows()) {
      if (!w.pid || w.pid === selfPid()) continue;
      if (!SEATS.has(w.types[0] || 'NORMAL') || w.state.includes('SKIP_TASKBAR')) continue;
      const name = w.app || w.cls;
      if (!name) continue;
      if (KEEP.has(name.toLowerCase()) || KEEP.has(w.cls.toLowerCase())) {
        keptPids.add(w.pid);
        continue;
      }
      let app = apps.get(name);
      if (!app) {
        const entry = entries.forWindow({ app: w.app, cls: w.cls });
        app = { name, process: name, label: entry?.name || w.cls || name, ids: [] };
        apps.set(name, app);
      }
      if (!app.ids.includes(w.pid)) app.ids.push(w.pid);
    }
    return { apps: [...apps.values()], keptPids };
  }

  /** @param {{ windows: () => AppWin[] }} o */
  async function list({ windows }) {
    return collect(windows).apps;
  }
  
  /** @param {string} name @param {{ force?: boolean, windows: () => AppWin[], closeApps: (pids: number[]) => void }} o */
  async function close(name, { force = false, windows, closeApps }) {
    const { apps, keptPids } = collect(windows);
    const app = apps.find((a) => a.process === name);
    if (!app) return { running: false };
    const own = selfPid();
    const pids = app.ids.filter((pid) => pid > 1 && pid !== own);
    if (force) {
      // a process another listed app also owns, or one the desktop keeps, is never force-killed
      const shared = new Set(apps.filter((a) => a !== app).flatMap((a) => a.ids));
      const killable = pids.filter((pid) => !shared.has(pid) && !keptPids.has(pid));
      for (const pid of killable) {
        try { kill(pid, 'SIGKILL'); } catch { /* intentional: gone already, or not ours */ }
      }
      await wait(600);
    } else {
      closeApps(pids);
      await wait(2500);
    }
    return { running: pids.some(alive) };
  }

  return { list, close, KEEP };
}

module.exports = { createApps, KEEP };