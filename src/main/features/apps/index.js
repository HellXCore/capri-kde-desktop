'use strict';

// Opening and closing things on the desktop: the open apps and closing one (through the shell's
// port), the launchables, media keys, music, websites, a web search, and her file search. What she
// may do right now is the shell's own report, gated by its life cycle — never a desktop guess.

const { availability } = require('../../core/availability');

/** @typedef {import('../types').DesktopShell} DesktopShell */

/**
 * @param {{
 *   shell: DesktopShell, apps: any, launch: any, files: any,
 *   host: { openExternal: (url: string) => Promise<any>, targetDisplay: () => any },
 * }} deps
 */
function createApps({ shell, apps, launch, files, host }) {
  const features = () => availability(shell.caps(), shell.health.last?.()?.state || 'idle');
  const appInfo = (/** @type {any} */ app) => app && { name: app.process, label: app.label };

  return {
    list: async () => (features().appList ? (await apps.list({ shell })).map(appInfo) : []),
    find: async (/** @type {string} */ wanted) => (features().appList ? appInfo(await apps.find(wanted, { shell })) : null),
    close: (/** @type {{ name: string, force: boolean }} */ request) => (features().appClose
      ? apps.close(request.name, { force: request.force, shell }).catch((/** @type {any} */ err) => ({ error: err.message }))
      : { unsupported: true }),
    // a program or a script: behind a button (risky), as the launcher says
    findLaunch: async (/** @type {string} */ text) => {
      const item = await launch.find(String(text || '')).catch(() => null);
      return item && { ...item, risky: launch.risky(item) };
    },
    launch: (/** @type {any} */ item) => launch.launch(item).then(() => ({ ok: true }), (/** @type {any} */ err) => ({ ok: false, error: err.message })),
    media: (/** @type {string} */ action) => (features().mediaKeys ? launch.media(action) : false),
    music: (/** @type {string} */ query) => launch.music(query).catch(() => false),
    youtube: (/** @type {string} */ query) => launch.youtube(query).catch(() => null),
    roblox: (/** @type {string} */ query) => launch.roblox(query).catch(() => null),
    site: (/** @type {string} */ address) => launch.site(address).catch(() => false),
    webSearch: (/** @type {string} */ query) => {
      const q = String(query || '').trim().slice(0, 300);
      if (!q) return false;
      return host.openExternal(`https://www.google.com/search?q=${encodeURIComponent(q)}`).then(() => true, () => false);
    },
    searchFiles: (/** @type {any} */ query) => files.search(query).catch((/** @type {any} */ err) => {
      console.warn('[capri] file search failed:', err?.message ?? err);
      return [];
    }),
    openFile: (/** @type {{ file: string, reveal: boolean }} */ request) => files.open(String(request.file), { reveal: Boolean(request.reveal) }).then(() => true, () => false),
    screenshot: () => files.screenshot().catch(() => null),
  };
}

module.exports = { createApps };