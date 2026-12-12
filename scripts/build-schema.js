#!/usr/bin/env node
'use strict';

// Writes src/renderer/anim/schema/act.schema.json from the pose-field table, the cue table and the
// pose drawings. Run after changing any of them: npm run schema:update. A test fails when the file
// is out of date.

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const anim = path.join(__dirname, '..', 'src', 'renderer', 'anim');
const js = path.join(__dirname, '..', 'src', 'renderer', 'js');

async function build() {
  const { buildActSchema } = await import(pathToFileURL(path.join(js, 'anim', 'schema.js')).href);
  const { POSES } = await import(pathToFileURL(path.join(js, 'sprite.js')).href);
  const fields = JSON.parse(fs.readFileSync(path.join(anim, 'pose-fields.json'), 'utf8')).fields;
  const cues = JSON.parse(fs.readFileSync(path.join(anim, 'cues.json'), 'utf8')).cues;
  return `${JSON.stringify(buildActSchema({ fields, cues, draws: Object.keys(POSES) }), null, 2)}\n`;
}

module.exports = { build };

if (require.main === module) {
  build().then((text) => {
    const file = path.join(anim, 'schema', 'act.schema.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    console.log(`wrote ${path.relative(process.cwd(), file)}`);
  });
}
