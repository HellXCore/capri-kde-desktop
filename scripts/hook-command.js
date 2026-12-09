'use strict';

// Where a hook script lives and what runs it, the same for all three assistants.
//
// An AppImage mounts at a new temporary path on every launch, so a path into it is dead after a
// restart: there the hooks are copied to a stable folder first. With no node on the machine,
// Capri runs the hook as node itself (through the AppImage file, not its temporary mount).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// capri-codex-hook.js requires capri-hook.js: they are copied together
const FILES = ['capri-hook.js', 'capri-codex-hook.js', 'capri-agy-hook.js'];

// APPIMAGE alone is not enough: a checkout run from another AppImage's terminal inherits it
const inAppImage = (env = process.env, dir = __dirname) => Boolean(env.APPIMAGE) && dir.includes('app.asar');

function sourceDir() {
  return path.resolve(__dirname, '..', 'hooks').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
}

function stableDir(env = process.env) {
  return path.join(env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'capri', 'hooks');
}

// Copy beside, then rename: an assistant may be running a hook right now.
function publish(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const name of FILES) {
    const tmp = path.join(to, `.${name}.${process.pid}`);
    fs.writeFileSync(tmp, fs.readFileSync(path.join(from, name)));
    fs.renameSync(tmp, path.join(to, name));
  }
}

function scriptPath(name, { appImage = inAppImage(), from = sourceDir(), to = stableDir() } = {}) {
  if (appImage) publish(from, to);
  return path.join(appImage ? to : from, name).replace(/\\/g, '/');
}

function hasNode() {
  try {
    return spawnSync('node', ['-v'], { windowsHide: true, timeout: 3000 }).status === 0;
  } catch {
    return false;
  }
}

// The fallback binary when the app itself has to stand in for node; null when `node` will do.
function ownRuntime() {
  if (!process.versions.electron || hasNode()) return null;
  return (inAppImage() ? process.env.APPIMAGE : process.execPath).replace(/\\/g, '/');
}

module.exports = { FILES, inAppImage, stableDir, publish, scriptPath, ownRuntime };