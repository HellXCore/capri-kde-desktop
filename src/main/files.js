'use strict';

// What she found on your PC and what she may do with it. The search itself is the platform's (the
// shell port: the desktop's index where there is one, a walk of your folders where there is not);
// only what a search of hers returned may be opened, and a screenshot she took is kept with your
// pictures. The filesystem and the host's folders are handed in.

const fs = require('node:fs');
const path = require('node:path');

const LIMIT = 8;
// never in the results: code dependencies, app data, git internals, the trash
const JUNK = new Set(['node_modules', '.git', 'site-packages', '.cache', 'Trash']);
const junk = (p) => p.split(path.sep).some((seg) => JUNK.has(seg));

/**
 * @param {{ shell: import('./core/ports').DesktopShell, f?: typeof fs,
 *           captureScreen: (o: { display: import('./core/ports').DisplayInfo, multi: boolean }) => Promise<Buffer | null>,
 *           userPath: (name: string) => string, openPath: (file: string) => Promise<string>,
 *           showItemInFolder: (file: string) => void,
 *           shellDisplay: () => import('./core/ports').DisplayInfo,
 *           displays: () => unknown[], now?: () => Date }} o
 */
function createFiles({
  shell, f = fs, captureScreen, userPath, openPath, showItemInFolder, shellDisplay, displays, now = () => new Date(),
}) {
  const found = new Set(); // what a search showed you: the only paths she opens from here

  // [{ path, name, folder }], at most LIMIT.
  function listed(paths) {
    const results = paths.filter((p) => !junk(p)).slice(0, LIMIT).map((p) => {
      let time = 0;
      try { time = f.statSync(p).mtimeMs; } catch { return null; } // intentional: gone since the search
      return { path: p, name: path.basename(p), folder: path.basename(path.dirname(p)), time };
    }).filter(Boolean);
    for (const r of results) found.add(r.path);
    return results;
  }

  // `query`: words of the name; `exts`: the kinds of file it is (["aep"] for an After Effects one).
  async function search({ query = '', exts = [] } = {}) {
    const paths = await shell.os.search(String(query || ''), { exts: Array.isArray(exts) ? exts : [] });
    return listed(Array.isArray(paths) ? paths : []);
  }

  // one of the files she found: opened, or shown in its folder
  async function open(file, { reveal = false } = {}) {
    if (!found.has(file)) throw new Error('not one she found');
    if (reveal) { showItemInFolder(file); return; }
    const err = await openPath(file);
    if (err) throw new Error(err);
  }

  // A picture of the screen she is on, kept with your pictures. The capture answers PNG bytes
  // (an image object is still tolerated); both are written as they are.
  async function screenshot() {
    const raw = await captureScreen({ display: shellDisplay(), multi: displays().length > 1 });
    if (!raw) throw new Error('no picture of the screen');
    const png = Buffer.isBuffer(raw) ? raw : raw.toPNG();
    const dir = path.join(userPath('pictures'), 'Screenshots');
    f.mkdirSync(dir, { recursive: true });
    const stamp = now().toISOString().slice(0, 19).replace(/[T:]/g, '-');
    const file = path.join(dir, `Capri ${stamp}.png`);
    f.writeFileSync(file, png);
    found.add(file);
    return { path: file, name: path.basename(file) };
  }

  return { search, open, screenshot };
}

module.exports = { createFiles };