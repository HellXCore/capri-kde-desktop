'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startAgent } = require('../src/main/platform/agent/agent-main');
const { encode } = require('../src/main/platform/agent/protocol');
const { memoryPair } = require('../src/main/platform/agent/transport/memory');
const { createFakeClock } = require('./fakes/fake-clock');
const { createFakeBackend } = require('./fakes/agent-backend');
const { ENV, DISPLAY } = require('./fakes/agent-messages');
const { createKwinBackend } = require('../src/main/platform/agent/backends/kwin');
const { createFakeBus } = require('./fakes/fake-bus');

const flush = () => new Promise((r) => setImmediate(r));
const HELLO = { env: ENV, displays: [DISPLAY], overlay: { pid: 4242, title: 'capri-overlay', xid: null } };

// OS requests go to the services when wired; the window-bound ones stay on the backend.
test('agent: os.media is answered by the services, os.windows by the backend', async () => {
  const clock = createFakeClock();
  const [host, far] = memoryPair();
  const seen = [];
  host.onMessage((m) => seen.push(m));
  const fb = createFakeBackend();
  const asked = [];
  const services = { command: async (cmd, payload, opts) => { asked.push([cmd, opts]); return cmd === 'os.media'; } };
  const agent = startAgent({
    transport: far, clock, log: { debug() {}, info() {}, warn() {}, error() {} },
    backends: { kwin: () => fb.backend, x11: () => fb.backend, generic: () => fb.backend },
    services, onExit: () => {},
  });
  host.send(encode({ kind: 'cmd', type: 'hello', payload: HELLO }));
  await flush();
  host.send(encode({ kind: 'req', type: 'os.media', id: 1, payload: { action: 'pause' } }));
  host.send(encode({ kind: 'req', type: 'os.screenshot', id: 2, payload: { display: DISPLAY, multi: false } }));
  await flush();
  assert.equal(asked.length, 2);
  assert.deepEqual(asked[1][1].methods, fb.backend.describe().screenshot);
  assert.equal(seen.find((m) => m.id === 1).payload, true);
  assert.ok(fb.calls.some((c) => c.op === 'command' && c.args[0] === 'os.screenshot') === false);
  await agent.stop();
});

// Without services the agent keeps routing everything to the backend (the bare harnesses).
test('agent: no services wired, os.media still reaches the backend', async () => {
  const clock = createFakeClock();
  const [host, far] = memoryPair();
  const seen = [];
  host.onMessage((m) => seen.push(m));
  const fb = createFakeBackend();
  const agent = startAgent({
    transport: far, clock, log: { debug() {}, info() {}, warn() {}, error() {} },
    backends: { kwin: () => fb.backend, x11: () => fb.backend, generic: () => fb.backend },
    onExit: () => {},
  });
  host.send(encode({ kind: 'cmd', type: 'hello', payload: HELLO }));
  await flush();
  host.send(encode({ kind: 'req', type: 'os.media', id: 1, payload: { action: 'pause' } }));
  await flush();
  assert.equal(seen.find((m) => m.id === 1).payload, true);
  await agent.stop();
});

// The kwin backend reports the game in front, the devices fact, and answers the window-bound requests.
test('kwin: game from the front, a devices fact, os.windows and control.closeApps via the services', async () => {
  const clock = createFakeClock();
  const bus = createFakeBus({});
  const events = [];
  const listed = [];
  const closedApps = [];
  const services = {
    games: { watcher: (pid, cls) => (pid === 5 ? 'Night City' : null) },
    devices: (onChange) => ({ start() { onChange(); }, stop() {}, snapshot: () => ({ usb: ['STICK'], plug: null }) }),
    apps: {
      list: async ({ windows }) => { listed.push(windows().length); return [{ name: 'org.mozilla.firefox' }]; },
      close: async (name, o) => { closedApps.push([name, o.force]); return { running: false }; },
    },
  };
  const backend = createKwinBackend({ connect: async () => bus, scriptDir: '/tmp/capri-kwin-svc', env: {} });
  await backend.start({
    env: ENV, clock, log: { debug() {}, info() {}, warn() {}, error() {} }, exec: async () => '',
    connectBus: async () => bus, displays: () => [], services,
    identity: () => ({ pid: 4242, title: 'capri-overlay', xid: null }),
    emit: (t, p) => events.push([t, p]),
  });
  await flush();
  const payload = {
    v: 2, root: { active: 10, stacking: [10], desktop: null },
    infos: { 10: { types: [], state: [], desktop: null, pid: 5, cls: 'game', app: '' } },
    rects: { 10: { x: 0, y: 0, w: 800, h: 600 } },
    outputs: [{ x: 0, y: 0, w: 1920, h: 1080, s: 1 }],
    front: { pid: 5, cls: 'game' }, ai: [],
  };
  await bus.deliver('Update', [JSON.stringify(payload)]);
  await flush();
  const frame = events.find(([t]) => t === 'frame');
  assert.equal(frame[1].front.game, 'Night City');
  const fact = events.find(([t]) => t === 'fact');
  assert.deepEqual(fact[1], { kind: 'devices', usb: ['STICK'], plug: null });

  assert.deepEqual(await backend.command('os.windows', {}), [{ name: 'org.mozilla.firefox' }]);
  assert.deepEqual(await backend.command('control.closeApps', { names: ['org.mozilla.firefox'], force: true }), { running: false });
  assert.deepEqual(closedApps, [['org.mozilla.firefox', true]]);
  await backend.stop();
  assert.equal(clock.pending, 0);
});