'use strict';

// The equivalence the availability rewrite must hold, against the FROZEN answers of the
// retired feature matrix and the old shell (fixtures/caps-for-renderer.json, recorded before
// their removal). For every server x desktop intersection and every agent state, what the
// renderer is told now — rendererCaps(availability(report, state)) — is exactly what the old
// renderer projection said, and the full feature map matches the old feature map. The report is
// the old shell's own caps at full adapter confirmation, frozen with the answers. No retired
// module is imported here.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { availability, rendererCaps } = require('../../src/main/core/availability');
const { createFakeShell } = require('../fakes/fake-shell');

const FIXTURE = require('./fixtures/caps-for-renderer.json');

for (const [mode, data] of Object.entries(FIXTURE.modes)) {
  test(`${mode}: availability equals the frozen legacy answers in every agent state`, () => {
    for (const state of FIXTURE.states) {
      const a = availability(data.report, state);
      assert.deepEqual(a, data.byState[state].features, `${mode} ${state}: feature map`);
      assert.deepEqual(rendererCaps(a), data.byState[state].renderer, `${mode} ${state}: renderer`);
    }
  });
}

test('main no longer asks the legacy matrix: the feature API is the shell\'s', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'main', 'main.js'), 'utf8');
  assert.doesNotMatch(src, /caps\.(has|all|forRenderer|onChange)\(/);
});

// Quitting: a shell says 'stopped' from inside stop(), before it unsubscribes anyone. Her window is
// already destroyed by then, so a subscriber that broadcasts unconditionally throws out of will-quit.
// Pinned on FakeShell: the observable mechanics are the port's, shared by every implementation.
test('quit: stop() reaches a broadcasting subscriber, and stopped is all it says', async () => {
  const m = createFakeShell();
  await m.shell.start();
  const seen = [];
  m.shell.health.subscribe((h) => seen.push(h.state));
  // her window at will-quit: the reference is still there, what it points at is gone
  m.shell.health.subscribe(() => { throw new TypeError('Object has been destroyed'); });
  let caught = null;
  try { await m.shell.stop(); } catch (err) { caught = err; }
  assert.match(String(caught && caught.message), /destroyed/, 'stop() must reach the subscriber');
  assert.deepEqual(seen, ['stopped'], 'teardown says exactly one thing: skipping it silences the lot');
});

test('the desktop does not broadcast on the shell\'s teardown', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'main', 'app', 'desktop.js'), 'utf8');
  const line = src.split('\n').find((l) => l.includes('health.subscribe') && l.includes('broadcastConfig'));
  assert.ok(line, 'the shell health → broadcast subscription must exist');
  assert.match(line, /h\.state !== 'stopped'/, 'broadcasting on stopped throws out of will-quit');
});