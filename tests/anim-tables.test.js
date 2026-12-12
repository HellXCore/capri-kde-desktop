'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { importRenderer } = require('./fakes/helpers');

// The pose-field table and the rig (src/renderer/anim) drive the sprite, the Player and Capri. These
// tests hold them to what the code said before they were tables, and to each other.

const anim = path.join(__dirname, '..', 'src', 'renderer', 'anim');
const read = (f) => JSON.parse(fs.readFileSync(path.join(anim, f), 'utf8'));

// ---- what the code said before: frozen here, so the tables are measured against it ----

const OLD = {
  NEUTRAL: { head: 0, mane: 0, hair: 0, tilt: 0, bob: 0, sx: 1, sy: 1, armL: 0, armR: 0, longL: 1, longR: 1, smear: [0, 0], echo: [0, 0], kickL: 0, kickR: 0 },
  SPRITE_FIELDS: ['head', 'mane', 'hair', 'armL', 'armR', 'longL', 'longR', 'kickL', 'kickR', 'smear', 'echo'],
  STATE: {
    seed: 0, boil: 0.9, hair: 0, head: 0, mane: 0, armL: 0, armR: 0, longL: 1, longR: 1, sit: 0, kickL: 0, kickR: 0,
    smear: [0, 0], echo: [0, 0],
    glitch: 0, glitchSeed: 0, split: 0, collapse: 0, dissolve: 0, sparkle: 1, grade: 1,
    sil: [0.08, 0.06, 0.11], silAmount: 0, misreg: [-2.6, 2.2], alpha: 1, draw: null,
  },
  SPRITE: { width: 240, height: 420, pad: 64, head: { x: 116, y: 132 }, feet: { x: 128, y: 418 }, hip: 232, shoulder: { x: 98, y: 168 }, hand: { x: 24, y: 212 }, mirror: 234 },
  POSES: {
    hip: { rect: [34.3, 36.1, 175.3, 381.9], face: [120, 132], mane: [120, 95, 100, 75], sway: [150, 40] },
    lie: { rect: [-57.3, 68.1, 354.6, 166.9], face: [203, 182], mane: [215, 140, 100, 75], sway: [200, 110] },
    lean: { rect: [-59.5, 64.6, 359.0, 170.4], face: [205, 164], mane: [215, 135, 100, 75], sway: [195, 110] },
  },
  armL(x, y) {
    if (x > 101 || y > 234) return false;
    const top = 159 + (98 - x) * 0.5;
    const bot = x < 50 ? 234 : 178 + (98 - x) * 0.62;
    return y >= top && y <= bot;
  },
  // Player.resolve as it was
  resolve(pose, facing, directional, dir, reach) {
    const out = { ...pose };
    const lean = directional && dir ? dir * facing : 0;
    if (lean) {
      if (pose.head !== undefined) out.head = pose.head * lean;
      if (pose.tilt !== undefined) out.tilt = pose.tilt * dir;
      if (pose.smear) out.smear = [pose.smear[0] * lean, pose.smear[1]];
      if (pose.echo) out.echo = [pose.echo[0] * lean, pose.echo[1]];
    }
    if (pose.arms !== undefined) { out.armL = pose.arms; out.armR = pose.arms; }
    if (pose.reach !== undefined) {
      const scale = typeof reach === 'function' ? reach() : reach;
      out[lean < 0 ? 'armL' : 'armR'] = pose.reach * scale;
    }
    if (pose.long !== undefined) out[lean < 0 ? 'longL' : 'longR'] = pose.long;
    delete out.arms;
    delete out.reach;
    delete out.long;
    return out;
  },
};

test('the table gives the defaults the code had', async () => {
  const { FIELDS } = await importRenderer('anim/tables.js');
  assert.deepStrictEqual(FIELDS.NEUTRAL, OLD.NEUTRAL);
  assert.deepStrictEqual([...FIELDS.SPRITE_FIELDS].sort(), [...OLD.SPRITE_FIELDS].sort());
  assert.deepStrictEqual([...FIELDS.BODY_FIELDS].sort(), ['bob', 'sx', 'sy', 'tilt']);
  assert.deepStrictEqual(FIELDS.initialState(), OLD.STATE);
  const a = FIELDS.initialState();
  a.smear[0] = 9;
  assert.deepStrictEqual(FIELDS.initialState().smear, [0, 0], 'each call hands out its own arrays');
  assert.deepStrictEqual(FIELDS.NEUTRAL.smear, [0, 0], 'and NEUTRAL is not one of them');
});

test('arms, reach, long and the mirroring come out as Player.resolve made them', async () => {
  const { FIELDS } = await importRenderer('anim/tables.js');
  const { resolvePose } = await importRenderer('anim/fields.js');
  const { ACTS } = await importRenderer('acting.js');
  let n = 0;
  for (const act of Object.values(ACTS)) {
    for (const [, pose] of act.keys) {
      for (const dir of [0, 1, -1]) for (const facing of [1, -1]) for (const reach of [1, 0.6, () => 0.25]) {
        const lean = act.directional && dir ? dir * facing : 0;
        const want = OLD.resolve(pose, facing, act.directional, dir, reach);
        const got = resolvePose(FIELDS, pose, { lean, dir, reach });
        assert.deepStrictEqual(got, want, JSON.stringify(pose));
        n++;
      }
    }
  }
  assert.ok(n > 5000);
  // the reach function is asked only when a drawing reaches
  let asked = 0;
  resolvePose(FIELDS, { head: 0.1 }, { lean: 1, dir: 1, reach: () => { asked++; return 1; } });
  assert.equal(asked, 0);
});

test('a sound table, and what it refuses', async () => {
  const { checkTable } = await importRenderer('anim/fields.js');
  assert.deepEqual(checkTable(read('pose-fields.json')), []);
  const bad = (fn) => { const t = structuredClone(read('pose-fields.json')); fn(t); return checkTable(t); };
  const cases = [
    ['a default of the wrong shape', (t) => { t.fields.smear.default = 3; }, 'smear: default'],
    ['a sprite field with no uniform', (t) => { delete t.fields.head.uniform; }, 'head: a sprite field needs a uniform'],
    ['two fields on one uniform', (t) => { t.fields.mane.uniform = 'uHead'; }, 'uniform uHead is also'],
    ['a body field with a uniform', (t) => { t.fields.bob.uniform = 'uBob'; }, 'bob: a body field has no uniform'],
    ['an alias to nothing', (t) => { t.fields.arms.expands.to = ['armL', 'armZ']; }, 'arms: expands to "armZ"'],
    ['an unknown mirror', (t) => { t.fields.head.mirror = 'sideways'; }, 'head: mirror must be'],
    ['leanX on a number', (t) => { t.fields.head.mirror = 'leanX'; }, 'head: leanX mirrors'],
    ['a range upside down', (t) => { t.fields.head.range = [1, -1]; }, 'head: range is [low, high]'],
    ['a field with no doc', (t) => { t.fields.head.doc = ''; }, 'head: needs a doc'],
    ['a render field that is an act field', (t) => { t.render.head = { type: 'number', default: 0, doc: 'x' }; }, 'render.head: also an act field'],
    ['a uniform built from nothing', (t) => { t.extraUniforms[0].from = ['nope']; }, 'built from "nope"'],
  ];
  for (const [what, fn, expect] of cases) {
    const problems = bad(fn);
    assert.ok(problems.some((p) => p.includes(expect)), `${what}: wanted "${expect}" in ${JSON.stringify(problems)}`);
  }
});

test('the sprite is measured as it was', async () => {
  const { SPRITE, POSES } = await importRenderer('sprite.js');
  const { armL, ...rest } = SPRITE;
  const { armL: oldArm, ...oldRest } = OLD.SPRITE;
  assert.deepStrictEqual(rest, oldRest);
  assert.deepStrictEqual(POSES, OLD.POSES);
  for (let y = 0; y < 420; y++) for (let x = 0; x < 240; x++) {
    if (armL(x, y) !== OLD.armL(x, y)) assert.fail(`armL(${x}, ${y})`);
  }
});

test('the rig produces the shader landmarks', async () => {
  const { deriveRig } = await importRenderer('anim/rig.js');
  const { glslLandmarks } = deriveRig(read('rig.json'));
  for (const line of [
    'const vec2 NECK = vec2(118.0, 152.0);', 'const vec2 SHOULDER_L = vec2(98.0, 168.0);', 'const float MIRROR = 234.0;',
    'const vec2 SHOULDER_R = vec2(136.0, 168.0);', 'const vec2 MANE = vec2(116.0, 92.0);', 'const vec2 FACE = vec2(124.0, 132.0);',
    'const float AXIS = 118.0;', 'const float HIP = 232.0;', 'const float KNEE = 305.0;', 'const float KNEE_LX = 106.0;',
    'const float KNEE_RX = 142.0;', 'const vec2 ARM_DIR = vec2(-0.85954, 0.51108);', 'const float ARM_TOP_K = 0.5;', 'const float ARM_BOT_K = 0.62;',
    'const float LEG_SPLIT_K = 0.15;',
  ]) assert.ok(glslLandmarks.includes(line), `missing ${line}`);
});

test('the arm direction is the one from the shoulder to the hand', () => {
  const rig = read('rig.json');
  const [sx, sy] = rig.landmarks.shoulderL;
  const [hx, hy] = rig.landmarks.hand;
  const len = Math.hypot(hx - sx, hy - sy);
  assert.ok(Math.abs(rig.armDir[0] - (hx - sx) / len) < 2e-5);
  assert.ok(Math.abs(rig.armDir[1] - (hy - sy) / len) < 2e-5);
});

test('what a rig that is wrong is told', async () => {
  const { checkRig } = await importRenderer('anim/rig.js');
  assert.deepEqual(checkRig(read('rig.json')), []);
  const bad = (fn) => { const r = structuredClone(read('rig.json')); fn(r); return checkRig(r); };
  assert.ok(bad((r) => { r.landmarks.neck = [1]; })[0].includes('landmarks.neck'));
  assert.ok(bad((r) => { delete r.armRegion.top.slope; })[0].includes('armRegion.top.slope'));
  assert.ok(bad((r) => { r.poses.lie.rect = [1, 2]; })[0].includes('poses.lie.rect'));
  assert.ok(bad((r) => { r.poses = {}; })[0].includes('poses'));
});

test('the shader declares exactly the uniforms the sprite looks up', async () => {
  const { SHADER } = await importRenderer('sprite.js');
  const declared = [SHADER.vert, SHADER.frag].flatMap((src) => [...src.matchAll(/^uniform \w+ (u\w+);/gm)].map((m) => m[1]));
  assert.equal(new Set(declared).size, declared.length, 'a uniform is declared twice');
  assert.deepEqual([...declared].sort(), [...SHADER.uniforms].sort());
  assert.ok(!SHADER.frag.includes('${'), 'a placeholder was left in the shader');
});

test('every field of the table reaches the shader', async () => {
  const { SHADER } = await importRenderer('sprite.js');
  const table = read('pose-fields.json');
  const used = (u) => new RegExp(`\\b${u}\\b`).test(SHADER.frag.replace(new RegExp(`^uniform .* ${u};$`, 'm'), ''));
  for (const [name, f] of [...Object.entries(table.fields), ...Object.entries(table.render)]) {
    if (f.uniform) assert.ok(used(f.uniform), `${name}: ${f.uniform} is never used in the shader`);
  }
  for (const u of table.extraUniforms) assert.ok(used(u.name), `${u.name} is never used in the shader`);
});

test('the uploaders send what the old draw() sent', async () => {
  const { FIELDS } = await importRenderer('anim/tables.js');
  const calls = [];
  const gl = new Proxy({}, { get: (_, fn) => (loc, ...v) => calls.push([loc, fn, ...v]) });
  const s = { ...FIELDS.initialState(), head: 0.3, smear: [1, 2], sil: [0.1, 0.2, 0.3], silAmount: 0.5, misreg: [4, 5], alpha: 0.7 };
  for (const up of FIELDS.uploaders) up.set(gl, `loc:${up.name}`, s);
  const sent = Object.fromEntries(calls.map(([loc, fn, ...v]) => [loc.slice(4), [fn, ...v]]));
  assert.deepEqual(sent.uHead, ['uniform1f', 0.3]);
  assert.deepEqual(sent.uSmear, ['uniform2f', 1, 2]);
  assert.deepEqual(sent.uSil, ['uniform4f', 0.1, 0.2, 0.3, 0.5]);
  assert.deepEqual(sent.uMisreg, ['uniform2f', 4, 5]);
  assert.deepEqual(sent.uRim, ['uniform3f', 0.48, 0.24, 1]);
  assert.deepEqual(sent.uAlpha, ['uniform1f', 0.7]);
  assert.equal(calls.length, FIELDS.uniforms.length);
});
