'use strict';

// Which game is in front, if one. A game is a program that sits in a launcher's library (Steam,
// Epic, GOG, Heroic); the game is the name of its folder there. Only that folder name is passed on.
// A Windows game under Proton/Wine is "wine" to Linux, but its Windows path is on the command line
// and on its Steam parents', so the parents are looked at too. The filesystem and paths are handed in.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const LIBRARIES = [
  /steamapps[\\/]common[\\/]([^\\/]+)[\\/]/i,
  /Epic Games[\\/]([^\\/]+)[\\/]/i,
  /Riot Games[\\/]([^\\/]+)[\\/]/i,
  /XboxGames[\\/]([^\\/]+)[\\/]/i,
  /GOG Galaxy[\\/]Games[\\/]([^\\/]+)[\\/]/i,
  /GOG Games[\\/]([^\\/]+)[\\/]/i,
  /Games[\\/]Heroic[\\/]([^\\/]+)[\\/]/i,
];
const NOT_GAME = /launcher|client|redistributable|steamworks|^proton\b|linux runtime|steamvr/i;
const PARENTS = 6;
// Steam keeps runtimes and tools beside the games in the same library: not games to open
const STEAM_SKIP = /redistributable|dedicated server|steamworks/i;

/** @param {string} text */
function gameIn(text) {
  for (const re of LIBRARIES) {
    const m = re.exec(text);
    if (m && !NOT_GAME.test(m[1])) return m[1];
  }
  return '';
}

function createGames({ fs: f = fs, env = process.env, home = os.homedir(), proc = '/proc' } = {}) {
  const read = (/** @type {string} */ file) => { try { return f.readFileSync(file, 'utf8'); } catch { return ''; } };

  /** @param {number} pid */
  function parentOf(pid) {
    const stat = read(path.join(proc, String(pid), 'stat'));
    const after = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const ppid = Number(after[1]);
    return Number.isInteger(ppid) && ppid > 1 ? ppid : 0;
  }

  function steamRoots() {
    const data = env.XDG_DATA_HOME || path.join(home, '.local', 'share');
    const roots = [
      path.join(data, 'Steam'),
      path.join(home, '.steam', 'steam'),
      path.join(home, '.var', 'app', 'com.valvesoftware.Steam', '.local', 'share', 'Steam'),
    ];
    const libraries = new Set();
    for (const root of roots) {
      try { if (!f.existsSync(path.join(root, 'steamapps'))) continue; } catch { continue; }
      libraries.add(root);
      for (const m of read(path.join(root, 'steamapps', 'libraryfolders.vdf')).matchAll(/"path"\s+"([^"]+)"/g)) libraries.add(path.normalize(m[1]));
    }
    return [...libraries];
  }

  /** @param {string} appId @param {string[]} libraries */
  function steamFolder(appId, libraries) {
    for (const lib of libraries) {
      const acf = read(path.join(lib, 'steamapps', `appmanifest_${appId}.acf`));
      const dir = /"installdir"\s+"([^"]+)"/.exec(acf)?.[1];
      if (dir) return dir;
    }
    return '';
  }

  // The games Steam has installed, from the manifests of every library it keeps. Only the name and
  // the app id leave here: the name is what "open <game>" matches, the id is what steam:// starts.
  function launchables() {
    const games = [];
    const seen = new Set();
    for (const lib of steamRoots()) {
      let names = [];
      try { names = f.readdirSync(path.join(lib, 'steamapps')).filter((n) => /^appmanifest_\d+\.acf$/.test(n)); } catch { continue; } // intentional: no library there
      for (const file of names) {
        const acf = read(path.join(lib, 'steamapps', file));
        const id = /"appid"\s+"(\d+)"/.exec(acf)?.[1];
        const name = /"name"\s+"([^"]+)"/.exec(acf)?.[1];
        if (!id || !name || seen.has(id) || STEAM_SKIP.test(name)) continue;
        seen.add(id);
        games.push({ name, kind: 'steam', id });
      }
    }
    return games;
  }

  /** @param {number} pid @param {string} [cls] */
  function gameOf(pid, cls = '') {
    const app = /^steam_app_(\d+)$/i.exec(String(cls));
    if (app) {
      const folder = steamFolder(app[1], steamRoots());
      if (folder && !NOT_GAME.test(folder)) return folder;
    }
    let at = Number.isInteger(pid) && pid > 1 ? pid : 0;
    for (let depth = 0; at && depth <= PARENTS; depth++) {
      let exe = '';
      try { exe = f.readlinkSync(path.join(proc, String(at), 'exe')); } catch { /* intentional: not ours or gone */ }
      const cmd = read(path.join(proc, String(at), 'cmdline')).split('\0').join(' ');
      const found = gameIn(exe) || gameIn(cmd);
      if (found) return found;
      at = parentOf(at);
    }
    return null;
  }

  // remembers the answer while the same program is in front (the lookups read /proc)
  /** @type {string|null} */
  let key = null;
  /** @type {string|null} */
  let game = null;
  /** @param {number} pid @param {string} cls */
  function watcher(pid, cls) {
    const now = `${pid}|${cls}`;
    if (now !== key) {
      key = now;
      game = pid ? gameOf(pid, cls) : null;
    }
    return game;
  }

  return { gameOf, watcher, steamRoots, steamFolder, launchables };
}

module.exports = { createGames, gameIn };