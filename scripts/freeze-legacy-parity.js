'use strict';

// One-off recorder (CAPRI-S4T7-PRECLEANUP D4): runs the legacy pipeline on the recorded
// fixtures and writes its answers as JSON, so the tests that survive the legacy removal
// compare against committed data instead of the modules D8 deletes. Run once, commit the output:
//   node scripts/freeze-legacy-parity.js
// This script is removed together with the legacy modules in D8.

const fs = require('node:fs');
const path = require('node:path');
const { createCapabilities, FEATURES, linuxSession } = require('../src/main/capabilities');
const { createLegacyShell } = require('../src/main/platform/shell/legacy-shell');
const adapters = require('../src/main/adapters');
const inputRegion = require('../src/main/linux/input-region');
const { BASE_METHODS } = require('../src/main/linux/screenshot');
const legacyX11 = require('../src/main/linux/x11');
const { startX11Watch } = require('../src/main/linux/x11-watch');
const kwin = require('../src/main/linux/kwin-bridge');
const { createFrameFeed } = require('../src/main/platform/shell/frames');
const { ROOT, TREE, PROPS, DISPLAYS, tools, freshState, infosOf } = require('../tests/fakes/x11-fixtures');

const OUT = path.join(__dirname, '..', 'tests', 'golden', 'fixtures');
const silent = { log() {}, warn() {}, error() {}, debug() {}, info() {} };
const settle = () => new Promise((r) => setImmediate(r));
const NOTE = 'Recorded from the legacy pipeline before its removal (D4). Regenerate only with scripts/freeze-legacy-parity.js while the legacy modules exist; never edit by hand.';

const write = (name, data) => {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, name), `${JSON.stringify(data, null, 2)}\n`);
  console.log(`[freeze] ${name}`);
};

// ---------- capabilities: every server x desktop x agentState ----------

const STATES = ['idle', 'starting', 'ready', 'degraded', 'failed', 'stopped'];
const CONFIRMS = { kwin: ['windowTracking', 'appList', 'appClose'], x11: ['windowTracking'] };
const METHODS = { kwin: { screenshot: ['spectacle'] }, x11: {} };
// Real environments per server (no CAPRI_FORCE_MODE: the report must be the real legacy one).
const ENVS = {
  wayland: { env: { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' }, ozone: 'wayland' },
  xwayland: { env: { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' }, ozone: 'x11' },
  x11: { env: { XDG_SESSION_TYPE: 'x11', DISPLAY: ':0' }, ozone: null },
  none: { env: {}, ozone: null },
};

async function capsFixture() {
  const modes = {};
  for (const server of ['wayland', 'xwayland', 'x11', 'none']) {
    for (const desktop of ['kde', 'other']) {
      const base = ENVS[server];
      const env = {
        ...base.env,
        XDG_CURRENT_DESKTOP: desktop === 'kde' ? 'KDE' : 'GNOME',
        ...(desktop === 'kde' ? { KDE_SESSION_VERSION: '6' } : {}),
      };
      const caps = createCapabilities({ platform: 'linux', env, ozone: base.ozone, log: silent });
      const [id] = caps.adapters();
      let wire = null;
      const factories = id ? {
        [id]: (deps) => {
          wire = deps;
          return {
            id, provides: CONFIRMS[id], methods: METHODS[id],
            apps: { windows: () => [], closeApps() {} },
            origin: () => null, cursor: () => null, focus() {}, setZones() {}, stop() {},
          };
        },
      } : {};
      const { shell } = createLegacyShell({
        caps, adapters, factories, log: silent, inputRegion,
        screenshot: { BASE_METHODS, grab: async () => null },
        apps: { list: async () => [], close: async () => ({ running: false }) },
        overlay: {
          isDestroyed: () => false,
          getBounds: () => ({ x: 0, y: 0, width: 1920, height: 1080 }),
          getNativeWindowHandle: () => Buffer.alloc(8),
          setTitle() {},
        },
      });
      await shell.start();
      if (wire) wire.onState(true); // the adapter at its fullest: the ready agent's report
      const report = shell.caps();
      const cells = CONFIRMS[id] || [];
      const byState = {};
      for (const state of STATES) {
        for (const cell of cells) caps.set(cell, state === 'ready');
        byState[state] = { features: caps.all(), renderer: caps.forRenderer() };
      }
      modes[`${server}:${desktop}`] = { report, byState };
      await shell.stop();
    }
  }
  return { schema: 1, note: NOTE, features: FEATURES, states: STATES, modes };
}

// ---------- env: the 540-case server matrix ----------

function envFixture() {
  const XDG = [undefined, '', 'wayland', 'x11', 'tty'];
  const WL = [undefined, '', 'wayland-0'];
  const DISP = [undefined, '', ':0'];
  const OZONE = [null, 'wayland', 'x11'];
  const MAJORS = [0, 37, 38, 44];
  const rows = [];
  for (const x of XDG) for (const w of WL) for (const d of DISP) {
    const env = {};
    if (x !== undefined) env.XDG_SESSION_TYPE = x;
    if (w !== undefined) env.WAYLAND_DISPLAY = w;
    if (d !== undefined) env.DISPLAY = d;
    const values = [];
    for (const o of OZONE) for (const m of MAJORS) values.push(linuxSession(env, o, m));
    rows.push([x ?? null, w ?? null, d ?? null, values]); // null = the variable is absent
  }
  return { schema: 1, note: NOTE, ozone: OZONE, majors: MAJORS, rows };
}

// ---------- x11: parsing, snapshot, conversion, the frame sequence ----------

async function x11Fixture() {
  const root = legacyX11.parseRoot(ROOT);
  const tree = Object.fromEntries(legacyX11.parseTree(TREE));
  const windows = {};
  for (const [id, text] of Object.entries(PROPS)) windows[id] = legacyX11.parseWindow(text);
  const snapshot = legacyX11.buildSnapshot({ root, infos: infosOf(legacyX11), rects: legacyX11.parseTree(TREE), self: { id: 0x4400002 } });

  const dip = [];
  const addDip = (name, snap, displays) => dip.push({ name, snap, displays, expected: adapters.snapshotToDip(snap, displays) });
  addDip('fixtures', snapshot, DISPLAYS);
  addDip('mixed-scales', {
    fg: 7, taskbar: false, ai: ['chatgpt'], game: null, usb: [], plug: null,
    wins: [{ id: 7, x: 300, y: 150, w: 900, h: 600, max: false }, { id: 8, x: 3000, y: 150, w: 900, h: 600, max: true }],
  }, DISPLAYS);
  addDip('fractions', {
    fg: 0, taskbar: false, ai: [], game: null, usb: [], plug: null,
    wins: [{ id: 1, x: 100, y: 100, w: 300, h: 200, max: false }],
  }, [{ id: 1, bounds: { x: 0, y: 0, w: 1280, h: 720 }, workArea: { x: 0, y: 0, w: 1280, h: 720 }, scale: 1.5 }]);
  addDip('native', { fg: 3, taskbar: false, ai: [], game: null, usb: [], plug: null, wins: [{ id: 3, x: 1.5, y: 2.5, w: 3, h: 4, max: false }] }, null);

  // the legacy watch -> adapter conversion -> feed, on the fixtures and one recorded move
  const state = freshState();
  const timer = { queue: [], set(fn) { this.queue.push(fn); return this.queue.length; }, clear() {} };
  const frames = [];
  const feed = createFrameFeed({ self: () => null, onFrame: (f) => frames.push(f) });
  const watch = startX11Watch({
    session: 'x11', self: { id: 0x4400002 }, run: tools(state), timer, log: silent,
    onState() {}, onSnapshot: (s) => feed.push(adapters.snapshotToDip(s, DISPLAYS)),
  });
  await settle();
  state.tree = TREE.replace('+101+87', '+201+87');
  timer.queue.shift()();
  await settle();
  watch.stop();

  return { schema: 1, note: NOTE, root, tree, windows, snapshot, dip, frames };
}

// ---------- kwin: payload, parsers, move, scale ----------

function kwinFixture() {
  // The same inputs tests/kwin-backend.test.js drives (keep in sync until D8 removes this script).
  const V1 = {
    v: 1,
    root: { active: 10, stacking: [10, 11], desktop: null },
    infos: {
      10: { types: [], state: [], desktop: null, pid: 5, cls: 'org.kde.konsole', app: 'org.kde.konsole.desktop' },
      11: { types: ['DOCK'], state: [], desktop: null, pid: 6 },
    },
    rects: { 10: { x: 100, y: 80, w: 800, h: 600 }, 11: { x: 0, y: 0, w: 1920, h: 40 } },
    outputs: [{ x: 0, y: 0, w: 1920, h: 1080, s: 1 }],
    self: { x: 0, y: 0, w: 1920, h: 1040 },
    ai: ['chatgpt', 5],
    front: { pid: 5, cls: 'org.kde.konsole' },
  };
  const S2 = [{ x: 0, y: 0, w: 1920, h: 1080, s: 2 }];
  const fromPayload = {
    'v1-system': kwin.fromPayload(V1, { xwaylandScale: 'system' }),
    'v1-client-2x': kwin.fromPayload({ ...V1, outputs: S2 }, { xwaylandScale: 'client' }),
    'v1-client-mixed': kwin.fromPayload({
      ...V1, rects: { 10: { x: 100, y: 100, w: 400, h: 400 } },
      outputs: [{ x: -1920, y: 0, w: 1920, h: 1080, s: 1 }, { x: 0, y: 0, w: 1920, h: 1080, s: 1.25 }],
    }, { xwaylandScale: 'client' }),
    'v1-client-no-outputs': kwin.fromPayload({ ...V1, outputs: undefined }, { xwaylandScale: 'client' }),
    'v1-malformed': kwin.fromPayload({ ...V1, infos: { ...V1.infos, oops: 'x' }, rects: { ...V1.rects, 10: { x: 'a', y: 0, w: 800, h: 600 } } }, {}),
  };
  const windowsOf = {
    payload: kwin.windowsOf(V1),
    garbage: kwin.windowsOf({ infos: { oops: 'x', 11: { pid: 'x', cls: null, types: 'no' } } }),
  };
  const parseCursor = {};
  for (const t of ['123,456', '-10,-20,30,40', '', '1,2,3', 'a,b', '1,2,3,4,5', '1234567,1']) parseCursor[t] = kwin.parseCursor(t);
  const parseMove = {};
  for (const t of ['10,-5,6,800,600', '10,0,0,0,600', 'nope']) parseMove[t] = kwin.parseMove(t);
  const snap = kwin.fromPayload(V1, { xwaylandScale: 'system' });
  const applyMove = {
    client: kwin.applyMove(snap, { id: 10, x: 50, y: 40, w: 800, h: 600 }, S2, 'client'),
    'same-place': kwin.applyMove(snap, { id: 10, x: 50, y: 40, w: 400, h: 300 }, S2, 'client'),
    unknown: kwin.applyMove(snap, { id: 99, x: 0, y: 0, w: 10, h: 10 }, S2, 'client'),
  };
  const toXPixels = kwin.toXPixels({ x: 100, y: 100, w: 400, h: 300 }, S2, 'client');
  return { schema: 1, note: NOTE, fromPayload, windowsOf, parseCursor, parseMove, applyMove, toXPixels };
}

(async () => {
  write('caps-for-renderer.json', await capsFixture());
  write('env-server.json', envFixture());
  write('x11-parity.json', await x11Fixture());
  write('kwin-parity.json', kwinFixture());
})().catch((err) => { console.error('[freeze] failed:', err); process.exitCode = 1; });
