'use strict';

// The setup feature on fakes: fetching a model (progress, cancel, the switch to Ollama), choosing a
// provider (kept or rolled back), the gates the platform's report puts on install and launching.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSetup } = require('../src/main/features/setup');
const { createStore } = require('../src/main/core/store');
const { createFakeClock } = require('./fakes/fake-clock');
const { createFakeShell } = require('./fakes/fake-shell');

function make({ models = [{ name: 'm1' }, { name: 'm2' }], pullModel, secrets } = {}) {
  const clock = createFakeClock();
  const store = createStore({
    config: {}, session: {},
    ui: { chatModels: ['m1'], chatError: null, chatErrorCode: null, cloud: { at: 0, account: null, free: ['beam:cloud'] } },
  });
  let config = { provider: 'ollama', apiKeys: {}, customUrl: '' };
  const calls = { patches: [], progress: [], commands: [], external: [], pulled: [], refreshed: 0 };
  const setupMod = {
    MODELS: models, KEY_PAGES: { groq: 'https://groq' },
    pullModel: pullModel || (async (name, onProgress) => { calls.pulled.push(name); onProgress?.({ completed: 1, total: 2 }); }),
    ollamaState: async () => ({ running: true, installed: true, models: ['m1'], canInstall: false }),
    installOllama: async () => ({ ok: true }),
    startOllama: async () => ({ ok: true }),
    launchThroughOllama: async (i) => ({ ok: true, i }),
  };
  const chat = {
    refreshModels: async () => { calls.refreshed += 1; return store.get().ui.chatModels; },
    pickModel: () => store.get().ui.chatModels?.[0] || null,
    refreshCloud: async () => store.get().ui.cloud,
  };
  const fake = createFakeShell();
  const host = {
    // saving rebinds the config, as the repository does: `before` in use() must keep the old values
    updateConfig: (patch) => { calls.patches.push(patch); config = { ...config, ...patch }; },
    sendCommand: (n, p) => calls.commands.push([n, p]),
    progress: (p) => calls.progress.push(p),
    openExternal: (u) => calls.external.push(u),
  };
  const feature = createSetup({
    store, shell: fake.shell, config: { load: () => config },
    llm: { PROVIDERS: { ollama: { label: 'Ollama' }, openai: { label: 'OpenAI', env: 'K' } } },
    ollama: { models: async () => ['m1'] }, setup: setupMod,
    secrets: secrets || { seal: (k) => ({ ok: true, sealed: `enc:${k}` }) },
    chat, totalmem: () => 16e9, host,
  });
  return { feature, store, clock, calls, fake, setChatModels: (list) => store.update('ui', { chatModels: list }) };
}

test('setup: pulling a model fetches it, switches to Ollama and picks it', async () => {
  const m = make();
  m.setChatModels(['m1:latest']);
  const res = await m.feature.pull('m1');
  assert.deepEqual(res, { ok: true, model: 'm1:latest' });
  assert.deepEqual(m.calls.pulled, ['m1']);
  assert.deepEqual(m.calls.patches, [{ provider: 'ollama' }, { chatModel: 'm1:latest' }]);
  assert.ok(m.calls.progress.some((p) => p.kind === 'pull' && p.completed === 1));
});

test('setup: an unknown model is refused; a free cloud one is allowed', async () => {
  const m = make();
  assert.deepEqual(await m.feature.pull('nope'), { ok: false, error: 'unknown model' });
  m.setChatModels(['beam:cloud']);
  assert.equal((await m.feature.pull('beam:cloud')).ok, true);
});

test('setup: cancel stops the pull in flight', async () => {
  const m = make({ pullModel: (name, onProgress, signal) => new Promise((res, rej) => {
    signal.addEventListener('abort', () => rej(new Error('aborted')));
  }) });
  const p = m.feature.pull('m1');
  await new Promise((r) => setImmediate(r));
  m.feature.cancel();
  assert.deepEqual(await p, { ok: false, error: 'stopped' });
});

test('setup: use keeps the provider when its models answer, rolls back when they do not', async () => {
  const ok = make();
  assert.deepEqual(await ok.feature.use({ provider: 'openai', key: 'sk-12345678' }), { ok: true, model: 'm1' });
  assert.deepEqual(ok.calls.patches[0], { provider: 'openai', apiKeys: { openai: 'enc:sk-12345678' } });

  const bad = make();
  bad.store.update('ui', { chatModels: null, chatError: 'offline' });
  assert.deepEqual(await bad.feature.use({ provider: 'openai', key: 'sk-12345678' }), { ok: false, error: 'offline' });
  assert.deepEqual(bad.calls.patches.at(-1), { provider: 'ollama', apiKeys: {}, customUrl: '' });
  assert.deepEqual(await bad.feature.use({ provider: 'skynet' }), { ok: false, error: 'unknown provider' });
});

test('setup: a key with no keyring is refused, nothing written and no provider switch', async () => {
  const m = make({ secrets: { seal: () => ({ ok: false, reason: 'no-keyring' }) } });
  assert.deepEqual(await m.feature.use({ provider: 'openai', key: 'sk-12345678' }), { ok: false, error: 'no-keyring' });
  assert.deepEqual(m.calls.patches, []); // nothing written, no plain text
});

test('setup: picking a provider refreshes its models and asks for a key when it needs one', async () => {
  const m = make();
  m.store.update('ui', { chatErrorCode: 'nokey' });
  await m.feature.pickProvider('openai');
  assert.deepEqual(m.calls.patches, [{ provider: 'openai' }]);
  assert.ok(m.calls.commands.some(([n]) => n === 'setupKey'));
});

test('setup: install is unsupported here; launching an integration goes through Ollama', async () => {
  const m = make();
  assert.deepEqual(m.feature.install(), { ok: false, unsupported: true });
  assert.deepEqual(await m.feature.launchIntegration('claude'), { ok: true, i: 'claude' });
  m.feature.keyPage('groq');
  assert.deepEqual(m.calls.external, ['https://groq']);
});

test('setup: info lists the models, the free cloud ones, the memory and the key pages', async () => {
  const m = make();
  const info = await m.feature.info();
  assert.deepEqual(info.models, [{ name: 'm1' }, { name: 'm2' }]);
  assert.deepEqual(info.cloud, ['beam:cloud']);
  assert.equal(info.ram, 16e9);
  assert.deepEqual(info.keyed, ['groq']);
});