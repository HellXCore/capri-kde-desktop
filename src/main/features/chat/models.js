'use strict';

// The model catalog her chat answers from: which model is picked, the provider's list, Ollama's
// cloud models and account, and the fallback ladder for a model that is busy, gone or signed out.
// The provider clients and the key opener are handed in; nothing here touches a window.

/** @typedef {import('../types').Store} Store */
/** @typedef {import('../types').Clock} Clock */
/** @typedef {import('../types').ConfigRepo} ConfigRepo */
/** @typedef {import('../types').UpdateConfig} UpdateConfig */

/**
 * @param {{
 *   store: Store, clock: Clock, config: ConfigRepo,
 *   llm: any, ollama: any,
 *   openKeys: (keys: Record<string, string>) => Record<string, string>,
 *   updateConfig: UpdateConfig, refreshed: () => void, openExternal: (url: string) => unknown,
 * }} deps
 */
function createModels({ store, clock, config, llm, ollama, openKeys, updateConfig, refreshed, openExternal }) {
  // The config with its keys opened, as the provider clients take it.
  const llmConfig = (cfg = config.load()) => ({ ...cfg, apiKeys: openKeys(cfg.apiKeys) });

  // The model she talks with: the one picked in her menu if it's still installed, else the first
  // one on this PC (a cloud model only once you pick it).
  function pickModel(cfg = config.load()) {
    const { chatModels } = store.get().ui;
    if (!chatModels?.length) return null;
    if (chatModels.includes(cfg.chatModel)) return cfg.chatModel;
     return chatModels.find((/** @type {string} */ m) => !ollama.isCloud(m)) || chatModels[0];
  }

  async function refreshModels() {
    const cfg = config.load();
    store.update('ui', { chatError: null, chatErrorCode: null });
    const models = await llm.models(cfg.provider, llmConfig(cfg)).catch((/** @type {any} */ err) => {
      store.update('ui', { chatError: err.message, chatErrorCode: err.code || null });
      return null;
    });
    store.update('ui', { chatModels: models });
    refreshed();
    if (cfg.provider === 'ollama' && models) refreshCloud(); // in the background: it asks ollama.com
    return models;
  }

  // One cloud look in flight at a time; the result lives in the store (ui.cloud).
  /** @type {Promise<any> | null} */
  let cloudInFlight = null;
  function refreshCloud(force = false) {
    const cloud = store.get().ui.cloud;
    if (!force && clock.now() - cloud.at < 60000) return cloudInFlight || Promise.resolve(cloud);
    const at = clock.now();
    store.update('ui', { cloud: { ...cloud, at } });
    cloudInFlight = (async () => {
      const account = await ollama.account();
      const free = account?.name ? await ollama.freeModels() : [];
      const next = { at, account, free };
      store.update('ui', { cloud: next });
      refreshed();
      return next;
    })().finally(() => { cloudInFlight = null; });
    return cloudInFlight;
  }

  // The page that links this PC to your Ollama account, then a look every few seconds until you're in.
  async function signIn() {
    const { cloud } = store.get().ui;
    if (!cloud.account?.signin) return;
    openExternal(cloud.account.signin);
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => clock.setTimeout(r, 3000));
      if ((await refreshCloud(true)).account?.name) return;
    }
  }

  // Her answer from the model picked, or from the next one when that one can't: too busy twice in a
  // row, not served anymore, or signed out of Ollama. A model on this PC first; the one that answered
  // is kept for next time.
  /**
   * @param {any} cfg @param {any[]} messages @param {(text: string) => void} send
   * @param {AbortSignal} signal @param {() => boolean} streamed
   */
  async function withFallback(cfg, messages, send, signal, streamed) {
    let model = pickModel(cfg);
    const tried = new Set();
    let busy = 0;
    for (;;) {
      try {
        const text = await llm.chat(cfg.provider, llmConfig(cfg), { model, messages }, send, signal);
        if (model !== pickModel(cfg)) updateConfig({ chatModel: model });
        return text;
      } catch (err) {
        const e = /** @type {any} */ (err);
        if (signal.aborted || streamed() || !['busy', 'gone', 'signin'].includes(e.code)) throw err;
        if (e.code === 'busy' && busy++ === 0) {
          await new Promise((r) => clock.setTimeout(r, 1500)); // usually gone a moment later
          continue;
        }
        tried.add(model);
        /** @type {string[] | null} */
        const chatModels = store.get().ui.chatModels;
        const next = chatModels?.find((m) => !tried.has(m) && !ollama.isCloud(m)) || chatModels?.find((m) => !tried.has(m));
        if (!next || tried.size >= 3) throw err;
        model = next;
        busy = 0;
      }
    }
  }

  return { pickModel, refreshModels, refreshCloud, signIn, llmConfig, withFallback };
}

module.exports = { createModels };