'use strict';

// What her settings window may change: checked key by key, saved strictly (on disk or not at all),
// and what isn't a config key is done as an effect (a system setting, her walk to a screen, her
// asking first). The patch rules, the key sealer and the window callbacks are handed in.

const { availability } = require('../../core/availability');

/** @typedef {import('../types').Store} Store */
/** @typedef {import('../types').ConfigRepo} ConfigRepo */
/** @typedef {import('../types').DesktopShell} DesktopShell */
/** @typedef {import('../types').Logger} Logger */

/**
 * @param {{
 *   store: Store, shell: DesktopShell, config: ConfigRepo, log: Logger,
 *   patch: any, llm: any, chat: any,
 *   secrets: import('../../core/ports').SecretStore,
 *   langs: string[], assistants: string[],
 *   host: {
 *     updateConfig: import('../types').UpdateConfig,
 *     sendCommand: import('../types').SendCommand,
 *     refreshSessionFacts: () => void,
 *     settingsUpdate: () => void,
 *     targetDisplay: () => any,
 *     displays: () => any[],
 *     setAutostart: (on: boolean) => void,
 *     refit: () => void,
 *   },
 * }} deps
 */
function createSettings({ store, shell, config, log, patch, llm, chat, secrets, langs, assistants, host }) {
  const features = () => availability(shell.caps(), shell.health.last?.()?.state || 'idle');

  // What the window may pick from right now (the patch rules check against it).
  function context() {
    return {
      langs,
      providers: Object.keys(llm.PROVIDERS),
      assistants,
      models: store.get().ui.chatModels,
      displays: host.displays().map((d) => d.id),
      features: features(),
    };
  }

  // A change from her settings window: checked, saved like her menu's, then the effects. On a
  // refusal or a failed write the window is sent the view as it really is, and told why.
  /** @param {any} input */
  function apply(input) {
    const checked = patch.checkPatch(input, context());
    if (!checked.ok) {
      host.settingsUpdate();
      return { ok: false, error: 'invalid', fields: checked.fields };
    }
    const cfg = config.load();
    const { patch: configPatch, effects } = patch.toConfig(checked.values, cfg);
    try {
      if (Object.keys(configPatch).length) host.updateConfig(configPatch, { strict: true });
    } catch (err) {
      const e = /** @type {any} */ (err);
      log.error(`settings not saved: ${e.code || e.message}`);
      host.settingsUpdate();
      return { ok: false, error: 'save', code: e.code || null };
    }
    let status = 'saved';
    if ('autostart' in effects) {
      try {
        host.setAutostart(effects.autostart);
      } catch (err) {
        host.settingsUpdate();
        return { ok: false, error: 'save', code: /** @type {any} */ (err).code || null };
      }
      host.refreshSessionFacts();
    }
    if ('screen' in effects && effects.screen !== host.targetDisplay().id) {
      host.sendCommand('goScreen', { id: effects.screen }); // she goes there herself; saved once she's there
      status = 'moving';
    }
    if ('watchScreen' in effects && effects.watchScreen !== Boolean(cfg.watchScreen)) {
      host.sendCommand('watchScreen', { on: effects.watchScreen }); // she asks first, then saves it
      if (effects.watchScreen && !cfg.lookAsked) status = 'asks';
    }
    if (effects.assistantChanged) host.sendCommand('assistantChanged');
    // its models (or the new address's), in the window and the menu once known
    if ('provider' in configPatch || 'customUrl' in configPatch) chat.refreshModels().catch(() => {});
    return { ok: true, status };
  }

  // A new API key: checked, sealed and saved. Never sent back, never logged; the window only learns
  // that a key is saved. For the provider in use, its models are fetched with it.
  /** @param {any} input */
  async function saveKey(input) {
    const { provider, key } = input || {};
    const keyed = Object.entries(llm.PROVIDERS).filter(([, p]) => p.env).map(([id]) => id);
    const checked = patch.checkKey(provider, key, keyed);
    if (!checked.ok) return { ok: false, field: checked.field };
    const sealed = secrets.seal(checked.key);
    if (!sealed.ok) {
      // No real keyring: refuse explicitly, write nothing. The window shows the code; the UI decides.
      log.warn(`key not saved: ${sealed.reason}`);
      return { ok: false, error: 'save', code: sealed.reason };
    }
    const before = config.load();
    try {
      host.updateConfig({ apiKeys: { ...before.apiKeys, [provider]: sealed.sealed } }, { strict: true });
    } catch (err) {
      const e = /** @type {any} */ (err);
      log.error(`key not saved: ${e.code || 'write failed'}`);
      host.settingsUpdate();
      return { ok: false, error: 'save', code: e.code || null };
    }
    if (provider !== before.provider) return { ok: true, status: 'keySaved' };
    const models = await chat.refreshModels().catch(() => null);
    // saved either way; the field says when the service didn't answer with it
    return models?.length ? { ok: true, status: 'keySaved' } : { ok: true, status: 'keySaved', field: 'rejected' };
  }

  // "Reset settings": only the reset keys go back to their defaults.
  function reset() {
    const before = config.load();
    try {
      host.updateConfig(patch.resetPatch(config.DEFAULTS), { strict: true });
    } catch (err) {
      const e = /** @type {any} */ (err);
      log.error(`settings not reset: ${e.code || e.message}`);
      host.settingsUpdate();
      return { ok: false, error: 'save', code: e.code || null };
    }
    if (before.displayId !== config.DEFAULTS.displayId) {
      // back on the main screen: her window there, and she learns of it
      host.refit();
      host.refreshSessionFacts();
      host.sendCommand('screens');
    }
    return { ok: true, status: 'resetDone' };
  }

  return { apply, saveKey, reset };
}

module.exports = { createSettings };