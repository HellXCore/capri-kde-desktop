'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createScreenshot } = require('../src/main/platform/agent/services/screenshot');
const { encode, decode, bodyValues, Writer } = require('../src/main/platform/agent/lib/dbus-mini');
const { createFakeClock } = require('./fakes/fake-clock');

// ---------- the a{sv} codec the portal needs ----------

test('dbus a{sv}: round trip through encode/decode, empty dict, basic variants only', () => {
  const w = new Writer();
  w.u32(0);
  w.value('a{sv}', { uri: { type: 's', value: 'file:///tmp/x.png' }, n: { type: 'u', value: 3 }, ok: { type: 'b', value: true } });
  const msg = encode(4, 0, 1, { iface: 'org.freedesktop.portal.Request', member: 'Response', signature: 'ua{sv}' }, w.bytes());
  const { msg: m } = decode(msg);
  assert.deepEqual(bodyValues(m, 'ua{sv}'), [0, { uri: 'file:///tmp/x.png', n: 3, ok: true }]);

  const e = new Writer();
  e.value('a{sv}', {});
  const em = decode(encode(1, 0, 1, { signature: 'a{sv}' }, e.bytes())).msg;
  assert.deepEqual(bodyValues(em, 'a{sv}'), [{}]);
});

test('dbus a{sv}: a nested variant and a non-{sv} dict are refused, never half-read', () => {
  const w = new Writer();
  w.value('a{sv}', { x: { type: 'v', value: { type: 's', value: 'deep' } } });
  const m = decode(encode(1, 0, 1, { signature: 'a{sv}' }, w.bytes())).msg;
  assert.throws(() => bodyValues(m, 'a{sv}'), /unsupported variant/);
  assert.throws(() => bodyValues(m, 'a{ss}'), /unsupported dict/);
});

// ---------- the portal over a stand-in bus ----------

function portalBus({ code = 0, uri = 'file:///tmp/shot.png', unique = ':1.50', delayHandle = false } = {}) {
  const subs = [];
  const bus = {
    unique, closed: false, subs,
    async subscribe({ path: p }, fn) { subs.push({ path: p, fn }); },
    async call({ member }) {
      assert.equal(member, 'Screenshot');
      const sender = unique.replace(/^:/, '').replace(/\./g, '_');
      const handle = `/org/freedesktop/portal/desktop/request/${sender}/capri_token`;
      // the Response arrives on the predicted path (token is random; match by prefix)
      queueMicrotask(() => {
        const target = subs.find((s) => s.path.startsWith(`/org/freedesktop/portal/desktop/request/${sender}/`));
        if (!target) return;
        const w = new Writer();
        w.u32(code);
        w.value('a{sv}', uri ? { uri: { type: 's', value: uri } } : {});
        const msg = decode(encode(4, 0, 1, { iface: 'org.freedesktop.portal.Request', member: 'Response', path: target.path, signature: 'ua{sv}' }, w.bytes())).msg;
        target.fn(msg);
      });
      return [delayHandle ? '/org/freedesktop/portal/desktop/request/other/handle' : handle];
    },
    close() { this.closed = true; },
  };
  return bus;
}

function tmpPng(t, bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47])) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-shot-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'shot.png');
  fs.writeFileSync(file, bytes);
  return { dir, file };
}

test('portal: the picture is read from the Response uri, the bus closed, no python involved', async (t) => {
  const { file } = tmpPng(t);
  const clock = createFakeClock();
  const bus = portalBus({ uri: `file://${file}` });
  const shot = createScreenshot({ connect: async () => bus, clock, exec: async () => assert.fail('no tool for the portal') });
  const b64 = await shot.grab({ methods: ['portal'] });
  assert.equal(b64, fs.readFileSync(file).toString('base64'));
  assert.equal(bus.closed, true);
  assert.equal(clock.pending, 0);
});

test('portal: a non-zero response or a missing uri is null; a timeout is null and leaves no timer', async (t) => {
  const clock = createFakeClock();
  const denied = createScreenshot({ connect: async () => portalBus({ code: 1 }), clock });
  assert.equal(await denied.grab({ methods: ['portal'] }), null);
  assert.equal(clock.pending, 0);

  const silent = { unique: ':1.5', closed: false, async subscribe() {}, async call() { return ['/other']; }, close() { this.closed = true; } };
  const c2 = createFakeClock();
  const shot = createScreenshot({ connect: async () => silent, clock: c2, portalTimeoutMs: 1000 });
  const p = shot.grab({ methods: ['portal'] });
  // the portal arms its timeout only after connect/subscribe/call settle: let those
  // microtasks run before moving the fake clock, or the timer lands past this advance
  await new Promise((r) => setImmediate(r));
  c2.advance(1000);
  assert.equal(await p, null);
  assert.equal(c2.pending, 0);
});

test('spectacle first, portal when it is not there, capturer skipped (the host owns it)', async (t) => {
  const { dir, file } = tmpPng(t);
  const clock = createFakeClock();
  const calls = [];
  const shot = createScreenshot({
    connect: async () => portalBus({ uri: `file://${file}` }),
    clock,
    tmpdir: dir,
    exec: async (cmd, args) => { calls.push(cmd); fs.writeFileSync(args.at(-1), Buffer.from([1, 2, 3])); },
  });
  const b64 = await shot.grab({ methods: ['spectacle', 'portal'] });
  assert.deepEqual(calls, ['spectacle']);
  assert.equal(b64, Buffer.from([1, 2, 3]).toString('base64'));

  const gone = createScreenshot({
    connect: async () => portalBus({ uri: `file://${file}` }), clock, tmpdir: dir,
    exec: async () => { throw Object.assign(new Error('spawn'), { code: 'ENOENT' }); },
  });
  assert.equal(await gone.grab({ methods: ['spectacle', 'portal'] }), fs.readFileSync(file).toString('base64'));
  assert.equal(await gone.grab({ methods: ['capturer'] }), null);
});