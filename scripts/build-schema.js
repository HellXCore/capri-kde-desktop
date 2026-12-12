#!/usr/bin/env node
'use strict';

// Writes src/renderer/anim/schema/act.schema.json and POSE-FIELDS.md from the pose-field table, the
// cue table and the pose drawings. Run after changing any of them: npm run schema:update. A test fails when the file
// is out of date.

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const anim = path.join(__dirname, '..', 'src', 'renderer', 'anim');
const js = path.join(__dirname, '..', 'src', 'renderer', 'js');

async function load() {
  const { buildActSchema } = await import(pathToFileURL(path.join(js, 'anim', 'schema.js')).href);
  const { deriveFields } = await import(pathToFileURL(path.join(js, 'anim', 'fields.js')).href);
  const { POSES } = await import(pathToFileURL(path.join(js, 'sprite.js')).href);
  const table = JSON.parse(fs.readFileSync(path.join(anim, 'pose-fields.json'), 'utf8'));
  const cues = JSON.parse(fs.readFileSync(path.join(anim, 'cues.json'), 'utf8')).cues;
  return { buildActSchema, derived: deriveFields(table), table, cues, draws: Object.keys(POSES) };
}

// what is generated: [file, text]
async function build() {
  const { buildActSchema, derived, table, cues, draws } = await load();
  const schema = `${JSON.stringify(buildActSchema({ fields: table.fields, cues, draws }), null, 2)}\n`;
  const doc = `# Pose fields

Generated from \`pose-fields.json\` by \`npm run schema:update\`; do not edit.

The fields an act may set, and the other things the sprite is given each frame. "Range" is a sanity
limit that catches typos (19 for 0.19); it is several times what the shipped acts use and does not
limit the art. "Mirrored": the field is flipped with the act's direction (\`lean\` = direction times
which way she faces; \`dir\` = the direction only; \`leanX\` = the x of a pair).

${derived.markdownTable()}

Render fields (not set by acts; the renderer keeps them and sends them to the shader):

${Object.entries(table.render).map(([n, f]) => `- \`${n}\` (${f.type}, default \`${JSON.stringify(f.default)}\`): ${f.doc}`).join('\n')}
`;
  return { 'schema/act.schema.json': schema, 'POSE-FIELDS.md': doc };
}

module.exports = { build };

if (require.main === module) {
  build().then((files) => {
    for (const [name, text] of Object.entries(files)) {
      const file = path.join(anim, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
      console.log(`wrote ${path.relative(process.cwd(), file)}`);
    }
  });
}
