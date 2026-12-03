'use strict';

// Opening things when you ask her to (chat.js): an app or a game the desktop can launch, something
// on your desktop, a folder by what it is, your music, a website. What can be launched and how it
// starts come from the shell port; your folders and the browser are the host's, handed in.

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

// not things to open from a chat: uninstallers, help pages and the like
const SKIP = /uninstall|désinstaller|desinstalar|deinstall|readme|documentation|release notes|support center|website|manual/i;
// words that don't tell apps apart ("Roblox Player" is "roblox", "AM Music" is "am")
const FILLER = new Set([
  'player', 'launcher', 'app', 'the', 'for', 'windows', 'desktop', 'client',
  'x64', 'x86', 'beta', 'music', 'musique', 'media', 'audio', 'video', 'videos',
  'flatpak', 'snap', 'appimage', 'wayland', 'x11', 'bin', 'usr', 'local',
]);
const CACHE_MS = 10 * 60 * 1000; // installed apps hardly change

const plain = (text) => String(text || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
const words = (text) => plain(text).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2);

// files that run something: never opened without a click, even named by you
const RUNS = /\.(app|sh|bash|zsh|command|desktop|AppImage|exe|bat|cmd|ps1|vbs|vbe|js|jse|wsf|wsh|msi|msp|reg|scr|com|jar|hta|cpl|pif)$/i;
const risky = (item) => ['file', 'folder'].includes(item?.kind) && RUNS.test(item.id);

// Folders asked for by what they are ("ouvre mes téléchargements", "open the file explorer").
const FOLDERS = [
  ['explorer', /explorateur|file explorer|\bexplorer\b|ce pc|this pc|explorador|проводник/i],
  ['recycle', /corbeille|recycle bin|\btrash\b|papelera|lixeira|корзин/i],
  ['downloads', /t[ée]l[ée]chargements?|downloads?|descargas|transfer[êe]ncias|загрузк/i],
  ['desktop', /\bbureau\b|\bdesktop\b|escritorio|[áa]rea de trabalho|рабоч\S* стол/i],
  ['documents', /\bdocuments?\b|documentos|документ/i],
  ['pictures', /\bimages\b|\bphotos\b|\bpictures\b|im[áa]genes|\bfotos\b|imagens|изображени|фото/i],
  ['music', /dossier (de )?musique|music folder|carpeta de m[úu]sica|pasta de m[úu]sica|папк\S* (с )?музык/i],
  ['videos', /\bvid[ée]os\b|v[íi]deos|видео/i],
];

function knownFolder(text) {
  const hit = FOLDERS.find(([, re]) => re.test(text));
  return hit ? { name: hit[0], kind: 'known', id: hit[0] } : null;
}

// The one of `items` named in `text`: all the words of its name in it, else at least half of them;
// the closest wins. null if nothing fits well enough.
function match(items, text) {
  const said = new Set(words(text));
  const joined = words(text).join('');
  let best = null;
  for (const item of items) {
    const all = words(item.name);
    const key = all.filter((w) => !FILLER.has(w));
    if (!key.length) key.push(...all); // a name made only of those ("Media Player"): all of it
    if (!key.length) continue;
    const hits = key.filter((w) => said.has(w) || (w.length >= 5 && joined.includes(w)));
    if (!(hits.some((w) => w.length >= 3) || hits.length === key.length) || hits.length / key.length < 0.5) continue;
    const rank = (hits.length / key.length) * 10 + hits.join('').length / 10;
    if (!best || rank > best.rank) best = { item, rank };
  }
  return best?.item || null;
}

// A website: http or https, with a real host name.
function siteUrl(address) {
  try {
    const url = new URL(/^https?:\/\//i.test(address) ? address : `https://${address}`);
    return ['http:', 'https:'].includes(url.protocol) && url.hostname.includes('.') ? url : null;
  } catch {
    return null;
  }
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const VIDEO = /"videoRenderer":\{"videoId":"([\w-]{11})"[\s\S]*?"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/;

/**
 * @param {{ shell: import('./core/ports').DesktopShell, f?: typeof fs,
 *           userPath: (name: string) => string, openExternal: (url: string) => Promise<any>,
 *           openPath: (file: string) => Promise<string>, protocolHandler?: (scheme: string) => string,
 *           now?: () => number }} o
 */
function createLaunch({
  shell, f = fs, userPath, openExternal, openPath, protocolHandler = () => '', now = () => Date.now(),
}) {
  let cache = null; // { at, items }: this instance's own, not a module singleton

  // Everything she can open, as the platform reports it: [{ name, kind: 'app' | 'steam', id }]
  async function launchables() {
    if (cache && now() - cache.at < CACHE_MS) return cache.items;
    const items = [];
    const seen = new Set();
    const add = (item) => {
      const key = words(item.name).join(' ');
      if (!key || seen.has(key) || SKIP.test(item.name)) return;
      seen.add(key);
      items.push(item);
    };
    for (const item of await shell.os.launchables()) {
      add({ name: item.name, kind: item.kind, id: item.id });
      // in a translated desktop you may still say the name it has everywhere ("konsole")
      if (item.generic && item.generic !== item.name) add({ name: item.generic, kind: item.kind, id: item.id });
    }
    cache = { at: now(), items };
    return items;
  }

  // What's on your desktop: files and folders, by name.
  function desktopItems() {
    const dir = userPath('desktop');
    let entries = [];
    try { entries = f.readdirSync(dir, { withFileTypes: true }); } catch { return []; } // intentional: no desktop folder
    const items = [];
    for (const e of entries) {
      if (e.name.startsWith('.') || /^desktop\.ini$/i.test(e.name)) continue;
      const folder = e.isDirectory();
      items.push({ name: folder ? e.name : e.name.replace(/\.[^.]+$/, ''), kind: folder ? 'folder' : 'file', id: path.join(dir, e.name) });
    }
    return items;
  }

  async function find(text) {
    return match([...desktopItems(), ...(await launchables())], text) || knownFolder(text);
  }

  async function openKnown(id) {
    if (id === 'recycle') return openExternal('trash:///');
    return openPath(userPath(id === 'explorer' ? 'home' : id));
  }

  // Opens one of them (only something she listed herself): an app through the platform, a game
  // through its launcher's link, a file or folder from your desktop, a folder by what it is.
  async function launch({ kind, id } = {}) {
    if (kind === 'known') {
      if (!FOLDERS.some(([key]) => key === id)) throw new Error('not found');
      const error = await openKnown(id);
      if (typeof error === 'string' && error) throw new Error(error);
      return undefined;
    }
    if (kind === 'file' || kind === 'folder') {
      if (!desktopItems().some((i) => i.id === id)) throw new Error('not found');
      const err = await openPath(id);
      if (err) throw new Error(err);
      return undefined;
    }
    if (!(await launchables()).some((i) => i.kind === kind && i.id === id)) throw new Error('not found');
    if (kind === 'steam') return openExternal(`steam://rungameid/${id}`);
    if (kind !== 'app') throw new Error('not found');
    await shell.os.launch(id);
    return undefined;
  }

  // A Spotify search for it: in the app if it's installed, else on the web.
  async function music(query) {
    const q = String(query || '').trim().slice(0, 200);
    if (!q) return false;
    try {
      await openExternal(`spotify:search:${encodeURIComponent(q)}`);
    } catch {
      await openExternal(`https://open.spotify.com/search/${encodeURIComponent(q)}`); // intentional: no app for the scheme
    }
    return true;
  }

  // A song on YouTube, the exact video: the first result of a search, opened in your browser.
  async function youtube(query) {
    const q = String(query || '').trim().slice(0, 200);
    if (!q) return null;
    const search = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
    let video = null;
    try {
      const res = await fetch(search, {
        // the consent cookie skips Europe's cookie page, which would hide the results
        headers: { 'user-agent': UA, 'accept-language': 'en', cookie: 'CONSENT=YES+1; SOCS=CAI' },
        signal: AbortSignal.timeout(8000),
      });
      const m = VIDEO.exec(await res.text());
      if (m) video = { id: m[1], title: JSON.parse(`"${m[2]}"`) };
    } catch {
      // intentional: offline, or YouTube changed its page — the search still opens
    }
    await openExternal(video ? `https://www.youtube.com/watch?v=${video.id}` : search);
    return { title: video?.title || null };
  }

  // A Roblox game by its name: started in the Roblox app, or its page in the browser without it.
  async function roblox(query) {
    const q = String(query || '').trim().slice(0, 100);
    if (!q) return null;
    let game = null;
    try {
      const url = `https://apis.roblox.com/search-api/omni-search?searchQuery=${encodeURIComponent(q)}&pageType=all&sessionId=${randomUUID()}`;
      const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
      const body = await res.json();
      game = (body.searchResults || []).filter((r) => r.contentGroupType === 'Game').flatMap((r) => r.contents || [])[0] || null;
    } catch {
      return null; // intentional: offline, or the search changed
    }
    if (!game?.rootPlaceId) return { name: null };
    const installed = Boolean(protocolHandler('roblox://'));
    await openExternal(installed ? `roblox://experiences/start?placeId=${game.rootPlaceId}` : `https://www.roblox.com/games/${game.rootPlaceId}`);
    const name = String(game.name).replace(/\[[^\]]*\]\s*/g, '').replace(/[\p{Extended_Pictographic}️]/gu, '').trim();
    return { name: name || game.name, app: installed };
  }

  async function site(address) {
    const url = siteUrl(String(address || '').trim());
    if (!url) return false;
    await openExternal(url.toString());
    return true;
  }

  return {
    launchables, find, launch, music, youtube, roblox, site,
    media: (action) => shell.os.media(action),
  };
}

module.exports = { createLaunch, match, words, risky, siteUrl, knownFolder, FOLDERS };