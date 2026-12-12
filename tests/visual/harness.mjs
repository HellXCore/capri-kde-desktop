// The page the pixel tests run in. It plays every scenario (scenarios.mjs) with the real sprite
// and compares pictures:
//   ab      this tree against another one (?other=1, served at /__other/): exact pixels
//   golden  this tree against golden/digest.json: coarse digests, for machines that draw slightly differently
//   update  writes golden/digest.json
// and reports to the runner with POST /__report.

import { createRig, installClock, runScenario, scenarioList, firstDifference } from './scenarios.mjs';
import { VIEW } from './adapter.mjs';

const params = new URLSearchParams(location.search);
const mode = params.get('mode') ?? 'golden';
const only = params.get('only');
const [partK, partN] = (params.get('part') ?? '1/1').split('/').map(Number); // scenarios number partK of partN, to split a long run
const MAX_DIFF_PIXELS = Number(params.get('maxDiffPixels') ?? 0);
const PIXEL_TOLERANCE = Number(params.get('pixelTolerance') ?? 0);
const DIGEST = { gx: 12, gy: 16, meanTol: Number(params.get('digestMean') ?? 2), cellTol: Number(params.get('digestCell') ?? 48) };

const logEl = document.getElementById('log');
const say = (m) => { logEl.textContent = m; };
const post = (url, body) => fetch(url, { method: 'POST', body });
const fileName = (id) => encodeURIComponent(id.replace(/[^a-zA-Z0-9+@#_.-]/g, '__')); // an id has slashes in it

const loadImage = (src) => new Promise((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => reject(new Error(`cannot load ${src}`));
  img.src = src;
});

// one side: a tree's own renderer code, its own scenarios and adapter, its own sprite
async function openSide(prefix, clock, label) {
  const url = (p) => `${prefix}${p}`;
  const [{ Capri }, { ACTS }, { POSES }, scen] = await Promise.all([
    import(url('src/renderer/js/capri.js')),
    import(url('src/renderer/js/acting.js')),
    import(url('src/renderer/js/sprite.js')),
    import(url('tests/visual/scenarios.mjs')),
  ]);
  const image = await loadImage(url('assets/capri/capri-full.png'));
  const poses = Object.fromEntries(await Promise.all(Object.keys(POSES).map(async (n) => [n, await loadImage(url(`assets/capri/pose-${n}.png`))])));
  const root = document.createElement('div');
  const canvas = document.createElement('canvas');
  root.style.cssText = 'position:absolute;left:0;top:0';
  root.append(canvas);
  document.getElementById('stage').append(root);
  const rig = createRig(Capri, { root, canvas, image, poses }, clock);
  const draw = rig.capri.sprite.draw.bind(rig.capri.sprite);
  rig.capri.sprite.draw = (p) => { if (rig.drawing) draw(p); }; // software GL takes a third of a second a frame
  return { label, rig, ACTS, run: scen.runScenario, list: scen.scenarioList };
}

const copy = document.createElement('canvas');
const copyCtx = copy.getContext('2d', { willReadFrequently: true });
function readPixels(canvas) {
  copy.width = canvas.width;
  copy.height = canvas.height;
  copyCtx.clearRect(0, 0, copy.width, copy.height);
  copyCtx.drawImage(canvas, 0, 0); // right after drawing: the GL buffer is still there
  return copyCtx.getImageData(0, 0, copy.width, copy.height);
}

function digest(img) {
  const { gx, gy } = DIGEST;
  const out = new Uint8Array(gx * gy * 4);
  const cw = img.width / gx, ch = img.height / gy;
  for (let cy = 0; cy < gy; cy++) {
    for (let cx = 0; cx < gx; cx++) {
      let a = 0, r = 0, g = 0, b = 0, n = 0;
      for (let y = Math.floor(cy * ch); y < Math.floor((cy + 1) * ch); y++) {
        for (let x = Math.floor(cx * cw); x < Math.floor((cx + 1) * cw); x++) {
          const i = (y * img.width + x) * 4, al = img.data[i + 3];
          a += al; r += img.data[i] * al; g += img.data[i + 1] * al; b += img.data[i + 2] * al; n++;
        }
      }
      const o = (cy * gx + cx) * 4;
      out[o] = a ? r / a : 0; out[o + 1] = a ? g / a : 0; out[o + 2] = a ? b / a : 0; out[o + 3] = n ? a / n : 0;
    }
  }
  return out;
}
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

function digestDistance(a, b) {
  let sum = 0, max = 0;
  for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); sum += d; if (d > max) max = d; }
  return { mean: sum / a.length, max };
}

function samePixels(a, b) {
  if (a.width !== b.width || a.height !== b.height) return { diff: -1 };
  let diff = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (Math.abs(a.data[i] - b.data[i]) > PIXEL_TOLERANCE || Math.abs(a.data[i + 1] - b.data[i + 1]) > PIXEL_TOLERANCE
      || Math.abs(a.data[i + 2] - b.data[i + 2]) > PIXEL_TOLERANCE || Math.abs(a.data[i + 3] - b.data[i + 3]) > PIXEL_TOLERANCE) diff++;
  }
  return { diff };
}

const png = (img) => new Promise((resolve) => {
  copy.width = img.width; copy.height = img.height;
  copyCtx.putImageData(img, 0, 0);
  copy.toBlob(resolve, 'image/png');
});

async function main() {
  const started = performance.now();
  const clock = installClock();
  const failures = [];
  let frames = 0;
  const report = { mode, scenarios: 0, frames: 0, failures, ms: 0 };
  try {
    const a = await openSide('/', clock, 'this tree');
    const b = mode === 'ab' ? await openSide('/__other/', clock, 'other tree') : null;
    let golden = null;
    if (mode === 'golden') {
      const res = await fetch('/__golden/digest.json');
      if (!res.ok) throw new Error('no golden/digest.json: run npm run visual:update on this machine first');
      golden = (await res.json()).frames;
    }
    const written = {};
    const list = a.list(a.ACTS).filter((s) => !only || s.id.includes(only)).filter((_, i) => i % partN === partK - 1);
    for (const [n, scenario] of list.entries()) {
      say(`${n + 1}/${list.length} ${scenario.id}`);
      const mine = new Map();
      const resultA = a.run(a.rig, clock, a.ACTS, scenario, { onFrame: ({ id }, rig) => mine.set(id, readPixels(rig.canvas)) });
      report.scenarios++;
      frames += mine.size;

      if (mode === 'update') { for (const [id, img] of mine) written[id] = b64(digest(img)); continue; }

      if (mode === 'golden') {
        for (const [id, img] of mine) {
          const want = golden[id];
          if (!want) { failures.push({ id, kind: 'missing', detail: 'no golden digest' }); continue; }
          const { mean, max } = digestDistance(digest(img), unb64(want));
          if (mean > DIGEST.meanTol || max > DIGEST.cellTol) {
            failures.push({ id, kind: 'digest', detail: `mean ${mean.toFixed(2)} (limit ${DIGEST.meanTol}), worst cell ${max} (limit ${DIGEST.cellTol})` });
            post(`/__png/${fileName(id)}-got.png`, await png(img));
          }
        }
        continue;
      }

      // ab
      const theirs = new Map();
      const resultB = b.run(b.rig, clock, b.ACTS, scenario, { onFrame: ({ id }, rig) => theirs.set(id, readPixels(rig.canvas)) });
      const why = firstDifference(resultA.trace, resultB.trace) ?? null;
      if (why) failures.push({ id: scenario.id, kind: 'trace', detail: why });
      const cueWhy = firstDifference(resultA.cues, resultB.cues);
      if (cueWhy) failures.push({ id: scenario.id, kind: 'cues', detail: cueWhy });
      for (const [id, img] of mine) {
        const other = theirs.get(id);
        if (!other) { failures.push({ id, kind: 'missing', detail: 'the other tree drew no such frame' }); continue; }
        const { diff } = samePixels(img, other);
        if (diff > MAX_DIFF_PIXELS) {
          failures.push({ id, kind: 'pixels', detail: `${diff} pixels differ (limit ${MAX_DIFF_PIXELS}, per-channel tolerance ${PIXEL_TOLERANCE})` });
          await post(`/__png/${fileName(id)}-this.png`, await png(img));
          await post(`/__png/${fileName(id)}-other.png`, await png(other));
        }
      }
    }
    if (mode === 'update') {
      // a run of a part or a filter adds to the recorded digests instead of replacing them
      const partial = Boolean(only) || partN > 1;
      const old = partial ? await fetch('/__golden/digest.json').then((r) => (r.ok ? r.json() : null)) : null;
      await post('/__golden/digest.json', JSON.stringify({ version: 1, view: VIEW, digest: DIGEST, frames: { ...(old?.frames ?? {}), ...written } }));
    }
  } catch (err) {
    failures.push({ id: '(harness)', kind: 'error', detail: String(err?.stack ?? err) });
  } finally {
    clock.restore();
  }
  report.frames = frames;
  report.ms = Math.round(performance.now() - started);
  await post('/__report', JSON.stringify(report));
  say(failures.length ? `${failures.length} failures` : 'done');
}

main();
