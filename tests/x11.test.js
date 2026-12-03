'use strict';

// The recorded xprop/xwininfo fixtures and the numbers pinned on them, now over the agent's pure
// half (backends/x11/ewmh.js) and core/geometry.js — the ported code, unchanged in behaviour (D4).
// The legacy watcher's scenarios live on the agent watch in x11-backend.test.js (recovery without
// a give-up latch, dedup, a window gone mid-read, the failure counter reset); stop-during-start is
// the supervisor's own table. The overlay's XID is read by the host (golden/overlay-identity).

const test = require('node:test');
const assert = require('node:assert/strict');
const x11 = require('../src/main/platform/agent/backends/x11/ewmh');
const { pxToDip } = require('../src/main/core/geometry');
const { ROOT, TREE, PROPS } = require('./fakes/x11-fixtures');

const parsedInfos = () => new Map(Object.entries(PROPS).map(([id, text]) => [Number(id), x11.parseWindow(text)]));

test('xprop: window ids, cardinals, atoms, empty and missing values, -notype too', () => {
  const p = x11.parseXprop(`${ROOT}_NET_WM_STATE(ATOM) =\n_GTK_FRAME_EXTENTS:  not found.\n`);
  assert.deepEqual(p._NET_ACTIVE_WINDOW, ['0x3a00007']);
  assert.equal(p._NET_CLIENT_LIST_STACKING.length, 6);
  assert.deepEqual(p._NET_CURRENT_DESKTOP, ['1']);
  assert.deepEqual(p._NET_WM_STATE, []);
  assert.equal(p._GTK_FRAME_EXTENTS, null);
  const notype = x11.parseXprop('_NET_ACTIVE_WINDOW: window id # 0x0\n_NET_FRAME_EXTENTS = 2, 2, 30, 2\n');
  assert.deepEqual(notype._NET_FRAME_EXTENTS, ['2', '2', '30', '2']);
  assert.equal(x11.xid(notype._NET_ACTIVE_WINDOW[0]), null); // no window in front
  assert.equal(x11.xid('0x3a00007'), 0x3a00007);
  assert.equal(x11.xid('nope'), null);
});

test('root: front window, stacking front first, workspace; no EWMH window manager is null', () => {
  const root = x11.parseRoot(ROOT);
  assert.equal(root.active, 0x3a00007);
  assert.deepEqual(root.stacking, [0x4400002, 0x3a00007, 0x2400006, 0x2c00001, 0x1e00004, 0x1a00003]);
  assert.equal(root.desktop, 1);
  assert.equal(x11.parseRoot('_NET_ACTIVE_WINDOW:  not found.\n_NET_CLIENT_LIST_STACKING:  not found.\n'), null);
  assert.equal(x11.parseRoot(''), null);
  assert.deepEqual(x11.parseRoot('_NET_CLIENT_LIST_STACKING(WINDOW): window id #\n').stacking, []);
});

test('window properties: type, state, workspace, frames, pid', () => {
  const w = x11.parseWindow(PROPS[0x3a00007]);
  assert.deepEqual(w.types, ['NORMAL']);
  assert.deepEqual(w.state, ['MAXIMIZED_VERT', 'MAXIMIZED_HORZ', 'FOCUSED']);
  assert.equal(w.desktop, 1);
  assert.deepEqual(w.frame, { left: 0, right: 0, top: 0, bottom: 0 });
  assert.deepEqual(w.csd, { left: 40, right: 40, top: 30, bottom: 90 });
  assert.equal(w.pid, 1400);
  const bare = x11.parseWindow('_NET_WM_WINDOW_TYPE:  not found.\n');
  assert.deepEqual(bare, { types: [], state: [], desktop: null, frame: null, csd: null, pid: null });
});

test('xwininfo tree: absolute geometry of nested windows, odd names, negative positions', () => {
  const rects = x11.parseTree(TREE);
  assert.deepEqual(rects.get(0x1e00004), { x: 101, y: 87, w: 800, h: 600 });
  assert.deepEqual(rects.get(0x2400006), { x: 311, y: 257, w: 1000, h: 700 }); // name with "x+y" in it
  assert.deepEqual(rects.get(0x3a00007), { x: -40, y: -30, w: 2000, h: 1200 });
  assert.equal(rects.has(0x1e3), false); // the header lines
  assert.equal(rects.size, 9);
});

test('snapshot: front first, frames added, CSD shadow removed, no desktop/dock/hidden/own/small', () => {
  const snap = x11.buildSnapshot({
    root: x11.parseRoot(ROOT), infos: parsedInfos(), rects: x11.parseTree(TREE), self: { id: 0x4400002 },
  });
  assert.equal(snap.fg, 0x3a00007);
  assert.equal(snap.taskbar, false);
  assert.deepEqual(snap.wins, [
    { id: 0x3a00007, x: 0, y: 0, w: 1920, h: 1080, max: true },     // CSD: 2000x1200 minus its shadow
    { id: 0x1e00004, x: 100, y: 50, w: 802, h: 638, max: false },  // with the title bar she sits on
  ]);
  assert.deepEqual(Object.keys(snap).sort(), ['ai', 'fg', 'game', 'plug', 'taskbar', 'usb', 'wins']);
});

test('snapshot: other workspaces, sticky windows, minimized ones, own pid, panel in front', () => {
  const infos = parsedInfos();
  const rects = x11.parseTree(TREE);
  const other = x11.buildSnapshot({ root: { ...x11.parseRoot(ROOT), desktop: 2 }, infos, rects });
  assert.deepEqual(other.wins.map((w) => w.id), []);
  infos.set(0x1e00004, { ...infos.get(0x1e00004), desktop: x11.ALL_DESKTOPS });
  const sticky = x11.buildSnapshot({ root: { ...x11.parseRoot(ROOT), desktop: 2 }, infos, rects });
  assert.deepEqual(sticky.wins.map((w) => w.id), [0x1e00004]);
  const overlayInfo = infos.get(0x4400002);
  infos.set(0x4400002, { ...overlayInfo, state: [] });
  const own = x11.buildSnapshot({ root: x11.parseRoot(ROOT), infos, rects, self: { id: 0x4400002 } });
  assert.equal(own.wins.some((w) => w.id === 0x4400002), false);
  infos.set(0x4400002, overlayInfo);
  assert.equal(x11.buildSnapshot({ root: x11.parseRoot(ROOT), infos, rects, self: { id: null } })
    .wins.some((w) => w.id === 0x4400002), false); // it skips the taskbar anyway
  const panel = x11.buildSnapshot({ root: { ...x11.parseRoot(ROOT), active: 0x2c00001 }, infos, rects });
  assert.equal(panel.taskbar, true);
  assert.equal(panel.wins.some((w) => w.id === 0x2c00001), false);
  assert.equal(x11.buildSnapshot({ root: { ...x11.parseRoot(ROOT), active: 0x7 }, infos, rects }).taskbar, false);
});

test('snapshot: Capri other windows (the demo terminal, same pid) are seats', () => {
  const infos = parsedInfos();
  const rects = x11.parseTree(TREE);
  infos.set(0x2400006, { ...infos.get(0x2400006), state: ['ABOVE'], pid: 4242 });
  const snap = x11.buildSnapshot({ root: x11.parseRoot(ROOT), infos, rects, self: { id: 0x4400002 } });
  assert.deepEqual(snap.wins.map((w) => w.id), [0x3a00007, 0x2400006, 0x1e00004]);
});

test('window type: the first standard EWMH type, vendor types before it skipped', () => {
  const qt = x11.parseWindow('_NET_WM_WINDOW_TYPE(ATOM) = _KDE_NET_WM_WINDOW_TYPE_OVERRIDE, _NET_WM_WINDOW_TYPE_NORMAL\n');
  assert.deepEqual(qt.types, ['NORMAL']);
  assert.equal(x11.isSeat({ ...qt, state: [], desktop: null }, { desktop: 0 }), true);
  const dock = x11.parseWindow('_NET_WM_WINDOW_TYPE(ATOM) = _KDE_NET_WM_WINDOW_TYPE_OVERRIDE, _NET_WM_WINDOW_TYPE_DOCK\n');
  assert.equal(x11.isSeat({ ...dock, state: [], desktop: null }, { desktop: 0 }), false);
  assert.deepEqual(x11.parseWindow('_NET_WM_WINDOW_TYPE(ATOM) = _KDE_NET_WM_WINDOW_TYPE_OVERRIDE\n').types, []);
});

test('pixels to DIPs: scale factor, second screen, no displays (core/geometry, DisplayInfo)', () => {
  const d = (x, y, w, h, scale) => ({ id: 1, bounds: { x, y, w, h }, workArea: { x, y, w, h }, scale });
  const one = [d(0, 0, 1280, 720, 2)];
  assert.deepEqual(pxToDip({ x: 200, y: 100, w: 800, h: 600 }, one), { x: 100, y: 50, w: 400, h: 300 });
  const two = [d(0, 0, 1920, 1080, 1), d(1920, 0, 2560, 1440, 1)];
  assert.deepEqual(pxToDip({ x: 2000, y: 40, w: 600, h: 400 }, two), { x: 2000, y: 40, w: 600, h: 400 });
  const scaled = [d(0, 0, 1920 / 1.5, 720, 1.5), d(1920 / 1.5, 0, 2560 / 1.5, 960, 1.5)];
  assert.deepEqual(pxToDip({ x: 2100, y: 150, w: 600, h: 300 }, scaled), { x: 1400, y: 100, w: 400, h: 200 });
  assert.deepEqual(pxToDip({ x: 1, y: 2, w: 3, h: 4 }, []), { x: 1, y: 2, w: 3, h: 4 });
});