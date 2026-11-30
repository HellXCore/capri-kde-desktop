'use strict';

// The IPC handler bodies and the registry wiring: every channel is declared in channels/* and
// wired only through the registry — the sender's window role and the payload schema are checked
// there, and a refusal is logged and dropped. The bodies delegate to the host, the features and
// the desktop; what is still the composition's own (the cursor, the screens, the clipboard) is
// said here.

const path = require('node:path');
const { createLogger } = require('../../core/log');
const { createIpcRegistry } = require('./registry');
const { registerOverlayChannels } = require('./channels/overlay');
const { registerChatChannels } = require('./channels/chat');
const { registerLookChannels } = require('./channels/look');
const { registerAppsChannels } = require('./channels/apps');
const { registerFilesChannels } = require('./channels/files');
const { registerSetupChannels } = require('./channels/setup');
const { registerGuideChannels } = require('./channels/guide');
const { registerSettingsChannels } = require('./channels/settings');
const { registerUpdatesChannels } = require('./channels/updates');
const { settingsView } = require('../../settings-view');
const { ASSISTANTS } = require('../../assistants');
const { LANGS } = require('../../labels');
const lang = require('../../lang');
const llm = require('../../llm');

const SOUND_EXT = /\.(mp3|wav|ogg|m4a)$/i;

function registerChannels({
  ipcMain, app, screen, clipboard, ClipboardItem, shell, fs, store, configRepo,
  host, desktop, features, demo, smoke, settings, tray, dev, smokeFlag,
}) {
  const registry = createIpcRegistry({
    ipcMain,
    roleOf: (sender) => {
      const overlay = desktop.overlay();
      if (overlay && !overlay.isDestroyed() && sender.id === overlay.webContents.id) return 'overlay';
      if (settings()?.owns(sender)) return 'settings';
      return null;
    },
    log: createLogger({ scope: 'ipc' }),
    dev,
  });

  const deps = {
    // the enums the config:set schema is built from (the same lists her menu and settings use)
    langs: LANGS,
    providers: Object.keys(llm.PROVIDERS),
    assistants: Object.keys(ASSISTANTS),
    claudeModes: llm.CLAUDE_MODES,

    rendererReady: () => {
      host.sendPower(); // a reload while you were away: she starts paused
      if (!smokeFlag) return;
      const cfg = configRepo.load();
      console.log(`[capri] smoke ready: ${process.platform}/${process.arch} lang=${host.resolveLang(cfg.lang)} (${lang.langSetting(cfg.lang, LANGS)})`);
      smoke.run().then(() => app.quit(), (err) => {
        console.error('[capri] smoke settings failed:', err?.message ?? err);
        app.exit(1);
      });
    },
    setInteractive: (on) => {
      if (process.platform !== 'linux') desktop.overlay()?.setIgnoreMouseEvents(!on, { forward: true });
    },
    setShape: ({ rects, dpr }) => {
      if (process.platform !== 'linux') return;
      desktop.ctl()?.setZones({ rects, dpr });
    },
    rearm: () => desktop.ctl()?.rearm(), // the pointer moved over her and she never heard of it
    focusOverlay: (on) => desktop.ctl()?.focus(on),
    cursor: () => {
      // KDE Wayland: XWayland only follows the pointer over X windows, so Electron's own point
      // goes stale over native Wayland ones; the KWin script knows where it really is.
      const p = desktop.cursor() || screen.getCursorScreenPoint();
      // native Wayland: a client does not know where its window is, KWin does
      const b = desktop.ctl().bounds();
      const inside = p.x >= b.x && p.y >= b.y && p.x < b.x + b.width && p.y < b.y + b.height;
      return { x: p.x - b.x, y: p.y - b.y, inside, display: desktop.displayAt(p).id };
    },
    // your screens (their bounds), the one she's on, and where her window is
    screensList: () => {
      const o = desktop.ctl().bounds();
      return {
        current: desktop.targetDisplay().id,
        origin: { x: o.x, y: o.y },
        list: desktop.displays().map(({ id, bounds: b }) => ({ id, x: b.x, y: b.y, w: b.width, h: b.height })),
      };
    },
    screensMove: async (id) => {
      const area = desktop.moveOverlay(id);
      if (!area) return null;
      const o = await desktop.ctl().place(area);
      return { origin: { x: o.x, y: o.y }, width: o.width, height: o.height, gap: desktop.overlayArea().gap };
    },
    configGet: () => host.rendererConfig(),
    configSet: (patch) => host.updateConfig(patch),
    windowsGet: () => store.get().session.windows,
    // right-clicking her: the same menu as the tray icon
    openMenu: () => tray()?.popup(desktop.overlay()),
    // her report card's copy button: a picture of that part of the overlay, on the clipboard
    copyPanel: async (rect) => {
      const image = await desktop.overlay().webContents.capturePage(rect);
      if (image.isEmpty()) return false;
      const png = new Blob([image.toPNG()], { type: 'image/png' });
      await clipboard.write([new ClipboardItem({ 'image/png': png })]);
      return true;
    },
    listSounds: () => {
      try {
        return fs.readdirSync(host.userSoundsDir())
          .filter((f) => SOUND_EXT.test(f))
          .map((f) => ({ name: f.replace(SOUND_EXT, '').toLowerCase(), url: `capri://usersounds/${encodeURIComponent(f)}` }));
      } catch {
        return [];
      }
    },
    demoWindow: (open) => demo.window(open),

    hooksStatus: () => features.chat.hooksStatus(),
    hooksInstall: () => features.chat.installHooks(),
    claudeFound: () => features.chat.claudeFound(),
    claudeHelp: () => features.chat.claudeHelp(),

    chatStatus: () => features.chat.status(),
    chatSend: (request) => features.chat.send(request),
    chatStop: (id) => features.chat.stop(id),
    chatMemory: () => features.chat.history(),
    chatRemember: (history) => features.chat.remember(history),
    openOllama: () => features.chat.openOllama(),

    lookSnap: () => features.look.snap(),
    lookSay: (request) => features.look.say(request),
    lookWhere: () => features.look.where(),
    cpu: () => features.look.cpu(),

    setupInfo: () => features.setup.info(),
    setupOllama: () => features.setup.ollamaState(),
    setupInstall: () => features.setup.install(),
    setupStart: () => features.setup.start(),
    setupPull: (name) => features.setup.pull(name),
    setupCancel: () => features.setup.cancel(),
    setupUse: (choice) => features.setup.use(choice),
    setupKeyPage: (provider) => features.setup.keyPage(provider),
    setupLaunch: (integration) => features.setup.launchIntegration(integration),

    appsList: () => features.apps.list(),
    appsFind: (wanted) => features.apps.find(wanted),
    appsClose: (request) => features.apps.close(request),
    appsFindLaunch: (text) => features.apps.findLaunch(text),
    appsLaunch: (item) => features.apps.launch(item),
    appsMedia: (action) => features.apps.media(action),
    appsMusic: (query) => features.apps.music(query),
    appsYoutube: (query) => features.apps.youtube(query),
    appsRoblox: (query) => features.apps.roblox(query),
    appsSite: (address) => features.apps.site(address),
    webSearch: (query) => features.apps.webSearch(query),

    filesSearch: (query) => features.apps.searchFiles(query),
    filesOpen: (request) => features.apps.openFile(request),
    filesScreenshot: () => features.apps.screenshot(),

    // her guide: where her tray icon is (off the overlay, hence overlay coordinates past its
    // edge), and the corner by the clock in case it is hidden
    guideTray: () => {
      const o = desktop.overlay().getBounds();
      const d = desktop.targetDisplay().bounds;
      const b = tray()?.getBounds();
      const icon = b && b.width > 0 ? { x: b.x - o.x, y: b.y - o.y, w: b.width, h: b.height } : null;
      const corner = { x: d.x + d.width - 150 - o.x, y: d.y + d.height - 44 - o.y, w: 140, h: 40 };
      return { icon, corner };
    },
    // her guide: the assistant's folder, its settings file selected
    guideClaudeFolder: () => {
      const file = host.activeHooks().status().file;
      const dir = path.dirname(file);
      if (!fs.existsSync(dir)) return { found: false, dir };
      if (fs.existsSync(file)) shell.showItemInFolder(file);
      else shell.openPath(dir);
      return { found: true, dir, file: fs.existsSync(file), label: fs.existsSync(file) ? path.basename(file) : path.basename(dir) };
    },

    // her settings window: the registry answers these only for that window
    settingsView: () => settingsView(host.settingsFacts()),
    settingsClose: () => settings()?.close(),
    settingsMenu: () => tray()?.popup(settings()?.window()),
    settingsSet: (patch) => features.settings.apply(patch),
    settingsKey: (input) => features.settings.saveKey(input),
    settingsReset: () => features.settings.reset(),
    settingsRestart: () => {
      app.relaunch();
      app.quit(); // not exit(): will-quit still stops her window watcher and frees her shortcuts
    },
    settingsReady: (info) => {
      if (dev || smokeFlag) console.log('[capri] settings ready:', JSON.stringify(info));
      smoke.gate.ready(info);
    },

    updatesCheck: () => features.updates.check(),
    updatesDownload: () => features.updates.download(),
    // "Update and restart", confirmed in the window first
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

module.exports = { registerChannels };