'use strict';

// The --dev debug routes: how the bench and the demo scripts drive a running instance
// (commands, test windows, input events, captures). The composition root builds this only
// under --dev and hands it to the bridge; nothing here is reachable in a normal run. Every
// handle is read through a getter: the windows and the tray come and go while the bridge is
// already answering, and a route must see the live one, not a captured reference.

const path = require('node:path');

/**
 * @param {{
 *   BrowserWindow: Function,
 *   fs: typeof import('node:fs'),
 *   overlay: () => any,
 *   settings: () => any,
 *   tray: () => any,
 *   power: () => any,
 *   perf?: () => any,
 *   sendCommand: (name: string, payload?: Record<string, unknown>) => void,
 *   captureDir: () => string,
 *   alwaysOnTop?: boolean,
 * }} deps
 */
function createDebugHandler({
  BrowserWindow, fs, overlay, settings, tray, power, perf = () => null, sendCommand, captureDir, alwaysOnTop = true,
}) {
  const testWins = new Map(); // name -> the plain window opened for her to sit on

  return async function debugHandler(route, body) {
    if (route === 'command') {
      sendCommand(body.name, body);
      return { ok: true };
    }
    if (route === 'power') {
      // Her pause, without locking anything: an event as if powerMonitor had sent it, or
      // { away: true | false } held until said otherwise.
      const watch = power();
      if (typeof body.away === 'boolean') watch?.test(body.away);
      else if (body.event) watch?.emit(String(body.event));
      return { ok: true, value: watch?.state() ?? null };
    }
    if (route === 'perf') {
      // The profiler's counters since the last reset (--profile), and a fresh start of them if asked.
      const profiler = perf();
      if (!profiler) throw new Error('start the app with --profile');
      return { ok: true, value: profiler.snapshot({ reset: body.reset === true }) };
    }
    if (route === 'reload') {
      overlay().webContents.reloadIgnoringCache();
      return { ok: true };
    }
    if (route === 'unhook') {
      // The pointer no longer passed on to her, as when the mouse hook is dropped.
      overlay().setIgnoreMouseEvents(true);
      return { ok: true };
    }
    if (route === 'testwin') {
      // Plain windows to sit on, opened without stealing focus, by name (`id`, default
      // "main"). { open: false } without an id closes them all.
      const id = body.id ?? 'main';
      if (!body.open && body.id === undefined) {
        for (const win of testWins.values()) win.destroy();
        testWins.clear();
        return { ok: true };
      }
      testWins.get(id)?.destroy();
      testWins.delete(id);
      if (body.open) {
        const b = overlay().getBounds();
        const win = new BrowserWindow({
          x: b.x + (body.x ?? 300), y: b.y + (body.y ?? 380), width: body.w ?? 720, height: body.h ?? 380,
          show: false, alwaysOnTop, title: `Capri test window ${id}`, backgroundColor: '#1b1726',
        });
        win.loadURL('data:text/html,<body style="background:%231b1726"></body>');
        win.showInactive();
        testWins.set(id, win);
      }
      return { ok: true };
    }
    if (route === 'movewin' && testWins.has(body.id ?? 'main')) {
      const win = testWins.get(body.id ?? 'main');
      const [x, y] = win.getPosition();
      win.setPosition(x + (body.dx || 0), y + (body.dy || 0));
      return { ok: true };
    }
    if (route === 'mouse') {
      // The pointer moving over the overlay (css px), and clicking if asked, without
      // touching the real one.
      const at = { x: Math.round(body.x), y: Math.round(body.y) };
      const contents = overlay().webContents;
      contents.sendInputEvent({ type: 'mouseMove', ...at });
      if (body.click) {
        contents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...at });
        contents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...at });
      }
      return { ok: true };
    }
    if (route === 'menu') {
      // Her menu as labels, and a click on one of them if asked.
      const items = (menu) => menu.items.filter((i) => i.label).map((i) => (i.submenu ? { [i.label]: items(i.submenu) } : i.label));
      const find = (menu) => menu.items.reduce((hit, i) => hit || (i.label === body.click ? i : i.submenu && find(i.submenu)), null);
      const menu = tray()?.menu();
      if (body.click) find(menu)?.click();
      return { ok: true, value: items(menu) };
    }
    if (route === 'eval') {
      // A look inside the overlay (app.js puts what's there on window.dev in --dev).
      return { ok: true, value: await overlay().webContents.executeJavaScript(String(body.js || 'null')) };
    }
    if (route === 'drag') {
      // A drag over the overlay with a stand-in pointer: the button goes down at the first
      // point, follows the others (each `ms` after the one before), and comes up at the last.
      const points = Array.isArray(body.points) ? body.points : [];
      if (!points.length) throw new Error('drag needs points');
      const at = (p) => ({ x: Math.round(p.x), y: Math.round(p.y) });
      const contents = overlay().webContents;
      contents.sendInputEvent({ type: 'mouseMove', ...at(points[0]) });
      contents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...at(points[0]) });
      for (const p of points.slice(1)) {
        await new Promise((r) => setTimeout(r, p.ms ?? 16));
        contents.sendInputEvent({ type: 'mouseMove', modifiers: ['leftButtonDown'], ...at(p) });
      }
      if (body.up !== false) contents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...at(points.at(-1)) });
      return { ok: true };
    }
    if (route === 'type') {
      // Typing into the overlay (her chat), and Enter if asked.
      const contents = overlay().webContents;
      if (body.text) await contents.insertText(body.text);
      if (body.enter) {
        contents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
        contents.sendInputEvent({ type: 'char', keyCode: 'Return' });
        contents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
      }
      return { ok: true };
    }
    if (route === 'settings') {
      // Her settings window: open/close, a picture of it, its size, a key pressed in it.
      const s = settings();
      if (body.open === true) s.open();
      if (body.open === false) s.close();
      if (body.capture && s.isOpen()) {
        const image = await s.window().webContents.capturePage();
        const dir = captureDir();
        fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, `${String(body.capture).replace(/[^\w-]/g, '')}.png`);
        fs.writeFileSync(file, image.toPNG());
        return { ok: true, file };
      }
      if (Array.isArray(body.size) && s.isOpen()) s.window().setSize(...body.size.map(Number));
      if (body.key && s.isOpen()) {
        const contents = s.window().webContents;
        const modifiers = body.shift ? ['shift'] : [];
        contents.sendInputEvent({ type: 'keyDown', keyCode: String(body.key), modifiers });
        contents.sendInputEvent({ type: 'keyUp', keyCode: String(body.key), modifiers });
        return { ok: true };
      }
      if (body.js && s.isOpen()) return { ok: true, value: await s.window().webContents.executeJavaScript(String(body.js)) };
      return { ok: true, value: s.isOpen() };
    }
    if (route === 'capture') {
      const image = await overlay().webContents.capturePage();
      const dir = captureDir();
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${(body.name || 'frame').replace(/[^\w-]/g, '')}.png`);
      fs.writeFileSync(file, image.toPNG());
      return { ok: true, file };
    }
    throw new Error('unknown debug route');
  };
}

module.exports = { createDebugHandler };