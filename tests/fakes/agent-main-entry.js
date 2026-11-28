'use strict';

// The real agent-main in a real forked child, for the e2e suites. Two modes:
//   node agent-main-entry.js          the build's own backends (generic, x11 and kwin; kwin needs
//                                     a session bus with KWin on it, and degrades without one)
//   node agent-main-entry.js --fake   one FakeBackend under every id, driven by raw 'fake.*'
//                                     control messages on the same ordered channel. The filter
//                                     keeps them out of the agent's codec: they are the harness's
//                                     back door, not the protocol's vocabulary.

const { nodeIpcTransport } = require('../../src/main/platform/agent/transport/node-ipc');
const { startAgent } = require('../../src/main/platform/agent/agent-main');
const { createLogger } = require('../../src/main/core/log');
const { createFakeBackend } = require('./agent-backend');
const { FRAME } = require('./agent-messages');

const clock = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h) };
const log = createLogger({ scope: 'agent-e2e' }); // a test double: its lines go to the pipes
const wire = nodeIpcTransport(process);
const exit = () => process.exit(0);

if (!process.argv.includes('--fake')) {
  startAgent({ transport: wire, clock, log, onExit: exit });
} else {
  const fb = createFakeBackend();
  const readers = [];
  let release = null;
  wire.onMessage((raw) => {
    if (raw && typeof raw === 'object' && typeof raw.type === 'string' && raw.type.startsWith('fake.')) {
      const p = raw.payload || {};
      if (raw.type === 'fake.emit' && fb.ctx()) fb.emit(p.type, p.payload);
      else if (raw.type === 'fake.burst' && fb.ctx()) for (let i = 1; i <= (p.n || 0); i++) fb.emit('frame', { ...FRAME, rev: i });
      else if (raw.type === 'fake.stall') release = fb.stall();
      else if (raw.type === 'fake.release') { release?.(); release = null; }
      return;
    }
    for (const fn of readers.slice()) fn(raw);
  });
  startAgent({
    transport: {
      send: (m) => wire.send(m),
      onMessage: (fn) => readers.push(fn),
      onClose: (fn) => wire.onClose(fn),
      close: () => wire.close(),
    },
    clock, log,
    backends: { kwin: () => fb.backend, x11: () => fb.backend, generic: () => fb.backend },
    beatMs: 100, // a fast beat, so the e2e does not wait two seconds per proof
    onExit: exit,
  });
}