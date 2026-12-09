'use strict';

// The desktop assembly: the shell over the platform agent, the overlay window and its controller,
// the screens and the work areas, and the global shortcut. Nothing here guesses the environment:
// the backend reports what this desktop can do, and the overlay follows that report.

const path = require('node:path');
const { createAgentShell } = require('../platform/shell/agent-shell');
const { describeFor } = require('../platform/agent/backends');
const { createWorkArea, overlayAreaFor } = require('../platform/shell/work-area');
const { toRendererPayload } = require('../platform/shell/frames');
const { createOverlayController } = require('./overlay-window');
const { createHotkeys } = require('./hotkeys');
const { availability } = require('../core/availability');
const { displayInfoOf } = require('../core/geometry');

const OVERLAY_TITLE = 'capri-overlay';
const PERCH_ON_TOP = true;

function createDesktop({
  app, BrowserWindow, screen, globalShortcut, nativeTheme, clock, store, configRepo,
  envFacts, dev, smoke, host, launcher = null,
}) {
  let overlay = null;
  let overlayCtl = null;
  let desktopShell = null;
  let workAreas = null;
  let hotkeys = null;
  // The one-shot "the pointer never reached her" check below: one at a time, dropped at stop.
  let pointerWatch = null;

  // Your screens. In --dev with CAPRI_SCREENS=2 and only one screen, it's cut in two halves side
  // by side, to try her going from one to the other without a second monitor.
  function displays() {
    const real = screen.getAllDisplays();
    if (!dev || process.env.CAPRI_SCREENS !== '2' || real.length > 1) return real;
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

  // The work area is the platform's when the port knows one — panels on native Wayland are
  // invisible to Chromium — and Electron's own otherwise; the computation lives in work-area.js.
  function overlayArea() {
    const display = targetDisplay();
    return overlayAreaFor(display, configRepo.load().rest, workAreas?.get(display.id) ?? null);
  }

  // The renderer's picture is a projection of the last frame: local coordinates from the overlay's
  // confirmed place, devices merged in. Re-projecting after the overlay moved is local work — the
  // desktop did not change, so no frame is re-read or re-published (the port has no 'refresh').
  const sendWindows = () => {
    const { frame, devices } = store.get().session;
    if (!frame || !overlay || overlay.isDestroyed()) return;
    const windows = toRendererPayload(frame, overlayCtl.bounds(), devices);
    store.update('session', { windows });
    overlay.webContents.send('windows:update', windows);
  };

  // Her window over to another screen (she's on her way there).
  function moveOverlay(id) {
    if (!displays().some((d) => d.id === id)) return null;
    configRepo.save({ displayId: id });
    overlayCtl.fit();
    const { area } = overlayArea();
    sendWindows();
    host().refreshSessionFacts();
    return area;
  }

  // Ask the port for the work areas again (the shell is up, or the displays changed). A new
  // answer refits her window and re-projects the frame; no answer changes nothing.
  const refreshWorkAreas = () => {
    if (!workAreas) return;
    workAreas.refresh(displays().map((d) => d.id)).then((changed) => {
      if (!changed) return;
      overlayCtl?.fit();
      sendWindows();
    }).catch(() => {}); // intentional: a refit must never become an unhandled rejection
  };

  function createOverlay() {
    // expected only pins backend+tier at the handshake; the agent's own report wins after ready.
    const expected = describeFor(envFacts);
    desktopShell = createAgentShell({
      // The utility launcher is Electron's API (R2): required only when none was injected, so this
      // assembly loads and runs under node --test with a fake launcher.
      launcher: launcher || require('./agent-launcher').createUtilityLauncher(),
      entry: path.join(__dirname, '..', 'platform', 'agent', 'agent-main.js'),
      env: envFacts, expected, clock, log: console,
    });
    workAreas = createWorkArea({ shell: desktopShell });
    overlayCtl = createOverlayController({
      BrowserWindow, shell: desktopShell, clock, log: console, nativeTheme,
      // The exact XShape is set agent-side from overlay.zones; the client must not also clip the
      // drawing with a bounding shape, so its local 'xshape' region is a no-op.
      input: { xshape: () => ({ set() {}, reapply() {}, close() {} }), mode: desktopShell.caps().overlay.input },
      pointerSpace: 'global',
      areaOf: () => overlayArea(),
      onResize: (size) => overlay?.webContents.send('overlay:resize', size),
      onRearm: () => host().sendCommand('rearmed'),
    });
    overlay = overlayCtl.create({
      preload: path.join(__dirname, '..', '..', 'preload.js'),
      url: 'capri://app/src/renderer/index.html',
      managed: desktopShell.caps().overlay.focus === 'compositor',
      title: OVERLAY_TITLE,
      devtools: dev && Boolean(process.env.CAPRI_DEVTOOLS),
      onGone: (details) => {
        console.error('[capri] renderer gone:', details.reason);
        if (smoke) app.exit(1);
      },
      onConsoleMessage: (dev || smoke) ? (e) => {
        const { level, message, lineNumber, sourceId } = e;
        console.log(`[renderer:${level}] ${message} (${String(sourceId).split('/').pop()}:${lineNumber})`);
      } : null,
    });
    // The agent's KWin script tells her from other windows by pid and title; the X11/XWayland
    // input shape needs her X window id. Said before start(), so the first hello carries them.
    const xid = envFacts.server === 'x11' || envFacts.server === 'xwayland'
      ? overlay.getNativeWindowHandle().readUInt32LE(0) || null
      : null;
    desktopShell.overlay.identity({ pid: process.pid, title: OVERLAY_TITLE, xid });
    // Said before start() too: the first hello carries the screens, so the backend converts
    // its very first frame (an empty list would pass X pixels through as DIPs).
    desktopShell.setDisplays(displays().map(displayInfoOf));
    // The strategy is the port's own report; the server names the window it has to reach.
    const kind = desktopShell.caps().overlay.input;
    console.log(`[capri] input: ${kind}`);
    if (kind === 'passthrough') {
      const server = envFacts.server === 'none' ? 'display-less' : envFacts.server;
      console.warn(`[capri] input: ${kind} on a ${server} window — she is seen, not clicked`);
    }
  }

  // The renderer's picture is a projection of the last frame: local coordinates from the
  // overlay's confirmed place, devices merged in. A new revision is a new desktop; the same
  // revision said again (refresh) is the overlay having moved — re-project, do not re-read.
  function wire() {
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
    // What she offers follows the shell's life cycle. Not on 'stopped': that is the teardown at
    // quit, when her window may already be destroyed — sending to it throws.
    desktopShell.health.subscribe((h) => {
      // A restarted agent counts revisions from zero: the old picture must not outvote it.
      if (h.state === 'starting' || h.state === 'degraded' || h.state === 'failed') {
        store.update('session', { frame: null });
      }
      if (h.state !== 'stopped') host().broadcastConfig();
    });
    desktopShell.control.onHotkey.subscribe((id) => { if (id === 'stow') host().toggleVisible(); });
    // The stow shortcut: the platform owns it while ready and able, Electron stands in otherwise.
    hotkeys = createHotkeys({ shell: desktopShell, globalShortcut, onStow: () => host().toggleVisible() });
    desktopShell.health.subscribe((h) => {
      if (h.state !== 'ready') return;
      refreshWorkAreas(); // the platform may know the work area better once it is up
      // The agent could not shape her window after all: seen, not clicked, never in the way.
      if (overlayCtl?.inputKind() === 'xshape' && desktopShell.caps().overlay.input === 'passthrough') {
        overlay?.setIgnoreMouseEvents(true);
      }
      // Native Wayland: her window takes the mouse only while the pointer is said to be over
      // her; if it never is, nothing reaches her, and the log says why that may be.
      if (desktopShell.caps().overlay.focus === 'compositor' && overlayCtl?.inputKind() === 'toggle') {
        if (pointerWatch !== null) clock.clearTimeout(pointerWatch);
        pointerWatch = clock.setTimeout(() => {
          pointerWatch = null;
          const s = overlayCtl?.inputStats();
          if (s && s.pointers === 0) {
            console.warn('[capri] input region: the pointer was never reported in her window\'s coordinates, so she takes no clicks. '
              + 'The KWin script may not find her window: see `journalctl --user -b | grep -i capri-windows`');
          }
        }, 8000);
      }
    });
    // a screen plugged in, unplugged, or rearranged: her window fitted again, and she learns of it
    const screensChanged = () => {
      desktopShell.setDisplays(displays().map(displayInfoOf));
      overlayCtl?.fit();
      sendWindows();
      host().refreshSessionFacts();
      host().sendCommand('screens');
      refreshWorkAreas(); // the panels may sit differently on the new arrangement
    };
    screen.on('display-metrics-changed', screensChanged);
    screen.on('display-added', screensChanged);
    screen.on('display-removed', screensChanged);
  }

  return {
    create: createOverlay,
    wire,
    start: () => desktopShell.start(),
    stop: () => {
      hotkeys?.stop();
      if (pointerWatch !== null) { clock.clearTimeout(pointerWatch); pointerWatch = null; }
      return desktopShell?.stop();
    },
    close: () => overlayCtl?.close(),
    shell: () => desktopShell,
    ctl: () => overlayCtl,
    overlay: () => overlay,
    cursor: () => desktopShell.observe.pointer.last() ?? null,
    availableNow: () => availability(desktopShell.caps(), desktopShell.health.last()?.state || 'idle'),
    displays, displayAt, targetDisplay, overlayArea, moveOverlay, refreshWorkAreas,
    // The target screen in the port's shape (DisplayInfo): the screenshot request carries it.
    shellDisplay: () => displayInfoOf(targetDisplay()),
  };
}

module.exports = { createDesktop, PERCH_ON_TOP };