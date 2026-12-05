'use strict';

// The equivalence the availability rewrite must hold, against the FROZEN answers of the retired
// feature matrix and the old shell (recorded before their removal, D4). For every server x desktop
// intersection and every agent state, what the renderer is told now — rendererCaps(availability(
// report, state)) — is exactly what the old projection said. The answers are data: the row every
// non-ready state gave, and per mode only the cells `ready` turned on. Nothing expected here is
// computed by the code under test.

const test = require('node:test');
const assert = require('node:assert/strict');
const { availability, rendererCaps } = require('../../src/main/core/availability');
const { createFakeShell } = require('../fakes/fake-shell');

const STATES = ['idle', 'starting', 'ready', 'degraded', 'failed', 'stopped'];

// What every mode said in every state but 'ready': only the universal features are on.
const OFF = {
  features: {
    windowTracking: false, appList: false, appClose: false, appLaunch: true,
    mediaKeys: true, autostart: false, ollamaInstall: false, ollamaLaunch: true,
  },
  renderer: {
    windows: false, possess: false, closeApps: false,
    launchApps: true, mediaKeys: true, ollamaLaunch: true,
  },
};

// The old shell's own reports, frozen with the answers. They are history: today's describe*() may
// say something else (hotkey, for one) — availability() reads only windows and apps.
const KWIN_WAYLAND = { tier: 1, backend: 'kwin', windows: true, pointer: true, apps: { list: true, close: true }, hotkey: true, screenshot: ['spectacle', 'portal'], overlay: { place: 'compositor', stacking: 'compositor', focus: 'compositor', input: 'toggle' } };
const KWIN_XWAYLAND = { ...KWIN_WAYLAND, screenshot: ['spectacle', 'capturer'], overlay: { place: 'client', stacking: 'client', focus: 'compositor', input: 'xshape' } };
const X11 = { tier: 1, backend: 'x11', windows: true, pointer: false, apps: { list: false, close: false }, hotkey: true, screenshot: ['capturer'], overlay: { place: 'client', stacking: 'client', focus: 'client', input: 'xshape' } };
const GENERIC = { tier: 2, backend: 'generic', windows: false, pointer: false, apps: { list: false, close: false }, hotkey: true, screenshot: [], overlay: { place: 'client', stacking: 'client', focus: 'client', input: 'passthrough' } };

// mode -> the report, and the cells 'ready' turned on (empty: 'ready' said what the rest said)
const MODES = {
  'wayland:kde': { report: KWIN_WAYLAND, features: ['windowTracking', 'appList', 'appClose'], renderer: ['windows', 'possess', 'closeApps'] },
  'wayland:other': { report: { ...GENERIC, screenshot: ['portal'], overlay: { place: 'compositor', stacking: 'compositor', focus: 'client', input: 'passthrough' } }, features: [], renderer: [] },
  'xwayland:kde': { report: KWIN_XWAYLAND, features: ['windowTracking', 'appList', 'appClose'], renderer: ['windows', 'possess', 'closeApps'] },
  'xwayland:other': { report: { ...GENERIC, screenshot: ['capturer'], overlay: { place: 'client', stacking: 'client', focus: 'client', input: 'xshape' } }, features: [], renderer: [] },
  // the old matrix did not tell the desktop apart on X11 or with no display: one report, two names
  'x11:kde': { report: X11, features: ['windowTracking'], renderer: ['windows', 'possess'] },
  'x11:other': { report: X11, features: ['windowTracking'], renderer: ['windows', 'possess'] },
  'none:kde': { report: GENERIC, features: [], renderer: [] },
  'none:other': { report: GENERIC, features: [], renderer: [] },
};

const on = (base, keys) => ({ ...base, ...Object.fromEntries(keys.map((k) => [k, true])) });

for (const [mode, m] of Object.entries(MODES)) {
  test(`${mode}: availability equals the frozen legacy answers in every agent state`, () => {
    for (const state of STATES) {
      const live = state === 'ready';
      const a = availability(m.report, state);
      assert.deepEqual(a, on(OFF.features, live ? m.features : []), `${mode} ${state}: feature map`);
      assert.deepEqual(rendererCaps(a), on(OFF.renderer, live ? m.renderer : []), `${mode} ${state}: renderer`);
    }
  });
}

// Quitting: a shell says 'stopped' from inside stop(), before it unsubscribes anyone. Her window is
// already destroyed by then, so a subscriber that broadcasts unconditionally throws out of will-quit.
// Pinned on FakeShell: the observable mechanics are the port's, shared by every implementation.
test('quit: stop() reaches a broadcasting subscriber, and stopped is all it says', async () => {
  const m = createFakeShell();
  await m.shell.start();
  const seen = [];
  m.shell.health.subscribe((h) => seen.push(h.state));
  // her window at will-quit: the reference is still there, what it points at is gone
  m.shell.health.subscribe(() => { throw new TypeError('Object has been destroyed'); });
  let caught = null;
  try { await m.shell.stop(); } catch (err) { caught = err; }
  assert.match(String(caught && caught.message), /destroyed/, 'stop() must reach the subscriber');
  assert.deepEqual(seen, ['stopped'], 'teardown says exactly one thing: skipping it silences the lot');
});