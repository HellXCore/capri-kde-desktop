'use strict';

// The --dev debug routes over stand-in handles: the composition root's windows, tray, power
// watcher and command sender are fakes that record what a route did. The routes' logic moved
// here from the composition root unchanged; these pin the move.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDebugHandler } = require('../src/main/app/debug');

function make(t) {
  const calls = [];
  const made = [];
  const contents = {
    reloadIgnoringCache: () => calls.push(['reload']),
    sendInputEvent: (e) => calls.push(['input', e]),
    insertText: async (text) => calls.push(['text', text]),
    executeJavaScript: async (js) => { calls.push(['eval', js]); return 42; },
    capturePage: async () => ({ toPNG: () => Buffer.from('png') }),
  };
  const overlay = {
    getBounds: () => ({ x: 100, y: 50, width: 1920, height: 1080 }),
    setIgnoreMouseEvents: (v) => calls.push(['ignore', v]),
    webContents: contents,
  };
  class FakeWindow {
    constructor(opts) { this.opts = opts; this.pos = [opts.x, opts.y]; this.destroyed = false; made.push(this); }
    loadURL(url) { this.url = url; }
    showInactive() { this.shown = true; }
    destroy() { this.destroyed = true; }
    getPosition() { return [...this.pos]; }
    setPosition(x, y) { this.pos = [x, y]; }
  }
  const state = { open: false };
  const settings = {
    open: () => { state.open = true; calls.push(['settings-open']); },
    close: () => { state.open = false; calls.push(['settings-close']); },
    isOpen: () => state.open,
    window: () => ({ webContents: contents, setSize: (...s) => calls.push(['size', s]) }),
  };
  const power = {
    test: (v) => calls.push(['power-test', v]),
    emit: (e) => calls.push(['power-emit', e]),
    state: () => ({ away: false, why: [] }),
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-debug-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const handler = createDebugHandler({
    BrowserWindow: FakeWindow, fs,
    overlay: () => overlay,
    settings: () => settings,
    tray: () => ({ menu: () => ({ items: [{ label: 'Quit', click: () => calls.push(['quit']) }] }) }),
    power: () => power,
    sendCommand: (name, payload) => calls.push(['command', name, payload]),
    captureDir: () => dir,
  });
  return { handler, calls, made, dir };
}

test('command, power, reload, unhook reach the handles they were given', async (t) => {
  const m = make(t);
  assert.deepEqual(await m.handler('command', { name: 'teleport' }), { ok: true });
  assert.deepEqual(m.calls.at(-1), ['command', 'teleport', { name: 'teleport' }]);
  assert.deepEqual(await m.handler('power', { away: true }), { ok: true, value: { away: false, why: [] } });
  assert.deepEqual(m.calls.at(-1), ['power-test', true]);
  await m.handler('power', { event: 'lock-screen' });
  assert.deepEqual(m.calls.at(-1), ['power-emit', 'lock-screen']);
  await m.handler('reload', {});
  await m.handler('unhook', {});
  assert.deepEqual(m.calls.slice(-2), [['reload'], ['ignore', true]]);
});

test('testwin: opened by name over the overlay, moved, closed one by one or all', async (t) => {
  const m = make(t);
  await m.handler('testwin', { open: true, id: 'bench', w: 720, h: 380 });
  assert.equal(m.made.length, 1);
  assert.deepEqual([m.made[0].opts.x, m.made[0].opts.y, m.made[0].opts.alwaysOnTop], [400, 430, true]);
  assert.equal(m.made[0].shown, true);
  await m.handler('movewin', { id: 'bench', dx: 24, dy: -10 });
  assert.deepEqual(m.made[0].getPosition(), [424, 420]);
  await m.handler('testwin', { open: true, id: 'bench' }); // the same name replaces the window
  assert.equal(m.made[0].destroyed, true);
  assert.equal(m.made.length, 2);
  await m.handler('testwin', { open: false });
  assert.equal(m.made[1].destroyed, true);
  // a movewin for a window that is gone falls through to the unknown-route refusal, as it always did
  await assert.rejects(m.handler('movewin', { id: 'bench', dx: 1 }), /unknown debug route/);
});

test('mouse, drag and type drive the overlay\'s input, the real pointer untouched', async (t) => {
  const m = make(t);
  await m.handler('mouse', { x: 10.4, y: 20.6, click: true });
  assert.deepEqual(m.calls.map(([op, e]) => [op, e.type]), [['input', 'mouseMove'], ['input', 'mouseDown'], ['input', 'mouseUp']]);
  m.calls.length = 0;
  await m.handler('drag', { points: [{ x: 0, y: 0, ms: 0 }, { x: 5, y: 5, ms: 0 }] });
  assert.deepEqual(m.calls.map(([, e]) => e.type), ['mouseMove', 'mouseDown', 'mouseMove', 'mouseUp']);
  await assert.rejects(m.handler('drag', { points: [] }), /drag needs points/);
  m.calls.length = 0;
  await m.handler('type', { text: 'hi', enter: true });
  assert.deepEqual(m.calls[0], ['text', 'hi']);
  assert.deepEqual(m.calls.slice(1).map(([, e]) => e.type), ['keyDown', 'char', 'keyUp']);
});

test('menu lists its labels and clicks the named item; eval answers what the page said', async (t) => {
  const m = make(t);
  assert.deepEqual(await m.handler('menu', { click: 'Quit' }), { ok: true, value: ['Quit'] });
  assert.deepEqual(m.calls.at(-1), ['quit']);
  assert.deepEqual(await m.handler('eval', { js: '1+1' }), { ok: true, value: 42 });
  assert.deepEqual(m.calls.at(-1), ['eval', '1+1']);
});

test('settings: open, resize, a key, a page eval, close — only while it is open', async (t) => {
  const m = make(t);
  assert.deepEqual(await m.handler('settings', {}), { ok: true, value: false });
  await m.handler('settings', { open: true });
  await m.handler('settings', { size: [800, 600] });
  assert.deepEqual(m.calls.at(-1), ['size', [800, 600]]);
  await m.handler('settings', { key: 'Tab', shift: true });
  assert.deepEqual(m.calls.at(-1)[1].modifiers, ['shift']);
  assert.deepEqual(await m.handler('settings', { js: 'document.title' }), { ok: true, value: 42 });
  await m.handler('settings', { open: false });
  assert.deepEqual(m.calls.at(-1), ['settings-close']);
});

test('capture writes a sanitized png of the overlay, and of the settings window', async (t) => {
  const m = make(t);
  const res = await m.handler('capture', { name: '../bad name' });
  assert.equal(res.ok, true);
  assert.equal(path.basename(res.file), 'badname.png');
  assert.deepEqual(fs.readFileSync(res.file), Buffer.from('png'));
  await m.handler('settings', { open: true });
  const shot = await m.handler('settings', { capture: 'panel' });
  assert.equal(path.basename(shot.file), 'panel.png');
});

test('an unknown route is an error, never a silent ok', async (t) => {
  const m = make(t);
  await assert.rejects(m.handler('nope', {}), /unknown debug route/);
});