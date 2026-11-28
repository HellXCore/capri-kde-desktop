'use strict';

// The seam the live run broke on: the services hand the agent's own Clock to every watcher they
// build. The port's Clock has no setInterval — a watcher that asks for one dies inside backend
// start, and the whole agent restart-loops. This runs the real createServices on a hand-moved
// clock, with no stand-in timers anywhere.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createServices } = require('../src/main/platform/agent/services');
const { createFakeClock } = require('./fakes/fake-clock');

const silent = { debug() {}, info() {}, warn() {}, error() {} };

test('services: the devices watcher runs on the Clock the agent hands it', () => {
  const clock = createFakeClock();
  const services = createServices({
    exec: async () => '',
    connectBus: async () => { throw new Error('no bus here'); },
    clock, log: silent,
  });
  const watch = services.devices(() => {});
  assert.doesNotThrow(() => watch.start()); // was: timers.setInterval is not a function
  clock.advance(15000); // three beats: the poll reschedules itself on the same clock
  assert.equal(clock.pending, 1, 'the next beat is armed on the injected clock');
  watch.stop();
  assert.equal(clock.pending, 0);
});