'use strict';

// The chat feature on fakes: the fallback ladder (busy → retry → next model), the status her chat
// opens with, the memory, stopping an answer, and the assistant's hooks. No Electron, no provider.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createChat } = require('../src/main/features/chat');
const { createStore } = require('../src/main/core/store');
const { createFakeClock } = require('./fakes/fake-clock');

const flush = () => new Promise((r) => setImmediate(r));

function make({ cfg = {}, models = ['m1', 'm2'], llmChat } = {}) {
  const clock = createFakeClock();
  const store = createStore({
    config: {}, session: {},
    ui: { chatModels: models, chatError: null, chatErrorCode: null, cloud: { at: 0, account: null, free: [] } },
  });
  let config = { provider: 'ollama', chatModel: 'm1', apiKeys: {}, claudeCwd: null, ...cfg };
  const calls = { warm: [], commands: [], deltas: [], patches: [], memory: [], external: [], refreshed: 0 };
  const llm = {
    chat: llmChat || (async () => 'hi'),
    models: async () => models,
    warm: (p, m) => calls.warm.push([p, m]),
    isLocal: () => true,
    resetClaude: () => calls.commands.push(['resetClaude']),
    claudeMemory: () => ({ session: 's' }),
    PROVIDERS: { ollama: { label: 'Ollama' }, openai: { label: 'OpenAI', env: 'OPENAI_API_KEY' } },
  };
  const ollama = { isCloud: (m) => /cloud/.test(m || ''), canSee: async () => true, account: async () => null, freeModels: async () => [] };
  const hooks = {
    status: () => ({ installed: true, file: '/home/u/.claude/settings.json' }),
    install: () => ({ file: 'f' }), uninstall: () => ({ file: 'f' }),
  };
  const host = {
    updateConfig: (patch) => { calls.patches.push(patch); config = { ...config, ...patch }; },
    sendCommand: (name, payload) => calls.commands.push([name, payload]),
    sendChatDelta: (id, text) => calls.deltas.push([id, text]),
    refreshSessionFacts: () => { calls.refreshed += 1; },
    openExternal: (url) => calls.external.push(url),
    chooseFolder: async () => '/picked',
    home: () => '/home/u',
  };
  const chat = createChat({
    store, clock, config: { load: () => config }, llm, ollama, openKeys: (k) => k,
    fs: { existsSync: () => true },
    memory: { read: () => ({ history: ['h'] }), save: (p) => calls.memory.push(p) },
    assistant: () => ({ id: 'claude', help: 'https://help' }), hooks: () => hooks, host,
  });
  return { chat, store, clock, calls };
}

test('chat: busy once retries the same model after a wait, then answers', async () => {
  let n = 0;
  const m = make({ llmChat: async () => { if (n++ === 0) throw Object.assign(new Error('busy'), { code: 'busy' }); return 'hi'; } });
  const p = m.chat.send({ id: 1, messages: [] });
  await flush();
  m.clock.advance(1500);
  assert.deepEqual(await p, { ok: true, text: 'hi' });
  assert.equal(n, 2);
});

test('chat: busy twice moves to the next local model and keeps it', async () => {
  const tried = [];
  const m = make({ llmChat: async (p, c, { model }) => {
    tried.push(model);
    if (model === 'm1') throw Object.assign(new Error('busy'), { code: 'busy' });
    return 'from m2';
  } });
  const p = m.chat.send({ id: 1, messages: [] });
  await flush();
  m.clock.advance(1500);
  const res = await p;
  assert.deepEqual(tried, ['m1', 'm1', 'm2']);
  assert.equal(res.text, 'from m2');
  assert.deepEqual(m.calls.patches, [{ chatModel: 'm2' }]);
});

test('chat: a cloud model is left last; a gone model is skipped without a wait', async () => {
  const tried = [];
  const m = make({
    cfg: { chatModel: 'beam:cloud' }, models: ['beam:cloud', 'm2'],
    llmChat: async (p, c, { model }) => {
      tried.push(model);
      if (model === 'beam:cloud') throw Object.assign(new Error('busy'), { code: 'busy' });
      return 'local';
    },
  });
  const p = m.chat.send({ id: 1, messages: [] });
  await flush();
  m.clock.advance(1500);
  assert.equal((await p).text, 'local');
  assert.deepEqual(tried, ['beam:cloud', 'beam:cloud', 'm2']);

  const gone = [];
  const g = make({ llmChat: async (p, c, { model }) => {
    gone.push(model);
    if (model === 'm1') throw Object.assign(new Error('gone'), { code: 'gone' });
    return 'ok';
  } });
  assert.equal((await g.chat.send({ id: 1, messages: [] })).ok, true);
  assert.deepEqual(gone, ['m1', 'm2']); // no retry wait for 'gone'
});

test('chat: an unknown error is reported, not retried', async () => {
  const m = make({ llmChat: async () => { throw new Error('boom'); } });
  assert.deepEqual(await m.chat.send({ id: 1, messages: [] }), { ok: false, error: 'boom', code: null });
});

test('chat: stop aborts the answer in flight', async () => {
  const m = make({ llmChat: (p, c, req, send, signal) => new Promise((res, rej) => {
    signal.addEventListener('abort', () => rej(new Error('aborted')));
  }) });
  const p = m.chat.send({ id: 7, messages: [] });
  await flush();
  m.chat.stop(7);
  assert.deepEqual(await p, { ok: false, error: 'stopped', code: null });
});

test('chat: status says offline / nomodel / ready, and warms the picked model', async () => {
  const off = make({ models: null });
  assert.deepEqual(await off.chat.status(), { ok: false, error: 'offline', code: null, provider: 'ollama' });
  const empty = make({ models: [] });
  assert.deepEqual(await empty.chat.status(), { ok: false, error: 'nomodel', provider: 'ollama' });
  const ready = make({ models: ['m1'] });
  const st = await ready.chat.status();
  assert.equal(st.ok, true);
  assert.equal(st.model, 'm1');
  assert.deepEqual(ready.calls.warm, [['ollama', 'm1']]);
});

test('chat: forget resets the assistant session, empties the memory, tells the overlay', () => {
  const m = make();
  m.chat.forget();
  assert.ok(m.calls.commands.some(([n]) => n === 'resetClaude'));
  assert.deepEqual(m.calls.memory, [{ history: [], claude: null }]);
  assert.ok(m.calls.commands.some(([n]) => n === 'forget'));
});

test('chat: hooks install reports to the overlay unless quiet, and refreshes the facts', () => {
  const m = make();
  assert.deepEqual(m.chat.runHooks('install'), { action: 'install', ok: true, file: 'f' });
  assert.ok(m.calls.commands.some(([n, p]) => n === 'hooks' && p.ok));
  assert.equal(m.calls.refreshed, 1);
  m.chat.installHooks(); // quiet: no command
  assert.equal(m.calls.commands.filter(([n]) => n === 'hooks').length, 1);
  assert.equal(m.chat.claudeFound(), true);
});