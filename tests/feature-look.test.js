'use strict';

// The look feature on fakes: the picture goes through the shell and is spent once, the noai /
// novision branches, the busy retry, the buffer normalisation, the processor share. No Electron.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLook } = require('../src/main/features/look');
const { createStore } = require('../src/main/core/store');
const { createFakeClock } = require('./fakes/fake-clock');

const flush = () => new Promise((r) => setImmediate(r));

// The target screen in the port's shape: what host.shellDisplay hands the shell.
const DISPLAY = { id: 7, bounds: { x: 0, y: 0, w: 1920, h: 1080 }, workArea: { x: 0, y: 0, w: 1920, h: 1040 }, scale: 1 };

function make({ provider = 'ollama', canSee = true, shot, width = 800, llmChat, models = ['m1'], cpus } = {}) {
  const clock = createFakeClock();
  const store = createStore({
    config: {}, session: {},
    ui: { chatModels: models, chatError: null, chatErrorCode: null, cloud: { at: 0, account: null, free: [] } },
  });
  const config = { provider, chatModel: 'm1', apiKeys: {} };
  const calls = { shots: [], chat: [], resized: [] };
  const image = {
    getSize: () => ({ width }),
    resize: (o) => { calls.resized.push(o); return image; },
    toJPEG: () => Buffer.from('jpg'),
  };
  const shell = {
    os: { screenshot: async (o) => { calls.shots.push(o); return shot === undefined ? image : shot; } },
    caps: () => ({ screenshot: [] }),
    health: { last: () => ({ state: 'ready' }) },
  };
  const llm = {
    chat: llmChat || (async (p, c, req) => { calls.chat.push([p, c, req]); return 'looks nice'; }),
    PROVIDERS: { ollama: { label: 'Ollama' }, openai: { label: 'OpenAI' } },
    isLocal: () => true,
  };
  const ollama = { canSee: async () => canSee, isCloud: () => false };
  const chat = { pickModel: () => models[0] || null, refreshModels: async () => models, llmConfig: (c) => c };
  const look = createLook({
    store, captureScreen: (o) => shell.os.screenshot(o), clock, config: { load: () => config }, llm, ollama, chat,
    nativeImage: { createFromBuffer: () => image },
    host: {
      shellDisplay: () => DISPLAY, displays: () => [DISPLAY],
      cpus: cpus || (() => [{ times: { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 } }]),
    },
  });
  return { look, calls, clock };
}

test('look: snap asks the shell for her screen; say speaks about it once, then it is spent', async () => {
  const m = make();
  const snapped = await m.look.snap();
  assert.equal(snapped.ok, true);
  assert.deepEqual(m.calls.shots, [{ display: DISPLAY, multi: false }]);
  const said = await m.look.say({ id: snapped.id, persona: 'p', prompt: 'q' });
  assert.deepEqual(said, { ok: true, text: 'looks nice', model: 'm1' });
  // ollama: the picture rides as images, base64 JPEG
  assert.deepEqual(m.calls.chat[0][2].messages.at(-1).images, [Buffer.from('jpg').toString('base64')]);
  assert.deepEqual(await m.look.say({ id: snapped.id, persona: 'p', prompt: 'q' }), { ok: false, error: 'the picture is gone' });
});

test('look: no model is noai; Claude Code and a blind local model are novision', async () => {
  const none = make({ models: [] });
  const s1 = await none.look.snap();
  assert.deepEqual(await none.look.say({ id: s1.id, persona: 'p', prompt: 'q' }), { ok: false, code: 'noai' });

  const claude = make({ provider: 'claude' });
  const s2 = await claude.look.snap();
  assert.deepEqual(await claude.look.say({ id: s2.id, persona: 'p', prompt: 'q' }), { ok: false, code: 'novision', model: 'Claude Code' });

  const blind = make({ canSee: false });
  const s3 = await blind.look.snap();
  assert.deepEqual(await blind.look.say({ id: s3.id, persona: 'p', prompt: 'q' }), { ok: false, code: 'novision', model: 'm1' });
});

test('look: a busy model is retried once; an image-shaped error is novision', async () => {
  let n = 0;
  const m = make({ llmChat: async () => { if (n++ === 0) throw Object.assign(new Error('busy'), { code: 'busy' }); return 'ok'; } });
  const s = await m.look.snap();
  const p = m.look.say({ id: s.id, persona: 'p', prompt: 'q' });
  await flush();
  m.clock.advance(1500);
  assert.deepEqual(await p, { ok: true, text: 'ok', model: 'm1' });
  assert.equal(n, 2);

  const bad = make({ llmChat: async () => { throw new Error('this model does not support image input'); } });
  const s2 = await bad.look.snap();
  assert.equal((await bad.look.say({ id: s2.id, persona: 'p', prompt: 'q' })).code, 'novision');
});

test('look: a PNG buffer from the agent is normalised; a wide picture is resized to 1280', async () => {
  const buf = make({ shot: Buffer.from([0x89]) });
  assert.equal((await buf.look.snap()).ok, true);
  const wide = make({ width: 2000 });
  await wide.look.snap();
  assert.deepEqual(wide.calls.resized, [{ width: 1280 }]);
});

test('look: no picture is an error, not a crash', async () => {
  const m = make({ shot: null });
  assert.deepEqual(await m.look.snap(), { ok: false, error: 'no picture of the screen' });
});

test('look: cpu is the busy share since the last ask, null the first time', () => {
  let t = { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 };
  const m = make({ cpus: () => [{ times: t }] });
  assert.equal(m.look.cpu(), null);
  t = { user: 50, nice: 0, sys: 0, idle: 50, irq: 0 };
  assert.equal(m.look.cpu(), 50);
});

test('look: where says the provider and whether it stays local', () => {
  const m = make();
  assert.deepEqual(m.look.where(), { local: true, provider: 'Ollama', model: 'm1' });
});