'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeRefreshScreen, importRenderer } = require('./fakes/helpers');

test('frameIn lands on a refresh within one refresh of the delay, with one frame request', async (t) => {
  const { frameIn } = await importRenderer('util.js');
  const screen = fakeRefreshScreen(t);
  let at = null;
  frameIn(1000 / 12, (time) => { at = time; });
  screen.run(200);
  assert.ok(at >= 1000 / 12 - screen.REFRESH, `drawn too early: ${at}`); // the loops check the time themselves
  assert.ok(at < 1000 / 12 + screen.REFRESH, `drawn a refresh late: ${at}`);
  assert.equal(screen.stats.rafs, 1); // not one per refresh while waiting
});

test('frameIn with no delay takes the next refresh, and cancels', async (t) => {
  const { frameIn } = await importRenderer('util.js');
  const screen = fakeRefreshScreen(t);
  let calls = 0;
  frameIn(0, () => calls++);
  screen.run(20);
  assert.equal(calls, 1);
  assert.equal(screen.stats.timers, 0);
  const cancel = frameIn(100, () => calls++);
  cancel();
  const cancelSoon = frameIn(5, () => calls++); // already a frame request: cancelled too
  cancelSoon();
  screen.run(300);
  assert.equal(calls, 1);
});

test('a loop on twos through frameIn draws at 12 fps with about two frame requests a drawing', async (t) => {
  const { frameIn } = await importRenderer('util.js');
  const screen = fakeRefreshScreen(t);
  const STEP = 1000 / 12;
  let last = 0;
  let draws = 0;
  const loop = (now) => {
    if (now - last >= STEP - 1) {
      last = now;
      draws++;
    }
    frameIn(last + STEP - now, loop); // the clock is the refresh time here
  };
  frameIn(0, loop);
  screen.run(10000);
  assert.ok(draws >= 118 && draws <= 121, `draws: ${draws}`); // 12 a second, as with a request every refresh
  assert.ok(screen.stats.rafs <= draws * 2 + 2, `frame requests: ${screen.stats.rafs}`); // was 600 (one per refresh)
});
