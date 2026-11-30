'use strict';

// The hooks bridge as a supervised feature: the Host guard (the loopback name and the port it
// really listens on), the Origin guard, the /event validation, the debug mounting, and the
// lifecycle — a port already taken is a retry, not a bridge dead for the rest of the run.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const { once } = require('node:events');
const { createBridge, hostAllowed } = require('../src/main/features/bridge');
const { createFakeClock } = require('./fakes/fake-clock');

const silent = { debug() {}, info() {}, warn() {}, error() {} };
const realClock = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h) };
const flush = () => new Promise((r) => setImmediate(r));

function request(port, { method = 'GET', path = '/health', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      let buf = '';
      res.on('data', (c) => { buf += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: buf }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

async function make(t, over = {}) {
  const events = [];
  const bridge = createBridge({ port: 0, clock: realClock, log: silent, onEvent: (evt) => events.push(evt), ...over });
  t.after(() => bridge.stop());
  await bridge.start();
  return { bridge, events, port: bridge.address().port };
}

test('hostAllowed: the loopback name and the listening port only', () => {
  for (const ok of ['127.0.0.1:47823', 'localhost:47823', '127.0.0.1', 'localhost', 'LOCALHOST:47823']) {
    assert.equal(hostAllowed(ok, 47823), true, ok);
  }
  for (const bad of ['evil.example:47823', '127.0.0.1.evil.com:47823', 'localhost.evil.com',
    '127.0.0.1:47824', 'localhost:1', '[::1]:47823', '', '127.0.0.1:47823.evil']) {
    assert.equal(hostAllowed(bad, 47823), false, bad);
  }
});

test('a foreign Host is 403 on every route, and nothing reaches onEvent', async (t) => {
  const m = await make(t);
  for (const host of [`evil.example:${m.port}`, `127.0.0.1:${m.port + 1}`, 'localhost.evil.com']) {
    assert.equal((await request(m.port, { headers: { host } })).status, 403, host);
    const posted = await request(m.port, {
      method: 'POST', path: '/event', headers: { host }, body: JSON.stringify({ hook_event_name: 'Stop' }),
    });
    assert.equal(posted.status, 403, host);
  }
  assert.deepEqual(m.events, []);
});

test('the loopback names pass, with or without the port', async (t) => {
  const m = await make(t);
  for (const host of [`127.0.0.1:${m.port}`, `localhost:${m.port}`, '127.0.0.1', 'localhost']) {
    assert.equal((await request(m.port, { headers: { host } })).status, 200, host);
  }
});

test('an Origin header is still 403', async (t) => {
  const m = await make(t);
  const res = await request(m.port, {
    method: 'POST', path: '/event', headers: { origin: 'https://evil.example' },
    body: JSON.stringify({ hook_event_name: 'Stop' }),
  });
  assert.equal(res.status, 403);
  assert.deepEqual(m.events, []);
});

test('onEvent receives only a valid hook object', async (t) => {
  const m = await make(t);
  const post = (body) => request(m.port, { method: 'POST', path: '/event', body });
  assert.equal((await post(JSON.stringify({ hook_event_name: 'Stop', session_id: 's' }))).status, 200);
  assert.deepEqual(m.events, [{ hook_event_name: 'Stop', session_id: 's' }]);
  for (const bad of ['null', '[]', '{}', '{"hook_event_name":5}', 'not json']) {
    assert.equal((await post(bad)).status, 400, bad);
  }
  assert.equal(m.events.length, 1);
});

test('an oversized body never reaches onEvent', async (t) => {
  const m = await make(t);
  const big = JSON.stringify({ hook_event_name: 'Stop', pad: 'x'.repeat(512 * 1024) });
  await request(m.port, { method: 'POST', path: '/event', body: big }).then(
    (res) => assert.equal(res.status, 400),
    () => {}, // intentional: the socket may be destroyed mid-write instead; either way nothing is delivered
  );
  assert.deepEqual(m.events, []);
});

test('debug routes exist only when a handler was handed in', async (t) => {
  const bare = await make(t);
  assert.equal((await request(bare.port, { method: 'POST', path: '/debug/eval', body: '{}' })).status, 404);

  const seen = [];
  const wired = await make(t, {
    debug: async (route, body) => {
      seen.push([route, body]);
      if (route === 'boom') throw new Error('no');
      return { ok: true, route };
    },
  });
  const res = await request(wired.port, { method: 'POST', path: '/debug/eval', body: '{"js":"1"}' });
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(res.body), { ok: true, route: 'eval' });
  assert.deepEqual(seen, [['eval', { js: '1' }]]);
  assert.equal((await request(wired.port, { method: 'POST', path: '/debug/boom', body: '{}' })).status, 500);
  assert.equal((await request(wired.port, { path: '/debug/x' })).status, 200); // GET: an empty body
});

test('a taken port is a retry, not a latch: the bridge comes up when the port frees', async (t) => {
  const blocker = net.createServer();
  blocker.listen(0, '127.0.0.1');
  await once(blocker, 'listening');
  const port = blocker.address().port;
  const clock = createFakeClock();
  const bridge = createBridge({ port, clock, log: silent, onEvent: () => {} });
  t.after(() => bridge.stop());
  const started = bridge.start();
  for (let i = 0; i < 50 && bridge.state() !== 'degraded'; i++) await flush();
  assert.equal(bridge.state(), 'degraded');
  assert.equal(clock.pending, 1); // the retry is armed; nothing given up
  await new Promise((r) => blocker.close(r));
  clock.advance(250);
  await started;
  assert.equal(bridge.state(), 'ready');
  assert.equal(bridge.address().port, port);
  assert.equal((await request(port, {})).status, 200);
});

test('start is idempotent; stop closes the socket and is final', async () => {
  const bridge = createBridge({ port: 0, clock: realClock, log: silent, onEvent: () => {} });
  const first = bridge.start();
  assert.equal(bridge.start(), first);
  await first;
  const port = bridge.address().port;
  assert.equal((await request(port, {})).status, 200);
  await bridge.stop();
  assert.equal(bridge.state(), 'stopped');
  assert.equal(bridge.address(), null);
  await assert.rejects(request(port, {}), (err) => err.code === 'ECONNREFUSED');
  await assert.rejects(bridge.start(), { code: 'stopped' });
  await bridge.stop(); // twice: harmless
});

test('stop before the first listen rejects the start promise, no timers left', async (t) => {
  const blocker = net.createServer();
  blocker.listen(0, '127.0.0.1');
  await once(blocker, 'listening');
  t.after(() => new Promise((r) => blocker.close(r)));
  const clock = createFakeClock();
  const bridge = createBridge({ port: blocker.address().port, clock, log: silent, onEvent: () => {} });
  const started = bridge.start();
  const refused = assert.rejects(started, { code: 'stopped' });
  await bridge.stop();
  await refused;
  assert.equal(clock.pending, 0);
});

test('main wires the bridge supervised, and the debug routes only under --dev', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'main.js'), 'utf8');
  assert.match(src, /require\('\.\/features\/bridge'\)/);
  assert.match(src, /debug: DEV \? createDebugHandler\(/);
  assert.match(src, /bridge\.start\(\)/);
  assert.doesNotMatch(src, /require\('\.\/bridge'\)/);
});