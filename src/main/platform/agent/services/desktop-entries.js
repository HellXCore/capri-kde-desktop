'use strict';

// The installed apps, from their .desktop files (the freedesktop Desktop Entry spec): what the
// launcher offers and the names the open-app list shows. The filesystem, the environment, the
// process starter and the clock are handed in; the scan cache lives on the instance, not the module.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { desktopTokens } = require('../../../core/env');

const CACHE_MS = 10 * 60 * 1000;

/** @typedef {{ id: string, file: string, name: string, generic: string, exec: string, wmClass: string }} Entry */
function applicationDirs(env = process.env, home = os.homedir()) {
  const dataHome = env.XDG_DATA_HOME || path.join(home, '.local', 'share');
  const dataDirs = (env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':').filter(Boolean);
  const extra = ['/var/lib/flatpak/exports/share', path.join(home, '.local', 'share', 'flatpak', 'exports', 'share'), '/var/lib/snapd/desktop'];
  return [...new Set([dataHome, ...dataDirs, ...extra])].map((d) => path.join(d, 'applications'));
}

function localeKeys(env = process.env) {
  const raw = env.LC_ALL || env.LC_MESSAGES || env.LANG || '';
  const base = raw.split('.')[0].split('@')[0];
  if (!base || base === 'C' || base === 'POSIX') return [];
  return [...new Set([base, base.split('_')[0]])];
}

const unescape = (/** @type {string} */ v) => v.replace(/\\(s|n|t|r|\\)/g,
  (/** @type {string} */ _m, /** @type {string} */ c) => /** @type {Record<string, string>} */ ({ s: ' ', n: '\n', t: '\t', r: '\r', '\\': '\\' })[c]);

/** @param {string} text @returns {Record<string, string>} */
function parse(text) {
  /** @type {Record<string, string>} */
  const out = {};
  let inside = false;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('[')) {
      if (inside) break;
      inside = line === '[Desktop Entry]';
      continue;
    }
    if (!inside) continue;
    const eq = line.indexOf('=');
    if (eq > 0) out[line.slice(0, eq).trim()] = unescape(line.slice(eq + 1).trim());
  }
  return out;
}

function onPath(/** @type {string|undefined} */ cmd, /** @type {Record<string, string|undefined>} */ env, /** @type {typeof fs} */ f) {
  if (!cmd) return true;
  const exists = (/** @type {string} */ p) => { try { f.accessSync(p, fs.constants.X_OK); return true; } catch { return false; } };
  if (path.isAbsolute(cmd)) return exists(cmd);
  return (env.PATH || '').split(':').some((/** @type {string} */ d) => d && exists(path.join(d, cmd)));
}

// The Exec line without its field codes, as [command, ...args]; "%%" is a literal %.
function splitExec(/** @type {string|undefined} */ exec) {
  const args = [];
  let cur = '';
  let quote = null;
  let has = false;
  const s = String(exec);
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (ch === '\\' && i + 1 < s.length) cur += s[++i];
      else if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      has = true;
    } else if (/\s/.test(ch)) {
      if (has || cur) args.push(cur);
      cur = '';
      has = false;
    } else if (ch === '%' && i + 1 < s.length) {
      const code = s[++i];
      if (code === '%') cur += '%';
      has = has || cur !== '';
    } else {
      cur += ch;
    }
  }
  if (has || cur) args.push(cur);
  return args.filter((a, i) => i === 0 || a !== '');
}

/** @param {string} cmd @param {string[]} args @returns {Promise<void>} */
function startDetached(cmd, args) {
  return /** @type {Promise<void>} */ (new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  }));
}

const base = (/** @type {string|undefined} */ id) => String(id || '').replace(/\.desktop$/, '').toLowerCase();

function createDesktopEntries({
  env = process.env, home = os.homedir(), fs: f = fs, start = startDetached, now = () => Date.now(), cacheMs = CACHE_MS,
} = {}) {
  /** @type {{ at: number, entries: Entry[] } | null} */
  let cache = null;

  /** @returns {Entry[]} */
  function scan() {
    const keys = localeKeys(env);
    const desktops = desktopTokens(env);
    /** @type {Map<string, { id: string, file: string, fields: Record<string, string> }>} */
    const byId = new Map();
    const walk = (/** @type {string} */ root, /** @type {string} */ dir, /** @type {number} */ depth) => {
      let items = [];
      try { items = f.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of items) {
        const full = path.join(dir, e.name);
        if (e.isDirectory() && depth < 3) walk(root, full, depth + 1);
        else if (e.name.endsWith('.desktop')) {
          const id = path.relative(root, full).split(path.sep).join('-');
          if (byId.has(id)) continue;
          let fields;
          try { fields = parse(f.readFileSync(full, 'utf8')); } catch { continue; }
          byId.set(id, { id, file: full, fields });
        }
      }
    };
    for (const dir of applicationDirs(env, home)) walk(dir, dir, 0);

    /** @type {Entry[]} */
    const entries = [];
    for (const { id, file, fields: fl } of byId.values()) {
      if (fl.Type !== 'Application' || fl.NoDisplay === 'true' || fl.Hidden === 'true' || !fl.Exec) continue;
      const only = (fl.OnlyShowIn || '').split(';').filter(Boolean);
      const not = (fl.NotShowIn || '').split(';').filter(Boolean);
      if (only.length && desktops.length && !only.some((d) => desktops.includes(d))) continue;
      if (not.some((d) => desktops.includes(d))) continue;
      if (!onPath(fl.TryExec, env, f)) continue;
      const name = keys.map((k) => fl[`Name[${k}]`]).find(Boolean) || fl.Name;
      if (!name) continue;
      entries.push({ id, file, name, generic: fl.Name || name, exec: fl.Exec, wmClass: fl.StartupWMClass || '' });
    }
    return entries;
  }

  /** @returns {Entry[]} */
  function list() {
    if (cache && now() - cache.at < cacheMs) return cache.entries;
    const entries = scan();
    cache = { at: now(), entries };
    return entries;
  }

  function forWindow({ app = '', cls = '' } = {}) {
    const a = base(app);
    const c = String(cls).toLowerCase();
    const entries = list();
    return entries.find((e) => a && base(e.id) === a)
      || entries.find((e) => c && e.wmClass && e.wmClass.toLowerCase() === c)
      || entries.find((e) => c && base(e.id) === c)
      || null;
  }

  /** @param {string} id */
  async function launch(id) {
    const entry = list().find((e) => e.id === id);
    if (!entry) throw Object.assign(new Error('not found'), { code: 'not-found' });
    /** @type {Array<[string, string[]]>} */
    const attempts = [
      ['gio', ['launch', entry.file]],
      ['gtk-launch', [entry.id]],
      ['kioclient6', ['exec', entry.file]],
      ['kioclient5', ['exec', entry.file]],
    ];
    for (const [cmd, args] of attempts) {
      try { await start(cmd, args); return; } catch (err) {
        if (/** @type {any} */ (err).code !== 'ENOENT') throw err; // intentional: it exists but failed, not for another to retry
      }
    }
    const [cmd, ...args] = splitExec(entry.exec);
    if (!cmd) throw Object.assign(new Error('no command'), { code: 'no-command' });
    await start(cmd, args);
  }

  return { list, scan, forWindow, launch };
}

module.exports = { createDesktopEntries, applicationDirs, localeKeys, parse, splitExec };