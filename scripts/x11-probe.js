'use strict';

// L3 check of the agent's X11 backend against a real X server (Xvfb + a window manager),
// without Electron: the real agent-main is forked, told hello, and must report a frame with
// the window opened for it. This is the e2e the CI build job runs (xmessage + openbox).
//   xmessage -geometry 420x260+150+120 probe & node scripts/x11-probe.js

const path = require('node:path');
const { fork } = require('node:child_process');
const { detectEnv } = require('../src/main/core/env');
const { encode, decode } = require('../src/main/platform/agent/protocol');
const { nodeIpcTransport } = require('../src/main/platform/agent/transport/node-ipc');

const ENTRY = path.join(__dirname, '..', 'src', 'main', 'platform', 'agent', 'agent-main.js');
const env = detectEnv({ env: process.env, ozone: null, electronMajor: 0 });

if (env.server !== 'x11') {
  console.error(`[x11-probe] needs a real X11 session (server=${env.server}); run under xvfb-run with openbox`);
  process.exit(1);
}

const child = fork(ENTRY, [], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
const transport = nodeIpcTransport(child);
let done = false;

const finish = (error) => {
  if (done) return;
  done = true;
  clearTimeout(timer);
  try { transport.send(encode({ kind: 'cmd', type: 'shutdown', payload: {} })); } catch { /* intentional: the child may be gone */ }
  setTimeout(() => { try { child.kill(); } catch { /* intentional: already gone */ } }, 500).unref();
  if (error) {
    console.error(`[x11-probe] failed: ${error}`);
    process.exitCode = 1;
  } else {
    console.log('[x11-probe] ok: the agent reported the probe window');
  }
};

const timer = setTimeout(() => finish('no frame with a window within 15 s'), 15000);

transport.onMessage((raw) => {
  const msg = decode(raw);
  if (msg.type === 'ready') {
    console.log(`[x11-probe] agent ready (backend=${msg.payload.caps.backend})`);
  }
  if (msg.type === 'frame' && msg.payload.wins.length) {
    console.log(`[x11-probe] frame rev=${msg.payload.rev} wins=${msg.payload.wins.length}`);
    finish(null);
  }
});
transport.onClose((reason) => finish(`the agent went away (${reason})`));

// No Electron here: displays unknown, so the backend passes X pixels through (geometry is
// covered by the L1 tests). The overlay identity is absent: nothing to exclude.
transport.send(encode({
  kind: 'cmd',
  type: 'hello',
  payload: { env, displays: [], overlay: { pid: process.pid, title: 'x11-probe', xid: null } },
}));