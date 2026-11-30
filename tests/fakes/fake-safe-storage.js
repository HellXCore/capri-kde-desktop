'use strict';

// Electron's safeStorage, stood in for. The backend is settable: 'kwallet6' (a real keyring),
// 'basic_text' (the plain-text fallback that still reports encryption available), 'unknown' (none).
// A sealed value carries the backend it was sealed under, so changing the backend makes old values
// undecryptable — exactly what happens when the session keyring changes under a saved key.

function createFakeSafeStorage({ backend = 'kwallet6' } = {}) {
  let current = backend;
  const calls = [];
  return {
    calls,
    setBackend(name) { current = name; },
    isEncryptionAvailable() { calls.push('isEncryptionAvailable'); return current !== 'unknown'; },
    getSelectedStorageBackend() { calls.push('getSelectedStorageBackend'); return current; },
    encryptString(text) {
      calls.push('encryptString');
      if (current === 'unknown') throw new Error('no encryption available');
      return Buffer.from(`${current}|${text}`, 'utf8');
    },
    decryptString(data) {
      calls.push('decryptString');
      const [tag, ...rest] = Buffer.from(data).toString('utf8').split('|');
      if (tag !== current || rest.length === 0) throw new Error('decryption failed');
      return rest.join('|');
    },
  };
}

module.exports = { createFakeSafeStorage };