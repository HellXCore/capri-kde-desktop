'use strict';

// detectEnv (core/env.js): the environment as facts. The server it names must agree with the one
// the legacy pipeline detected, frozen as data before its removal (D4:
// golden/fixtures/env-server.json) — 'none' where that one said null. Plasma is 6 only for a KDE
// desktop that says version 6.

const test = require('node:test');
const assert = require('node:assert/strict');
const { detectEnv } = require('../src/main/core/env');
const MATRIX = require('./golden/fixtures/env-server.json');

// The frozen matrix's domain: 5 x 3 x 3 environments, each under 3 ozone flags and 4 Electron
// majors — 540 cases. null = the variable is absent, '' = present but empty.
const envOf = ([xdg, wl, disp]) => {
  const env = {};
  if (xdg !== null) env.XDG_SESSION_TYPE = xdg;
  if (wl !== null) env.WAYLAND_DISPLAY = wl;
  if (disp !== null) env.DISPLAY = disp;
  return env;
};

test('server: the frozen legacy matrix (540 cases)', () => {
  let n = 0;
  for (const row of MATRIX.rows) {
    const env = envOf(row);
    let i = 0;
    for (const ozone of MATRIX.ozone) for (const electronMajor of MATRIX.majors) {
      const want = row[3][i] ?? 'none';
      const facts = detectEnv({ env, ozone, electronMajor });
      assert.equal(facts.server, want, JSON.stringify({ env, ozone, electronMajor }));
      i += 1;
      n += 1;
    }
  }
  assert.equal(n, 540);
});

// The branches worth naming: [env, ozone, electronMajor, server]
const SERVER_TABLE = [
  [{ DISPLAY: ':0' }, null, 44, 'x11'],
  [{ XDG_SESSION_TYPE: 'x11' }, null, 44, 'x11'], // said x11, DISPLAY not set yet
  [{}, null, 44, 'none'],
  [{ XDG_SESSION_TYPE: 'tty' }, null, 44, 'none'],
  [{ XDG_SESSION_TYPE: 'wayland', DISPLAY: ':0' }, 'x11', 44, 'xwayland'],
  [{ XDG_SESSION_TYPE: 'wayland', DISPLAY: ':0' }, null, 44, 'wayland'], // 38+: native by default
  [{ XDG_SESSION_TYPE: 'wayland', DISPLAY: ':0' }, null, 37, 'xwayland'], // older: an X client
  [{ WAYLAND_DISPLAY: 'wayland-0' }, null, 37, 'wayland'], // no DISPLAY: native anyway
  [{ XDG_SESSION_TYPE: 'x11', WAYLAND_DISPLAY: 'wayland-0' }, null, 44, 'wayland'], // Wayland wins
];

test('server: the named branches', () => {
  for (const [env, ozone, electronMajor, server] of SERVER_TABLE) {
    assert.equal(detectEnv({ env, ozone, electronMajor }).server, server,
      JSON.stringify({ env, ozone, electronMajor }));
  }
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

test('the facts are exactly server, desktop, plasma, ozone, kwinUnits; ozone is echoed as given', () => {
  const env = { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0', XDG_CURRENT_DESKTOP: 'KDE', KDE_SESSION_VERSION: '6' };
  for (const ozone of MATRIX.ozone) {
    const facts = detectEnv({ env, ozone, electronMajor: 44 });
    assert.deepEqual(Object.keys(facts).sort(), ['desktop', 'kwinUnits', 'ozone', 'plasma', 'server']);
    assert.equal(facts.ozone, ozone);
  }
});

test('a pure function: the same input gives the same facts, the env object is left as it is', () => {
  const env = Object.freeze({ XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0', XDG_CURRENT_DESKTOP: 'KDE', KDE_SESSION_VERSION: '6' });
  const a = detectEnv({ env, ozone: null, electronMajor: 44 });
  assert.deepEqual(a, { server: 'wayland', desktop: 'kde', plasma: 6, ozone: null, kwinUnits: 'system' });
  assert.deepEqual(detectEnv({ env, ozone: null, electronMajor: 44 }), a);
});