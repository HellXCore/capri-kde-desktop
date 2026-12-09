'use strict';

// The Tier 2 report, pinned per server before anything is built on it: a forgotten branch is a
// capability quietly claimed or lost. A failure here means the policy changed — decide that on
// purpose, do not just edit the expectation. The report must also fit the wire unchanged.

const test = require('node:test');
const assert = require('node:assert/strict');
const { describeGeneric, createGenericBackend } = require('../../src/main/platform/agent/backends/generic');
const { encode, decode } = require('../../src/main/platform/agent/protocol');

const facts = (server) => ({ server, desktop: 'other', plasma: null, ozone: null });
const base = {
  tier: 2, backend: 'generic', windows: false, pointer: false,
  apps: { list: false, close: false }, hotkey: false,
  overlay: { place: 'client', stacking: 'client', focus: 'client', input: 'passthrough' },
};
const GOLDEN = {
  wayland: { ...base, screenshot: ['portal'] },
  xwayland: { ...base, screenshot: ['capturer'] }, // passthrough: this backend sets no input shape
  x11: { ...base, screenshot: ['capturer'] },
  none: { ...base, screenshot: [] },
};

test('generic.describe: the golden report on every server', () => {
  for (const [server, want] of Object.entries(GOLDEN)) {
    assert.deepEqual(describeGeneric(facts(server)), want, server);
  }
});

test('the report fits the wire: a ready event carries it unchanged', () => {
  for (const caps of Object.values(GOLDEN)) {
    const wire = encode({ kind: 'evt', type: 'ready', payload: { proto: 1, caps } });
    assert.deepEqual(decode(wire).payload.caps, caps);
  }
});

test('the report is a fresh copy each time', () => {
  const a = describeGeneric(facts('wayland'));
  a.screenshot.push('spectacle');
  a.overlay.input = 'toggle';
  assert.deepEqual(describeGeneric(facts('wayland')), GOLDEN.wayland);
});

test('the backend reports its facts once started, and the display-less row before', async () => {
  const b = createGenericBackend();
  assert.deepEqual(b.describe(), GOLDEN.none);
  await b.start({ env: facts('xwayland') });
  assert.deepEqual(b.describe(), GOLDEN.xwayland);
  await b.stop();
});