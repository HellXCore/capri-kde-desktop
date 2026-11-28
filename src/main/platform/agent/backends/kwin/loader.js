'use strict';

// The script, written where KWin can read it (a real path: KWin cannot read inside an
// asar). KWin keeps the compiled QML of a path it has loaded for as long as it runs, and
// its engine also caches the directory it loaded from: a new text needs a new directory,
// a fixed file name inside it. Older builds are removed once the caller has unloaded the
// running script. The build (the hash) is told to the script and shows in the log.

const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');

const SCRIPT_NAME = 'capri-windows';
const SOURCE = path.join(__dirname, 'script', `${SCRIPT_NAME}.qml`);

/**
 * @param {string} scriptDir
 * @param {string} [source]
 * @returns {{ file: string, build: string }}
 */
function writeScript(scriptDir, source = SOURCE) {
  const text = fs.readFileSync(source, 'utf8');
  const build = crypto.createHash('sha1').update(text).digest('hex').slice(0, 8);
  const dir = path.join(scriptDir, build);
  const file = path.join(dir, `${SCRIPT_NAME}.qml`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, text.replace('"@BUILD@"', JSON.stringify(build)));
  // Older builds go, and the legacy flat files with them. The caller has unloaded the
  // running script by now, so none of these is held by KWin any more.
  const legacy = new RegExp(`^${SCRIPT_NAME}(-[0-9a-f]{8})?\\.qml$`);
  for (const entry of fs.readdirSync(scriptDir)) {
    if (entry === build || !(/^[0-9a-f]{8}$/.test(entry) || legacy.test(entry))) continue;
    try {
      fs.rmSync(path.join(scriptDir, entry), { recursive: true, force: true });
    } catch {
      // intentional: not ours to worry about
    }
  }
  return { file, build };
}

module.exports = { writeScript, SCRIPT_NAME, SOURCE };