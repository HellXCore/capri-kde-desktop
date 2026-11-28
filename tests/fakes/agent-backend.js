'use strict';

// A backend the test drives by hand: its start can be gated or made to fail, its commands answer
// with the catalog's results (or an override, or a refusal), they can be held, and whatever the
// context's emit is told goes out as the backend's own event. The journal records every call.

const { RESULTS } = require('./agent-messages');
const { CAPS } = require('./agent-fake');

function createFakeBackend({ id = 'kwin', caps = CAPS, start = null, results = RESULTS } = {}) {
  const calls = [];
  let ctx = null;
  let stalled = false;
  const held = [];
  const overrides = new Map();

  const answer = (cmd) => {
    const over = overrides.get(cmd);
    if (over && over.err) throw over.err;
    return over ? over.payload : (results[cmd] ?? null);
  };

  const backend = {
    id,
    describe: () => caps,
    async start(c) { calls.push({ op: 'start' }); ctx = c; if (start) await start(); },
    async stop() { calls.push({ op: 'stop' }); },
    async command(cmd, payload) {
      calls.push({ op: 'command', args: [cmd, payload] });
      if (stalled) return new Promise((resolve, reject) => held.push({ cmd, resolve, reject }));
      return answer(cmd);
    },
  };

  return {
    backend, calls,
    ctx: () => ctx,
    emit: (type, payload) => ctx.emit(type, payload),
    override: (cmd, r) => overrides.set(cmd, r),
    stall: () => {
      stalled = true;
      return () => {
        stalled = false;
        for (const h of held.splice(0)) {
          try { h.resolve(answer(h.cmd)); } catch (err) { h.reject(err); }
        }
      };
    },
  };
}

module.exports = { createFakeBackend };