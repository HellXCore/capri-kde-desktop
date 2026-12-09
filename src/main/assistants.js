'use strict';

// The coding assistants she can watch, each through its own hooks: Claude Code, Codex and Antigravity.

const fs = require('node:fs');
const path = require('node:path');
const claude = require('../../scripts/install-hooks');
const codex = require('../../scripts/install-codex-hooks');
const agy = require('../../scripts/install-hooks-agy');

const ASSISTANTS = {
  claude: { name: 'Claude Code', hooks: claude, help: 'https://code.claude.com/docs/en/quickstart' },
  codex: { name: 'Codex', hooks: codex, help: 'https://learn.chatgpt.com/docs/hooks' },
  agy: { name: 'Antigravity', hooks: agy, help: 'https://antigravity.google/docs/hooks' },
};

// Which one she watches: the one picked, else the one her hooks are in, else the one that's installed.
function resolveAssistant(preference) {
  if (ASSISTANTS[preference]) return preference;
  if (codex.status().events.length) return 'codex';
  if (claude.status().installed) return 'claude';
  if (agy.status().installed) return 'agy';
  return fs.existsSync(path.dirname(codex.status().file)) ? 'codex' : 'claude';
}

function assistant(preference) {
  const id = resolveAssistant(preference);
  return { id, ...ASSISTANTS[id] };
}

// Installed hooks follow the app: rewritten when they point to an old place (an update, a new
// AppImage mount, node gone). Only hooks already installed are touched. One failure stops nothing.
function refreshHooks({ assistants = ASSISTANTS, log = console } = {}) {
  for (const { name, hooks } of Object.values(assistants)) {
    try {
      // the copies are refreshed by isStale() itself, which asks for the script's path
      if (hooks.isStale()) hooks.install();
    } catch (err) {
      log.warn(`[capri] ${name} hooks not refreshed:`, err.message);
    }
  }
}

module.exports = { ASSISTANTS, assistant, resolveAssistant, refreshHooks };
