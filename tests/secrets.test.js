'use strict';

// The secret store on a FakeSafeStorage: the three refusals that must never be silent — the
// basic_text backend (plain text reporting as encryption), a keyring change under a saved key, and
// a corrupted value. Plus the round trip and the legacy plain-text read.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSecretStore } = require('../src/main/core/secrets');
const { createFakeSafeStorage } = require('./fakes/fake-safe-storage');

function make({ backend } = {}) {
  const safeStorage = createFakeSafeStorage(backend ? { backend } : {});
  const lines = [];
  const log = {};
  for (const level of ['debug', 'info', 'warn', 'error']) log[level] = (m) => lines.push([level, m]);
  return { store: createSecretStore({ safeStorage, log }), safeStorage, lines };
}

test('seal/open: a key round-trips through the keyring, sealed with the enc: prefix', () => {
  const m = make();
  const sealed = m.store.seal('sk-secret-123');
  assert.equal(sealed.ok, true);
  assert.match(sealed.sealed, /^enc:/);
  assert.equal(sealed.sealed.includes('sk-secret-123'), false); // never plain text
  assert.deepEqual(m.store.open(sealed.sealed), { ok: true, key: 'sk-secret-123' });
});

test('seal: the basic_text backend is no keyring, even though encryption reports available', () => {
  const m = make({ backend: 'basic_text' });
  assert.equal(m.safeStorage.isEncryptionAvailable(), true); // the trap: available but plain text
  assert.deepEqual(m.store.seal('sk-secret-123'), { ok: false, reason: 'no-keyring' });
  assert.equal(m.safeStorage.calls.includes('encryptString'), false); // nothing encrypted, nothing written
});

test('seal: no encryption at all is no keyring', () => {
  const m = make({ backend: 'unknown' });
  assert.deepEqual(m.store.seal('sk-secret-123'), { ok: false, reason: 'no-keyring' });
});

test('open: a keyring change under a saved key is unreadable, never an empty string', () => {
  const m = make();
  const { sealed } = m.store.seal('sk-secret-123');
  m.safeStorage.setBackend('kwallet5'); // the session keyring changed
  assert.deepEqual(m.store.open(sealed), { ok: false, reason: 'unreadable' });
});

test('open: a corrupted value is unreadable', () => {
  const m = make();
  assert.deepEqual(m.store.open('enc:not-a-real-blob'), { ok: false, reason: 'unreadable' });
  assert.deepEqual(m.store.open('enc:'), { ok: false, reason: 'unreadable' });
});

test('open: a legacy plain-text value stays readable; a missing one is empty', () => {
  const m = make();
  assert.deepEqual(m.store.open('sk-legacy-plain'), { ok: true, key: 'sk-legacy-plain' });
  assert.deepEqual(m.store.open(undefined), { ok: true, key: '' });
  assert.deepEqual(m.store.open(''), { ok: true, key: '' });
});

test('openAll: readable keys pass, unreadable ones are omitted and logged by id, never by value', () => {
  const m = make();
  const stale = m.store.seal('sk-stale-key').sealed;   // sealed under kwallet6
  m.safeStorage.setBackend('kwallet5');
  const good = m.store.seal('sk-good-key').sealed;     // sealed under kwallet5
  const keys = m.store.openAll({ openai: good, groq: stale, gemini: 'sk-legacy-plain' });
  assert.deepEqual(keys, { openai: 'sk-good-key', gemini: 'sk-legacy-plain' });
  assert.ok(m.lines.some(([l, msg]) => l === 'warn' && /groq/.test(msg) && /unreadable/.test(msg)));
  assert.equal(m.lines.some(([, msg]) => msg.includes('sk-stale-key')), false); // no key material in the log
});

test('the factory refuses a safeStorage missing a call', () => {
  assert.throws(() => createSecretStore({ safeStorage: {} }), TypeError);
});