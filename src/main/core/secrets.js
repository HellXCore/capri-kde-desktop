'use strict';

// The secret store: API keys sealed through the session keyring, never silently in plain text.
// Electron's safeStorage is injected (a fake stands in in tests), so this runs under `node --test`
// without Electron. Two refusals are explicit, never papered over:
//   seal -> { ok:false, reason:'no-keyring' }  when there is no real keyring to seal with.
//          `basic_text` "encrypts" with a hardcoded password — plain text with extra steps — so it
//          counts as no keyring even when isEncryptionAvailable() says yes. The caller (the UI)
//          decides what to do; nothing is written here.
//   open -> { ok:false, reason:'unreadable' }  when a sealed value cannot be decrypted (the keyring
//          changed, or the value is corrupted). Never an empty string pretending the key is absent.
// Legacy plain-text values (no `enc:` prefix) stay readable: reading them is not the defect, writing
// new ones is.

const PREFIX = 'enc:';
const PLAINTEXT_BACKEND = 'basic_text';

/**
 * @param {{ safeStorage: import('./ports').SafeStorage, log?: import('./ports').Logger }} o
 * @returns {import('./ports').SecretStore}
 */
function createSecretStore({ safeStorage, log = console }) {
  if (!safeStorage
    || typeof safeStorage.isEncryptionAvailable !== 'function'
    || typeof safeStorage.getSelectedStorageBackend !== 'function'
    || typeof safeStorage.encryptString !== 'function'
    || typeof safeStorage.decryptString !== 'function') {
    throw new TypeError('createSecretStore: a safeStorage with the four calls is required');
  }

  // A real keyring to seal with: encryption available AND not the plain-text fallback backend.
  const secure = () => safeStorage.isEncryptionAvailable()
    && safeStorage.getSelectedStorageBackend() !== PLAINTEXT_BACKEND;

  /** @param {string} key @returns {import('./ports').SealResult} */
  const seal = (key) => {
    if (!secure()) return { ok: false, reason: 'no-keyring' };
    try {
      return { ok: true, sealed: PREFIX + safeStorage.encryptString(key).toString('base64') };
    } catch (err) {
      // The keyring said yes a moment ago and now refuses (locked, gone): still no plain text.
      log.warn(`seal: the keyring refused to encrypt (${err instanceof Error ? err.message : String(err)})`);
      return { ok: false, reason: 'no-keyring' };
    }
  };

  /** @param {unknown} stored @returns {import('./ports').OpenResult} */
  const open = (stored) => {
    if (typeof stored !== 'string' || !stored.startsWith(PREFIX)) {
      return { ok: true, key: typeof stored === 'string' ? stored : '' }; // legacy plain text: readable
    }
    try {
      return { ok: true, key: safeStorage.decryptString(Buffer.from(stored.slice(PREFIX.length), 'base64')) };
    } catch {
      return { ok: false, reason: 'unreadable' }; // keyring changed or value corrupted: said, not hidden
    }
  };

  // The readable keys, for the provider clients. An unreadable one is omitted (the provider then
  // asks for it again) and logged by provider id — never its value.
  /** @param {Record<string, unknown>} apiKeys @returns {Record<string, string>} */
  const openAll = (apiKeys = {}) => Object.fromEntries(Object.entries(apiKeys).flatMap(([id, value]) => {
    const result = open(value);
    if (result.ok) return [[id, result.key]];
    log.warn(`key for ${id} is unreadable (keyring changed or value corrupted); treated as absent`);
    return [];
  }));

  return { seal, open, openAll };
}

module.exports = { createSecretStore };