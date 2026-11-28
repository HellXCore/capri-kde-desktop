'use strict';

// A command in a terminal window of its own: the first terminal there is, with the command run in
// it. Which terminal exists and how a process is started are handed in.

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

/** @type {Array<[string, string[]]>} */
const TERMINALS = [
  ['konsole', ['-e']],
  ['xdg-terminal-exec', []],
  ['gnome-terminal', ['--']],
  ['kitty', []],
  ['alacritty', ['-e']],
  ['xterm', ['-e']],
];

/** @param {string} cmd @param {Record<string, string|undefined>} [env] @param {typeof fs} [f] */
function whichSync(cmd, env = process.env, f = fs) {
  if (!cmd) return null;
  const ok = (/** @type {string} */ p) => { try { f.accessSync(p, fs.constants.X_OK); return true; } catch { return false; } };
  if (path.isAbsolute(cmd)) return ok(cmd) ? cmd : null;
  for (const dir of (env.PATH || '').split(':')) {
    if (!dir) continue;
    const p = path.join(dir, cmd);
    if (ok(p)) return p;
  }
  return null;
}

/** @param {string} cmd @param {string[]} args @returns {Promise<void>} */
function startDetached(cmd, args) {
  return /** @type {Promise<void>} */ (new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  }));
}

function createTerminal({ which = (/** @type {string} */ cmd) => whichSync(cmd), start = startDetached } = {}) {
  /** @param {string[]} command */
  async function open(command) {
    const args = Array.isArray(command) ? command : [];
    if (!args.length) return false;
    for (const [terminal, prefix] of TERMINALS) {
      if (!which(terminal)) continue;
      try {
        await start(terminal, [...prefix, ...args]);
        return true;
      } catch {
        // intentional: this terminal failed to start, the next one is tried
      }
    }
    return false;
  }
  return { open, TERMINALS };
}

module.exports = { createTerminal, TERMINALS, whichSync };