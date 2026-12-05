'use strict';

// detectEnv (core/env.js): the environment as facts. The server it names is pinned branch by branch
// on the boundaries the frozen legacy matrix covered; the matrix is gone, its domain is written
// down here. Plasma is 6 only for a KDE desktop that says version 6. The last test pins the
// composition the agent applies to these facts.

const test = require('node:test');
const assert = require('node:assert/strict');
const { detectEnv } = require('../src/main/core/env');
const { selectBackend } = require('../src/main/platform/agent/backends');

// The domain the frozen matrix spanned. undefined = absent, '' = present but empty.
const XDG = [undefined, '', 'wayland', 'x11', 'tty'];
const WL = [undefined, '', 'wayland-0'];
const DISP = [undefined, '', ':0'];
const DE = [undefined, '', 'KDE', 'kde', 'GNOME', 'ubuntu:GNOME', 'KDE:GNOME'];
const OZONE = [null, 'wayland', 'x11'];
const MAJORS = [0, 37, 38, 44];

const envOf = ([xdg, wl, disp]) => {
  const env = {};
  if (xdg !== undefined) env.XDG_SESSION_TYPE = xdg;
  if (wl !== undefined) env.WAYLAND_DISPLAY = wl;
  if (disp !== undefined) env.DISPLAY = disp;
  return env;
};

// [xdg, WAYLAND_DISPLAY, DISPLAY, ozone, electron major, server] — one row per branch and boundary
const SERVER_TABLE = [
  // no Wayland session: an X display, or a session that says x11, or nothing at all
  [undefined, undefined, undefined, null, 44, 'none'],
  ['', '', '', null, 44, 'none'],
  ['tty', '', '', null, 44, 'none'],
  ['x11', undefined, undefined, null, 44, 'x11'],
  ['x11', '', '', null, 37, 'x11'],
  [undefined, undefined, ':0', null, 44, 'x11'],
  ['', '', ':0', null, 44, 'x11'],
  ['tty', '', ':0', null, 44, 'x11'],
  ['x11', '', ':0', null, 44, 'x11'],
  // neither ozone nor the Electron major changes any of that
  ['x11', '', ':0', 'wayland', 44, 'x11'],
  ['tty', '', '', 'x11', 44, 'none'],
  [undefined, undefined, undefined, 'wayland', 37, 'none'],
  // a Wayland session, no ozone said: 38+ is native, older is an X client when DISPLAY is there
  ['wayland', undefined, undefined, null, 44, 'wayland'],
  ['wayland', '', '', null, 44, 'wayland'],
  ['wayland', undefined, ':0', null, 44, 'wayland'],
  ['wayland', '', ':0', null, 38, 'wayland'],
  ['wayland', '', '', null, 38, 'wayland'],
  ['wayland', '', ':0', null, 37, 'xwayland'],
  ['wayland', '', '', null, 37, 'wayland'],
  ['wayland', '', ':0', null, 0, 'xwayland'],
  ['wayland', '', '', null, 0, 'wayland'],
  // WAYLAND_DISPLAY alone makes it a Wayland session, whatever the session type says
  [undefined, 'wayland-0', undefined, null, 44, 'wayland'],
  ['', 'wayland-0', '', null, 37, 'wayland'],
  ['tty', 'wayland-0', '', null, 44, 'wayland'],
  ['x11', 'wayland-0', undefined, null, 44, 'wayland'],
  ['x11', 'wayland-0', ':0', null, 37, 'xwayland'],
  ['wayland', 'wayland-0', ':0', null, 44, 'wayland'],
  ['wayland', 'wayland-0', ':0', null, 37, 'xwayland'],
  // ozone said: it decides, whatever the major or DISPLAY
  ['wayland', undefined, ':0', 'x11', 44, 'xwayland'],
  ['wayland', 'wayland-0', ':0', 'x11', 44, 'xwayland'],
  ['wayland', '', '', 'x11', 44, 'xwayland'],
  [undefined, 'wayland-0', undefined, 'x11', 44, 'xwayland'],
  ['wayland', 'wayland-0', ':0', 'wayland', 37, 'wayland'],
  ['wayland', '', '', 'wayland', 37, 'wayland'],
  ['wayland', 'wayland-0', ':0', 'wayland', 44, 'wayland'],
];

test('server: every branch and boundary of the policy', () => {
  for (const [xdg, wl, disp, ozone, electronMajor, server] of SERVER_TABLE) {
    const env = envOf([xdg, wl, disp]);
    assert.equal(detectEnv({ env, ozone, electronMajor }).server, server,
      JSON.stringify({ env, ozone, electronMajor }));
  }
});

test('the whole domain: closed facts, ozone echoed, KDE by name, no display is generic', () => {
  let n = 0;
  for (const xdg of XDG) for (const wl of WL) for (const disp of DISP)
    for (const de of DE) for (const ozone of OZONE) for (const electronMajor of MAJORS) {
      const env = envOf([xdg, wl, disp]);
      if (de !== undefined) env.XDG_CURRENT_DESKTOP = de;
      const facts = detectEnv({ env, ozone, electronMajor });
      const where = JSON.stringify({ env, ozone, electronMajor });
      assert.deepEqual(Object.keys(facts).sort(), ['desktop', 'kwinUnits', 'ozone', 'plasma', 'server'], where);
      assert.ok(['wayland', 'xwayland', 'x11', 'none'].includes(facts.server), where);
      assert.equal(facts.desktop, /KDE/i.test(de || '') ? 'kde' : 'other', where);
      assert.equal(facts.plasma, null, where); // no KDE_SESSION_VERSION in this domain
      assert.equal(facts.ozone, ozone, where);
      assert.equal(facts.kwinUnits, 'system', where);
      // no display server: no compositor to manage the overlay, whatever the desktop name says
      if (facts.server === 'none') assert.equal(selectBackend(facts), 'generic', where);
      n += 1;
    }
  assert.equal(n, XDG.length * WL.length * DISP.length * DE.length * OZONE.length * MAJORS.length);
});

// [XDG_CURRENT_DESKTOP, KDE_SESSION_VERSION, desktop, plasma]
const KDE_TABLE = [
  ['KDE', '6', 'kde', 6],
  ['KDE', '5', 'kde', null],
  ['KDE', '', 'kde', null],
  ['KDE', undefined, 'kde', null],
  ['kde', '6', 'kde', 6], // the name is matched case-insensitively, as today
  ['KDE:GNOME', '6', 'kde', 6],
  ['KDE', '7', 'kde', null],
  ['KDE', '6.1', 'kde', null],
  ['KDE', 'six', 'kde', null],
  ['GNOME', '6', 'other', null], // a Plasma version without KDE means nothing
  ['ubuntu:GNOME', undefined, 'other', null],
  ['', '6', 'other', null],
  [undefined, '6', 'other', null],
];

test('desktop and plasma: KDE by name, Plasma 6 only by its version', () => {
  for (const [xdg, ver, desktop, plasma] of KDE_TABLE) {
    const env = { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' };
    if (xdg !== undefined) env.XDG_CURRENT_DESKTOP = xdg;
    if (ver !== undefined) env.KDE_SESSION_VERSION = ver;
    const facts = detectEnv({ env, ozone: 'wayland', electronMajor: 44 });
    assert.equal(facts.desktop, desktop, JSON.stringify({ xdg, ver }));
    assert.equal(facts.plasma, plasma, JSON.stringify({ xdg, ver }));
  }
});

// [CAPRI_KWIN_UNITS, kwinUnits]: only the exact knob value selects client scaling
const UNITS_TABLE = [
  [undefined, 'system'],
  ['', 'system'],
  ['physical', 'client'],
  ['logical', 'system'],
  ['client', 'system'],
  ['PHYSICAL', 'system'],
];

test('kwinUnits: the XWayland scaling policy is a fact, read here and nowhere else', () => {
  for (const [knob, want] of UNITS_TABLE) {
    const env = { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' };
    if (knob !== undefined) env.CAPRI_KWIN_UNITS = knob;
    assert.equal(detectEnv({ env, ozone: 'wayland', electronMajor: 44 }).kwinUnits, want, String(knob));
  }
});

test('a pure function: the same input gives the same facts, the env object is left as it is', () => {
  const env = Object.freeze({ XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0', XDG_CURRENT_DESKTOP: 'KDE', KDE_SESSION_VERSION: '6' });
  const a = detectEnv({ env, ozone: null, electronMajor: 44 });
  assert.deepEqual(a, { server: 'wayland', desktop: 'kde', plasma: 6, ozone: null, kwinUnits: 'system' });
  assert.deepEqual(detectEnv({ env, ozone: null, electronMajor: 44 }), a);
});

// Moved here from main-flags.test.js: the composition the agent applies to these facts (ADR-002).
test('the backend these facts select: kwin only on Plasma 6 Wayland/XWayland', () => {
  const wl = { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0', KDE_SESSION_VERSION: '6' };
  const cases = [
    [{ ...wl, XDG_CURRENT_DESKTOP: 'KDE' }, 'wayland', 'kwin'],
    [{ ...wl, XDG_CURRENT_DESKTOP: 'KDE' }, 'x11', 'kwin'],
    [{ XDG_SESSION_TYPE: 'x11', DISPLAY: ':0', XDG_CURRENT_DESKTOP: 'KDE', KDE_SESSION_VERSION: '6' }, null, 'x11'],
    [{ XDG_CURRENT_DESKTOP: 'KDE', KDE_SESSION_VERSION: '6' }, null, 'generic'], // no display
    [{ ...wl, XDG_CURRENT_DESKTOP: 'GNOME' }, 'wayland', 'generic'],
    [{ ...wl, XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' }, 'wayland', 'generic'],
    [{ XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0', XDG_CURRENT_DESKTOP: 'KDE' }, 'wayland', 'generic'], // Plasma 5/unknown
  ];
  for (const [env, ozone, want] of cases) {
    assert.equal(selectBackend(detectEnv({ env, ozone, electronMajor: 44 })), want, JSON.stringify({ env, ozone }));
  }
});