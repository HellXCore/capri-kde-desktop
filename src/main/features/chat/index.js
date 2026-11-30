'use strict';

// Her chat: the conversation with the model behind it (streamed to the overlay as it comes), its
// memory across restarts, and the coding assistant she watches through its hooks. The provider
// clients, the memory store and everything that touches a window are handed in.

const path = require('node:path');
const { createModels } = require('./models');

/** @typedef {import('../types').Store} Store */
/** @typedef {import('../types').Clock} Clock */
/** @typedef {import('../types').ConfigRepo} ConfigRepo */

const OLLAMA_SITE = 'https://ollama.com';

/**
 * @param {{
 *   store: Store, clock: Clock, config: ConfigRepo,
 *   llm: any, ollama: any,
 *   openKeys: (keys: Record<string, string>) => Record<string, string>,
 *   fs: { existsSync(path: string): boolean },
 *   memory: { read(): any, save(patch: Record<string, unknown>): void },
 *   assistant: () => any, hooks: () => any,
 *   host: {
 *     updateConfig: import('../types').UpdateConfig,
 *     sendCommand: import('../types').SendCommand,
 *     sendChatDelta: (id: number, text: string) => void,
 *     refreshSessionFacts: () => void,
 *     openExternal: (url: string) => unknown,
 *     chooseFolder: (defaultPath: string) => Promise<string | null>,
 *     home: () => string,
 *   },
 * }} deps
 */
function createChat({ store, clock, config, llm, ollama, openKeys, fs, memory, assistant, hooks, host }) {
  const models = createModels({
    store, clock, config, llm, ollama, openKeys,
    updateConfig: host.updateConfig, refreshed: host.refreshSessionFacts, openExternal: host.openExternal,
  });
  const chats = new Map(); // id -> AbortController of an answer being streamed

  // Is there a model to talk with, and which one: what her chat opens with.
  async function status() {
    const cfg = config.load(true); // keys may have been edited by hand
    const { provider } = cfg;
    const list = await models.refreshModels();
    if (!list) {
      const { chatError, chatErrorCode } = store.get().ui;
      return { ok: false, error: chatError || 'offline', code: chatErrorCode, provider };
    }
    if (!list.length) return { ok: false, error: 'nomodel', provider };
    const model = models.pickModel();
    llm.warm(provider, model); // loading while you type your first message
    const local = llm.isLocal(provider, cfg, model);
    return { ok: true, provider, model, agent: provider === 'claude', local, warmup: provider === 'ollama' && local };
  }

  // Her answer, streamed to the overlay piece by piece as it comes.
  /** @param {{ id: number, messages: any[] }} request */
  async function send({ id, messages }) {
    const abort = new AbortController();
    chats.set(id, abort);
    try {
      let streamed = false;
      const delta = (/** @type {string} */ text) => { streamed = true; host.sendChatDelta(id, text); };
      const cfg = config.load();
      const text = await models.withFallback(cfg, messages, delta, abort.signal, () => streamed);
      if (cfg.provider === 'claude') memory.save({ claude: llm.claudeMemory() });
      return { ok: true, text };
    } catch (err) {
      const e = /** @type {any} */ (err);
      return { ok: false, error: abort.signal.aborted ? 'stopped' : e.message, code: e.code || null };
    } finally {
      chats.delete(id);
    }
  }

  /** @param {number} id */
  function stop(id) { chats.get(id)?.abort(); }

  /** @param {any[]} history */
  function remember(history) { memory.save({ history }); }

  function forget() {
    llm.resetClaude();
    memory.save({ history: [], claude: null });
    host.sendCommand('forget');
  }

  // From the tray, she says how it went; from her welcome panel (quiet), the panel does.
  /** @param {string} action @param {{ quiet?: boolean }} [opts] */
  function runHooks(action, { quiet = false } = {}) {
    let outcome;
    try {
      const result = action === 'install' ? hooks().install() : hooks().uninstall();
      outcome = { action, ok: true, file: result.file };
    } catch (err) {
      outcome = { action, ok: false, error: /** @type {any} */ (err).message };
    }
    if (!quiet) host.sendCommand('hooks', outcome);
    host.refreshSessionFacts();
    return outcome;
  }

  // The folder the assistant works in: picked, and a new conversation there (hers goes on).
  async function claudeFolder() {
    const folder = await host.chooseFolder(config.load().claudeCwd || host.home());
    if (!folder) return;
    llm.resetClaude();
    memory.save({ claude: null });
    host.updateConfig({ claudeCwd: folder });
  }

  return {
    status, send, stop, remember, forget, runHooks, claudeFolder,
    history: () => memory.read().history || [],
    openOllama: () => host.openExternal(OLLAMA_SITE),
    hooksStatus: () => hooks().status(),
    installHooks: () => runHooks('install', { quiet: true }),
    claudeFound: () => fs.existsSync(path.dirname(hooks().status().file)), // the assistant keeps its settings there
    claudeHelp: () => host.openExternal(assistant().help),
    pickModel: models.pickModel,
    refreshModels: models.refreshModels,
    refreshCloud: models.refreshCloud,
    llmConfig: models.llmConfig,
    signIn: models.signIn,
  };
}

module.exports = { createChat };