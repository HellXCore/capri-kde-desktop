'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createTerminal } = require('../src/main/platform/agent/services/terminal');
const { search, pathsIn } = require('../src/main/platform/agent/services/baloo');

test('terminal: the first one there is used, its prefix before the command; none is false', async () => {
  const started = [];
  const term = createTerminal({
    which: (cmd) => (cmd === 'kitty' ? '/usr/bin/kitty' : null),
    start: async (cmd, args) => { started.push([cmd, args]); },
  });
  assert.equal(await term.open(['bash', '-lc', 'ollama launch claude; exec bash']), true);
  assert.deepEqual(started, [['kitty', ['bash', '-lc', 'ollama launch claude; exec bash']]]);
  const none = createTerminal({ which: () => null, start: async () => {} });
  assert.equal(await none.open(['bash']), false);
  assert.equal(await none.open([]), false);
});

test('terminal: a terminal that fails to start falls through to the next', async () => {
  const started = [];
  const term = createTerminal({
    which: (cmd) => (['konsole', 'xterm'].includes(cmd) ? cmd : null),
    start: async (cmd, args) => { started.push(cmd); if (cmd === 'konsole') throw new Error('boom'); },
  });
  assert.equal(await term.open(['bash']), true);
  assert.deepEqual(started, ['konsole', 'xterm']);
});

test('baloo: paths only, the name search first, the content search when few; off is null', async () => {
  assert.deepEqual(pathsIn('Elapsed: 1ms\n/home/u/a.pdf\nnot a path\n'), ['/home/u/a.pdf']);
  const many = Array.from({ length: 9 }, (_, i) => `/home/u/f${i}.pdf`).join('\n');
  const found = await search(['report'], ['pdf'], { home: '/home/u', exec: async () => many });
  assert.equal(found.length, 9);
  const off = await search(['report'], [], { home: '/home/u', exec: async () => { throw Object.assign(new Error('spawn'), { code: 'ENOENT' }); } });
  assert.equal(off, null);
  assert.equal(await search([], [], { home: '/home/u', exec: async () => '' }), null);
});