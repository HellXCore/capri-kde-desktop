'use strict';

// The environment table the composition root's flags are derived from, without the retired
// feature matrix (its cross-check dies with it in D8; the matrix internals stay pinned by its own
// suite until then). What survives is pinned here: detectEnv's facts over the same 945-combination
// domain (server frozen in golden/fixtures/env-server.json — it does not depend on the desktop
// name), and the backend selection the agent applies to those facts.
// History: the old main.js flag `session !== 'x11' && kde` called 108 KDE-with-no-display
// combinations managed; with no display server nothing is managed, on any desktop.

const test = require('node:test');
const assert = require('node:assert/strict');
const { detectEnv } = require('../src/main/core/env');
const { selectBackend } = require('../src/main/platform/agent/backends');
const MATRIX = require('./golden/fixtures/env-server.json');

const XDG = [undefined, '', 'wayland', 'x11', 'tty'];
const WL = [undefined, '', 'wayland-0'];
const DISP = [undefined, '', ':0'];
const DE = [undefined, '', 'KDE', 'kde', 'GNOME', 'ubuntu:GNOME', 'KDE:GNOME'];
const OZONE = [null, 'wayland', 'x11'];

// the old main.js expression, kept as the desktop-name oracle
const kde = (env) => /KDE/i.test(env.XDG_CURRENT_DESKTOP || '');

// server is independent of XDG_CURRENT_DESKTOP: the frozen 45-row matrix covers every combo
const frozen = new Map(MATRIX.rows.map(([x, w, d, values]) => [`${x}|${w}|${d}`, values]));
const serverOf = (xdg, wl, disp, ozone) => {
  const values = frozen.get(`${xdg ?? null}|${wl ?? null}|${disp ?? null}`);
  return values[MATRIX.ozone.indexOf(ozone) * MATRIX.majors.length + MATRIX.majors.indexOf(44)] ?? 'none';
};

test('the environment table: 945 combinations, the server frozen, the desktop by name', () => {
  let n = 0;
  for (const x of XDG) for (const w of WL) for (const d of DISP) for (const de of DE) for (const ozone of OZONE) {
    const env = {};
    if (x !== undefined) env.XDG_SESSION_TYPE = x;
    if (w !== undefined) env.WAYLAND_DISPLAY = w;
    if (d !== undefined) env.DISPLAY = d;
    if (de !== undefined) env.XDG_CURRENT_DESKTOP = de;
    const facts = detectEnv({ env, ozone, electronMajor: 44 });
    const where = JSON.stringify({ env, ozone });
    assert.equal(facts.server, serverOf(x, w, d, ozone), where);
    assert.equal(facts.desktop, kde(env) ? 'kde' : 'other', where);
    assert.equal(facts.plasma, null, where); // no KDE_SESSION_VERSION in this domain
    if (facts.server === 'none') {
      // no display server: no compositor to manage the overlay, whatever the desktop name says
      assert.equal(selectBackend(facts), 'generic', where);
    }
    n += 1;
  }
  assert.equal(n, 945);
});

test('managed window: kwin exactly on KDE Wayland/XWayland with Plasma 6 (ADR-002)', () => {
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