'use strict';

// Finding your files: the desktop's index first (Baloo), a bounded walk of your usual folders when
// there is no index to ask — a machine without KDE still finds something. Paths only: the host
// names them, keeps the few it shows and opens them. The filesystem, the tool runner and the
// environment are handed in.

const fs = require('node:fs');
const path = require('node:path');
const baloo = require('./baloo');

const LIMIT = 24;          // paths handed back; the host keeps the first few of them
const WALK_DEPTH = 5;
const WALK_BUDGET = 40000; // directory entries looked at: a huge home must not stall the agent
const JUNK = new Set(['node_modules', '.git', 'site-packages', '.cache', 'Trash']);
const FOLDERS = ['desktop', 'documents', 'downloads', 'pictures', 'music', 'videos'];

/** @param {string} p */
const junk = (p) => p.split(path.sep).some((seg) => JUNK.has(seg));

/** @param {unknown} text */
const words = (text) => String(text || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .split(/[^\p{L}\p{N}.]+/u).filter((w) => w.length >= 2).slice(0, 5);

/**
 * The runner is typed by its shape, not by a name from the ports: this is exactly how the index
 * calls it, and it stays assignable to whatever wider signature the ports settle on.
 * @param {{
 *   exec: (cmd: string, args: string[]) => Promise<string>,
 *   home: string,
 *   fs?: typeof fs,
 *   env?: Record<string, string | undefined>,
 *   limit?: number,
 * }} o
 */
function createFiles({ exec, home, fs: f = fs, env = process.env, limit = LIMIT }) {
  /** @param {string} file */
  const read = (file) => {
    try { return f.readFileSync(file, 'utf8'); } catch { return ''; } // intentional: no such file
  };

  // Where your folders are, as the desktop names them (~/.config/user-dirs.dirs — the same file
  // Electron's getPath reads on the host side); the plain names when it says nothing.
  /** @returns {string[]} */
  function roots() {
    const config = env.XDG_CONFIG_HOME || path.join(home, '.config');
    /** @type {Map<string, string>} */
    const said = new Map();
    for (const m of read(path.join(config, 'user-dirs.dirs')).matchAll(/^XDG_(\w+)_DIR="?([^"\n]*)"?/gm)) {
      const value = m[2].replace(/^\$HOME(?=\/|$)/, home);
      said.set(m[1].toLowerCase(), path.isAbsolute(value) ? value : path.join(home, value));
    }
    return FOLDERS.map((k) => said.get(k) || path.join(home, k[0].toUpperCase() + k.slice(1)));
  }

  /** @param {string[]} terms @param {string[]} exts @returns {Promise<string[]>} */
  async function walk(terms, exts) {
    /** @type {string[]} */
    const hits = [];
    /** @type {[string, number][]} */
    const queue = roots().map((dir) => [dir, 0]);
    let seen = 0;
    while (queue.length && hits.length < limit && seen < WALK_BUDGET) {
      const next = queue.shift();
      if (!next) break; // the length check above ends the loop; this is for the type, not the race
      const [dir, depth] = next;
      /** @type {import('node:fs').Dirent[]} */
      let entries = [];
      try { entries = await f.promises.readdir(dir, { withFileTypes: true }); } catch { continue; } // intentional: gone, or not ours to read
      for (const e of entries) {
        seen += 1;
        if (e.name.startsWith('.') || JUNK.has(e.name)) continue;
        const full = path.join(dir, e.name);
        const name = words(e.name).join(' ');
        const ext = path.extname(e.name).slice(1).toLowerCase();
        if (terms.every((t) => name.includes(t)) && (!exts.length || exts.includes(ext))) hits.push(full);
        if (e.isDirectory() && depth < WALK_DEPTH) queue.push([full, depth + 1]);
      }
    }
    return hits;
  }

  /** @param {string} query @param {string[]} [exts] @returns {Promise<string[]>} */
  async function search(query, exts = []) {
    const terms = words(query);
    const kinds = [...new Set((Array.isArray(exts) ? exts : [])
      .map((e) => String(e).toLowerCase().replace(/^\./, '')).filter(Boolean))];
    if (!terms.length && !kinds.length) return [];
    const indexed = await baloo.search(terms, kinds, { home, exec, limit }).catch(() => null);
    const paths = indexed?.length ? indexed : await walk(terms, kinds);
    return [...new Set(paths.filter((p) => !junk(p)))].slice(0, limit);
  }

  return { search, roots };
}

module.exports = { createFiles, words, LIMIT };