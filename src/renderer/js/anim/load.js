// Loads an animation pack: its manifest, the shared tables, and one JSON file per act. Checks
// everything, and either returns the acts or throws a PackError that lists every problem.
//
//   anim/pose-fields.json   the pose fields an act may set (shared by all packs)
//   anim/cues.json          the cues the code knows how to perform (shared by all packs)
//   anim/packs/<id>/pack.json         { id, title?, schema: 1, acts: [names] }
//   anim/packs/<id>/acts/<name>.json  one act (see validate.js)
//
// Files are read with JSON imports, so the same code loads in the app (capri:// files), in the
// test page and in Node. `dir` is the pack's folder as a URL ending in "/".

import { actFromData, PackError, validateAct } from './validate.js';

// A JSON import is strict about the type the server names (application/json). If the file server
// ever names it wrong, a plain fetch reads the same file: the app's CSP allows it (connect-src).
async function defaultImportJson(url) {
  try {
    return (await import(url, { with: { type: 'json' } })).default;
  } catch (err) {
    if (typeof fetch !== 'function' || url.startsWith('file:')) throw err;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    return res.json();
  }
}

export async function loadPack(dir, { draws, importJson = defaultImportJson } = {}) {
  const here = (rel) => new URL(rel, dir).href;
  const [pack, cueTable, fieldTable] = await Promise.all([
    importJson(here('pack.json')),
    importJson(here('../../cues.json')),
    importJson(here('../../pose-fields.json')),
  ]);

  const problems = [];
  if (!pack || typeof pack !== 'object' || !Array.isArray(pack.acts) || !pack.acts.every((n) => typeof n === 'string')) {
    throw new PackError(['pack.json: needs "acts": a list of act names']);
  }
  if (pack.schema !== 1) problems.push(`pack.json: schema ${JSON.stringify(pack.schema)} is not one this version reads (1)`);
  const seen = new Set();
  for (const n of pack.acts) { if (seen.has(n)) problems.push(`pack.json: act "${n}" is listed twice`); seen.add(n); }

  const ctx = { fields: fieldTable.fields, cues: new Set(Object.keys(cueTable.cues)), draws: new Set(draws) };
  const raws = await Promise.all(pack.acts.map((n) => importJson(here(`acts/${n}.json`)).catch((err) => { problems.push(`acts/${n}.json: cannot be read (${err.message})`); return null; })));

  const acts = {};
  const sources = {};
  pack.acts.forEach((name, i) => {
    const raw = raws[i];
    if (raw === null) return;
    const where = `acts/${name}.json`;
    problems.push(...validateAct(raw, ctx, where));
    if (raw.id !== name) problems.push(`${where}: id ${JSON.stringify(raw.id)} does not match the file name`);
    if (!problems.some((p) => p.startsWith(`${where}:`))) { acts[name] = actFromData(raw); sources[name] = raw; }
  });
  if (problems.length) throw new PackError(problems);
  return { id: pack.id, pack, acts, sources, cues: ctx.cues, fields: ctx.fields };
}
