'use strict';

// selectBackend is a table over EnvFacts, pinned row by row; createBackend is the build's registry:
// what it carries serves, what it does not is a typed refusal, never a silent fallback. The generic
// backend's command policy is pinned here; its golden report lives in tests/golden.

const test = require('node:test');
const assert = require('node:assert/strict');
const { selectBackend, createBackend, describeFor, BACKENDS } = require('../src/main/platform/agent/backends');
const { createGenericBackend } = require('../src/main/platform/agent/backends/generic');

const env = (server, desktop) => ({ server, desktop, plasma: desktop === 'kde' ? 6 : null, ozone: null, kwinUnits: 'system' });

// [server, desktop, plasma, id]
const TABLE = [
  ['wayland', 'kde', 6, 'kwin'],
  ['xwayland', 'kde', 6, 'kwin'],
  ['wayland', 'kde', null, 'generic'],   // Plasma 5 or an unknown version: honest degradation
  ['xwayland', 'kde', null, 'generic'],
  ['x11', 'kde', 6, 'x11'],              // a real X11 session is the X11 backend, whatever Plasma
  ['x11', 'kde', null, 'x11'],
  ['x11', 'other', null, 'x11'],
  ['wayland', 'other', null, 'generic'], // GNOME, Sway, ...
  ['xwayland', 'other', null, 'generic'],
  ['none', 'kde', 6, 'generic'],         // no display: nothing to manage
  ['none', 'other', null, 'generic'],
  ['wayland', 'other', 6, 'kwin'],       // a pure function reads the fact it is given
];

test('expected overlay input follows the real environment', () => {
  assert.equal(describeFor(env('xwayland', 'kde')).overlay.input, 'xshape');
  assert.equal(describeFor(env('wayland', 'kde')).overlay.input, 'toggle');
  assert.equal(describeFor(env('xwayland', 'gnome')).overlay.input, 'passthrough');
});

test('selectBackend: the whole table, under every ozone flag', () => {
  for (const [server, desktop, plasma, want] of TABLE) {
    for (const ozone of [null, 'wayland', 'x11']) {
      assert.equal(selectBackend({ server, desktop, plasma, ozone }), want,
        `${server}/${desktop}/plasma=${plasma}/ozone=${ozone}`);
    }
  }
});

test('createBackend: the build carries generic, x11 and kwin; the rest is a typed refusal, not a fallback', () => {
  assert.equal(createBackend('generic').id, 'generic');
  assert.equal(createBackend('x11').id, 'x11');
  assert.equal(createBackend('kwin').id, 'kwin');
  for (const id of ['nope']) {
    assert.throws(() => createBackend(id), (err) => err.code === 'unsupported-backend' && err.message.includes(id), id);
  }
  assert.ok(Object.isFrozen(BACKENDS));
  const made = createGenericBackend();
  assert.equal(createBackend('kwin', { kwin: () => made }), made); // an injected registry is obeyed
});

test('generic commands: the host\'s unconditional words are no-ops; everything else is refused', async () => {
  const b = createGenericBackend();
  await b.start({ env: { server: 'wayland', desktop: 'other', plasma: null, ozone: null } });
  for (const c of ['overlay.focus', 'overlay.stack', 'overlay.zones', 'observe.workArea']) {
    assert.equal(await b.command(c, {}), null, c);
  }
  for (const c of ['os.media', 'os.windows', 'os.screenshot', 'control.closeApps', 'hotkey.set', 'overlay.want']) {
    await assert.rejects(b.command(c, {}), { code: 'unsupported' }, c);
  }
  await b.stop();
});