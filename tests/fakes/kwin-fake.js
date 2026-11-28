'use strict';

// A stand-in org.kde.KWin on the real session bus, for the L3 probe: it owns the name,
// answers the Scripting calls the bridge makes, and once its script is run, plays a small
// desktop (one Update, then Polls) over the bridge's own bus name. The parent drives it
// through IPC: 'restart' drops the name and takes it again from a fresh connection, the
// way a restarted KWin would; 'exit' lets the name go for good.

const { Bus } = require('../../src/main/platform/agent/lib/dbus-mini');

const PAYLOAD = {
  v: 2, // the stand-in script speaks the current dialect
  root: { active: 10, stacking: [10], desktop: null },
  infos: { 10: { types: [], state: [], desktop: null, pid: 5 } },
  rects: { 10: { x: 100, y: 80, w: 800, h: 600 } },
  outputs: [{ x: 0, y: 0, w: 1920, h: 1080, s: 1 }],
  self: { x: 0, y: 0, w: 1920, h: 1040 },
  ai: [],
};

// What the stand-in script answers the workArea command with: the output it reports above, less a
// 40 px panel — the usable rectangle a Wayland client cannot see for itself.
const AREAS = { areas: [{ output: { x: 0, y: 0, w: 1920, h: 1080 }, area: { x: 0, y: 0, w: 1920, h: 1040 } }] };

let bus = null;
let pollTimer = null;

const bridge = (member, args) => bus.call({
  destination: 'org.capri.WindowBridge', path: '/org/capri/WindowBridge',
  iface: 'org.capri.WindowBridge', member, args, timeout: 2000,
});

function stopPoll() { if (pollTimer) clearInterval(pollTimer); pollTimer = null; }

async function play() {
  try { await bridge('Update', [['s', JSON.stringify(PAYLOAD)]]); } catch (err) {
    process.send({ kind: 'error', msg: String(err.message || err) });
  }
  stopPoll();
  pollTimer = setInterval(async () => {
    try {
      const [reply] = await bridge('Poll', []);
      const answer = JSON.parse(reply);
      if (answer.commands?.length) {
        process.send({ kind: 'commands', commands: answer.commands });
        for (const c of answer.commands) {
          if (c.op === 'workArea') await bridge('WorkArea', [['s', JSON.stringify(AREAS)]]);
        }
      }
    } catch {
      // intentional: the bridge may be restarting; the next Poll finds it again
    }
  }, 200);
  pollTimer.unref?.();
}

async function own() {
  bus = await Bus.connect();
  const owned = await bus.requestName('org.kde.KWin', 4);
  if (owned !== 1) { process.send({ kind: 'name-taken' }); process.exit(2); }
  let loaded = false;
  bus.export('/Scripting', 'org.kde.kwin.Scripting', {
    isScriptLoaded: { in: 's', out: 'b', fn: async () => [loaded] },
    unloadScript: { in: 's', out: 'b', fn: async () => { loaded = false; stopPoll(); process.send({ kind: 'unloaded' }); return [true]; } },
    loadDeclarativeScript: { in: 'ss', out: 'i', fn: async ([file, name]) => { loaded = true; process.send({ kind: 'loaded', file, name }); return [7]; } },
  });
  bus.export('/Scripting/Script7', 'org.kde.kwin.Script', {
    run: { in: '', out: '', fn: async () => { process.send({ kind: 'ran' }); play(); return []; } },
  });
  process.send({ kind: 'owned', unique: bus.unique });
}

process.on('message', (m) => {
  const kind = typeof m === 'string' ? m : m?.kind;
  if (kind === 'restart') {
    stopPoll();
    const old = bus;
    bus = null;
    old?.close(); // the name is lost; the bridge sees NameOwnerChanged
    setTimeout(() => own().catch((err) => process.send({ kind: 'error', msg: String(err) })), 100);
  }
  if (kind === 'exit') { stopPoll(); bus?.close(); process.exit(0); }
});

own().catch((err) => { process.send({ kind: 'error', msg: String(err.message || err) }); process.exit(1); });