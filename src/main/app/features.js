'use strict';

// The feature factories, assembled: each takes the store, the shell and the host callbacks it
// needs; the IPC channels and the tray only call what they return. The provider clients and
// the legacy services are required here, once, and handed in.

const os = require('node:os');
const { createLogger } = require('../core/log');
const { createSecretStore } = require('../core/secrets');
const { createChat } = require('../features/chat');
const { createLook } = require('../features/look');
const { createApps } = require('../features/apps');
const { createSetup } = require('../features/setup');
const { createSettings } = require('../features/settings');
const { createUpdates } = require('../features/updates');
const { isReleasePage } = require('../updates');
const { ASSISTANTS, refreshHooks } = require('../assistants');
const { LANGS } = require('../labels');
const llm = require('../llm');
const ollama = require('../ollama');
const setup = require('../setup');
const apps = require('../apps');
const { createLaunch } = require('../launch');
const { createFiles } = require('../files');
const { createCapturer } = require('./capturer');
const settingsPatch = require('../settings-patch');

function createFeatures({
  store, desktopShell, clock, configRepo, host, desktop, updates, memory,
  app, shell, dialog, fs, safeStorage, nativeImage, settings, smoke, capturer = null,
}) {
  const secrets = createSecretStore({ safeStorage, log: createLogger({ scope: 'secrets' }) });
  const callbacks = {
    updateConfig: host.updateConfig,
    sendCommand: host.sendCommand,
    refreshSessionFacts: host.refreshSessionFacts,
    openExternal: (url) => shell.openExternal(url),
    sendChatDelta: (id, text) => desktop.overlay()?.webContents.send('chat:delta', { id, text }),
    sendToSettings: (channel, payload) => settings()?.send(channel, payload),
    settingsUpdate: () => settings()?.update(),
    progress: (payload) => desktop.overlay()?.webContents.send('setup:progress', payload),
    targetDisplay: desktop.targetDisplay,
    shellDisplay: desktop.shellDisplay,
    displays: desktop.displays,
    home: () => app.getPath('home'),
    chooseFolder: async (defaultPath) => {
      const { canceled, filePaths } = await dialog.showOpenDialog({ properties: ['openDirectory'], defaultPath });
      return canceled || !filePaths[0] ? null : filePaths[0];
    },
    setAutostart: (on) => app.setLoginItemSettings({ ...host.loginItemOptions(), openAtLogin: on }),
    refit: () => { desktop.ctl()?.fit(); desktop.shell()?.refresh(); },
    cpus: () => os.cpus(),
    userPath: (name) => app.getPath(name),
    openPath: (file) => shell.openPath(file),
    showItemInFolder: (file) => shell.showItemInFolder(file),
    protocolHandler: (scheme) => app.getApplicationNameForProtocol(scheme),
  };
  const launch = createLaunch({
    shell: desktopShell, userPath: callbacks.userPath, openExternal: callbacks.openExternal,
    openPath: callbacks.openPath, protocolHandler: callbacks.protocolHandler,
  });
  const hostCapturer = capturer || createCapturer(require('electron'));
  const captureScreen = async (o) => {
    try {
      const b = await desktopShell.os.screenshot(o);
      if (b) return b;
    } catch { /* intentional: fall back to the host's own capture */ }
    return desktopShell.caps().screenshot.includes('capturer') ? hostCapturer.capture(o) : null;
  };
  const files = createFiles({
    shell: desktopShell, captureScreen, userPath: callbacks.userPath, openPath: callbacks.openPath,
    showItemInFolder: callbacks.showItemInFolder,
    shellDisplay: desktop.shellDisplay, displays: desktop.displays,
  });
  const chat = createChat({
    store, clock, config: configRepo, llm, ollama, openKeys: secrets.openAll, fs, memory,
    assistant: host.activeAssistant, hooks: host.activeHooks, host: callbacks,
  });
  llm.restoreClaude(memory.read().claude);
  // never from a checkout: it would repoint the installed app's hooks at the sources
  if (app.isPackaged && !smoke) refreshHooks();

  if (!smoke) {
    chat.refreshModels(); // for her menu's model list
    setTimeout(() => launch.launchables().catch(() => {}), 20000); // what she can open, before you ask
  }
  return {
    chat,
    look: createLook({ store, captureScreen, clock, config: configRepo, llm, ollama, chat, nativeImage, host: callbacks }),
    apps: createApps({ shell: desktopShell, apps, launch, files, host: callbacks }),
    setup: createSetup({ store, shell: desktopShell, config: configRepo, llm, ollama, setup, secrets, chat, totalmem: () => os.totalmem(), host: callbacks }),
    settings: createSettings({
      store, shell: desktopShell, config: configRepo, log: createLogger({ scope: 'settings' }),
      patch: settingsPatch, llm, chat, secrets, langs: LANGS, assistants: Object.keys(ASSISTANTS), host: callbacks,
    }),
    updates: createUpdates({ store, controller: updates, isReleasePage, host: callbacks }),
  };
}

module.exports = { createFeatures };