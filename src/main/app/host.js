'use strict';

// The application's host side: what the overlay, the tray menu and the settings window are
// told, and what their actions do. The projections themselves are pure (core/views); this is
// the wiring around them. The services created around this one (features, demo, settings,
// tray, power, updates) are handed in as getters and only read at call time.

const path = require('node:path');
const { TRAY, LANGS } = require('../labels');
const lang = require('../lang');
const { ASSISTANTS, assistant } = require('../assistants');
const { viewRendererConfig } = require('../core/views/renderer-config');
const { createTray: createTrayAdapter } = require('./tray');
const { createSettingsWindow } = require('../settings-window');
const { settingsView } = require('../settings-view');
const { startUpdates } = require('../updates');

function createHost({
  app, shell, fs, store, configRepo, clock, desktop, llm, root, port,
  features, demo, settings, tray, power, updates,
}) {
  const activeAssistant = () => assistant(configRepo.load().assistant); // Claude Code, Codex or Antigravity
  const activeHooks = () => activeAssistant().hooks;
  const userSoundsDir = () => path.join(app.getPath('userData'), 'sounds');
  // 'auto' -> the first system language Capri speaks, English otherwise. Asked each time, so a
  // change in the system's languages shows at her next start without touching the kept setting.
  const systemLanguages = () => ({ preferred: app.getPreferredSystemLanguages(), fallback: [app.getSystemLocale(), app.getLocale()] });
  const resolveLang = (setting) => lang.resolveLang(setting, systemLanguages(), LANGS);
  // Run from a clone (`npm start`), the executable alone would open the default Electron app at
  // login: it needs the project folder as argument.
  const loginItemOptions = () => (app.isPackaged ? {} : { path: process.execPath, args: [root] });
  const rendererConfig = () => viewRendererConfig(store.get());
  const availableNow = () => desktop.availableNow();

  const sendPower = () => {
    const watch = power();
    if (watch) desktop.overlay()?.webContents.send('power:state', watch.state());
  };
  const sendCommand = (name, payload = {}) => {
    desktop.overlay()?.webContents.send('capri:command', { name, ...payload });
  };
  // Ctrl+Alt+C: she folds herself away into her biochip in the corner, or comes back out of it.
  const toggleVisible = (force) => {
    const visible = typeof force === 'boolean' ? force : !configRepo.load().visible;
    configRepo.save({ visible });
    sendCommand('stow', { on: !visible });
    refreshSessionFacts();
  };

  // What her settings window shows, from the config and what's known here. The keys stay here:
  // the window learns which are saved, no more.
  function settingsFacts() {
    const { apiKeys, ...cfg } = configRepo.load();
    const f = availableNow();
    const screens = desktop.displays();
    const current = desktop.targetDisplay();
    const { chatModels } = store.get().ui;
    const { server } = store.get().session.env;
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
      model: features().chat.pickModel(cfg),
      features: f,
      autostart: f.autostart && app.getLoginItemSettings(loginItemOptions()).openAtLogin,
      screen: { index: Math.max(0, screens.findIndex((d) => d.id === current.id)), count: screens.length, width: current.size.width, height: current.size.height },
      about: { version: app.getVersion(), platform: process.platform, arch: process.arch, electron: process.versions.electron, session: server === 'none' ? null : server },
      updates: updates()?.view(),
    };
  }

  // What the overlay, her tray menu and the settings window are told when something changed.
  // Nothing is written here: what she can do changes while she runs, not a setting to keep.
  function broadcastConfig() {
    refreshSessionFacts();
    const cfg = rendererConfig();
    desktop.overlay()?.webContents.send('capri:config', cfg);
    return cfg;
  }

  // `strict` (her settings window): saved to disk or not at all, and the error thrown to say so,
  // before anything else hears of the change.
  function updateConfig(patch, { strict = false } = {}) {
    if (strict) configRepo.commit(patch);
    else configRepo.save(patch);
    if ('rest' in patch) {
      desktop.ctl()?.fit(); // the taskbar in her window or not
      desktop.shell()?.refresh();
    }
    return broadcastConfig();
  }

  // The facts the projections read, mirrored into the store: the resolved language and
  // assistant, the hooks' state, the screens, the work area's gap, the login item, what she can
  // do right now. The tray rebuilds itself through the store; the settings window is redrawn
  // from the same facts.
  function refreshSessionFacts() {
    const cfg = configRepo.load();
    const watched = activeAssistant();
    store.update('session', {
      port,
      platform: process.platform,
      home: app.getPath('home'),
      lang: resolveLang(cfg.lang),
      autoLang: resolveLang('auto'),
      langSetting: lang.langSetting(cfg.lang, LANGS),
      assistant: { id: watched.id, name: watched.name },
      hooksInstalled: Boolean(activeHooks().status().installed),
      displays: desktop.displays().map((d) => ({ id: d.id, width: d.size.width, height: d.size.height })),
      displayId: desktop.targetDisplay().id,
      chatModel: features().chat.pickModel(cfg),
      floorGap: desktop.overlayArea().gap,
      autostart: app.getLoginItemSettings(loginItemOptions()).openAtLogin,
      features: availableNow(),
    });
    settings()?.update();
  }

  // The tray menu's action names, bound to what they do. Handlers read the live state at click
  // time: the menu is not rebuilt on every change, so nothing here may trust a captured snapshot.
  const trayActions = () => ({
    command: ({ name, ...payload }) => sendCommand(name, payload),
    demo: () => demo().play(),
    toggleVisible: () => toggleVisible(),
    settings: ({ section }) => settings()?.open(section),
    config: ({ patch }) => updateConfig(patch),
    configChecked: ({ key }, item) => updateConfig({ [key]: item.checked }),
    soundsDir: () => {
      fs.mkdirSync(userSoundsDir(), { recursive: true });
      shell.openPath(userSoundsDir());
    },
    goScreen: ({ id }) => { if (id !== desktop.targetDisplay().id) sendCommand('goScreen', { id }); },
    provider: ({ id }) => features().setup.pickProvider(id),
    fetchModel: ({ name }) => features().setup.fetchModel(name).catch(() => { refreshSessionFacts(); tray()?.rebuild(); }),
    ollamaSignin: () => features().chat.signIn(),
    claudeFolder: () => features().chat.claudeFolder(),
    forget: () => features().chat.forget(),
    watchScreen: (args, item) => {
      sendCommand('watchScreen', { on: item.checked });
      refreshSessionFacts();
      tray()?.rebuild(); // the checkbox snaps back: she asks first, the config is not written yet
    },
    assistant: ({ id }) => {
      const other = activeAssistant().id !== id;
      updateConfig({ claude: true, assistant: id, ...(other && { linked: false, welcomed: false }) });
      if (other) sendCommand('assistantChanged');
    },
    render: ({ value }) => {
      if (configRepo.load().render === value) return;
      configRepo.save({ render: value });
      app.relaunch();
      app.quit();
    },
    autostart: (args, item) => {
      app.setLoginItemSettings({ ...loginItemOptions(), openAtLogin: item.checked });
      refreshSessionFacts();
    },
    hooks: ({ op }) => features().chat.runHooks(op),
    cancelReminder: ({ id }) => updateConfig({ reminders: (configRepo.load().reminders || []).filter((r) => r.id !== id) }),
    quit: () => app.quit(),
  });

  const createTray = ({ Tray, Menu, nativeImage, iconPath }) => createTrayAdapter({
    Tray, Menu, clock, store,
    icon: nativeImage.createFromPath(iconPath),
    dicts: {
      tray: TRAY, langs: LANGS,
      providers: Object.entries(llm.PROVIDERS).map(([id, p]) => ({ id, label: p.label })),
      assistants: Object.entries(ASSISTANTS).map(([id, a]) => ({ id, name: a.name })),
      claudeModes: llm.CLAUDE_MODES,
    },
    actions: trayActions(),
  });

  const createSettings = ({ BrowserWindow }) => createSettingsWindow({
    BrowserWindow,
    preload: path.join(__dirname, '..', '..', 'settings-preload.js'),
    url: 'capri://app/src/renderer/settings.html',
    view: () => settingsView(settingsFacts()),
    area: () => desktop.targetDisplay().workArea,
  });

  const createUpdates = ({ app: electronApp, smoke }) => startUpdates({
    app: electronApp, smoke, onChange: (view) => features()?.updates.changed(view),
  });

  return {
    activeAssistant, activeHooks, userSoundsDir, resolveLang, loginItemOptions,
    rendererConfig, settingsFacts, availableNow, broadcastConfig, updateConfig, refreshSessionFacts,
    sendCommand, sendPower, toggleVisible, createTray, createSettings, createUpdates,
  };
}

module.exports = { createHost };