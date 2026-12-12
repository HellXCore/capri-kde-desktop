// The animation tables, read once (a JSON file each, next to the packs) and derived into what the
// sprite, the Player and Capri use: FIELDS (pose-fields.json, see fields.js) and RIG (rig.json, see
// rig.js). Importing this module waits for the files; a table with a problem stops the app with the
// list of what is wrong.

import { deriveFields } from './fields.js';
import { readJson } from './load.js';
import { deriveRig } from './rig.js';

const dir = new URL('../../anim/', import.meta.url).href;
const [fieldTable, rigTable] = await Promise.all([readJson(`${dir}pose-fields.json`), readJson(`${dir}rig.json`)]);

export const FIELDS = deriveFields(fieldTable);
export const RIG = deriveRig(rigTable);
