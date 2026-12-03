'use strict';

// The composition root must survive a platform shell that refuses to start. The agent-backed
// shell rejects its start() on a build mismatch (a protocol version or backend this build does
// not speak) and on a quit before the first ready; left unhandled, that rejection takes the whole
// app down exactly when the health channel already says 'failed' and she is meant to run without
// the platform. main.js is loaded in a vm with Electron and the app services stood in for; the
// desktop's start() is the seam under test. The refusal itself (health 'failed', no retry loop)
// is pinned by the agent-shell tests.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { EventEmitter } = require('node:events');

const ROOT = path.resolve(__dirname, '..');
const MAIN = path.join(ROOT, 'src/main/main.js');

// A module stood in for before main.js loads it (the pattern of ipc-registry.test.js): the
// composition root is tested against fake services, the real ones have their own suites.
const stub = (file, exports) => {
  const filename = require.resolve(file);
  require.cache[filename] = { id: filename, filename, loaded: true, exports };
};

function loadMain(t, { start }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-main-start-'));
  // her own empty profile and hook dirs, never the machine's ~/.claude, ~/.codex, ~/.gemini
  const envKeys = ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'AGY_CONFIG_DIR'];
  const prevEnv = envKeys.map((k) => process.env[k]);
  for (const k of envKeys) process.env[k] = dir;
  const unhandled = [];
  const onUnhandled = (err) => unhandled.push(err);
  process.on('unhandledRejection', onUnhandled);
  t.after(() => {
    process.removeListener('unhandledRejection', onUnhandled);
    envKeys.forEach((k, i) => { if (prevEnv[i] === undefined) delete process.env[k]; else process.env[k] = prevEnv[i]; });
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const calls = [];
  const desktop = {
    create() { calls.push('create'); },
    wire() { calls.push('wire'); },
    start() { calls.push('start'); return start(); },
    stop() { calls.push('stop'); return Promise.resolve(); },
    close() { calls.push('close'); },
    overlay: () => null, ctl: () => null, shell: () => ({ caps: () => ({ backend: 'generic' }) }),
  };
  const host = {
    createSettings: () => ({}), createUpdates: () => ({}), createTray: () => ({}),
    refreshSessionFacts() { calls.push('facts'); },
    sendCommand() {}, sendPower() {}, toggleVisible() {},
  };
  stub('../src/main/app/desktop', { createDesktop: () => desktop, PERCH_ON_TOP: true });
  stub('../src/main/app/host', { createHost: () => host });
  stub('../src/main/app/features', { createFeatures: () => ({}) });
  stub('../src/main/app/ipc/handlers', { registerChannels: () => {} });
  stub('../src/main/app/demo', { createDemo: () => ({}) });
  stub('../src/main/app/power', { createPowerWatch: () => ({ stop() {}, state: () => ({ away: false, why: [] }) }) });
  stub('../src/main/features/bridge', { createBridge: () => ({ start: () => Promise.resolve(), stop() {} }) });

  const appEvents = new EventEmitter();
  let quits = 0;
  const display = {
    id: 1,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    size: { width: 1920, height: 1080 },
    scaleFactor: 1,
  };
  const app = {
    isPackaged: false,
    commandLine: { getSwitchValue: () => '', appendSwitch() {} },
    requestSingleInstanceLock: () => true,
    whenReady: () => Promise.resolve(), // unlike the load test: run the whole assembly
    on: (...a) => appEvents.on(...a),
    once: (...a) => appEvents.once(...a),
    quit() { quits += 1; },
    exit() { quits += 1; },
    relaunch() {},
    getVersion: () => '0.0.0-test',
    getAppPath: () => ROOT,
    getPath: (name) => path.join(dir, name),
    setPath() {},
    getPreferredSystemLanguages: () => ['en-US'],
    getSystemLocale: () => 'en-US',
    getLocale: () => 'en-US',
    getLoginItemSettings: () => ({ openAtLogin: false }),
    setLoginItemSettings() {},
    disableHardwareAcceleration() {},
    getGPUFeatureStatus: () => ({}),
    getApplicationNameForProtocol: () => '',
  };
  const electron = {
    app,
    BrowserWindow: class BrowserWindow {},
    Tray: class Tray {},
    Menu: { buildFromTemplate: (items) => ({ items }), setApplicationMenu() {} },
    ipcMain: { on() {}, handle() {} },
    screen: {
      getAllDisplays: () => [display],
      getPrimaryDisplay: () => display,
      getDisplayNearestPoint: () => display,
      getCursorScreenPoint: () => ({ x: 0, y: 0 }),
      on() {},
    },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    net: { fetch: async () => new Response('') },
    shell: { openExternal: async () => {}, openPath: async () => '', showItemInFolder() {} },
    globalShortcut: { register: () => true, unregister() {}, isRegistered: () => false, unregisterAll() {} },
    nativeImage: { createFromPath: () => ({ isEmpty: () => true }) },
    clipboard: { write() {} },
    ClipboardItem: class ClipboardItem {},
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
    powerMonitor: { on() {} },
    nativeTheme: { on() {}, removeListener() {} },
    safeStorage: {
      isEncryptionAvailable: () => false,
      getSelectedStorageBackend: () => 'unknown',
      encryptString: (s) => Buffer.from(s),
      decryptString: (b) => b.toString('utf8'),
    },
  };

  const lines = [];
  const say = (level) => (...args) => lines.push([level, args.join(' ')]);
  const consoleFake = { log: say('log'), info: say('info'), warn: say('warn'), error: say('error'), debug: say('debug') };

  const module = { exports: {} };
  const fileRequire = createRequire(MAIN);
  const context = {
    module, exports: module.exports,
    __dirname: path.dirname(MAIN), __filename: MAIN,
    process, console: consoleFake, Buffer, URL, Response, Blob, TextDecoder,
    AbortController, AbortSignal, fetch,
    setTimeout, clearTimeout, setInterval, clearInterval,
    require(id) { return id === 'electron' ? electron : fileRequire(id); },
  };
  vm.runInNewContext(fs.readFileSync(MAIN, 'utf8'), context, { filename: MAIN });
  // let whenReady's chain, the start() settlement and any unhandled rejection surface
  const flush = async () => { for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r)); };
  return { flush, calls, unhandled, lines, appEvents, quits: () => quits };
}

const REFUSALS = [
  ['a protocol version this build does not speak',
    Object.assign(new Error('the agent speaks protocol 2, this build speaks 1'), { code: 'protocol-version' })],
  ['a quit before the first ready',
    Object.assign(new Error('the shell is stopped'), { code: 'stopped' })],
];

for (const [name, err] of REFUSALS) {
  test(`a shell start refused by ${name}: logged, the app lives, teardown still runs`, async (t) => {
    const m = loadMain(t, { start: () => Promise.reject(err) });
    await m.flush();
    assert.deepEqual(m.unhandled, [], 'the rejection must be handled where start() is called');
    assert.ok(m.lines.some(([level, msg]) => level === 'error'
      && msg.includes('[capri] platform shell:') && msg.includes(err.message)), 'the refusal is said out loud');
    assert.equal(m.quits(), 0, 'she runs without the platform, not quit');
    assert.ok(m.calls.includes('start'));
    m.appEvents.emit('will-quit');
    assert.ok(m.calls.includes('stop'), 'will-quit still stops the shell');
    assert.ok(m.calls.includes('close'));
  });
}

test('a shell that starts normally says nothing through the refusal path', async (t) => {
  const m = loadMain(t, { start: () => Promise.resolve() });
  await m.flush();
  assert.deepEqual(m.unhandled, []);
  assert.equal(m.lines.some(([, msg]) => msg.includes('[capri] platform shell:')), false);
  assert.ok(m.calls.includes('start'));
});