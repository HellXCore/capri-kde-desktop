'use strict';
// With pointerSpace 'global' (the port contract, AgentShell) the controller localises
// against the confirmed bounds; 'local' (LegacyShell) passes through unchanged.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createOverlayController } = require('../src/main/app/overlay-window');
const { createFakeShell } = require('./fakes/fake-shell');
const { createFakeWindow } = require('./fakes/fake-window');
const { createFakeClock } = require('./fakes/fake-clock');

const silent = { log() {}, warn() {}, error() {} };
const AREA = { x: 100, y: 50, width: 800, height: 600 };

function make(pointerSpace) {
  const clock = createFakeClock();
  const fake = createFakeShell();
  fake.setCaps({ overlay: { input: 'toggle', place: 'compositor' } });
  const made = [];
  const ctl = createOverlayController({
    BrowserWindow: function (opts) { const f = createFakeWindow(opts); made.push(f); return f.win; },
    shell: fake.shell, clock, log: silent, pointerSpace,
    areaOf: () => ({ area: AREA, gap: 0 }),
    defer: (fn) => clock.setTimeout(fn, 0),
  });
  ctl.create({ preload: 'p', url: 'u', managed: true });
  return { ctl, fake, clock, fw: () => made[0] };
}

test('global: a pointer at (150,120) with bounds (100,50) reaches the strategy as (50,70)', () => {
  const m = make('global');
  m.ctl.setZones({ rects: [{ x: 40, y: 60, width: 40, height: 40 }], dpr: 1 });
  m.fake.emitPointer({ x: 150, y: 120 });
  assert.equal(m.ctl.inputState().ignoring, false); // (50,70) is inside the zone
  m.fake.emitPointer({ x: 700, y: 500 });
  m.clock.advance(200);
  assert.equal(m.ctl.inputState().ignoring, true);
  m.ctl.close();
});

test('local: the same numbers are already overlay-local (LegacyShell parity)', () => {
  const m = make('local');
  m.ctl.setZones({ rects: [{ x: 40, y: 60, width: 40, height: 40 }], dpr: 1 });
  m.fake.emitPointer({ x: 50, y: 70 });
  assert.equal(m.ctl.inputState().ignoring, false);
  m.ctl.close();
});
