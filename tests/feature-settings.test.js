'use strict';

// The settings feature with the real patch rules and defaults: refusals field by field, strict
// saves, the effects (a screen move, asking before watching, a new assistant/provider), keys, reset.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSettings } = require('../src/main/features/settings');
const { createStore } = require('../src/main/core/store');
const { createFakeShell } = require('./fakes/fake-shell');
const { DEFAULTS } = require('../src/main/core/config');
const patch = require('../src/main/settings-patch');

function make({ cfg = {}, updateConfig, models = ['m1'], secrets } = {}) {
  const store = createStore({
    config: {}, session: {},
    ui: { chatModels: models, chatError: null, chatErrorCode: null, cloud: { at: 0, account: null, free: [] } },
  });
  let config = { ...DEFAULTS, ...cfg };
  const calls = { patches: [], commands: [], settingsUpdate: 0, refreshed: 0, autostart: [], refit: 0, modelsRefreshed: 0 };
  const fake = createFakeShell();
  const host = {
    // saving rebinds the config, as the repository does: a snapshot taken before it keeps its values
    updateConfig: updateConfig || ((p, opts) => { calls.patches.push([p, opts]); config = { ...config, ...p }; }),
    sendCommand: (n, p) => calls.commands.push([n, p]),
    refreshSessionFacts: () => { calls.refreshed += 1; },
    settingsUpdate: () => { calls.settingsUpdate += 1; },
    targetDisplay: () => ({ id: 7 }),
    displays: () => [{ id: 7 }, { id: 9 }],
    setAutostart: (on) => calls.autostart.push(on),
    refit: () => { calls.refit += 1; },
  };
  const feature = createSettings({
    store, shell: fake.shell, config: { load: () => config, DEFAULTS },
    log: { error: () => {}, warn: () => {} }, patch,
    llm: { PROVIDERS: { ollama: {}, openai: { env: 'K' } } },
    chat: { refreshModels: async () => { calls.modelsRefreshed += 1; return models; } },
    secrets: secrets || { seal: (k) => ({ ok: true, sealed: `enc:${k}` }) },
    langs: ['en', 'fr'], assistants: ['claude', 'codex'], host,
  });
  return { feature, calls, fake };
}

test('settings: an invalid patch is refused field by field, the window redrawn', () => {
  const m = make();
  assert.deepEqual(m.feature.apply({ volume: 9 }), { ok: false, error: 'invalid', fields: { volume: 'range' } });
  assert.equal(m.calls.settingsUpdate, 1);
  assert.deepEqual(m.calls.patches, []);
});

test('settings: a valid patch is saved strictly; a failed write is a save error', () => {
  const m = make();
  assert.deepEqual(m.feature.apply({ volume: 0.5 }), { ok: true, status: 'saved' });
  assert.deepEqual(m.calls.patches, [[{ volume: 0.5 }, { strict: true }]]);
  const bad = make({ updateConfig: () => { throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); } });
  assert.deepEqual(bad.feature.apply({ volume: 0.5 }), { ok: false, error: 'save', code: 'ENOSPC' });
  assert.equal(bad.calls.settingsUpdate, 1);
});

test('settings: moving screens, asking before watching, a new assistant, a new provider', () => {
  const m = make();
  assert.equal(m.feature.apply({ displayId: 9 }).status, 'moving');
  assert.ok(m.calls.commands.some(([n, p]) => n === 'goScreen' && p.id === 9));
  assert.equal(m.feature.apply({ watchScreen: true }).status, 'asks');
  assert.ok(m.calls.commands.some(([n, p]) => n === 'watchScreen' && p.on === true));
  assert.equal(m.feature.apply({ assistant: 'codex' }).status, 'saved');
  assert.ok(m.calls.commands.some(([n]) => n === 'assistantChanged'));
  m.feature.apply({ provider: 'openai' });
  assert.equal(m.calls.modelsRefreshed, 1);
});

test('settings: autostart is refused while the platform cannot do it', () => {
  const m = make();
  assert.deepEqual(m.feature.apply({ autostart: true }), { ok: false, error: 'invalid', fields: { autostart: 'unsupported' } });
});

test('settings: a key is checked, sealed and saved; the current provider\'s models are tried with it', async () => {
  const m = make({ cfg: { provider: 'openai' } });
  assert.deepEqual(await m.feature.saveKey({ provider: 'openai', key: 'short' }), { ok: false, field: 'format' });
  assert.deepEqual(await m.feature.saveKey({ provider: 'openai', key: 'sk-12345678' }), { ok: true, status: 'keySaved' });
  assert.deepEqual(m.calls.patches[0][0], { apiKeys: { openai: 'enc:sk-12345678' } });
  assert.equal(m.calls.modelsRefreshed, 1);
  // a key for another provider is saved without trying models
  const other = make({ cfg: { provider: 'ollama' } });
  assert.deepEqual(await other.feature.saveKey({ provider: 'openai', key: 'sk-12345678' }), { ok: true, status: 'keySaved' });
  assert.equal(other.calls.modelsRefreshed, 0);
});

test('settings: a saved key whose provider did not answer says so on the field', async () => {
  const m = make({ cfg: { provider: 'openai' }, models: [] });
  assert.deepEqual(await m.feature.saveKey({ provider: 'openai', key: 'sk-12345678' }), { ok: true, status: 'keySaved', field: 'rejected' });
});

test('settings: a key with no keyring is refused explicitly, nothing written', async () => {
  const m = make({ cfg: { provider: 'openai' }, secrets: { seal: () => ({ ok: false, reason: 'no-keyring' }) } });
  assert.deepEqual(await m.feature.saveKey({ provider: 'openai', key: 'sk-12345678' }), { ok: false, error: 'save', code: 'no-keyring' });
  assert.deepEqual(m.calls.patches, []); // nothing written, no plain text
});

test('settings: reset puts back only its own keys, and refits when the screen changes', () => {
  const m = make({ cfg: { displayId: 9, volume: 0.2, memories: ['cats'] } });
  assert.deepEqual(m.feature.reset(), { ok: true, status: 'resetDone' });
  const [p] = m.calls.patches[0];
  assert.equal(p.displayId, null);
  assert.equal(p.volume, DEFAULTS.volume);
  assert.equal('memories' in p, false);
  assert.equal(m.calls.refit, 1);
  assert.equal(m.calls.refreshed, 1);
  assert.ok(m.calls.commands.some(([n]) => n === 'screens'));
});