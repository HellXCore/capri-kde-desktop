'use strict';

const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const {
  app, BrowserWindow, Tray, Menu, ipcMain, screen, protocol, net, shell, globalShortcut, nativeImage,
  clipboard, ClipboardItem, dialog, powerMonitor, nativeTheme, safeStorage,
} = require('electron');

const { createConfigRepo } = require('./core/config');
const { createStore } = require('./core/store');
const { TRAY, LANGS } = require('./labels');
const lang = require('./lang');
const OVERLAY_TITLE = 'capri-overlay';
const { createBridge } = require('./features/bridge');
const { createDebugHandler } = require('./app/debug');
const adapters = require('./adapters');
const { watchPower } = require('./power');
const inputRegion = require('./linux/input-region');
const { createLegacyShell } = require('./platform/shell/legacy-shell');
const { createWorkArea, overlayAreaFor } = require('./platform/shell/work-area');
const { toRendererPayload } = require('./platform/shell/frames');
const { createOverlayController } = require('./app/overlay-window');
const { createInputRegion: createXShape } = require('./linux/x11-input');
const { availability } = require('./core/availability');
const { viewRendererConfig } = require('./core/views/renderer-config');
const { createIpcRegistry } = require('./app/ipc/registry');
const { createTray: createTrayAdapter } = require('./app/tray');
const { createLogger } = require('./core/log');
const { createSecretStore } = require('./core/secrets');
const { registerOverlayChannels } = require('./app/ipc/channels/overlay');
const { registerChatChannels } = require('./app/ipc/channels/chat');
const { registerLookChannels } = require('./app/ipc/channels/look');
const { registerAppsChannels } = require('./app/ipc/channels/apps');
const { registerFilesChannels } = require('./app/ipc/channels/files');
const { registerSetupChannels } = require('./app/ipc/channels/setup');
const { registerGuideChannels } = require('./app/ipc/channels/guide');
const { registerSettingsChannels } = require('./app/ipc/channels/settings');
const { registerUpdatesChannels } = require('./app/ipc/channels/updates');
const { createCapabilities } = require('./capabilities');
const { detectEnv, ozonePlatform } = require('./core/env');
// Default stays LegacyShell (behaviour unchanged);
// CAPRI_AGENT=1 selects the Platform Agent for the soak/bench gate.
const USE_AGENT = process.env.CAPRI_AGENT === '1';
const { createSettingsWindow } = require('./settings-window');
const { settingsView } = require('./settings-view');
const { startUpdates, isReleasePage } = require('./updates');
const settingsPatch = require('./settings-patch');
const llm = require('./llm');
const ollama = require('./ollama');
const setup = require('./setup');
const apps = require('./apps');
const launch = require('./launch');
const files = require('./files');
const linuxShot = require('./linux/screenshot');
const { ASSISTANTS, assistant } = require('./assistants');
const activeAssistant = () => assistant(configRepo.load().assistant); // Claude Code or Codex
const activeHooks = () => activeAssistant().hooks;
const demoSteps = require('../../scripts/demo-sequence');
const { createChat } = require('./features/chat');
const { createLook } = require('./features/look');
const { createApps } = require('./features/apps');
const { createSetup } = require('./features/setup');
const { createSettings } = require('./features/settings');
const { createUpdates } = require('./features/updates');

// What works on this computer (capabilities.js): the menu, the overlay and the IPC below go by it
const ozone = ozonePlatform(app); // the --ozone-platform flag Electron was started with, if any
const electronMajor = Number(String(process.versions.electron || '').split('.')[0]) || 0;
const envFacts = detectEnv({ env: process.env, ozone, electronMajor }); // the environment, read once in core/env.js
const caps = createCapabilities({ ozone }); // the session follows what Electron runs on
// Startup facts, one line. The "[capri] display: <mode> (" prefix is pinned by scripts/bench-idle.js.
// The detected env is only shown when a forced mode diverges from it — otherwise it is the same fact twice.
const forced = caps.facts.server !== envFacts.server || caps.facts.desktop !== envFacts.desktop;
console.log(`[capri] display: ${caps.signature} (${caps.facts.server}/${caps.facts.desktop}`
  + `${envFacts.plasma ? `, plasma ${envFacts.plasma}` : ''}`
  + `${forced ? `, forced from ${envFacts.server}/${envFacts.desktop}` : ''}`
  + `, ozone ${ozone || 'auto'}, electron ${process.versions.electron})`);
const ROOT = path.resolve(__dirname, '..', '..');
const DEV = process.argv.includes('--dev');
const SMOKE = process.argv.includes('--smoke-test');

// State lives in the store (core/store.js): config mirrors the repository, session holds the
// desktop picture and startup facts, ui holds what the menu and the windows are shown.
// Services below keep their own handles; nothing else is a module-level mutable.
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

if (SMOKE) {
  app.setPath('userData', process.env.CAPRI_SMOKE_DATA || fs.mkdtempSync(path.join(os.tmpdir(), 'capri-smoke-')));
  configRepo.save({ welcomed: true, claude: false, muted: true, motion: 'reduced', render: process.platform === 'linux' ? 'software' : 'auto' });
  app.commandLine.appendSwitch('use-angle', 'swiftshader');
  setTimeout(() => { console.error('[capri] smoke test timed out'); app.exit(1); }, 30000).unref();
}
const PORT = Number(process.env.CAPRI_PORT) || 47823;
const SOUND_EXT = /\.(mp3|wav|ogg|m4a)$/i;

const PERCH_ON_TOP = true;

protocol.registerSchemesAsPrivileged([
  { scheme: 'capri', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

let overlay = null;
let overlayCtl = null;  // owns the overlay window: place, stacking, keyboard, input (app/overlay-window.js)
let desktopShell = null;       // LegacyShell: the DesktopShell port over the adapters (platform/shell/legacy-shell.js)
let workAreas = null;   // the port's work areas per display (platform/shell/work-area.js)
let tray = null;
let settings = null; // Capri settings window (settings-window.js), made in main()
let updates = null; // The app's updates (updates.js): what her settings and her menu show
let powerWatch = null; // Screen locked / asleep (power.js): her overlay pauses its decorative work
let features = null; // the feature factories (features/*), created once the shell exists

const userSoundsDir = () => path.join(app.getPath('userData'), 'sounds');

// Her memory of your chats, across restarts: { history: [{ role, content }], claude: Claude Code's session }
const memoryFile = () => path.join(app.getPath('userData'), 'memory.json');
// Persisted at most once a second: the timer and the pending patch are the service's own.
function createMemoryStore({ file, fs, log = console }) {
  let timer = null;
  let pending = {};
  const read = () => {
    try {
      return JSON.parse(fs.readFileSync(file(), 'utf8'));
    } catch {
      return {};
    }
  };
  const save = (patch) => {
    Object.assign(pending, patch);
    if (timer) clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        await fs.promises.writeFile(file(), JSON.stringify({ ...read(), ...pending }));
      } catch (err) {
        log.error(`[capri] could not save her memory: ${err.message}`);
      }
      pending = {};
      timer = null;
    }, 1000);
  };
  return { read, save };
}
const memory = createMemoryStore({ file: memoryFile, fs });

// The settings page saying it is up: one waiter at a time (the smoke run).
function createReadyGate() {
  let resolve = null;
  return {
    wait(ms = 10000) {
      return new Promise((res, rej) => {
        const timer = setTimeout(() => rej(new Error('settings page never got ready')), ms);
        resolve = (info) => {
          clearTimeout(timer);
          resolve = null;
          res(info);
        };
      });
    },
    ready(info) { resolve?.(info); },
  };
}
const settingsGate = createReadyGate();

// Capri://app/...        -> files of this repo
// Capri://usersounds/... -> the user's own sound overrides
function serveProtocol() {
  protocol.handle('capri', (request) => {
    const url = new URL(request.url);
    const base = url.host === 'usersounds' ? userSoundsDir() : ROOT;
    const target = path.resolve(base, '.' + decodeURIComponent(url.pathname));
    if (target !== base && !target.startsWith(base + path.sep)) {
      return new Response('forbidden', { status: 403 });
    }
    return net.fetch(pathToFileURL(target).toString());
  });
}

// Your screens. In --dev with CAPRI_SCREENS=2 and only one screen, it's cut in two halves side by
// side, to try her going from one to the other without a second monitor.
function displays() {
  const real = screen.getAllDisplays();
  if (!DEV || process.env.CAPRI_SCREENS !== '2' || real.length > 1) return real;
  const d = screen.getPrimaryDisplay();
  const half = (r, i) => ({ x: r.x + Math.floor(r.width / 2) * i, y: r.y, width: Math.floor(r.width / 2), height: r.height });
  return [0, 1].map((i) => ({ ...d, id: d.id * 10 + i + 1, bounds: half(d.bounds, i), workArea: half(d.workArea, i), size: { width: Math.floor(d.size.width / 2), height: d.size.height } }));
}

// The screen a point (DIP) is on, else the nearest one.
function displayAt(p) {
  const all = displays();
  const inside = all.find(({ bounds: b }) => p.x >= b.x && p.y >= b.y && p.x < b.x + b.width && p.y < b.y + b.height);
  if (inside) return inside;
  const near = screen.getDisplayNearestPoint(p);
  return all.find((d) => d.id === near.id) || all[0];
}

function targetDisplay() {
  const { displayId } = configRepo.load();
  const all = displays();
  return all.find((d) => d.id === displayId) || all.find((d) => d.id === screen.getPrimaryDisplay().id) || all[0];
}

// Capri window over to another screen (she's on her way there, screens.js). Set twice: going to a
// screen with another scale, Windows resizes the window once it lands there.
function moveOverlay(id) {
  if (!displays().some((d) => d.id === id)) return null;
  configRepo.save({ displayId: id });
  overlayCtl.fit();
  const { area } = overlayArea();
  desktopShell?.refresh();
  refreshSessionFacts();
  return area;
}

// Capri window: the work area, or the whole screen while she rests on the taskbar (her legs hang
// over it). The work area is the platform's when the port knows one — panels on native Wayland are
// invisible to Chromium — and Electron's own otherwise; the computation lives in work-area.js.
// `gap`: how much of her window hangs below the work area's bottom (0, or the panel's height).
function overlayArea() {
  const display = targetDisplay();
  return overlayAreaFor(display, configRepo.load().rest, workAreas?.get(display.id) ?? null);
}

// Ask the port for the work areas again (the shell is up, or the displays changed). A new answer
// refits her window and re-projects the frame; no answer changes nothing.
const refreshWorkAreas = () => {
  if (!workAreas) return;
  workAreas.refresh(displays().map((d) => d.id)).then((changed) => {
    if (!changed) return;
    overlayCtl?.fit();
    desktopShell?.refresh();
  }).catch(() => {}); // intentional: a refit must never become an unhandled rejection
};

const clock = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h) };

// What she can do right now: the shell's own report, gated by the agent's life cycle
// (core/availability.js). The legacy feature matrix is the shell's business, not main's.
const availableNow = () => availability(desktopShell.caps(), desktopShell.health.last()?.state || 'idle');

// The overlay's window, its place and its input are the controller's (app/overlay-window.js); the
// adapters, the input policy, the screenshot stack and Ctrl+Alt+C are LegacyShell's. Main wires the
// dependencies (the window does not exist yet: the shell's overlay port reads it lazily).
function createOverlay() {
  if (USE_AGENT) {
    const { createAgentShell } = require('./platform/shell/agent-shell');
    const { createUtilityLauncher } = require('./app/agent-launcher');
    const { selectBackend, createBackend } = require('./platform/agent/backends');
    // expected only pins backend+tier at the handshake; the agent's own report wins after ready.
    const expected = createBackend(selectBackend(envFacts)).describe();
    desktopShell = createAgentShell({
      launcher: createUtilityLauncher(),
      entry: path.join(__dirname, 'platform', 'agent', 'agent-main.js'),
      env: envFacts, expected, clock, log: console,
    });
  } else {
    ({ shell: desktopShell } = createLegacyShell({
      caps,
      log: console,
      adapters,
      inputRegion,
      screenshot: linuxShot,
      overlay: {
        isDestroyed: () => !overlay || overlay.isDestroyed(),
        getBounds: () => overlay.getBounds(),
        getNativeWindowHandle: () => overlay.getNativeWindowHandle(),
        setTitle: (t) => overlay.setTitle(t),
      },
      area: () => overlayArea().area,
      apps, launch, files,
      shortcuts: {
        register: (accel, fn) => globalShortcut.register(accel, fn),
        unregister: (accel) => globalShortcut.unregister(accel),
        isRegistered: (accel) => globalShortcut.isRegistered(accel),
      },
    }));
  }
  workAreas = createWorkArea({ shell: desktopShell });
  overlayCtl = createOverlayController({
    BrowserWindow, shell: desktopShell, clock, log: console, nativeTheme,
    // With the agent the exact XShape is set agent-side (backends/*/shape.js) from overlay.zones;
    // the client must not also clip the drawing with a bounding shape -> a no-op local region.
    input: USE_AGENT
      ? { xshape: () => ({ set() {}, reapply() {}, close() {} }), mode: desktopShell.caps().overlay.input }
      : { xshape: createXShape, mode: desktopShell.inputKind() },
    pointerSpace: USE_AGENT ? 'global' : 'local',
    areaOf: () => overlayArea(),
    onResize: (size) => overlay?.webContents.send('overlay:resize', size),
    onRearm: () => sendCommand('rearmed'),
  });
  overlay = overlayCtl.create({
    preload: path.join(__dirname, '..', 'preload.js'),
    url: 'capri://app/src/renderer/index.html',
    managed: desktopShell.caps().overlay.focus === 'compositor',
    title: OVERLAY_TITLE,
    devtools: DEV && Boolean(process.env.CAPRI_DEVTOOLS),
    onGone: (details) => {
      console.error('[capri] renderer gone:', details.reason);
      if (SMOKE) app.exit(1);
    },
    onConsoleMessage: (DEV || SMOKE) ? (e) => {
      const { level, message, lineNumber, sourceId } = e;
      console.log(`[renderer:${level}] ${message} (${String(sourceId).split('/').pop()}:${lineNumber})`);
    } : null,
  });
  // The agent's KWin script tells her from other windows by pid and title; the X11/XWayland input
  // shape needs her X window id. LegacyShell knew these itself — AgentShell must be told before
  // start(), so the first hello carries them and the desired state replays them after a restart.
  const xid = envFacts.server === 'x11' || envFacts.server === 'xwayland'
    ? overlay.getNativeWindowHandle().readUInt32LE(0) || null
    : null;
  desktopShell.overlay.identity({ pid: process.pid, title: OVERLAY_TITLE, xid });
  const server = caps.facts.server;
  const kind = overlayCtl.inputKind();
  const ceiling = caps.mechanisms().input;
  // The ceiling is only worth saying when the resolved strategy differs from it (a fallback).
  const fellBack = kind !== ceiling && !(kind === 'passthrough' && ceiling === 'none');
  console.log(`[capri] input: ${kind}${fellBack ? ` (ceiling: ${ceiling})` : ''}`);
  if (kind === 'passthrough') {
    console.warn(`[capri] input: ${ceiling} cannot reach a ${server === 'none' ? 'display-less' : server} window — she is seen, not clicked`);
  }
}

// Away (screen locked, asleep) or back: the overlay's only word of it (preload.js onPower).
function sendPower() {
  if (powerWatch) overlay?.webContents.send('power:state', powerWatch.state());
}

function sendCommand(name, payload = {}) {
  overlay?.webContents.send('capri:command', { name, ...payload });
}

// Ctrl+Alt+C: she folds herself away into her biochip in the corner, or comes back out of it.
function toggleVisible(force) {
  const visible = typeof force === 'boolean' ? force : !configRepo.load().visible;
  configRepo.save({ visible });
  sendCommand('stow', { on: !visible });
  refreshSessionFacts();
}

// The demo playback: one timer, owned by the player.
function createDemoPlayer({ steps, lang, send }) {
  let timer = null;
  return () => {
    clearTimeout(timer);
    const seq = steps(lang()); // in her language
    let i = 0;
    const next = () => {
      if (i >= seq.length) return;
      const [delay, evt] = seq[i++];
      timer = setTimeout(() => {
        send(evt);
        next();
      }, delay);
    };
    next();
  };
}
const playDemo = createDemoPlayer({
  steps: demoSteps,
  lang: () => resolveLang(configRepo.load().lang),
  send: (evt) => overlay?.webContents.send('claude:event', evt),
});

// During the demo, a little fake terminal for her to sit on and take over (window tracking is
// Windows only, so only there). Opened without stealing focus; closing it drops her off it.
let demoWin = null;
const DEMO_TERMINAL = `<body style="margin:0;background:#14101c;color:#8f8aa3;font:13px/1.7 Consolas,monospace;padding:14px 18px">
<div style="color:#36ff7a">PS C:\\night-city-api&gt; npm test -- gigs</div>
<div>&nbsp;&nbsp;GET /gigs</div><div style="color:#36ff7a">&nbsp;&nbsp;&nbsp;&nbsp;✓ returns 20 items per page</div>
<div style="color:#36ff7a">&nbsp;&nbsp;&nbsp;&nbsp;✓ paginates with a cursor</div><div style="color:#36ff7a">&nbsp;&nbsp;&nbsp;&nbsp;✓ rejects a bad cursor</div>
<div>&nbsp;&nbsp;6 passing (212ms)</div><div style="color:#36ff7a">PS C:\\night-city-api&gt; _</div></body>`;

function demoWindow(open) {
  demoWin?.destroy();
  demoWin = null;
  if (!open || !availableNow().windowTracking) return false;
  const b = overlay.getBounds();
  demoWin = new BrowserWindow({
    x: Math.round(b.x + b.width * 0.5 - 310), y: Math.round(b.y + b.height * 0.42), width: 620, height: 300,
    show: false, alwaysOnTop: PERCH_ON_TOP, title: 'night-city-api — npm test', backgroundColor: '#14101c', autoHideMenuBar: true,
  });
  demoWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(DEMO_TERMINAL)}`);
  demoWin.once('ready-to-show', () => demoWin?.showInactive());
  demoWin.on('closed', () => { demoWin = null; });
  return true;
}

// 'auto' -> the first system language Capri speaks, English otherwise (lang.js). Asked each time,
// so a change in the system's languages shows at her next start without touching the 'auto' kept in the config.
function systemLanguages() {
  return { preferred: app.getPreferredSystemLanguages(), fallback: [app.getSystemLocale(), app.getLocale()] };
}
function resolveLang(setting) {
  return lang.resolveLang(setting, systemLanguages(), LANGS);
}

// What the overlay gets: `lang` is the resolved one, `langSetting` what the user picked.
function rendererConfig() {
  return viewRendererConfig(store.get());
}

// What her settings window shows (settings-view.js), from the config and what's known here.
function settingsFacts() {
  const { apiKeys, ...cfg } = configRepo.load(); // the keys stay here: the window learns which are saved, no more
  const f = availableNow();
  const screens = displays();
  const current = targetDisplay();
  const { chatModels } = store.get().ui;
  return {
    cfg,
    keys: Object.fromEntries(Object.entries(apiKeys || {}).filter(([, v]) => Boolean(v)).map(([id]) => [id, true])),
    envKeys: Object.fromEntries(Object.entries(llm.PROVIDERS).filter(([, p]) => p.env && process.env[p.env]).map(([id]) => [id, true])),
    providers: Object.entries(llm.PROVIDERS).map(([id, p]) => ({ id, label: p.label, keyed: Boolean(p.env) })),
    assistants: Object.entries(ASSISTANTS).map(([id, a]) => ({ id, name: a.name })),
    models: chatModels ? [...chatModels] : null,
    screens: screens.map((d) => ({ id: d.id, width: d.size.width, height: d.size.height })),
    renderNow: store.get().session.render,
    lang: resolveLang(cfg.lang),
    langSetting: lang.langSetting(cfg.lang, LANGS),
    autoLang: resolveLang('auto'),
    assistant: cfg.claude ? activeAssistant() : null,
    hooksInstalled: cfg.claude ? Boolean(activeHooks().status().installed) : false,
    provider: llm.PROVIDERS[cfg.provider]?.label || cfg.provider,
    model: features.chat.pickModel(cfg),
    features: f,
    autostart: f.autostart && app.getLoginItemSettings(loginItemOptions()).openAtLogin,
    screen: { index: Math.max(0, screens.findIndex((d) => d.id === current.id)), count: screens.length, width: current.size.width, height: current.size.height },
    about: { version: app.getVersion(), platform: process.platform, arch: process.arch, electron: process.versions.electron, session: caps.facts.server === 'none' ? null : caps.facts.server },
    updates: updates?.view(),
  };
}

// What the overlay, her tray menu and the settings window are told when something changed. Nothing is
// written here: what she can do changes while she runs, and that is not a setting to keep on disk.
function broadcastConfig() {
  refreshSessionFacts();
  const cfg = rendererConfig();
  overlay?.webContents.send('capri:config', cfg);
  return cfg;
}

// `strict` (her settings window): saved to disk or not at all, and the error thrown to say so,
// before anything else hears of the change
function updateConfig(patch, { strict = false } = {}) {
  if (strict) configRepo.commit(patch);
  else configRepo.save(patch);
  if ('rest' in patch) {
    overlayCtl?.fit(); // the taskbar in her window or not
    desktopShell?.refresh();
  }
  return broadcastConfig();
}

// The facts the projections read, mirrored into the store: the resolved language and assistant,
// the hooks' state, the screens, the work area's gap, the login item, what she can do right now.
// The tray rebuilds itself through the store (only when its menu key changes); the settings window
// is redrawn from the same facts, as it was when the menu was rebuilt on every change.
function refreshSessionFacts() {
  const cfg = configRepo.load();
  const watched = activeAssistant();
  store.update('session', {
    port: PORT,
    platform: process.platform,
    home: app.getPath('home'),
    lang: resolveLang(cfg.lang),
    autoLang: resolveLang('auto'),
    langSetting: lang.langSetting(cfg.lang, LANGS),
    assistant: { id: watched.id, name: watched.name },
    hooksInstalled: Boolean(activeHooks().status().installed),
    displays: displays().map((d) => ({ id: d.id, width: d.size.width, height: d.size.height })),
    displayId: targetDisplay().id,
    chatModel: features.chat.pickModel(cfg),
    floorGap: overlayArea().gap,
    autostart: app.getLoginItemSettings(loginItemOptions()).openAtLogin,
    features: availableNow(),
  });
  settings?.update();
}

// The tray menu's action names, bound to what they do. Handlers read the live state at click time:
// the menu is not rebuilt on every change anymore, so nothing here may trust a captured snapshot.
function trayActions() {
  return {
    command: ({ name, ...payload }) => sendCommand(name, payload),
    demo: () => playDemo(),
    toggleVisible: () => toggleVisible(),
    settings: ({ section }) => settings?.open(section),
    config: ({ patch }) => updateConfig(patch),
    configChecked: ({ key }, item) => updateConfig({ [key]: item.checked }),
    soundsDir: () => {
      fs.mkdirSync(userSoundsDir(), { recursive: true });
      shell.openPath(userSoundsDir());
    },
    goScreen: ({ id }) => { if (id !== targetDisplay().id) sendCommand('goScreen', { id }); },
    provider: ({ id }) => features.setup.pickProvider(id),
    fetchModel: ({ name }) => features.setup.fetchModel(name).catch(() => { refreshSessionFacts(); tray?.rebuild(); }),
    ollamaSignin: () => features.chat.signIn(),
    claudeFolder: () => features.chat.claudeFolder(),
    forget: () => features.chat.forget(),
    watchScreen: (args, item) => {
      sendCommand('watchScreen', { on: item.checked });
      refreshSessionFacts();
      tray?.rebuild(); // the checkbox snaps back: she asks first, the config is not written yet
    },
    assistant: ({ id }) => {
      const other = activeAssistant().id !== id;
      updateConfig({ claude: true, assistant: id, ...(other && { linked: false, welcomed: false }) });
      if (other) sendCommand('assistantChanged');
    },
    render: ({ value }) => {
      if (configRepo.load().render === value) return;
      configRepo.save({ render });
      app.relaunch();
      app.exit(0);
    },
    autostart: (args, item) => {
      app.setLoginItemSettings({ ...loginItemOptions(), openAtLogin: item.checked });
      refreshSessionFacts();
    },
    hooks: ({ op }) => features.chat.runHooks(op),
    cancelReminder: ({ id }) => updateConfig({ reminders: (configRepo.load().reminders || []).filter((r) => r.id !== id) }),
    quit: () => app.quit(),
  };
}

// Run from a clone (`npm start`), electron.exe alone would open the default Electron app at login:
// it needs the project folder as argument.
function loginItemOptions() {
  return app.isPackaged ? {} : { path: process.execPath, args: [ROOT] };
}

// The features: each a factory over the store, the shell and the services it needs, with the
// window-touching parts handed in as callbacks. Created once the shell exists; the IPC channels
// and the tray only call what they return.
function createFeatures() {
  const secrets = createSecretStore({ safeStorage, log: createLogger({ scope: 'secrets' }) });
  const host = {
    updateConfig,
    sendCommand,
    refreshSessionFacts,
    openExternal: (url) => shell.openExternal(url),
    sendChatDelta: (id, text) => overlay?.webContents.send('chat:delta', { id, text }),
    sendToSettings: (channel, payload) => settings?.send(channel, payload),
    settingsUpdate: () => settings?.update(),
    progress: (payload) => overlay?.webContents.send('setup:progress', payload),
    targetDisplay,
    displays,
    home: () => app.getPath('home'),
    chooseFolder: async (defaultPath) => {
      const { canceled, filePaths } = await dialog.showOpenDialog({ properties: ['openDirectory'], defaultPath });
      return canceled || !filePaths[0] ? null : filePaths[0];
    },
    setAutostart: (on) => app.setLoginItemSettings({ ...loginItemOptions(), openAtLogin: on }),
    refit: () => { overlayCtl?.fit(); desktopShell?.refresh(); },
    cpus: () => os.cpus(),
  };
  const chat = createChat({
    store, clock, config: configRepo, llm, ollama, openKeys: secrets.openAll, fs, memory,
    assistant: activeAssistant, hooks: activeHooks, host,
  });
  return {
    chat,
    look: createLook({ store, shell: desktopShell, clock, config: configRepo, llm, ollama, chat, nativeImage, host }),
    apps: createApps({ shell: desktopShell, apps, launch, files, host }),
    setup: createSetup({ store, shell: desktopShell, config: configRepo, llm, ollama, setup, secrets, chat, totalmem: () => os.totalmem(), host }),
    settings: createSettings({
      store, shell: desktopShell, config: configRepo, log: createLogger({ scope: 'settings' }),
      patch: settingsPatch, llm, chat, secrets, langs: LANGS, assistants: Object.keys(ASSISTANTS), host,
    }),
    updates: createUpdates({ store, controller: updates, isReleasePage, host }),
  };
}

function createTray() {
  tray = createTrayAdapter({
    Tray, Menu, clock, store,
    icon: nativeImage.createFromPath(path.join(ROOT, 'assets', 'icons', 'tray.png')),
    dicts: {
      tray: TRAY, langs: LANGS,
      providers: Object.entries(llm.PROVIDERS).map(([id, p]) => ({ id, label: p.label })),
      assistants: Object.entries(ASSISTANTS).map(([id, a]) => ({ id, name: a.name })),
      claudeModes: llm.CLAUDE_MODES,
    },
    actions: trayActions(),
  });
}

// Every IPC channel is declared in app/ipc/channels/* and wired only through the registry
// (app/ipc/registry.js): the sender's window role and the payload schema are checked there, and a
// refusal is logged and dropped. The handler bodies below are the composition root's until S5-T4
// moves them into features; they are handed to the channels as deps, unchanged in behaviour.
function registerChannels() {
  const registry = createIpcRegistry({
    ipcMain,
    roleOf: (sender) => {
      if (overlay && !overlay.isDestroyed() && sender.id === overlay.webContents.id) return 'overlay';
      if (settings?.owns(sender)) return 'settings';
      return null;
    },
    log: createLogger({ scope: 'ipc' }),
    dev: DEV,
  });

  const deps = {
    // the enums the config:set schema is built from (the same lists her menu and settings use)
    langs: LANGS,
    providers: Object.keys(llm.PROVIDERS),
    assistants: Object.keys(ASSISTANTS),
    claudeModes: llm.CLAUDE_MODES,

    rendererReady: () => {
      sendPower(); // a reload while you were away: she starts paused
      if (!SMOKE) return;
      const cfg = configRepo.load();
      console.log(`[capri] smoke ready: ${process.platform}/${process.arch} lang=${resolveLang(cfg.lang)} (${lang.langSetting(cfg.lang, LANGS)})`);
      smokeSettings().then(() => app.quit(), (err) => {
        console.error('[capri] smoke settings failed:', err?.message ?? err);
        app.exit(1);
      });
    },
    setInteractive: (on) => {
      if (process.platform !== 'linux') overlay?.setIgnoreMouseEvents(!on, { forward: true });
    },
    setShape: ({ rects, dpr }) => {
      if (process.platform !== 'linux') return;
      overlayCtl?.setZones({ rects, dpr });
    },
    rearm: () => overlayCtl?.rearm(), // the pointer moved over her and she never heard of it
    focusOverlay: (on) => overlayCtl?.focus(on),
    cursor: () => {
      // KDE Wayland: XWayland only follows the pointer over X windows, so Electron's own
      // point goes stale over native Wayland ones; the KWin script knows where it really is
      const p = desktopShell.cursor() || screen.getCursorScreenPoint();
      // native Wayland: a client does not know where its window is, KWin does
      const b = overlayCtl.bounds();
      const inside = p.x >= b.x && p.y >= b.y && p.x < b.x + b.width && p.y < b.y + b.height;
      return { x: p.x - b.x, y: p.y - b.y, inside, display: displayAt(p).id };
    },
    // your screens (their bounds), the one she's on, and where her window is
    screensList: () => {
      const o = overlayCtl.bounds();
      return {
        current: targetDisplay().id,
        origin: { x: o.x, y: o.y },
        list: displays().map(({ id, bounds: b }) => ({ id, x: b.x, y: b.y, w: b.width, h: b.height })),
      };
    },
    screensMove: async (id) => {
      const area = moveOverlay(id);
      if (!area) return null;
      const o = await overlayCtl.place(area);
      return { origin: { x: o.x, y: o.y }, width: o.width, height: o.height, gap: overlayArea().gap };
    },
    configGet: () => rendererConfig(),
    configSet: (patch) => updateConfig(patch),
    windowsGet: () => store.get().session.windows,
    // right-clicking her: the same menu as the tray icon
    openMenu: () => tray?.popup(overlay),
    // her report card's copy button: a picture of that part of the overlay, on the clipboard
    copyPanel: async (rect) => {
      const image = await overlay.webContents.capturePage(rect);
      if (image.isEmpty()) return false;
      const png = new Blob([image.toPNG()], { type: 'image/png' });
      await clipboard.write([new ClipboardItem({ 'image/png': png })]);
      return true;
    },
    listSounds: () => {
      try {
        return fs.readdirSync(userSoundsDir())
          .filter((f) => SOUND_EXT.test(f))
          .map((f) => ({ name: f.replace(SOUND_EXT, '').toLowerCase(), url: `capri://usersounds/${encodeURIComponent(f)}` }));
      } catch {
        return [];
     }
    },
    demoWindow: (open) => demoWindow(open),

    hooksStatus: () => features.chat.hooksStatus(),
    // her welcome panel's buttons
    hooksInstall: () => features.chat.installHooks(),
    claudeFound: () => features.chat.claudeFound(),
    claudeHelp: () => features.chat.claudeHelp(),

    // talking to her (chat.js): is Ollama there, with a model to talk with
    chatStatus: () => features.chat.status(),

    // her answer, streamed to the overlay piece by piece as `chat:delta`
    chatSend: (request) => features.chat.send(request),
    chatStop: (id) => features.chat.stop(id),
    chatMemory: () => features.chat.history(),
    chatRemember: (history) => features.chat.remember(history),
    openOllama: () => features.chat.openOllama(),

    // she looks at your screen (look.js): the picture first, then what her AI says about it
    lookSnap: () => features.look.snap(),
    lookSay: (request) => features.look.say(request),
    lookWhere: () => features.look.where(),
    cpu: () => features.look.cpu(),

    // setting her up with buttons (setup.js): Ollama and a model, or a key, or an address
    setupInfo: () => features.setup.info(),
    setupOllama: () => features.setup.ollamaState(),
    setupInstall: () => features.setup.install(),
    setupStart: () => features.setup.start(),
    setupPull: (name) => features.setup.pull(name),
    setupCancel: () => features.setup.cancel(),
    setupUse: (choice) => features.setup.use(choice),
    setupKeyPage: (provider) => features.setup.keyPage(provider),
    setupLaunch: (integration) => features.setup.launchIntegration(integration),

    // closing an app you asked her to close, once you've clicked to confirm (apps.js)
    appsList: () => features.apps.list(),
    appsFind: (wanted) => features.apps.find(wanted),
    appsClose: (request) => features.apps.close(request),
    // opening things you ask her to (launch.js): an app or a game, your music, a website
    appsFindLaunch: (text) => features.apps.findLaunch(text),
    appsLaunch: (item) => features.apps.launch(item),
    appsMedia: (action) => features.apps.media(action),
    appsMusic: (query) => features.apps.music(query),
    appsYoutube: (query) => features.apps.youtube(query),
    appsRoblox: (query) => features.apps.roblox(query),
    appsSite: (address) => features.apps.site(address),
    webSearch: (query) => features.apps.webSearch(query),

    // your files (files.js): a search, opening what it found, a screenshot
    filesSearch: (query) => features.apps.searchFiles(query),
    filesOpen: (request) => features.apps.openFile(request),
    filesScreenshot: () => features.apps.screenshot(),

    // her guide: where her tray icon is (it lives in the taskbar, off the overlay, hence overlay
    // coordinates past its edge), and the corner by the clock in case it is hidden
    guideTray: () => {
      const o = overlay.getBounds();
      const d = targetDisplay().bounds;
      const b = tray?.getBounds();
      const icon = b && b.width > 0 ? { x: b.x - o.x, y: b.y - o.y, w: b.width, h: b.height } : null;
      const corner = { x: d.x + d.width - 150 - o.x, y: d.y + d.height - 44 - o.y, w: 140, h: 40 };
      return { icon, corner };
    },
    // her guide: the assistant's folder, its settings file selected
    guideClaudeFolder: () => {
      const file = activeHooks().status().file;
      const dir = path.dirname(file);
      if (!fs.existsSync(dir)) return { found: false, dir };
      if (fs.existsSync(file)) shell.showItemInFolder(file);
      else shell.openPath(dir);
      return { found: true, dir, file: fs.existsSync(file), label: fs.existsSync(file) ? path.basename(file) : path.basename(dir) };
    },

    // her settings window (settings-preload.js): the registry answers these only for that window
    settingsView: () => settingsView(settingsFacts()),
    settingsClose: () => settings?.close(),
    settingsMenu: () => tray?.popup(settings.window()),
    settingsSet: (patch) => features.settings.apply(patch),
    settingsKey: (input) => features.settings.saveKey(input),
    settingsReset: () => features.settings.reset(),
    settingsRestart: () => {
      app.relaunch();
      app.quit(); // not exit(): will-quit still stops her window watcher and frees her shortcuts
    },
    settingsReady: (info) => {
      if (DEV || SMOKE) console.log('[capri] settings ready:', JSON.stringify(info));
      settingsGate.ready(info);
    },

    updatesCheck: () => features.updates.check(),
    updatesDownload: () => features.updates.download(),
    // "Update and restart", confirmed in the window first (settings.js confirmUpdate)
    updatesInstall: (confirmed) => features.updates.install(confirmed),
    updatesPage: () => features.updates.page(),
  };

  registerOverlayChannels(registry.defineChannel, deps);
  registerChatChannels(registry.defineChannel, deps);
  registerLookChannels(registry.defineChannel, deps);
  registerAppsChannels(registry.defineChannel, deps);
  registerFilesChannels(registry.defineChannel, deps);
  registerSetupChannels(registry.defineChannel, deps);
  registerGuideChannels(registry.defineChannel, deps);
  registerSettingsChannels(registry.defineChannel, deps);
  registerUpdatesChannels(registry.defineChannel, deps);
}

// --smoke-test: her settings window opens with its sections, asking again brings back the same
// one, Escape closes it, and the overlay is still there after.
// One field changed through the window as a person would (her volume slider): it must reach the
// config, the file on disk, the overlay, and come back to the window in the status line.
async function smokeSettingsChange(win) {
  const target = configRepo.load().volume === 0.3 ? 0.5 : 0.3;
  await win.webContents.executeJavaScript(`(() => {
    const range = document.getElementById('field-volume');
    range.value = '${Math.round(target * 100)}';
    range.dispatchEvent(new Event('input', { bubbles: true }));
    range.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const poll = async (check, what) => {
    for (let i = 0; i < 30; i++) {
      if (await check()) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`settings change: ${what}`);
  };
  await poll(() => configRepo.load().volume === target, 'config not updated');
  await poll(() => JSON.parse(fs.readFileSync(configRepo.file(), 'utf8')).volume === target, 'config file not written');
  await poll(async () => (await overlay.webContents.executeJavaScript('window.dev?.voice?.volume')) === target, 'overlay not updated');
  await poll(async () => (await win.webContents.executeJavaScript(
    `(() => { const s = document.getElementById('status'); return Boolean(s.textContent) && !s.classList.contains('settings__status--error') && document.getElementById('field-volume').value; })()`)) === String(Math.round(target * 100)), 'window did not say it was saved');
  return `volume=${target}`;
}

async function smokeSettings() {
  const ready = settingsGate.wait();
  const win = settings.open();
  const info = await ready;
  if (info?.sections !== 4) throw new Error(`settings shows ${info?.sections} sections`);
  if (settings.open() !== win) throw new Error('a second settings window opened');
  const windows = BrowserWindow.getAllWindows().length;
  // its fonts come through tokens.css (@import): they must load from the settings page too
  const fonts = await win.webContents.executeJavaScript(
    `Promise.all(['700 16px "Chakra Petch"', '400 13px "JetBrains Mono"'].map((f) => document.fonts.load(f).then((l) => l.length)))`);
  if (fonts.some((n) => !n)) throw new Error(`settings fonts did not load: ${fonts}`);
  // drawn again with the focus on a control: the focus stays on it
  await win.webContents.executeJavaScript(`document.getElementById('menu-general').focus()`);
  settings.update();
  const kept = await win.webContents.executeJavaScript(
    `new Promise((r) => setTimeout(() => r(document.activeElement?.id || null), 300))`);
  if (kept !== 'menu-general') throw new Error(`focus lost when the settings were drawn again (${kept})`);
  const changed = await smokeSettingsChange(win);
  // a field's hint is read with it: its display mode always says when it's taken into account
  const described = await win.webContents.executeJavaScript(`(() => {
    const ids = (document.getElementById('field-render')?.getAttribute('aria-describedby') || '').split(' ').filter(Boolean);
    return ids.length > 0 && ids.every((id) => document.getElementById(id)?.textContent);
  })()`);
  if (!described) throw new Error('settings hints not tied to their fields (aria-describedby)');
  // shown first (ready-to-show may come after the page said it's ready), then Escape, sent again
  // until it lands: on Xvfb or a CI desktop a key can go before the window really has the focus
  if (!win.isVisible()) await new Promise((resolve) => { win.once('show', resolve); setTimeout(resolve, 5000); });
  let closed = false;
  win.once('closed', () => { closed = true; });
  for (let i = 0; i < 10 && !closed; i++) {
    win.webContents.focus();
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!closed) throw new Error('Escape did not close the settings window');
  if (settings.isOpen() || !overlay || overlay.isDestroyed()) throw new Error('closing the settings touched the overlay');
  // opened again after closing: a new window, the one before is gone
  const again = settingsGate.wait();
  const second = settings.open();
  await again;
  if (second === win) throw new Error('the closed settings window came back');
  settings.close();
  console.log(`[capri] smoke settings: ok (sections=${info.sections}, focus=${info.focused}, windows=${windows}, ${changed})`);
}

// How her window is drawn, set before Electron starts (her menu › Display). On some PCs her see-through
// window shows up black (NVIDIA with FXAA, MFAA or HDR on, for one): drawing it through OpenGL, or
// without the graphics card, often fixes it.
function applyRender() {
  const { render } = configRepo.load();
  store.update('session', { render: render || 'auto' }); // her settings say when a restart is due
  if (render === 'gl') app.commandLine.appendSwitch('use-angle', 'gl');
  if (render === 'software') {
    app.disableHardwareAcceleration();
    app.commandLine.appendSwitch('enable-unsafe-swiftshader'); // her drawing still needs WebGL, done on the CPU
  }
  // --dev: what Chromium ended up drawing with. One line for the three features that decide
  // whether her window draws at all; the full report only when one of them is off — that is
  // the case worth diagnosing, and the only one where the wall of JSON earns its place.
  if (DEV) app.whenReady().then(() => setTimeout(() => {
    const gpu = app.getGPUFeatureStatus();
    const brief = (key) => String(gpu[key] || 'unknown').replace(/^enabled.*$/, 'on').replace(/^disabled_/, 'off:');
    console.log(`[capri] render: ${render} (compositing ${brief('gpu_compositing')}, webgl ${brief('webgl')}, raster ${brief('rasterization')})`);
    if (!/^enabled/.test(String(gpu.webgl)) || !/^enabled/.test(String(gpu.gpu_compositing))) {
      console.log('[capri] gpu:', JSON.stringify(gpu));
    }
  }, 4000));
}

function main() {
  applyRender();
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }
  app.on('second-instance', () => sendCommand('status'));

  app.whenReady().then(() => {
    if (!['codex', 'claude'].includes(configRepo.load().assistant)) configRepo.save({ assistant: activeAssistant().id });
    if (!DEV) Menu.setApplicationMenu(null);
    serveProtocol();
    settings = createSettingsWindow({
      BrowserWindow,
      preload: path.join(__dirname, '..', 'settings-preload.js'),
      url: 'capri://app/src/renderer/settings.html',
      view: () => settingsView(settingsFacts()),
      area: () => targetDisplay().workArea,
    });
    updates = startUpdates({ app, smoke: SMOKE, onChange: (view) => features?.updates.changed(view) });
    createOverlay();
    features = createFeatures();
    registerChannels();
    refreshSessionFacts();
    createTray();
    // What she offers follows the agent's life cycle: the menu, the overlay and the settings hear of
    // it. Not on 'stopped': that is the shell being torn down at quit, when her window may already be
    // destroyed — nobody is left to tell, and sending to it throws.
    desktopShell.health.subscribe((h) => { if (h.state !== 'stopped') broadcastConfig(); });
    // The shell owns the adapters, the input policy and Ctrl+Alt+C; main only reacts to what it says.
    desktopShell.control.onHotkey.subscribe((id) => { if (id === 'stow') toggleVisible(); });
    // The renderer's picture is a projection of the last frame: local coordinates from the
    // overlay's confirmed place, devices merged in. A new revision is a new desktop; the same
    // revision said again (refresh) is the overlay having moved — re-project, do not re-read.
    const sendWindows = () => {
      const { frame, devices } = store.get().session;
      if (!frame || !overlay || overlay.isDestroyed()) return;
      const windows = toRendererPayload(frame, overlayCtl.bounds(), devices);
      store.update('session', { windows });
      overlay.webContents.send('windows:update', windows);
    };
    desktopShell.observe.facts.subscribe((fact) => {
      if (fact?.kind !== 'devices') return;
      store.update('session', { devices: { usb: fact.usb, plug: fact.plug } });
      sendWindows();
    });
    desktopShell.observe.frames.subscribe((frame) => {
      const prev = store.get().session.frame;
      if (prev && frame.rev < prev.rev) return; // a stale revision: nothing to learn
      const dockCame = frame.dock && !prev?.dock;
      store.update('session', { frame });
      if (dockCame && configRepo.load().rest === 'taskbar') overlayCtl?.raise();
      sendWindows();
    });
    desktopShell.health.subscribe((h) => {
      if (h.state !== 'ready') return;
      refreshWorkAreas(); // the platform may know the work area better once it is up
      // Native Wayland: her window takes the mouse only while the pointer is said to be over her;
      // if it never is, nothing reaches her, and the log says why that may be.
      if (desktopShell.caps().overlay.focus === 'compositor' && overlayCtl?.inputKind() === 'toggle') {
        setTimeout(() => {
          const s = overlayCtl?.inputStats();
          if (s && s.pointers === 0) {
            console.warn('[capri] input region: the pointer was never reported in her window\'s coordinates, so she takes no clicks. '
              + 'The KWin script may not find her window: see `journalctl --user -b | grep -i capri-windows`');
          }
        }, 8000);
      }
    });

    desktopShell.start();

    if (!SMOKE) {
      const bridge = createBridge({
        port: PORT,
        clock,
        log: createLogger({ scope: 'bridge' }),
        // her own Claude Code chat's hooks would cover its answer with theirs
        onEvent: (evt) => !llm.isChatSession(evt.session_id) && overlay?.webContents.send('claude:event', evt),
        debug: DEV ? createDebugHandler({
          BrowserWindow,
          fs,
          overlay: () => overlay,
          settings: () => settings,
          tray: () => tray,
          power: () => powerWatch,
          sendCommand,
          captureDir: () => path.join(app.isPackaged ? app.getPath('userData') : ROOT, 'captures'),
          alwaysOnTop: PERCH_ON_TOP,
        }) : null,
      });
      bridge.start().catch(() => { /* intentional: a quit before the first listen is not an error */ });
      app.once('will-quit', () => { bridge.stop(); });
    }

    llm.restoreClaude(memory.read().claude);

    if (!SMOKE) features.chat.refreshModels(); // for her menu's model list
    if (!SMOKE) setTimeout(() => launch.launchables().catch(() => {}), 20000); // what she can open, before you ask
    // a screen plugged in, unplugged, or rearranged: her window fitted again, and she learns of it
    const screensChanged = () => {
      overlayCtl?.fit();
      desktopShell?.refresh();
      refreshSessionFacts();
      sendCommand('screens');
      refreshWorkAreas(); // the panels may sit differently on the new arrangement
    };

    screen.on('display-metrics-changed', screensChanged);
    screen.on('display-added', screensChanged);
    screen.on('display-removed', screensChanged);
    // after sleep or a locked screen, once Windows has settled
    powerMonitor.on('resume', () => setTimeout(() => overlayCtl?.rearm(), 2000));
    powerMonitor.on('unlock-screen', () => setTimeout(() => overlayCtl?.rearm(), 1000));
    // and meanwhile her overlay pauses what's only for show (power.js; the macOS window watcher
    // pauses its helper on the same events itself: windows.js). Main goes on: the bridge still
    // takes Claude Code's events and passes them on, she shows what matters once you're back.
    let screenSaver = null;
    powerWatch = watchPower({
      power: powerMonitor, onChange: sendPower,
      isLocked: async () => {
        if (!screenSaver) return null;
        const [on] = await screenSaver.call({
          destination: 'org.freedesktop.ScreenSaver', path: '/org/freedesktop/ScreenSaver',
          iface: 'org.freedesktop.ScreenSaver', member: 'GetActive',
        });
        return Boolean(on);
      },
    });
    
    require('./linux/dbus-mini').Bus.connect().then((bus) => {
      app.once('will-quit', () => bus.close());
      const owners = new Map();
      let resolvedAt = 0;
      const onActive = (name) => async (msg) => {
        if (msg.signature !== 'b' || msg.buf.length < msg.bodyStart + 4) return;
        let owner = owners.get(name);
        if (owner === undefined || (owner !== msg.sender && Date.now() - resolvedAt > 5000)) {
          resolvedAt = Date.now();
          owner = await bus.getNameOwner(name).catch(() => null);
          owners.set(name, owner);
        }
        if (owner && msg.sender !== owner) return;
        powerWatch?.emit(msg.buf.readUInt32LE(msg.bodyStart) ? 'lock-screen' : 'unlock-screen');
      };
      bus.subscribe({ iface: 'org.freedesktop.ScreenSaver', member: 'ActiveChanged' },
        onActive('org.freedesktop.ScreenSaver')).catch(() => {});
      bus.subscribe({ iface: 'org.gnome.ScreenSaver', member: 'ActiveChanged' },
        onActive('org.gnome.ScreenSaver')).catch(() => {});
    }).catch(() => {});
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    powerWatch?.stop();
    desktopShell?.stop();
    overlayCtl?.close();
  });
  app.on('window-all-closed', () => {});
}

main();
