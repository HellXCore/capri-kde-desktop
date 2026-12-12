// What an act file may contain, checked when the pack loads. Every problem is reported with where
// it is (`acts/victory.json: keys[7].keys[1].pose.head: ...`), all at once, so one run of the
// app (or the tests) shows everything to fix.
//
// An act file (see anim/schema/act.schema.json, generated from the same tables):
//   { id, group?, note?, priority?, fps?, loop?, directional?, flip?, draw?, keeps?, keys: [key | group] }
//   key   { hold, pose, cue?, note? }        one drawing, held for `hold` frames
//   group { repeat, keys: [key], note? }     those drawings, `repeat` times over
// `actFromData` turns a valid file into the shape the Player plays: { ...flags, keys: [[hold, pose, cue?]] }.

export class PackError extends Error {
  constructor(problems) {
    const shown = problems.slice(0, 25);
    super(`${problems.length} problem${problems.length === 1 ? '' : 's'} in the animation data:\n  ${shown.join('\n  ')}${problems.length > shown.length ? `\n  ... and ${problems.length - shown.length} more` : ''}`);
    this.name = 'PackError';
    this.problems = problems;
  }
}

const ACT_FIELDS = ['$schema', 'id', 'group', 'note', 'priority', 'fps', 'loop', 'directional', 'flip', 'draw', 'keeps', 'keys'];
const KEY_FIELDS = ['hold', 'pose', 'cue', 'note'];
const GROUP_FIELDS = ['repeat', 'keys', 'note'];
export const LIMITS = { priority: [0, 9], fps: [1, 120], repeat: [1, 99] };

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const describe = (v) => (v === null ? 'null' : Array.isArray(v) ? 'an array' : typeof v === 'string' ? JSON.stringify(v) : typeof v === 'object' ? 'an object' : String(v));

// ctx: { fields: pose-fields.json's `fields`, cues: Set of cue names, draws: Set of pose drawing names }
export function validateAct(raw, ctx, where = 'act') {
  const problems = [];
  const bad = (path, msg) => problems.push(`${where}: ${path ? `${path}: ` : ''}${msg}`);
  const noteOk = (v, path) => {
    if (v === undefined) return;
    if (typeof v !== 'string' && !(Array.isArray(v) && v.every((s) => typeof s === 'string'))) bad(path, 'a note is a string or a list of strings');
  };
  const unknown = (obj, allowed, path) => {
    for (const k of Object.keys(obj)) if (!allowed.includes(k)) bad(path ? `${path}.${k}` : k, `unknown field (known: ${allowed.join(', ')})`);
  };

  const pose = (p, path) => {
    if (!isObject(p)) return bad(path, `a pose is an object, got ${describe(p)}`);
    for (const [name, v] of Object.entries(p)) {
      const spec = ctx.fields[name];
      const at = `${path}.${name}`;
      if (!spec) { bad(at, `unknown pose field (known: ${Object.keys(ctx.fields).join(', ')})`); continue; }
      const outside = (x) => spec.range && (x < spec.range[0] || x > spec.range[1]);
      const sane = `outside the sane range ${spec.range?.join(' to ')}${spec.unit ? ` ${spec.unit}` : ''} (a typo? the limits are in anim/pose-fields.json)`;
      if (spec.type === 'number' && !isNumber(v)) bad(at, `expected a number, got ${describe(v)}`);
      else if (spec.type === 'number' && outside(v)) bad(at, `${v} is ${sane}`);
      else if (spec.type === 'pair' && !(Array.isArray(v) && v.length === 2 && v.every(isNumber))) bad(at, `expected [x, y] numbers, got ${JSON.stringify(v)}`);
      else if (spec.type === 'pair' && v.some(outside)) bad(at, `${JSON.stringify(v)} is ${sane}`);
      else if (spec.type === 'string') {
        if (typeof v !== 'string') bad(at, `expected a drawing name, got ${describe(v)}`);
        else if (!ctx.draws.has(v)) bad(at, `unknown drawing ${JSON.stringify(v)} (known: ${[...ctx.draws].join(', ')})`);
      }
    }
  };

  const key = (k, path) => {
    if (!isObject(k)) return bad(path, `a key is an object, got ${describe(k)}`);
    unknown(k, KEY_FIELDS, path);
    if (!Number.isInteger(k.hold) || k.hold < 1) bad(`${path}.hold`, `frames held must be a whole number from 1, got ${describe(k.hold)}`);
    if (k.pose === undefined) bad(`${path}.pose`, 'missing (use {} for a drawing that changes nothing)');
    else pose(k.pose, `${path}.pose`);
    if (k.cue !== undefined && !ctx.cues.has(k.cue)) bad(`${path}.cue`, `unknown cue ${describe(k.cue)} (known: ${[...ctx.cues].join(', ')})`);
    noteOk(k.note, `${path}.note`);
  };

  const keys = (list, path, inGroup) => {
    if (!Array.isArray(list) || list.length === 0) return bad(path, 'needs a list of at least one key');
    list.forEach((item, i) => {
      const at = `${path}[${i}]`;
      if (isObject(item) && 'repeat' in item) {
        if (inGroup) return bad(at, 'a group cannot hold another group');
        unknown(item, GROUP_FIELDS, at);
        const [lo, hi] = LIMITS.repeat;
        if (!Number.isInteger(item.repeat) || item.repeat < lo || item.repeat > hi) bad(`${at}.repeat`, `must be a whole number from ${lo} to ${hi}, got ${describe(item.repeat)}`);
        keys(item.keys, `${at}.keys`, true);
        noteOk(item.note, `${at}.note`);
      } else {
        key(item, at);
      }
    });
  };

  if (!isObject(raw)) { bad('', `an act is an object, got ${describe(raw)}`); return problems; }
  unknown(raw, ACT_FIELDS, '');
  if (typeof raw.id !== 'string' || !/^[a-z][A-Za-z0-9]*$/.test(raw.id)) bad('id', `a name like "curious", got ${describe(raw.id)}`);
  if (raw.group !== undefined && typeof raw.group !== 'string') bad('group', 'a string');
  noteOk(raw.note, 'note');
  for (const [f, [lo, hi]] of Object.entries({ priority: LIMITS.priority, fps: LIMITS.fps })) {
    if (raw[f] === undefined) continue;
    const whole = f === 'priority';
    if (!isNumber(raw[f]) || (whole && !Number.isInteger(raw[f])) || raw[f] < lo || raw[f] > hi) bad(f, `${whole ? 'a whole number' : 'a number'} from ${lo} to ${hi}, got ${describe(raw[f])}`);
  }
  for (const f of ['loop', 'directional', 'flip', 'keeps']) if (raw[f] !== undefined && typeof raw[f] !== 'boolean') bad(f, `true or false, got ${describe(raw[f])}`);
  if (raw.draw !== undefined && !ctx.draws.has(raw.draw)) bad('draw', `unknown drawing ${describe(raw.draw)} (known: ${[...ctx.draws].join(', ')})`);
  keys(raw.keys, 'keys', false);
  return problems;
}

// The keys as the Player plays them: groups unrolled, one [hold, pose, cue?] per drawing.
// (A group's drawings are the same arrays each round, as rep() made them.)
export function expandKeys(list) {
  return list.flatMap((item) => {
    if ('repeat' in item) {
      const once = expandKeys(item.keys);
      return Array.from({ length: item.repeat }, () => once).flat();
    }
    return [item.cue === undefined ? [item.hold, item.pose] : [item.hold, item.pose, item.cue]];
  });
}

// A valid act file as the Player's act: the flags it sets, and the keys. Notes, group and id stay in the file.
export function actFromData(raw) {
  const act = {};
  for (const f of ['priority', 'fps', 'loop', 'directional', 'flip', 'draw', 'keeps']) if (raw[f] !== undefined) act[f] = raw[f];
  act.keys = expandKeys(raw.keys);
  return act;
}
