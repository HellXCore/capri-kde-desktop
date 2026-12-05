'use strict';

// What she found and what she may open: the search is the port's (with the kinds of file asked
// for), only a path a search returned may be opened, and a screenshot is written with your pictures.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createFiles } = require('../src/main/files');

const DISPLAY = { id: 7, bounds: { x: 0, y: 0, w: 1920, h: 1080 }, workArea: { x: 0, y: 0, w: 1920, h: 1040 }, scale: 1 };

function make(t, { paths = [], shot = Buffer.from('png') } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-found-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const asked = [];
  const opened = [];
  const shell = {
    os: {
      search: async (query, o) => { asked.push([query, o]); return paths; },
      screenshot: async (o) => { asked.push(['shot', o]); return shot; },
    },
  };
  const files = createFiles({
    shell,
    captureScreen: (o) => shell.os.screenshot(o),
    userPath: () => dir,
    openPath: async (file) => { opened.push(['open', file]); return ''; },
    showItemInFolder: (file) => opened.push(['reveal', file]),
    shellDisplay: () => DISPLAY,
    displays: () => [DISPLAY],
    now: () => new Date('2026-12-04T10:20:30Z'),
  });
  return { files, dir, asked, opened };
}

test('search: the query and the kinds reach the port; the results are named', async (t) => {
  const file = path.join(os.tmpdir(), 'capri-report.pdf');
  fs.writeFileSync(file, 'x');
  t.after(() => fs.rmSync(file, { force: true }));
  const { files, asked } = make(t, { paths: [file] });
  const found = await files.search({ query: 'report', exts: ['pdf'] });
  assert.deepEqual(asked[0], ['report', { exts: ['pdf'] }]);
  assert.deepEqual(found.map((f) => f.name), ['capri-report.pdf']);
});

test('open: only what a search returned; reveal shows the folder', async (t) => {
  const file = path.join(os.tmpdir(), 'capri-report.pdf');
  fs.writeFileSync(file, 'x');
  t.after(() => fs.rmSync(file, { force: true }));
  const { files, opened } = make(t, { paths: [file] });
  await assert.rejects(files.open(file), /not one she found/);
  await files.search({ query: 'report' });
  await files.open(file);
  await files.open(file, { reveal: true });
  assert.deepEqual(opened, [['open', file], ['reveal', file]]);
});

test('screenshot: the port takes the picture, the file is written and becomes openable', async (t) => {
  const { files, dir, asked } = make(t);
  const shot = await files.screenshot();
  assert.deepEqual(asked[0], ['shot', { display: DISPLAY, multi: false }]);
  assert.equal(shot.name, 'Capri 2026-12-04-10-20-30.png');
  assert.deepEqual(fs.readFileSync(shot.path), Buffer.from('png'));
  assert.equal(shot.path, path.join(dir, 'Screenshots', shot.name));
  await files.open(shot.path); // no search needed: she made it
});

test('screenshot: an image object (the legacy shell) is written as PNG too; no picture is an error', async (t) => {
  const image = make(t, { shot: { toPNG: () => Buffer.from('legacy') } });
  assert.deepEqual(fs.readFileSync((await image.files.screenshot()).path), Buffer.from('legacy'));
  const none = make(t, { shot: null });
  await assert.rejects(none.files.screenshot(), /no picture/);
});