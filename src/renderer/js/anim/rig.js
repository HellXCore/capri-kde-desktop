// Her rig (anim/rig.json) turned into what the code needs: the sprite's measurements and arm
// test (SPRITE), her pose drawings (POSES), and the shader's landmarks and the two functions that
// use them (the arm and the leg line), as GLSL source. The shader, sprite.js and tools/*.py all
// read the same file, so a landmark is written down once.

const glf = (n) => (Number.isInteger(n) ? n.toFixed(1) : String(n));
const v2 = ([x, y]) => `vec2(${glf(x)}, ${glf(y)})`;

export function checkRig(rig) {
  const problems = [];
  const bad = (m) => problems.push(`rig.json: ${m}`);
  const pair = (v) => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite);
  const { sprite, landmarks: l, armRegion: a, legSplit: leg, poses } = rig;
  for (const k of ['width', 'height', 'pad']) if (!Number.isFinite(sprite?.[k])) bad(`sprite.${k} is a number`);
  for (const k of ['head', 'feet', 'neck', 'mane', 'face', 'shoulderL', 'hand']) if (!pair(l?.[k])) bad(`landmarks.${k} is [x, y]`);
  for (const k of ['hip', 'knee', 'axis', 'mirror', 'kneeLX', 'kneeRX']) if (!Number.isFinite(l?.[k])) bad(`landmarks.${k} is a number`);
  if (!pair(rig.armDir)) bad('armDir is [x, y]');
  for (const k of ['maxX', 'maxY']) if (!Number.isFinite(a?.[k])) bad(`armRegion.${k} is a number`);
  for (const [k, keys] of [['top', ['y0', 'slope']], ['bottom', ['x0', 'flat', 'y0', 'slope']]]) for (const kk of keys) if (!Number.isFinite(a?.[k]?.[kk])) bad(`armRegion.${k}.${kk} is a number`);
  for (const k of ['x', 'from', 'slope']) if (!Number.isFinite(leg?.[k])) bad(`legSplit.${k} is a number`);
  if (!poses || typeof poses !== 'object' || !Object.keys(poses).length) bad('poses: needs her pose drawings');
  for (const [n, p] of Object.entries(poses ?? {})) {
    if (!(Array.isArray(p.rect) && p.rect.length === 4 && p.rect.every(Number.isFinite))) bad(`poses.${n}.rect is [x, y, w, h]`);
    if (!pair(p.face)) bad(`poses.${n}.face is [x, y]`);
    if (!(Array.isArray(p.mane) && p.mane.length === 4 && p.mane.every(Number.isFinite))) bad(`poses.${n}.mane is [x, y, rx, ry]`);
    if (!pair(p.sway)) bad(`poses.${n}.sway is [from, to]`);
  }
  return problems;
}

export function deriveRig(rig) {
  const problems = checkRig(rig);
  if (problems.length) throw new Error(`the rig has ${problems.length} problem(s):\n  ${problems.join('\n  ')}`);
  const { sprite, landmarks: l, armRegion: a, legSplit: leg } = rig;
  const [sx, sy] = l.shoulderL;

  const SPRITE = {
    width: sprite.width, height: sprite.height, pad: sprite.pad,
    head: { x: l.head[0], y: l.head[1] },
    feet: { x: l.feet[0], y: l.feet[1] },
    hip: l.hip,
    shoulder: { x: sx, y: sy },
    hand: { x: l.hand[0], y: l.hand[1] },
    mirror: l.mirror,
    // whether (x, y) of the cut-out is on the reaching arm (the same rule as armL() in the shader)
    armL(x, y) {
      if (x > a.maxX || y > a.maxY) return false;
      const top = a.top.y0 + (sx - x) * a.top.slope;
      const bot = x < a.bottom.x0 ? a.bottom.flat : a.bottom.y0 + (sx - x) * a.bottom.slope;
      return y >= top && y <= bot;
    },
  };
  const POSES = Object.fromEntries(Object.entries(rig.poses).map(([n, p]) => [n, { rect: p.rect, face: p.face, mane: p.mane, sway: p.sway }]));

  // the shader's landmarks, and the constants the arm and the leg line are written with
  const glslLandmarks = [
    `const vec2 NECK = ${v2(l.neck)};   // the head tilts around this`,
    `const vec2 SHOULDER_L = ${v2(l.shoulderL)};`,
    `const float MIRROR = ${glf(l.mirror)};             // the right arm is the left one flipped around x = mirror / 2`,
    `const vec2 SHOULDER_R = ${v2([l.mirror - sx, sy])};`,
    `const vec2 MANE = ${v2(l.mane)};    // middle of the mane, it flares out from here`,
    `const vec2 FACE = ${v2(l.face)};   // her mask, kept rigid when the mane flares`,
    `const float AXIS = ${glf(l.axis)};`,
    `const float HIP = ${glf(l.hip)};                // bottom of the torso`,
    `const float KNEE = ${glf(l.knee)};               // both knees sit around here`,
    `const float KNEE_LX = ${glf(l.kneeLX)};`,
    `const float KNEE_RX = ${glf(l.kneeRX)};`,
    `const vec2 ARM_DIR = ${v2(rig.armDir)}; // shoulder to hand at rest`,
    `// the reaching arm's region (armL below) and the line between the lower legs (legSep)`,
    `const float ARM_MAX_X = ${glf(a.maxX)};`,
    `const float ARM_MAX_Y = ${glf(a.maxY)};`,
    `const float ARM_TOP_Y0 = ${glf(a.top.y0)};`,
    `const float ARM_TOP_K = ${glf(a.top.slope)};`,
    `const float ARM_BOT_X0 = ${glf(a.bottom.x0)};`,
    `const float ARM_BOT_FLAT = ${glf(a.bottom.flat)};`,
    `const float ARM_BOT_Y0 = ${glf(a.bottom.y0)};`,
    `const float ARM_BOT_K = ${glf(a.bottom.slope)};`,
    `const float LEG_SPLIT_X = ${glf(leg.x)};`,
    `const float LEG_SPLIT_FROM = ${glf(leg.from)};`,
    `const float LEG_SPLIT_K = ${glf(leg.slope)};`,
  ].join('\n');

  return { SPRITE, POSES, glslLandmarks };
}
