'use strict';

// A session bus the test drives by hand: it answers the Scripting calls the kwin bridge
// makes, records what was loaded and run, and delivers calls to the exported methods with
// the sender the test chooses. setOwner emits a real NameOwnerChanged signal — the body
// marshalled the way the bus would — so the bridge's subscription is exercised end to end
// without a desktop.

const fs = require('node:fs');

const KWIN_OWNER = ':1.42';

// 'sss' body: each string aligned to 4, as the wire format requires.
function sss(a, b, c) {
  const chunks = [];
  let off = 0;
  for (const s of [a, b, c]) {
    const pad = (4 - (off % 4)) % 4;
    if (pad) { chunks.push(Buffer.alloc(pad)); off += pad; }
    const bytes = Buffer.from(s, 'utf8');
    const len = Buffer.alloc(4);
    len.writeUInt32LE(bytes.length);
    chunks.push(len, bytes, Buffer.alloc(1));
    off += 4 + bytes.length + 1;
  }
  return Buffer.concat(chunks);
}

function createFakeBus({ owner = KWIN_OWNER, loaded = false } = {}) {
  const bus = {
    onClose: null, closed: false, loaded,
    calls: [], files: [], runs: [],
    objects: new Map(),
    signals: [],
    owners: new Map(owner ? [['org.kde.KWin', owner]] : []),
    active: new Map(), // screensaver name -> GetActive's answer
    async getNameOwner(name) {
      if (bus.closed) throw new Error('connection closed');
      const o = bus.owners.get(name);
      if (!o) throw Object.assign(new Error(`NameHasNoOwner: ${name}`), { dbusName: 'org.freedesktop.DBus.Error.NameHasNoOwner' });
      return o;
    },
    async requestName() { if (bus.closed) throw new Error('connection closed'); return 1; },
    export(path, iface, methods) { bus.objects.set(`${path}|${iface}`, methods); },
    async subscribe({ iface, member, path = null }, fn) { bus.signals.push({ iface, member, path, fn }); },
    async call({ destination, member, args = [], path }) {
      if (bus.closed) throw new Error('connection closed');
      bus.calls.push({ member, args, path });
      if (member === 'GetActive') {
        // The screensaver's current value; an unowned name is the bus's own refusal.
        if (!bus.owners.has(destination)) {
          throw Object.assign(new Error(`NameHasNoOwner: ${destination}`), { dbusName: 'org.freedesktop.DBus.Error.NameHasNoOwner' });
        }
        return [Boolean(bus.active.get(destination))];
      }
      if (member === 'isScriptLoaded') return [bus.loaded];
      if (member === 'unloadScript') { bus.loaded = false; return [true]; }
      if (member === 'loadDeclarativeScript') {
        const [file, name] = args.map(([, v]) => v);
        const there = fs.existsSync(file);
        bus.files.push({ file, name, there });
        if (!there) throw new Error('KWin was told to load a file that is not there');
        bus.loaded = true;
        return [7];
      }
      if (member === 'run') { bus.runs.push(path); return []; }
      throw new Error(`unexpected call ${member}`);
    },
    close() {
      if (bus.closed) return;
      bus.closed = true;
      bus.onClose?.(new Error('the bus went away'));
    },
    // ---- the test's drivers ----
    setOwner(name, id) {
      const old = bus.owners.get(name) || '';
      if (id) bus.owners.set(name, id); else bus.owners.delete(name);
      const body = sss(name, old, id || '');
      const msg = {
        sender: 'org.freedesktop.DBus', iface: 'org.freedesktop.DBus', member: 'NameOwnerChanged',
        signature: 'sss', le: true, buf: Buffer.concat([Buffer.alloc(16), body]), bodyStart: 16,
      };
      for (const sig of bus.signals) if (sig.iface === msg.iface && sig.member === msg.member) sig.fn(msg);
    },
    async deliver(method, args, sender = bus.owners.get('org.kde.KWin')) {
      const obj = [...bus.objects.values()].find((m) => m[method]);
      if (!obj) throw new Error(`no method ${method} exported`);
      return obj[method].fn(args, { sender });
    },
    // A signal as the bus would deliver it: the sender chosen, the body a marshalled boolean
    // (ActiveChanged) unless a whole message is given (a malformed one, for the guard tests).
    signal({ iface, member, sender, value = true, msg = null }) {
      const body = Buffer.alloc(4);
      body.writeUInt32LE(value ? 1 : 0);
      const m = msg || { sender, iface, member, signature: 'b', le: true, buf: Buffer.concat([Buffer.alloc(16), body]), bodyStart: 16 };
      for (const sig of bus.signals) {
        if (sig.iface === iface && sig.member === member && (!sig.path || sig.path === m.path)) sig.fn(m);
      }
    },
  };
  return bus;
}

module.exports = { createFakeBus, KWIN_OWNER };