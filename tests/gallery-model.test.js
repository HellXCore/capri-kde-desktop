'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { importRenderer } = require('./fakes/helpers');

// The gallery's logic that does not touch the page (src/renderer/js/gallery/model.js).

const pack = pathToFileURL(`${path.join(__dirname, '..', 'src', 'renderer', 'anim', 'packs', 'core')}${path.sep}`).href;

async function load() {
  const model = await importRenderer('gallery/model.js');
  const { ACTS } = await importRenderer('acting.js');
  const { loadPack } = await importRenderer('anim/load.js');
  const { POSES } = await importRenderer('sprite.js');
  const { sources } = await loadPack(pack, { draws: Object.keys(POSES) });
  return { model, ACTS, sources };
}

test('an act, summarised for the page', async () => {
  const { model, ACTS, sources } = await load();
  const s = model.summarize(ACTS, sources, 'curious');
  assert.equal(s.group, 'one-shot acts');
  assert.equal(s.directional, true);
  assert.equal(s.loop, false);
  assert.equal(s.keys.length, 5);
  assert.equal(s.frames, 19);
  assert.ok(Math.abs(s.totalMs - (19 * 1000) / 12) < 1e-6);
  assert.deepEqual(s.keys.map((k) => k.hold), [1, 1, 10, 6, 1]);
  assert.ok(Math.abs(s.keys[2].startMs - (2 * 1000) / 12) < 1e-6);
  assert.ok(s.note.length > 0);
  assert.equal(s.previewable, true);
  const fast = model.summarize(ACTS, sources, 'zap');
  assert.equal(fast.fps, 24);
});

test('every act is summarised, and the stances the page cannot show are the ones that need the app', async () => {
  const { model, ACTS, sources } = await load();
  const off = [];
  for (const name of Object.keys(ACTS)) {
    const s = model.summarize(ACTS, sources, name);
    assert.ok(s.totalMs > 0 && s.keys.length > 0, name);
    if (!s.previewable) off.push(name);
  }
  assert.deepEqual(off.sort(), ['held', 'leap', 'pointing', 'tumble']);
  assert.deepEqual(model.SETUP_OF.sit, 'sit');
  assert.equal(model.SETUP_OF.peek, 'peek-left');
});

test('which drawing is on, and where the buttons go', async () => {
  const { model, ACTS, sources } = await load();
  const { keys } = model.summarize(ACTS, sources, 'curious'); // 0-83, 83-167, 167-1000, 1000-1500, 1500-1583
  assert.equal(model.keyAt(keys, 0), 0);
  assert.equal(model.keyAt(keys, 83.4), 1);
  assert.equal(model.keyAt(keys, 500), 2);
  assert.equal(model.keyAt(keys, 99999), 4, 'past the end: the last drawing');
  assert.equal(model.keyAt([], 5), -1);
  // forward: the start of the next drawing; at the last one, it stays
  assert.ok(Math.abs(model.stepKey(keys, 0, 1) - 83.3333) < 1e-3);
  assert.ok(Math.abs(model.stepKey(keys, 500, 1) - 1000) < 1e-3);
  assert.ok(Math.abs(model.stepKey(keys, 1600, 1) - keys[4].startMs) < 1e-6);
  // back: first to the start of this one, then to the one before
  assert.ok(Math.abs(model.stepKey(keys, 500, -1) - keys[2].startMs) < 1e-6);
  assert.ok(Math.abs(model.stepKey(keys, keys[2].startMs, -1) - keys[1].startMs) < 1e-6);
  assert.equal(model.stepKey(keys, 0, -1), 0);
  assert.equal(model.keyMiddle(keys[2]), (keys[2].startMs + keys[2].endMs) / 2);
});

test('a frame at a time stays on the act\'s own grid, and inside the act', async () => {
  const { model, ACTS, sources } = await load();
  const s = model.summarize(ACTS, sources, 'curious');
  const act = ACTS.curious;
  const f = 1000 / 12;
  const t1 = model.stepFrame(act, s.totalMs, 0, 1);
  assert.ok(t1 > f && t1 < f + 0.01, 'just inside the next frame');
  assert.equal(Math.floor(t1 / f), 1, 'the grid rounds it down to that frame');
  assert.equal(model.stepFrame(act, s.totalMs, 0, -1) < f, true, 'back from the first stays on it');
  const last = model.stepFrame(act, s.totalMs, s.totalMs, 1);
  assert.ok(last < s.totalMs, 'forward from the end stays in the act');
  assert.equal(Math.floor(last / f), 18);
  // an act at 24 fps steps by 24ths
  const z = model.summarize(ACTS, sources, 'zap');
  const t2 = model.stepFrame(ACTS.zap, z.totalMs, 0, 1);
  assert.ok(t2 > 1000 / 24 && t2 < 1000 / 24 + 0.01);
});

test('playing: time passes at the speed asked, and ends or wraps', async () => {
  const { model } = await load();
  assert.deepEqual(model.advance({ t: 100, totalMs: 1000, loop: false, speed: 1 }, 16), { t: 116, ended: false });
  assert.deepEqual(model.advance({ t: 100, totalMs: 1000, loop: false, speed: 0.5 }, 20), { t: 110, ended: false });
  assert.deepEqual(model.advance({ t: 990, totalMs: 1000, loop: false, speed: 1 }, 50), { t: 1000, ended: true });
  assert.deepEqual(model.advance({ t: 990, totalMs: 1000, loop: true, speed: 1 }, 50), { t: 40, ended: false, wrapped: true });
});

test('what is not neutral in a pose, and the fingerprint of a file', async () => {
  const { model } = await load();
  const neutral = { head: 0, smear: [0, 0], sx: 1 };
  assert.deepEqual(model.changedFields({ head: 0.2, smear: [0, 0], sx: 1, draw: 'hip' }, neutral), ['head']);
  assert.deepEqual(model.changedFields({ head: 0, smear: [1, 0], sx: 1 }, neutral), ['smear']);
  assert.equal(model.hashOf('abc'), model.hashOf('abc'));
  assert.notEqual(model.hashOf('abc'), model.hashOf('abd'));
});
