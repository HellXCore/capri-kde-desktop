'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { importRenderer } = require('./fakes/helpers');

// Her animation, played on a fake clock with seeded dice, and written down: what she is (every
// pose field and her placement) whenever it changes, and every effect and sound her acts ask for.
// This is the net under the animation code: a refactor that leaves it alone left her alone.
// No browser, no WebGL: she draws with a sprite that only counts.
//
//   npm run golden:update    after a change that is meant to change how she moves
//
// See tests/visual/README.md.

const GOLDEN = path.join(__dirname, 'visual', 'golden', 'trace');
const UPDATE = process.env.UPDATE_GOLDEN === '1';
const fileOf = (id) => path.join(GOLDEN, `${id.replace(/[^a-zA-Z0-9+@_-]/g, '__')}.json`);

const dom = () => ({ style: {}, addEventListener() {}, removeEventListener() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0 }) });

async function load() {
  const [{ Capri }, { ACTS }] = await Promise.all([importRenderer('capri.js'), importRenderer('acting.js')]);
  const scen = await import(pathToFileURL(path.join(__dirname, 'visual', 'scenarios.mjs')).href);
  const { VIEW } = await import(pathToFileURL(path.join(__dirname, 'visual', 'adapter.mjs')).href);
  return { Capri, ACTS, ...scen, VIEW };
}

test('her animation matches what was recorded', async (t) => {
  const { Capri, ACTS, installClock, createRig, runScenario, scenarioList, firstDifference, VIEW } = await load();
  const saved = Object.fromEntries(['window', 'innerWidth', 'innerHeight', 'requestAnimationFrame', 'cancelAnimationFrame'].map((k) => [k, globalThis[k]]));
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  globalThis.requestAnimationFrame = () => 0; // her own loop never runs here; the test draws the frames
  globalThis.cancelAnimationFrame = () => {};
  globalThis.innerWidth = VIEW.w;
  globalThis.innerHeight = VIEW.h;
  const clock = installClock();
  t.after(() => {
    clock.restore();
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
  });

  const sprite = { draw() {}, use() {}, resize() {} };
  const rig = createRig(Capri, { root: dom(), canvas: dom(), image: null, poses: {}, sprite, alphaMap: new Uint8ClampedArray(240 * 420 * 4) }, clock);

  if (UPDATE) fs.mkdirSync(GOLDEN, { recursive: true });
  const list = scenarioList(ACTS);
  assert.ok(list.length >= Object.keys(ACTS).length, `only ${list.length} scenarios: did the acts load?`);
  const known = new Set();

  for (const scenario of list) {
    const got = runScenario(rig, clock, ACTS, scenario);
    delete got.frames; // pictures are the browser's
    const file = fileOf(scenario.id);
    known.add(path.basename(file));
    if (UPDATE) { fs.writeFileSync(file, `${JSON.stringify(got)}\n`); continue; }
    assert.ok(fs.existsSync(file), `no recording for ${scenario.id}: npm run golden:update`);
    const want = JSON.parse(fs.readFileSync(file, 'utf8'));
    const why = firstDifference(want, JSON.parse(JSON.stringify(got)));
    assert.equal(why, null, `${scenario.id} changed: ${why}`);
  }

  if (!UPDATE) {
    const stale = fs.readdirSync(GOLDEN).filter((f) => f.endsWith('.json') && !known.has(f));
    assert.deepEqual(stale, [], 'recordings of scenarios that no longer exist (npm run golden:update)');
  }
});
