// The pose-field table (anim/pose-fields.json) turned into what the code needs. The table is the
// only place a field is written down; everything below is derived from it:
//   NEUTRAL            what an act that sets nothing leaves her at
//   SPRITE_FIELDS      the fields copied to the sprite's parameters (the shader's), BODY_FIELDS the ones
//                      that move her whole body on the page (bob, tilt, sx, sy)
//   MIRRORED, ALIASES  how a drawing is turned toward the act's direction, and how arms / reach / long
//                      are spelled out as armL, armR, longL, longR (Player.resolve)
//   renderDefaults()   the rest of what the sprite is given each frame (glitch, grade, alpha, ...)
//   UNIFORMS           the shader's uniforms that come from fields, with glslDeclarations() and uploaders
//   markdownTable()    anim/POSE-FIELDS.md
// Adding a field: one entry in the table (give a sprite field its "uniform" name), then use the
// uniform in the shader. Nothing else lists the fields.

const GL_TYPES = { number: 'float', pair: 'vec2', vec3: 'vec3' };
const MIRROR_KINDS = ['lean', 'leanX', 'dir'];
const ROLES = ['pose', 'alias', 'drawing'];
const clone = (v) => (Array.isArray(v) ? [...v] : v);

// Everything wrong with the table itself, as a list (empty when it is sound).
export function checkTable(table) {
  const problems = [];
  const bad = (m) => problems.push(`pose-fields.json: ${m}`);
  const { fields, render, extraUniforms = [] } = table;
  const known = new Set([...Object.keys(fields), ...Object.keys(render)]);
  const uniforms = new Map();
  const claim = (uniform, who) => {
    if (!/^u[A-Z]\w*$/.test(uniform)) bad(`${who}: uniform "${uniform}" is not a name like uHead`);
    if (uniforms.has(uniform)) bad(`${who}: uniform ${uniform} is also ${uniforms.get(uniform)}'s`);
    uniforms.set(uniform, who);
  };
  const sameShape = (type, v) => (type === 'number' ? Number.isFinite(v) : type === 'pair' ? Array.isArray(v) && v.length === 2 && v.every(Number.isFinite) : type === 'vec3' ? Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) : true);
  for (const [name, f] of Object.entries(fields)) {
    if (!ROLES.includes(f.role)) bad(`${name}: role must be one of ${ROLES.join(', ')}`);
    if (!['number', 'pair', 'string'].includes(f.type)) bad(`${name}: type "${f.type}" is not number, pair or string`);
    if (typeof f.doc !== 'string' || !f.doc) bad(`${name}: needs a doc line`);
    if (f.role === 'pose') {
      if (!sameShape(f.type, f.default)) bad(`${name}: default ${JSON.stringify(f.default)} is not a ${f.type}`);
      if (!['sprite', 'body'].includes(f.target)) bad(`${name}: target must be sprite or body`);
      if (f.target === 'sprite' && !f.uniform) bad(`${name}: a sprite field needs a uniform name`);
      if (f.target === 'body' && f.uniform) bad(`${name}: a body field has no uniform`);
      if (f.uniform) claim(f.uniform, name);
      if (f.mirror && !MIRROR_KINDS.includes(f.mirror)) bad(`${name}: mirror must be one of ${MIRROR_KINDS.join(', ')}`);
      if (f.mirror === 'leanX' && f.type !== 'pair') bad(`${name}: leanX mirrors the x of a pair`);
    }
    if (f.range && !(Array.isArray(f.range) && f.range.length === 2 && f.range[0] < f.range[1])) bad(`${name}: range is [low, high]`);
    if (f.role === 'alias') {
      const e = f.expands;
      if (!e || !['both', 'aimed'].includes(e.kind)) { bad(`${name}: expands.kind must be both or aimed`); continue; }
      const targets = e.kind === 'both' ? e.to : [e.left, e.right];
      for (const t of targets ?? []) if (fields[t]?.role !== 'pose') bad(`${name}: expands to "${t}", which is not a pose field`);
    }
  }
  for (const [name, f] of Object.entries(render)) {
    if (!['number', 'pair', 'vec3'].includes(f.type)) bad(`render.${name}: type "${f.type}" is not number, pair or vec3`);
    if (!sameShape(f.type, f.default)) bad(`render.${name}: default ${JSON.stringify(f.default)} is not a ${f.type}`);
    if (f.uniform) claim(f.uniform, `render.${name}`);
    if (fields[name]) bad(`render.${name}: also an act field`);
  }
  for (const u of extraUniforms) {
    claim(u.name, u.name);
    if (!['vec3', 'vec4'].includes(u.type)) bad(`${u.name}: type must be vec3 or vec4`);
    if (u.from) { for (const n of u.from) if (!known.has(n)) bad(`${u.name}: built from "${n}", which is not a field`); }
    else if (!(Array.isArray(u.value) && u.value.length === Number(u.type[3]) && u.value.every(Number.isFinite))) bad(`${u.name}: needs "from" or a "value" of ${u.type[3]} numbers`);
  }
  return problems;
}

const glNum = (n) => (Number.isInteger(n) ? n.toFixed(1) : String(n));

export function deriveFields(table) {
  const problems = checkTable(table);
  if (problems.length) throw new Error(`the pose-field table has ${problems.length} problem(s):\n  ${problems.join('\n  ')}`);
  const entries = Object.entries(table.fields);
  const pose = entries.filter(([, f]) => f.role === 'pose');

  const NEUTRAL = Object.fromEntries(pose.map(([n, f]) => [n, clone(f.default)]));
  const SPRITE_FIELDS = pose.filter(([, f]) => f.target === 'sprite').map(([n]) => n);
  const BODY_FIELDS = pose.filter(([, f]) => f.target === 'body').map(([n]) => n);
  const MIRRORED = pose.filter(([, f]) => f.mirror).map(([name, f]) => ({ name, kind: f.mirror }));
  const ALIASES = entries.filter(([, f]) => f.role === 'alias').map(([name, f]) => ({ name, ...f.expands }));

  // every uniform that comes from a field, in table order, with what it is built from
  const uniforms = [
    ...pose.filter(([, f]) => f.uniform).map(([n, f]) => ({ name: f.uniform, glType: GL_TYPES[f.type], from: [n] })),
    ...Object.entries(table.render).filter(([, f]) => f.uniform).map(([n, f]) => ({ name: f.uniform, glType: GL_TYPES[f.type], from: [n] })),
    ...(table.extraUniforms ?? []).map((u) => ({ name: u.name, glType: u.type, from: u.from ?? null, value: u.value ?? null })),
  ];

  const renderDefaults = () => Object.fromEntries(Object.entries(table.render).map(([n, f]) => [n, clone(f.default)]));

  const glslDeclarations = () => uniforms.map((u) => `uniform ${u.glType} ${u.name};`).join('\n');

  // gl.uniformNf calls, one function per uniform: (gl, location, state) => void
  const uploaders = uniforms.map((u) => {
    const send = (gl, loc, v) => gl[`uniform${v.length}f`](loc, ...v);
    if (u.value) return { name: u.name, set: (gl, loc) => send(gl, loc, u.value) };
    if (u.from.length === 1) {
      const [f] = u.from;
      return u.glType === 'float' ? { name: u.name, set: (gl, loc, s) => gl.uniform1f(loc, s[f]) } : { name: u.name, set: (gl, loc, s) => send(gl, loc, s[f]) };
    }
    return { name: u.name, set: (gl, loc, s) => send(gl, loc, u.from.flatMap((f) => s[f])) };
  });

  const markdownTable = () => {
    const rows = ['| Field | Role | Type | Default | Range | Unit | Mirrored | Meaning |', '|---|---|---|---|---|---|---|---|'];
    for (const [n, f] of entries) {
      const role = f.role === 'pose' ? `pose (${f.target})` : f.role;
      rows.push(`| \`${n}\` | ${role} | ${f.type} | ${f.default === undefined ? '' : `\`${JSON.stringify(f.default)}\``} | ${f.range ? `${f.range[0]} to ${f.range[1]}` : ''} | ${f.unit ?? ''} | ${f.mirror ?? ''} | ${f.doc} |`);
    }
    return rows.join('\n');
  };

  // what the sprite is given before anything has happened: the render fields and the sprite's pose fields
  const initialState = () => ({
    ...renderDefaults(),
    ...Object.fromEntries(SPRITE_FIELDS.map((n) => [n, clone(NEUTRAL[n])])),
    draw: null,
  });

  return { table, NEUTRAL, initialState, SPRITE_FIELDS, BODY_FIELDS, MIRRORED, ALIASES, renderDefaults, uniforms, uploaders, glslDeclarations, markdownTable };
}

// Turns a drawing into plain fields: mirrors the fields that lean with the act's direction (`lean`:
// dir * facing, 0 when the act has no direction) and spells out the aliases. `reach` is the act's
// reach scale: a number, or a function that is asked only when a drawing reaches. Used by Player.resolve.
export function resolvePose(derived, pose, { lean, dir, reach }) {
  const out = { ...pose };
  if (lean) {
    for (const { name, kind } of derived.MIRRORED) {
      const v = pose[name];
      if (kind === 'lean') { if (v !== undefined) out[name] = v * lean; }
      else if (kind === 'dir') { if (v !== undefined) out[name] = v * dir; }
      else if (v) out[name] = [v[0] * lean, v[1]]; // leanX
    }
  }
  for (const a of derived.ALIASES) {
    const v = pose[a.name];
    if (v === undefined) continue;
    if (a.kind === 'both') for (const t of a.to) out[t] = v;
    else out[lean < 0 ? a.left : a.right] = a.scale === 'reach' ? v * (typeof reach === 'function' ? reach() : reach) : v;
  }
  for (const a of derived.ALIASES) delete out[a.name];
  return out;
}
