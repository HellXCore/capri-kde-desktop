'use strict';

// Transitional: the raw Linux sources LegacyShell answers its os.* port with. They are kept apart
// from the feature helpers on purpose — those go through the port now, so handing them back to the
// shell would be a loop. Removed together with LegacyShell.

const fs = require('node:fs');
const path = require('node:path');
const apps = require('../linux/apps-linux');
const entries = require('../linux/desktop-entries');
const media = require('../linux/media');
const baloo = require('../linux/baloo');
const { steamRoots } = require('../linux/games');

const STEAM_SKIP = /redistributable|dedicated server|steamworks/i;
const LIMIT = 24;
const WALK_DEPTH = 5;
const WALK_BUDGET = 40000;

const words = (query) => String(query || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .split(/[^\p{L}\p{N}.]+/u).filter((w) => w.length >= 2).slice(0, 5);

function steamGames(f, env, home) {
  const games = [];
  const seen = new Set();
  for (const lib of steamRoots(env, home)) {
    let names = [];
    try { names = f.readdirSync(path.join(lib, 'steamapps')).filter((n) => /^appmanifest_\d+\.acf$/.test(n)); } catch { continue; } // intentional: no library there
    for (const file of names) {
      let acf = '';
      try { acf = f.readFileSync(path.join(lib, 'steamapps', file), 'utf8'); } catch { continue; } // intentional: a manifest being written
      const id = /"appid"\s+"(\d+)"/.exec(acf)?.[1];
      const name = /"name"\s+"([^"]+)"/.exec(acf)?.[1];
      if (!id || !name || seen.has(id) || STEAM_SKIP.test(name)) continue;
      seen.add(id);
      games.push({ name, kind: 'steam', id });
    }
  }
  return games;
}

function createLegacySources({
  userPath, env = process.env, f = fs,
  entries: desktop = entries, media: player = media, baloo: index = baloo, apps: appsSource = apps,
}) {
  const home = () => userPath('home');

  // The floor the index cannot give: your usual folders, a few levels down, by name and kind.
  async function walked(terms, exts) {
    const roots = ['desktop', 'documents', 'downloads', 'pictures', 'music', 'videos'].map((k) => userPath(k));
    const hits = [];
    /** @type {[string, number][]} */
    const queue = roots.map((dir) => [dir, 0]);
    let seen = 0;
    while (queue.length && hits.length < LIMIT && seen < WALK_BUDGET) {
      const next = queue.shift();
      if (!next) break;
      const [dir, depth] = next;
      let list = [];
      try { list = await f.promises.readdir(dir, { withFileTypes: true }); } catch { continue; } // intentional: gone, or not ours
      for (const e of list) {
        seen += 1;
        if (e.name.startsWith('.') || e.name === 'node_modules') continue;
        const full = path.join(dir, e.name);
        const name = words(e.name).join(' ');
        const ext = path.extname(e.name).slice(1).toLowerCase();
        if (terms.every((t) => name.includes(t)) && (!exts.length || exts.includes(ext))) hits.push(full);
        if (e.isDirectory() && depth < WALK_DEPTH) queue.push([full, depth + 1]);
      }
    }
    return hits;
  }

  async function search({ query = '', exts = [] } = {}) {
    const terms = words(query);
    if (!terms.length && !exts.length) return [];
    const indexed = await index.search(terms, exts, { home: home(), limit: LIMIT });
    const paths = indexed?.length ? indexed : await walked(terms, exts);
    return paths.slice(0, LIMIT).map((p) => ({ path: p }));
  }

  return {
    // list({ watch }) / close(name, { watch }): the adapter-backed source, NOT the port-backed one
    apps: appsSource,
    launch: {
      launchables: async () => [
        ...steamGames(f, env, home()),
        ...desktop.list().map((e) => ({ id: e.id, name: e.name, generic: e.generic, kind: 'app' })),
      ],
      launch: (id) => desktop.launch(id),
      media: (action) => player.media(action),
    },
    files: { search },
  };
}

module.exports = { createLegacySources };