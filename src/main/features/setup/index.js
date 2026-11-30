'use strict';

// Getting her chat going: Ollama and a model fetched with its progress, a provider with its key or
// address, the free cloud models, and an assistant run through Ollama. The legacy setup service,
// the provider clients and the chat feature's model catalog are handed in.

const { availability } = require('../../core/availability');

/** @typedef {import('../types').Store} Store */
/** @typedef {import('../types').ConfigRepo} ConfigRepo */
/** @typedef {import('../types').DesktopShell} DesktopShell */

/**
 * @param {{
 *   store: Store, shell: DesktopShell, config: ConfigRepo,
 *   llm: any, ollama: any, setup: any, chat: any,
 *   secrets: import('../../core/ports').SecretStore,
 *   totalmem: () => number,
 *   host: {
 *     updateConfig: import('../types').UpdateConfig,
 *     sendCommand: import('../types').SendCommand,
 *     progress: (payload: Record<string, unknown>) => void,
 *     openExternal: (url: string) => unknown,
 *   },
 * }} deps
 */
function createSetup({ store, shell, config, llm, ollama, setup, secrets, chat, totalmem, host }) {
  /** @type {AbortController | null} */
  let pulling = null; // the model being fetched
  const features = () => availability(shell.caps(), shell.health.last?.()?.state || 'idle');

  // A model fetched with Ollama (a cloud one is only a small file), then her chat on it.
  /** @param {string} name @param {(p: any) => void} [onProgress] @param {AbortSignal} [signal] */
  async function fetchModel(name, onProgress, signal) {
    await setup.pullModel(name, onProgress, signal);
    host.updateConfig({ provider: 'ollama' });
    await chat.refreshModels();
    const model = store.get().ui.chatModels?.find((/** @type {string} */ m) => m === name || m.startsWith(`${name}:`));
    if (model) host.updateConfig({ chatModel: model });
    return model;
  }

  /** @param {string} name */
  async function pull(name) {
    if (!setup.MODELS.some((/** @type {{ name: string }} */ m) => m.name === name) && !store.get().ui.cloud.free.includes(name)) return { ok: false, error: 'unknown model' };
    pulling?.abort();
    const abort = new AbortController();
    pulling = abort;
    try {
      const model = await fetchModel(name, (p) => host.progress({ kind: 'pull', ...p }), abort.signal);
      return { ok: true, model };
    } catch (err) {
      return { ok: false, error: abort.signal.aborted ? 'stopped' : /** @type {any} */ (err).message };
    } finally {
      if (pulling === abort) pulling = null;
    }
  }

  // Who answers her chat, with its key or address if it needs one: saved, tried, and undone if it fails.
  /** @param {{ provider: string, key?: string, url?: string }} choice */
  async function use({ provider, key, url }) {
    if (!llm.PROVIDERS[provider]) return { ok: false, error: 'unknown provider' };
    const before = config.load();
    /** @type {Record<string, any>} */
    const patch = { provider };
    if (key) {
      const sealed = secrets.seal(String(key).trim());
      if (!sealed.ok) return { ok: false, error: sealed.reason }; // no keyring: nothing written, no plain text
      patch.apiKeys = { ...before.apiKeys, [provider]: sealed.sealed };
    }
    if (url) patch.customUrl = String(url).trim();
    host.updateConfig(patch);
    const models = await chat.refreshModels();
    if (models?.length) return { ok: true, model: chat.pickModel() };
    const error = models ? 'no model' : store.get().ui.chatError || 'offline';
    host.updateConfig({ provider: before.provider, apiKeys: before.apiKeys, customUrl: before.customUrl });
    await chat.refreshModels();
    return { ok: false, error };
  }

  /** @param {string} provider */
  async function pickProvider(provider) {
    host.updateConfig({ provider });
    await chat.refreshModels();
    if (store.get().ui.chatErrorCode) host.sendCommand('setupKey'); // it needs a key or an address: she asks for it
  }

  return {
    fetchModel, pull, use, pickProvider,
    cancel: () => pulling?.abort(),
    // the free cloud models too, when Ollama is up and you're signed in to it
    info: async () => {
      const { free } = (await ollama.models().catch(() => null)) ? await chat.refreshCloud() : { free: [] };
      return { models: setup.MODELS, cloud: free, ram: totalmem(), keyed: Object.keys(setup.KEY_PAGES) };
    },
    ollamaState: () => setup.ollamaState(),
    install: () => (features().ollamaInstall
      ? setup.installOllama((/** @type {string} */ line) => host.progress({ kind: 'install', line }))
      : { ok: false, unsupported: true }),
    start: async () => {
      const res = await setup.startOllama();
      await chat.refreshModels();
      return res;
    },
    keyPage: (/** @type {string} */ provider) => setup.KEY_PAGES[provider] && host.openExternal(setup.KEY_PAGES[provider]),
    launchIntegration: (/** @type {string} */ integration) => (features().ollamaLaunch ? setup.launchThroughOllama(integration) : { ok: false, unsupported: true }),
  };
}

module.exports = { createSetup };