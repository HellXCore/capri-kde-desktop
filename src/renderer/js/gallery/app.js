// The gallery: every act, played on a stage of its own, with a timeline to scrub, frame stepping, and
// what she is asked to do (effects and sounds) and is made of (pose fields) at each moment.
//
// She is the real Capri, drawn with the real sprite, on the same fake clock the tests use: what is
// seen here is what tests/animation-trace.test.js records and `npm run visual` draws. Time is ours:
// play advances it, the timeline sets it, nothing else moves her.

import { Capri } from '../capri.js';
import { POSES, SPRITE } from '../sprite.js';
import { ACTS, NEUTRAL } from '../acting.js';
import { FIELDS } from '../anim/tables.js';
import { loadPack, readJson } from '../anim/load.js';
import { resetBody, SETUPS } from '../dev/capri-setups.js';
import { createRig, installClock, runScenario } from '../dev/scenarios.js';
import { reducedMotion } from '../util.js';
import * as model from './model.js';

const ASSETS = new URL('../../../../assets/capri/', import.meta.url).href;
const PACK_DIR = new URL('../../anim/packs/core/', import.meta.url).href;
const $ = (id) => document.getElementById(id);
const STANCES = { stand: 'standing', hip: 'hand on hip', sit: 'sitting', lie: 'lying down', 'peek-left': 'peeking, from the left', 'peek-top': 'peeking, from above', sleep: 'asleep, standing', 'sleep-sit': 'asleep, sitting', fall: 'falling', ko: 'knocked down' };

const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v); }
  e.append(...kids);
  return e;
};
const fmt = (v) => (Array.isArray(v) ? `[${v.map(fmt).join(', ')}]` : typeof v === 'number' ? String(Math.round(v * 1000) / 1000) : v === null ? '–' : String(v));
const loadImage = (src) => new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error(`cannot load ${src}`)); i.src = src; });

export async function start() {
  const pack = await loadPack(PACK_DIR, { draws: Object.keys(POSES) });
  const names = Object.keys(ACTS);
  const summaries = Object.fromEntries(names.map((n) => [n, model.summarize(ACTS, pack.sources, n)]));
  $('pack').textContent = `pack ${pack.id} · ${names.length} acts`;

  // ---- her ----
  const clock = installClock();
  const [image, ...poseImages] = await Promise.all([loadImage(`${ASSETS}capri-full.png`), ...Object.keys(POSES).map((n) => loadImage(`${ASSETS}pose-${n}.png`))]);
  const poses = Object.fromEntries(Object.keys(POSES).map((n, i) => [n, poseImages[i]]));
  const rig = createRig(Capri, { root: $('root'), canvas: $('sprite'), image, poses }, clock);
  const { capri } = rig;
  const draw = capri.sprite.draw.bind(capri.sprite);
  capri.sprite.draw = (p) => { if (rig.drawing !== false) draw(p); }; // runScenario skips the frames it does not keep

  // ---- state ----
  const hash = new URLSearchParams(location.hash.slice(1));
  const state = {
    act: names.includes(hash.get('act')) ? hash.get('act') : names.find((n) => !ACTS[n].loop) ?? names[0],
    dir: hash.get('dir') === '-1' ? -1 : 1, facing: hash.get('facing') === '-1' ? -1 : 1,
    setup: SETUPS[hash.get('stance')] ? hash.get('stance') : 'stand',
    speed: 1, loop: true, playing: true, t: 0, zoom: Number(hash.get('zoom')) || 1, bg: hash.get('bg') || 'dark',
  };
  let summary = summaries[state.act];
  let drawnT = Infinity;
  let dirty = true;
  let stage = { w: 800, h: 500, floor: 470, ledge: 330 };

  const saveHash = () => {
    const p = new URLSearchParams({ act: state.act, dir: state.dir, facing: state.facing, stance: state.setup, zoom: state.zoom, bg: state.bg });
    history.replaceState(null, '', `#${p}`);
  };
  const warn = (text) => { $('banner').hidden = !text; $('banner').className = 'warn'; $('banner').textContent = text ?? ''; };

  // ---- the body ----
  const sits = () => state.setup === 'sit' || state.setup === 'lie' || state.setup === 'sleep-sit';
  function layout() {
    const r = $('stage').getBoundingClientRect();
    const w = Math.max(200, r.width), h = Math.max(200, r.height);
    stage = { w, h, floor: h - 28, ledge: h * 0.7 };
    $('floor').style.top = `${stage.floor}px`;
    $('ledge').style.top = `${stage.ledge}px`;
    $('ledge').style.display = sits() ? 'block' : 'none';
    capri.setView(w, h, stage.floor);
  }
  function restart() {
    clock.set(0);
    clock.seed(1);
    rig.log.length = 0;
    rig.drawing = true;
    resetBody(capri);
    SETUPS[state.setup](capri);
    capri.setScale(state.zoom);
    const feetBelowHip = (SPRITE.feet.y - SPRITE.hip) * state.zoom;
    capri.pos = { x: stage.w / 2, y: sits() ? stage.ledge + feetBelowHip : stage.floor };
    capri.facing = state.facing;
    if (!summary.loop) capri.perform(state.act, summary.directional ? state.dir : 0);
    drawnT = -1;
  }
  // t within the act; a one-shot act that has run out keeps showing its last drawing
  const lastT = () => (summary.loop ? Infinity : Math.max(0, summary.totalMs - 0.01));
  function show(t) {
    const at = Math.min(t, lastT());
    if (at < drawnT - 0.0005) restart();
    clock.set(at);
    capri.drawFrame(at);
    drawnT = at;
  }

  // ---- the page ----
  function buildList() {
    const q = $('search').value.trim().toLowerCase();
    const box = $('acts');
    box.replaceChildren();
    let group = null;
    for (const n of names) {
      const s = summaries[n];
      if (q && !n.toLowerCase().includes(q) && !s.note.join(' ').toLowerCase().includes(q)) continue;
      if (s.group !== group) { group = s.group; box.append(el('div', { class: 'group' }, group)); }
      const row = el('div', { class: `act${n === state.act ? ' sel' : ''}${s.previewable ? '' : ' off'}`, 'data-act': n, onclick: () => selectAct(n) }, n, el('span', { class: 'badge' }, s.loop ? 'loop' : `${Math.round(s.totalMs)} ms`));
      if (!s.previewable) row.title = 'Needs the app (being held, thrown or aimed): not shown here yet';
      box.append(row);
    }
  }
  function buildInfo() {
    $('actName').textContent = summary.name;
    const flags = [`priority ${summary.priority}`, `${summary.fps} fps`, `${summary.frames} frames, ${Math.round(summary.totalMs)} ms`, summary.loop && 'loop', summary.directional && 'directional', summary.flip && 'turns her round', summary.keeps && 'keeps the drawing under it', summary.draw && `on drawing "${summary.draw}"`].filter(Boolean);
    $('actFlags').replaceChildren(...flags.map((f) => el('span', {}, f)));
    $('actNote').textContent = summary.note.join('\n');
    const rows = summary.keys.map((k) => el('tr', { 'data-key': k.index, onclick: () => { state.playing = false; seek(model.keyMiddle(k)); } },
      el('td', {}, String(k.index + 1)), el('td', {}, `${Math.round(k.startMs)}–${Math.round(k.endMs)}`), el('td', {}, `${k.hold}f`), el('td', {}, k.cue ? el('span', { class: 'cue' }, k.cue) : ''),
      el('td', { class: 'set' }, Object.entries(k.pose).map(([f, v]) => `${f} ${fmt(v)}`).join(' · '))));
    $('keys').replaceChildren(el('table', {}, el('tr', {}, ...['#', 'ms', 'hold', 'cue', 'sets'].map((h) => el('th', {}, h))), ...rows));
    const segs = $('segments'), cues = $('cues');
    segs.replaceChildren(...summary.keys.map((k) => el('div', { class: 'seg', 'data-key': k.index, style: `flex: ${k.endMs - k.startMs}`, title: `drawing ${k.index + 1}: ${k.hold} frames` }, `${k.hold}`)));
    cues.replaceChildren(...summary.keys.filter((k) => k.cue).map((k) => el('div', { class: 'cue', style: `left: ${(k.startMs / summary.totalMs) * 100}%` }, k.cue)));
    $('stance').value = state.setup;
    $('stance').disabled = summary.loop;
    $('dir').disabled = !summary.directional;
    $('dir').textContent = `dir ${state.dir > 0 ? '▸' : '◂'}`;
    $('facing').textContent = `faces ${state.facing > 0 ? '▸' : '◂'}`;
    $('loop').checked = state.loop;
    $('saveSheet').disabled = !summary.previewable;
    const poseRows = Object.entries(FIELDS.table.fields).filter(([, f]) => f.role === 'pose' || f.role === 'drawing').map(([n]) => el('tr', { 'data-field': n }, el('td', {}, n), el('td', {}, '')));
    $('pose').replaceChildren(el('table', {}, ...poseRows));
  }
  function updatePanels() {
    const total = summary.totalMs;
    const at = Math.min(state.t, lastT());
    const idx = model.keyAt(summary.keys, summary.loop ? at % total : at);
    $('playhead').style.left = `${Math.min(100, (Math.min(state.t, total) / total) * 100)}%`;
    for (const e of $('segments').children) e.classList.toggle('cur', Number(e.dataset.key) === idx);
    for (const e of $('keys').querySelectorAll('tr[data-key]')) e.classList.toggle('cur', Number(e.dataset.key) === idx);
    const k = summary.keys[idx];
    const frame = Math.floor(at / (1000 / summary.fps) + 1e-6) + 1;
    $('readout').textContent = `${at.toFixed(1)} / ${Math.round(total)} ms · drawing ${idx + 1}/${summary.keys.length} (${k.hold} frames${k.cue ? `, cue ${k.cue}` : ''}) · frame ${frame}/${Math.ceil(summary.frames * 1)} at ${summary.fps} fps${!summary.loop && state.t >= total ? ' · ended' : ''}`;
    for (const tr of $('pose').querySelectorAll('tr[data-field]')) {
      const f = tr.dataset.field;
      const spec = FIELDS.table.fields[f];
      const v = f === 'draw' ? capri.p.draw : spec.target === 'body' ? capri[f] : capri.p[f];
      tr.lastChild.textContent = fmt(v);
      tr.classList.toggle('changed', f === 'draw' ? v !== null : JSON.stringify(v) !== JSON.stringify(NEUTRAL[f]));
    }
    $('cueLog').textContent = rig.log.slice(-40).map((c) => `${String(Math.round(c.t)).padStart(5)} ms  ${c.call}(${c.args.map((a) => JSON.stringify(a)).join(', ').slice(0, 80)})`).join('\n');
    $('play').textContent = state.playing ? '⏸' : '▶';
  }
  function selectAct(name) {
    state.act = name;
    summary = summaries[name];
    if (summary.loop && model.SETUP_OF[name]) state.setup = model.SETUP_OF[name];
    state.t = 0;
    state.playing = summary.previewable;
    warn(summary.previewable ? null : `${name} is a stance that needs the app (being held, thrown or aimed); it cannot be shown here yet.`);
    if (summary.previewable && reducedMotion.matches && !summary.loop && summary.fps === 24) warn('Your system asks for reduced motion: the app skips acts at 24 fps, and so does this page.');
    layout();
    buildInfo();
    buildList();
    restart();
    dirty = true;
    saveHash();
  }
  function seek(t) {
    state.t = Math.max(0, Math.min(t, summary.totalMs));
    dirty = true;
  }

  // ---- controls ----
  const bind = (id, fn) => $(id).addEventListener('click', fn);
  bind('play', () => { if (!state.playing && !summary.loop && state.t >= summary.totalMs) { state.t = 0; restart(); } state.playing = !state.playing; dirty = true; });
  bind('restart', () => { state.t = 0; restart(); dirty = true; });
  bind('prevKey', () => { state.playing = false; seek(model.stepKey(summary.keys, state.t, -1)); });
  bind('nextKey', () => { state.playing = false; seek(model.stepKey(summary.keys, state.t, 1)); });
  bind('prevFrame', () => { state.playing = false; seek(model.stepFrame(ACTS[state.act], summary.totalMs, state.t, -1)); });
  bind('nextFrame', () => { state.playing = false; seek(model.stepFrame(ACTS[state.act], summary.totalMs, state.t, 1)); });
  bind('dir', () => { state.dir = -state.dir; buildInfo(); restart(); dirty = true; saveHash(); });
  bind('facing', () => { state.facing = -state.facing; buildInfo(); restart(); dirty = true; saveHash(); });
  $('loop').addEventListener('change', (e) => { state.loop = e.target.checked; });
  $('speed').addEventListener('change', (e) => { state.speed = Number(e.target.value); });
  $('zoom').addEventListener('change', (e) => { state.zoom = Number(e.target.value); restart(); dirty = true; saveHash(); });
  $('bg').addEventListener('change', (e) => { state.bg = e.target.value; $('stage').className = state.bg === 'dark' ? '' : state.bg; saveHash(); });
  $('stance').replaceChildren(...Object.entries(STANCES).map(([k, label]) => el('option', { value: k }, label)));
  $('stance').addEventListener('change', (e) => { state.setup = e.target.value; layout(); restart(); dirty = true; saveHash(); });
  $('search').addEventListener('input', buildList);
  $('reload').addEventListener('click', () => location.reload());
  $('zoom').value = String(state.zoom);
  $('bg').value = state.bg;
  $('stage').className = state.bg === 'dark' ? '' : state.bg;

  const scrub = (ev) => {
    const r = $('timeline').getBoundingClientRect();
    state.playing = false;
    seek(Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) * summary.totalMs);
  };
  $('timeline').addEventListener('pointerdown', (ev) => { $('timeline').setPointerCapture(ev.pointerId); scrub(ev); });
  $('timeline').addEventListener('pointermove', (ev) => { if ($('timeline').hasPointerCapture(ev.pointerId)) scrub(ev); });

  window.addEventListener('keydown', (ev) => {
    if (ev.target instanceof HTMLInputElement && ev.target.type === 'search') return;
    if (ev.target instanceof HTMLSelectElement || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const keys = { ' ': 'play', ArrowLeft: 'prevFrame', ArrowRight: 'nextFrame', ArrowUp: 'prevKey', ArrowDown: 'nextKey', '[': 'prevKey', ']': 'nextKey', Home: 'restart', d: 'dir', f: 'facing' };
    const id = keys[ev.key];
    if (!id) return;
    ev.preventDefault();
    $(id).click();
  });

  // ---- pictures ----
  const download = (blob, name) => {
    const a = el('a', { href: URL.createObjectURL(blob), download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  bind('saveFrame', () => {
    show(state.t);
    $('sprite').toBlob((blob) => download(blob, `${state.act}-${Math.round(state.t)}ms.png`)); // the drawing itself: not the body's tilt and bob
  });
  bind('saveSheet', () => {
    const dir = summary.directional ? state.dir : 0;
    const scenario = summary.loop ? { id: `stance/${state.setup}`, kind: 'stance', setup: state.setup }
      : state.setup === 'stand' ? { id: `act/${state.act}`, kind: 'act', name: state.act, dir, facing: 1 }
        : { id: `combo/${state.act}@${state.setup}`, kind: 'combo', name: state.act, setup: state.setup, dir, facing: 1 };
    const shots = [];
    runScenario(rig, clock, ACTS, scenario, {
      onFrame: ({ t }, r) => {
        const c = document.createElement('canvas');
        c.width = r.canvas.width; c.height = r.canvas.height;
        c.getContext('2d').drawImage(r.canvas, 0, 0);
        shots.push({ t, c });
      },
    });
    const w = $('sprite').width, h = $('sprite').height, label = 38, cols = Math.min(shots.length, 6), rows = Math.ceil(shots.length / cols);
    const sheet = el('canvas', { width: cols * w, height: rows * (h + label) });
    const g = sheet.getContext('2d');
    g.fillStyle = '#14141a';
    g.fillRect(0, 0, sheet.width, sheet.height);
    g.font = '13px system-ui, sans-serif';
    shots.forEach((s, i) => {
      const x = (i % cols) * w, y = Math.floor(i / cols) * (h + label);
      g.drawImage(s.c, x, y);
      const k = summary.keys[i];
      g.fillStyle = '#d8d8e4';
      g.fillText(k ? `${i + 1}  ·  ${k.hold} frames${k.cue ? `  ·  ${k.cue}` : ''}` : `${Math.round(s.t)} ms`, x + 8, y + h + 16);
      g.fillStyle = '#8a8aa0';
      g.fillText(k ? `${Math.round(k.startMs)}–${Math.round(k.endMs)} ms` : '', x + 8, y + h + 32);
    });
    sheet.toBlob((blob) => download(blob, `${state.act}-sheet.png`));
    state.t = 0;
    restart();
    dirty = true;
  });

  // ---- watch the files of the act on show ----
  let watched = null;
  const fileUrls = () => [`${PACK_DIR}pack.json`, `${PACK_DIR}acts/${state.act}.json`];
  async function fingerprint() {
    return (await Promise.all(fileUrls().map((u) => fetch(u, { cache: 'no-store' }).then((r) => r.text()).catch(() => '')))).map(model.hashOf).join(':');
  }
  setInterval(async () => {
    if (!$('watch').checked) { watched = null; return; }
    const now = await fingerprint();
    if (watched === null) watched = now;
    else if (now !== watched) location.reload();
  }, 1000);

  // ---- run ----
  new ResizeObserver(() => { layout(); restart(); dirty = true; }).observe($('stage'));
  layout();
  selectAct(state.act);
  let before = performance.realNow?.() ?? 0;
  const realNow = Object.getOwnPropertyDescriptor(Performance.prototype, 'now').value.bind(performance); // performance.now is the fake clock's
  before = realNow();
  function frame() {
    const nowReal = realNow();
    const dt = Math.min(nowReal - before, 100);
    before = nowReal;
    if (state.playing && summary.previewable) {
      const r = model.advance({ t: state.t, totalMs: summary.totalMs, loop: state.loop || summary.loop, speed: state.speed }, dt);
      if (r.wrapped) { restart(); }
      state.t = r.t;
      if (r.ended) state.playing = false;
      dirty = true;
    }
    if (dirty && summary.previewable) {
      try { show(state.t); updatePanels(); } catch (err) { state.playing = false; $('banner').hidden = false; $('banner').className = ''; $('banner').textContent = `Playing ${state.act} failed:\n${err.stack ?? err}`; }
    }
    dirty = false;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  window.gallery = { state, capri, rig, clock, selectAct, seek }; // for the console, and for tests of the page
}
