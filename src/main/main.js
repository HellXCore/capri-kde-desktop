'use strict';

// Composition root: it assembles the app and owns its life cycle. Everything else lives in
// app/ (Electron adapters and wiring), features/ (the app's services), core/ and platform/.

const path = require('node:path');
const fs = require('node:fs');
const {
  app, BrowserWindow, Tray, Menu, ipcMain, screen, protocol, net, shell, globalShortcut, nativeImage,
  clipboard, ClipboardItem, dialog, powerMonitor, nativeTheme, safeStorage,
} = require('electron');

const { detectEnv, ozonePlatform } = require('./core/env');
const { createStore } = require('./core/store');
const { createConfigRepo } = require('./core/config');
const { createLogger } = require('./core/log');
const { assistant } = require('./assistants');
const { registerProtocol, serveProtocol } = require('./app/protocol');
const { createMemoryStore } = require('./app/memory');
const { applyRender } = require('./app/render');
const { setupSmoke, createSmoke } = require('./app/smoke');
const { createDesktop, PERCH_ON_TOP } = require('./app/desktop');
const { createHost } = require('./app/host');
const { createFeatures } = require('./app/features');
const { registerChannels } = require('./app/ipc/handlers');
const { createDemo } = require('./app/demo');
const { createPowerWatch } = require('./app/power');
const { createBridge } = require('./features/bridge');
const { createDebugHandler } = require('./app/debug');
const { createProfiler, profileFlags } = require('./app/profiler');

const llm = require('./llm');

const ROOT = path.resolve(__dirname, '..', '..');
const DEV = process.argv.includes('--dev');
const PROFILE = profileFlags(process.argv, DEV); // --profile counts what main does, --profile-window shows it
const SMOKE = process.argv.includes('--smoke-test');
const PORT = Number(process.env.CAPRI_PORT) || 47823;
const clock = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h) };

// The environment is read once (core/env.js); the display line is written once the shell is up,
// from these facts and the shell's own report. Its prefix is pinned by scripts/bench-idle.js.
const ozone = ozonePlatform(app);
const electronMajor = Number(String(process.versions.electron || '').split('.')[0]) || 0;
const envFacts = detectEnv({ env: process.env, ozone, electronMajor });

// State: config mirrors the repository, session the desktop picture, ui what the windows show.
const store = createStore({
  config: {},
  session: { env: envFacts, frame: null, devices: { usb: [], plug: null }, windows: null, render: null },
  ui: {
    chatModels: null, chatError: null, chatErrorCode: null,
    cloud: { at: 0, account: null, free: [] },
    updateOffered: null, updateSaid: null,
  },
});
const configRepo = createConfigRepo({
  file: () => path.join(app.getPath('userData'), 'config.json'),
  fs,
  log: { error: (msg) => console.error(`[capri] ${msg}`) },
  onChange: (cfg) => store.update('config', cfg),
});
store.update('config', configRepo.load());
const memory = createMemoryStore({ file: () => path.join(app.getPath('userData'), 'memory.json'), fs });
if (SMOKE) setupSmoke({ app, configRepo, fs });
registerProtocol(protocol);

function main() {
  applyRender({ app, configRepo, store, dev: DEV });
  if (!app.requestSingleInstanceLock()) { app.quit(); return; }
  let desktop = null, host = null, features = null, demo = null, smoke = null;
  let settings = null, updates = null, tray = null, powerWatch = null, bridge = null, profiler = null;
  app.on('second-instance', () => host?.sendCommand('status'));
  app.whenReady().then(() => {
    if (!['codex', 'claude'].includes(configRepo.load().assistant)) configRepo.save({ assistant: assistant(configRepo.load().assistant).id });
    if (!DEV) Menu.setApplicationMenu(null);
    profiler = PROFILE.on ? createProfiler({ app }).start() : null; // first: it counts the windows and the agent from their start
    serveProtocol({ protocol, net, root: ROOT, soundsDir: () => path.join(app.getPath('userData'), 'sounds') });
    desktop = createDesktop({
      app, BrowserWindow, screen, globalShortcut, nativeTheme, clock, store, configRepo,
      envFacts, dev: DEV, smoke: SMOKE, host: () => host,
      launcher: profiler && profiler.wrapLauncher(require('./app/agent-launcher').createUtilityLauncher()),
    });
    host = createHost({
      app, shell, fs, store, configRepo, clock, desktop, llm, root: ROOT, port: PORT,
      features: () => features, demo: () => demo, settings: () => settings, tray: () => tray,
      power: () => powerWatch, updates: () => updates,
    });
    settings = host.createSettings({ BrowserWindow });
    updates = host.createUpdates({ app, smoke: SMOKE });
    desktop.create();
    // The display line: the environment facts (core/env.js is their only source) and the backend
    // the shell serves with. The mode names are the bench's session names, unchanged.
    const reported = desktop.shell().caps();
    const mode = envFacts.server === 'x11' || envFacts.server === 'none' ? envFacts.server
      : envFacts.desktop === 'kde' ? `${envFacts.server}-kde`
        : envFacts.server === 'wayland' ? 'wayland-generic' : 'xwayland-compat';
    console.log(`[capri] display: ${mode} (${envFacts.server}/${envFacts.desktop}`
      + `${envFacts.plasma ? `, plasma ${envFacts.plasma}` : ''}`
      + `, backend ${reported.backend}, ozone ${ozone || 'auto'}, electron ${process.versions.electron})`);
    smoke = createSmoke({ app, configRepo, fs, BrowserWindow, settings: () => settings, overlay: () => desktop.overlay() });
    features = createFeatures({
      store, desktopShell: desktop.shell(), clock, configRepo, host, desktop, updates, memory,
      app, shell, dialog, fs, safeStorage, nativeImage, settings: () => settings, smoke: SMOKE,
    });
    demo = createDemo({ BrowserWindow, host, desktop, configRepo, alwaysOnTop: PERCH_ON_TOP });
    registerChannels({
      ipcMain: profiler ? profiler.wrapIpc(ipcMain) : ipcMain, app, screen, clipboard, ClipboardItem, shell, fs, store, configRepo, host, desktop,
      features, demo, smoke, settings: () => settings, tray: () => tray, dev: DEV, smokeFlag: SMOKE,
    });
    host.refreshSessionFacts();
    tray = host.createTray({ Tray, Menu, nativeImage, iconPath: path.join(ROOT, 'assets', 'icons', 'tray.png') });
    desktop.wire();
    // A shell that refuses to start (a protocol or backend mismatch, a quit before the first
    // ready) has already said 'failed' on its health channel; she runs without the platform.
    desktop.start().catch((err) => console.error(`[capri] platform shell: ${err.message}`));
    if (PROFILE.window) profiler.openWindow({ BrowserWindow, root: ROOT });
    if (!SMOKE) {
      bridge = createBridge({
        port: PORT, clock, log: createLogger({ scope: 'bridge' }),
        // her own Claude Code chat's hooks would cover its answer with theirs
        onEvent: (evt) => !llm.isChatSession(evt.session_id) && desktop.overlay()?.webContents.send('claude:event', evt),
        debug: DEV ? createDebugHandler({
          BrowserWindow, fs, overlay: () => desktop.overlay(), settings: () => settings, tray: () => tray,
          power: () => powerWatch, perf: () => profiler, sendCommand: (name, payload) => host.sendCommand(name, payload),
          captureDir: () => path.join(app.isPackaged ? app.getPath('userData') : ROOT, 'captures'),
          alwaysOnTop: PERCH_ON_TOP,
        }) : null,
      });
      bridge.start().catch(() => {}); // intentional: a quit before the first listen is not an error
    }
    powerWatch = createPowerWatch({
      powerMonitor, shell: desktop.shell(),
      onChange: () => host.sendPower(), onRearm: () => desktop.ctl()?.rearm(),
    });
  }).catch((err) => {
    console.error(`[capri] startup failed: ${err?.stack || err}`);
    app.exit(1);
  });
  app.once('will-quit', (event) => {
    event?.preventDefault(); // quit again once the stops settle: the agent unloads its script first
    globalShortcut.unregisterAll();
    powerWatch?.stop();
    const cap = new Promise((r) => clock.setTimeout(r, 3000)?.unref?.()); // a wedged stop must never hold the quit
    Promise.race([Promise.allSettled([desktop?.stop(), bridge?.stop()]), cap]).then(() => { desktop?.close(); app.quit(); });
  });
  app.on('window-all-closed', () => {});
}

main();