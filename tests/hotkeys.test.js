'use strict';

// P1-2: the stow shortcut in the agent path. The platform owns Ctrl+Alt+C while it is ready and
// says it can (caps.hotkey); Electron's globalShortcut stands in otherwise and hands it back when
// the platform returns. On FakeShell: no Electron, no desktop. Red before the adapter existed —
// in agent mode nothing registered the shortcut at all (dead on X11 and on KWin alike).

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHotkeys, STOW } = require('../src/main/app/hotkeys');
const { createFakeShell } = require('./fakes/fake-shell');

// Electron's globalShortcut, stood in for: it keeps the registrations and can press one.
function fakeShortcuts() {
  const held = new Map(); // accel -> fn
  const calls = [];
  return {
    calls,
    register(accel, fn) { calls.push(['register', accel]); if (held.has(accel)) return false; held.set(accel, fn); return true; },
    unregister(accel) { calls.push(['unregister', accel]); held.delete(accel); },
    isRegistered(accel) { return held.has(accel); },
    press(accel) { held.get(accel)?.(); },
  };
}

function make(t, { hotkey = true } = {}) {
  const fake = createFakeShell();
  fake.setCaps({ hotkey });
  const shortcuts = fakeShortcuts();
  const stows = [];
  const hotkeys = createHotkeys({ shell: fake.shell, globalShortcut: shortcuts, onStow: () => stows.push(1) });
  t.after(async () => { hotkeys.stop(); await fake.shell.stop(); });
  return { fake, shortcuts, stows, hotkeys };
}

test('ready + caps.hotkey: the platform owns it; Electron stood in until then', async (t) => {
  const m = make(t);
  assert.equal(m.shortcuts.isRegistered(STOW.accel), true); // idle/starting: no dead window
  await m.fake.shell.start(); // health ready
  assert.equal(m.shortcuts.isRegistered(STOW.accel), false);
  // the wish was sent to the shell (AgentShell replays it on every ready)
  const wish = m.fake.journal.find((c) => c.op === 'control.hotkey');
  assert.deepEqual(wish.args, [STOW.id, STOW.accel]);
});

test('degraded: Electron stands in, and its press stows her', async (t) => {
  const m = make(t);
  await m.fake.shell.start();
  m.fake.setHealth('degraded', 'the session bus is gone');
  assert.equal(m.shortcuts.isRegistered(STOW.accel), true);
  m.shortcuts.press(STOW.accel);
  assert.equal(m.stows.length, 1);
});

test('caps.hotkey=false (x11): Electron owns it in every state', async (t) => {
  const m = make(t, { hotkey: false });
  assert.equal(m.shortcuts.isRegistered(STOW.accel), true); // idle
  await m.fake.shell.start(); // ready
  assert.equal(m.shortcuts.isRegistered(STOW.accel), true);
  m.fake.setHealth('degraded');
  assert.equal(m.shortcuts.isRegistered(STOW.accel), true);
  m.shortcuts.press(STOW.accel);
  assert.equal(m.stows.length, 1);
});

test('stop(): the registration is freed; later health changes register nothing', async (t) => {
  const m = make(t);
  await m.fake.shell.start();
  m.fake.setHealth('degraded');
  assert.equal(m.shortcuts.isRegistered(STOW.accel), true);
  m.hotkeys.stop();
  assert.equal(m.shortcuts.isRegistered(STOW.accel), false);
  m.fake.setHealth('ready');
  m.fake.setHealth('degraded');
  assert.equal(m.shortcuts.isRegistered(STOW.accel), false);
});

test('the handover repeats with no latch and no double registration (R8)', async (t) => {
  const m = make(t);
  await m.fake.shell.start();
  for (let i = 0; i < 3; i++) {
    m.fake.setHealth('degraded', 'bus lost');
    assert.equal(m.shortcuts.isRegistered(STOW.accel), true);
    m.fake.setHealth('ready');
    assert.equal(m.shortcuts.isRegistered(STOW.accel), false);
  }
  const n = (op) => m.shortcuts.calls.filter(([o]) => o === op).length;
  assert.equal(n('register'), n('unregister')); // ends handed to the platform; never two at once
});

// Legacy is gone: the accelerator is pinned here. The tray template and the KWin script's
// ShortcutHandler name the same one; changing it must be a deliberate, tested decision.
test('the stow shortcut is the pinned Ctrl+Alt+C', () => {
  assert.equal(STOW.accel, 'Ctrl+Alt+C');
  assert.equal(STOW.id, 'stow');
});