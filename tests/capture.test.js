'use strict';

// The host's own screen capture (desktopCapturer) and the fallback wired around it: the agent's
// methods are tried first, and where its report lists 'capturer', a null or failed agent shot
// falls back to the host's picture. No Electron: the capturer and the shell are fakes, the
// fallback is exercised through the real feature assembly.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createCapturer } = require('../src/main/app/capturer');
const { createFeatures } = require('../src/main/app/features');
const { createStore } = require('../src/main/core/store');
const { createFakeShell } = require('./fakes/fake-shell');
const { createFakeClock } = require('./fakes/fake-clock');
const { createFakeSafeStorage } = require('./fakes/fake-safe-storage');

const DISPLAY = { id: 7, bounds: { x: 0, y: 0, w: 1280, h: 720 }, workArea: { x: 0, y: 0, w: 1280, h: 680 }, scale: 1.5 };
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

// ---------- the capturer itself ----------

const source = (displayId, png = PNG) => ({
  id: `screen:${displayId}`, display_id: String(displayId), name: 'Screen',
  thumbnail: { isEmpty: () => !png.length, toPNG: () => png },
});

function capturing(sources) {
  const asked = [];
  return { asked, desktopCapturer: { getSources: async (o) => { asked.push(o); return sources; } } };
}

test('capturer: the display\'s own source, the thumbnail asked for in its physical pixels', async () => {
  const c = capturing([source(1), source(7)]);
  const capturer = createCapturer({ desktopCapturer: c.desktopCapturer, screen: { getAllDisplays: () => [{ id: 1 }, { id: 7 }] } });
  assert.deepEqual(await capturer.capture({ display: DISPLAY, multi: false }), PNG);
  assert.deepEqual(c.asked, [{ types: ['screen'], thumbnailSize: { width: 1920, height: 1080 } }]); // 1280x720 DIP @1.5
});

test('capturer: sources without display_id are matched by the screen\'s own order', async () => {
  const other = Buffer.from('other');
  const c = capturing([source('', other), source('', PNG)]);
  const capturer = createCapturer({ desktopCapturer: c.desktopCapturer, screen: { getAllDisplays: () => [{ id: 1 }, { id: 7 }] } });
  assert.deepEqual(await capturer.capture({ display: DISPLAY }), PNG);
});

test('capturer: no source, an unknown display, an empty thumbnail, a failing getSources, no API — null', async () => {
  const screen = { getAllDisplays: () => [{ id: 7 }] };
  const shot = (made) => createCapturer({ ...made, screen }).capture({ display: DISPLAY });
  assert.equal(await shot(capturing([])), null);
  assert.equal(await shot(capturing([source(7, Buffer.alloc(0))])), null);
  assert.equal(await shot({ desktopCapturer: { getSources: async () => { throw new Error('no capture here'); } } }), null);
  assert.equal(await createCapturer({ screen }).capture({ display: DISPLAY }), null);
  const unknown = createCapturer({ desktopCapturer: capturing([source(7)]).desktopCapturer, screen });
  assert.equal(await unknown.capture({ display: { ...DISPLAY, id: 99 } }), null);
});

// ---------- the fallback, through the real feature assembly ----------

function harness(t, { caps = ['capturer'], shot } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-capture-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const fake = createFakeShell();
  fake.setCaps({ screenshot: caps });
  if (shot !== undefined) fake.shell.os.screenshot = async () => shot();
  const captured = [];
  const capturer = { capture: async (o) => { captured.push(o); return PNG; } };
  const store = createStore({
    config: {}, session: {},
    ui: { chatModels: null, chatError: null, chatErrorCode: null, cloud: { at: 0, account: null, free: [] }, updateOffered: null, updateSaid: null },
  });
  const electronDisplay = {
    id: 7, bounds: { x: 0, y: 0, width: 1280, height: 720 }, workArea: { x: 0, y: 0, width: 1280, height: 680 },
    size: { width: 1280, height: 720 }, scaleFactor: 1.5,
  };
  const desktop = {
    targetDisplay: () => electronDisplay, shellDisplay: () => DISPLAY, displays: () => [electronDisplay],
    overlay: () => null, ctl: () => null, shell: () => fake.shell,
  };
  const hooks = { status: () => ({ installed: false, file: path.join(dir, 'settings.json') }), install: () => ({ file: 'f' }), uninstall: () => ({ file: 'f' }) };
  const host = {
    updateConfig() {}, sendCommand() {}, refreshSessionFacts() {},
    activeAssistant: () => ({ id: 'claude', name: 'Claude Code', hooks, help: '' }),
    activeHooks: () => hooks, loginItemOptions: () => ({}),
  };
  const features = createFeatures({
    store, desktopShell: fake.shell, clock: createFakeClock(),
    configRepo: { load: () => ({ provider: 'ollama', apiKeys: {} }), save() {}, commit() {} },
    host, desktop, updates: null, memory: { read: () => ({}), save() {} },
    app: { getPath: () => dir, setLoginItemSettings() {}, getApplicationNameForProtocol: () => '' },
    shell: { openExternal: async () => {}, openPath: async () => '', showItemInFolder() {} },
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
    fs, safeStorage: createFakeSafeStorage(),
    nativeImage: { createFromBuffer: () => ({ getSize: () => ({ width: 800 }), toJPEG: () => Buffer.from('jpg') }) },
    settings: () => null, smoke: true, capturer,
  });
  return { features, captured };
}

const FAILURES = [
  ['a null answer', () => null],
  ['a timeout', () => { throw Object.assign(new Error('os.screenshot: no answer in 5000 ms'), { code: 'timeout' }); }],
  ['an unavailable agent', () => { throw Object.assign(new Error('the platform agent is not ready'), { code: 'agent-unavailable' }); }],
];

for (const [name, shot] of FAILURES) {
  test(`fallback: ${name} from the agent is the host's picture (files and look)`, async (t) => {
    const m = harness(t, { shot });
    const saved = await m.features.apps.screenshot();
    assert.ok(saved, 'files:screenshot gave nothing');
    assert.deepEqual(fs.readFileSync(saved.path), PNG);
    assert.deepEqual(m.captured, [{ display: DISPLAY, multi: false }]);
    assert.equal((await m.features.look.snap()).ok, true);
    assert.equal(m.captured.length, 2);
  });
}

test('fallback: only where the report lists capturer; otherwise no picture, honestly', async (t) => {
  for (const caps of [['spectacle', 'portal'], ['portal'], []]) {
    const m = harness(t, { caps, shot: () => null });
    assert.equal(await m.features.apps.screenshot(), null, JSON.stringify(caps));
    assert.deepEqual(await m.features.look.snap(), { ok: false, error: 'no picture of the screen' });
    assert.deepEqual(m.captured, []);
  }
});

test('fallback: the agent\'s own picture wins; the host is never asked', async (t) => {
  const m = harness(t, { shot: () => Buffer.from('agent') });
  const saved = await m.features.apps.screenshot();
  assert.deepEqual(fs.readFileSync(saved.path), Buffer.from('agent'));
  assert.deepEqual(m.captured, []);
});