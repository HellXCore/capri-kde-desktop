'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { importRenderer } = require('./fakes/helpers');
const { build: buildSchema } = require('../scripts/build-schema');

// Her acts are data (src/renderer/anim): one JSON file per act. These tests check the data, the
// checks that run when it loads, and the tables that must agree with the code.

const anim = path.join(__dirname, '..', 'src', 'renderer', 'anim');
const core = path.join(anim, 'packs', 'core');
const read = (...p) => JSON.parse(fs.readFileSync(path.join(...p), 'utf8'));
const fields = read(anim, 'pose-fields.json').fields;
const cues = read(anim, 'cues.json').cues;
const DRAWS = new Set(['hip', 'lie', 'lean']);
const ctx = { fields, cues: new Set(Object.keys(cues)), draws: DRAWS };

test('pack.json lists exactly the files in acts/', () => {
  const listed = read(core, 'pack.json').acts;
  const files = fs.readdirSync(path.join(core, 'acts')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
  assert.deepEqual([...listed].sort(), files.sort());
  assert.equal(new Set(listed).size, listed.length, 'an act is listed twice');
});

test('every act file names itself, and points at the schema', () => {
  for (const name of read(core, 'pack.json').acts) {
    const raw = read(core, 'acts', `${name}.json`);
    assert.equal(raw.id, name, `${name}.json: id`);
    assert.equal(raw.$schema, '../../../schema/act.schema.json', `${name}.json: $schema`);
  }
});

test('the acts load as the acts that were in the code before they became data', async () => {
  const { ACTS } = await importRenderer('acting.js');
  const before = read(__dirname, 'fixtures', 'acts-before-data.json');
  assert.deepStrictEqual(Object.keys(ACTS), Object.keys(before), 'the acts, in order');
  assert.deepStrictEqual(ACTS, before);
});

test('the notes of the code made it into the files', () => {
  const uplink = read(core, 'acts', 'uplink.json');
  assert.ok(uplink.note.join(' ').includes('Hush. The glint'));
  assert.equal(uplink.group, 'one-shot acts');
});

test('cues.json and capri.js agree on the cues she can perform', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'js', 'capri.js'), 'utf8');
  const body = (name) => {
    const start = src.indexOf(`\n  ${name}(cue) {`);
    assert.ok(start > 0, `${name}() not found in capri.js: update this test with the code`);
    return src.slice(start, src.indexOf('\n  }\n', start));
  };
  const handled = (name) => [...body(name).matchAll(/case '(\w+)':/g)].map((m) => m[1]).sort();
  const listed = (handler) => Object.entries(cues).filter(([, c]) => c.handler === handler).map(([n]) => n).sort();
  assert.deepEqual(listed('body'), handled('onCue'));
  assert.deepEqual(listed('sky'), handled('skyCue'));
});

test('the generated files are the ones the tables build', async () => {
  for (const [name, want] of Object.entries(await buildSchema())) {
    assert.equal(fs.readFileSync(path.join(anim, name), 'utf8'), want, `${name} is out of date: npm run schema:update`);
  }
});

test('what the checks refuse', async () => {
  const { validateAct } = await importRenderer('anim/validate.js');
  const good = { id: 'wave', keys: [{ hold: 2, pose: { head: 0.1, smear: [1, 2] }, cue: 'zap' }] };
  assert.deepEqual(validateAct(good, ctx, 'x'), []);
  const mutate = (fn) => { const a = structuredClone(good); fn(a); return a; };
  const cases = [
    ['an unknown field on the act', mutate((a) => { a.speed = 2; }), 'speed: unknown field'],
    ['a name that is not a name', mutate((a) => { a.id = 'Wave it'; }), 'id:'],
    ['a priority out of range', mutate((a) => { a.priority = 12; }), 'priority:'],
    ['a priority that is not whole', mutate((a) => { a.priority = 1.5; }), 'priority:'],
    ['fps of zero', mutate((a) => { a.fps = 0; }), 'fps:'],
    ['a flag that is not a boolean', mutate((a) => { a.loop = 'yes'; }), 'loop:'],
    ['an unknown drawing on the act', mutate((a) => { a.draw = 'stand'; }), 'draw: unknown drawing'],
    ['no keys', mutate((a) => { a.keys = []; }), 'keys:'],
    ['hold of zero', mutate((a) => { a.keys[0].hold = 0; }), 'keys[0].hold'],
    ['a fractional hold', mutate((a) => { a.keys[0].hold = 1.5; }), 'keys[0].hold'],
    ['a key without a pose', mutate((a) => { delete a.keys[0].pose; }), 'keys[0].pose: missing'],
    ['an unknown pose field', mutate((a) => { a.keys[0].pose.hed = 1; }), 'keys[0].pose.hed: unknown pose field'],
    ['a string where a number goes', mutate((a) => { a.keys[0].pose.head = '0.1'; }), 'keys[0].pose.head: expected a number'],
    ['a pair that is not a pair', mutate((a) => { a.keys[0].pose.smear = [1]; }), 'keys[0].pose.smear: expected [x, y]'],
    ['a number that is not finite', mutate((a) => { a.keys[0].pose.mane = null; }), 'keys[0].pose.mane'],
    ['an unknown drawing in a pose', mutate((a) => { a.keys[0].pose.draw = 'nope'; }), 'keys[0].pose.draw: unknown drawing'],
    ['an unknown cue', mutate((a) => { a.keys[0].cue = 'bang'; }), 'keys[0].cue: unknown cue'],
    ['an unknown field on a key', mutate((a) => { a.keys[0].frames = 3; }), 'keys[0].frames: unknown field'],
    ['a group inside a group', mutate((a) => { a.keys = [{ repeat: 2, keys: [{ repeat: 2, keys: [{ hold: 1, pose: {} }] }] }]; }), 'cannot hold another group'],
    ['a group repeated zero times', mutate((a) => { a.keys = [{ repeat: 0, keys: [{ hold: 1, pose: {} }] }]; }), 'keys[0].repeat'],
    ['an empty group', mutate((a) => { a.keys = [{ repeat: 2, keys: [] }]; }), 'keys[0].keys'],
    ['a note that is a number', mutate((a) => { a.note = 3; }), 'note:'],
  ];
  for (const [what, act, expect] of cases) {
    const problems = validateAct(act, ctx, 'x');
    assert.ok(problems.some((p) => p.includes(expect)), `${what}: wanted "${expect}", got ${JSON.stringify(problems)}`);
  }
  assert.ok(validateAct(null, ctx, 'x')[0].includes('an act is an object'));
});

test('groups unroll into their drawings', async () => {
  const { expandKeys } = await importRenderer('anim/validate.js');
  const keys = expandKeys([
    { hold: 1, pose: { head: 0 } },
    { repeat: 3, keys: [{ hold: 2, pose: { head: 1 }, cue: 'zap' }, { hold: 1, pose: {} }] },
  ]);
  assert.equal(keys.length, 1 + 3 * 2);
  assert.deepEqual(keys[1], [2, { head: 1 }, 'zap']);
  assert.deepEqual(keys[2], [1, {}]);
  assert.equal(keys[1].length, 3);
  assert.equal(keys[0].length, 2, 'a key with no cue has no third item');
});

test('a pack with problems says all of them, and which file', async () => {
  const { loadPack } = await importRenderer('anim/load.js');
  const dir = pathToFileURL(`${core}${path.sep}`).href;
  const files = {
    'pack.json': { id: 'p', schema: 1, acts: ['ok', 'bad', 'wrong', 'missing'] },
    'cues.json': { cues },
    'pose-fields.json': { fields },
    'acts/ok.json': { id: 'ok', keys: [{ hold: 1, pose: {} }] },
    'acts/bad.json': { id: 'bad', keys: [{ hold: 0, pose: { hed: 1 } }, { hold: 1, pose: {}, cue: 'bang' }] },
    'acts/wrong.json': { id: 'other', keys: [{ hold: 1, pose: {} }] },
  };
  const importJson = async (url) => {
    const rel = url.replace(dir, '').replace(/^(\.\.\/)+/, '').replace(/^.*\/anim\//, '');
    const hit = files[rel] ?? files[rel.replace(/^packs\/core\//, '')];
    if (!hit) throw new Error('no such file');
    return hit;
  };
  await assert.rejects(() => loadPack(dir, { draws: DRAWS, importJson }), (err) => {
    assert.equal(err.name, 'PackError');
    const text = err.problems.join('\n');
    for (const want of ['acts/bad.json: keys[0].hold', 'acts/bad.json: keys[0].pose.hed', 'acts/bad.json: keys[1].cue', 'acts/wrong.json: id "other" does not match', 'acts/missing.json: cannot be read']) {
      assert.ok(text.includes(want), `missing "${want}" in:\n${text}`);
    }
    assert.ok(!text.includes('acts/ok.json'));
    return true;
  });
});

test('a pack is still read when the server names its JSON wrongly', async (t) => {
  const { loadPack } = await importRenderer('anim/load.js');
  // a URL Node cannot import: the loader falls back to fetch, which the test answers from disk
  const base = 'http://capri.test/src/renderer/anim/';
  t.mock.method(globalThis, 'fetch', async (url) => {
    const file = path.join(anim, String(url).slice(base.length));
    return fs.existsSync(file) ? new Response(fs.readFileSync(file), { status: 200 }) : new Response('no', { status: 404, statusText: 'Not Found' });
  });
  const pack = await loadPack(`${base}packs/core/`, { draws: DRAWS });
  assert.equal(Object.keys(pack.acts).length, read(core, 'pack.json').acts.length);
  await assert.rejects(() => loadPack(`${base}packs/nope/`, { draws: DRAWS }), /404/);
});
