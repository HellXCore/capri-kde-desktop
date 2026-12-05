'use strict';

// The DesktopShell contract on the agent-backed implementation, over the in-process memory pair.
// The frames the contract publishes are emitted by the agent itself, so the whole wire is under
// test — not a shortcut into the shell's observables. The same contract over a real forked child is
// tests/contract/agent-main.test.js (AgentShell + forked agent-main), and the fork channel itself is
// tests/contract/agent-transport.test.js: a third run here proved nothing the other two do not.

const { runShellContract } = require('./shell.contract');
const { createAgentShell } = require('../../src/main/platform/shell/agent-shell');
const { createFakeClock } = require('../fakes/fake-clock');
const { memoryLauncher } = require('../fakes/agent-launcher');
const { CAPS } = require('../fakes/agent-fake');
const { ENV } = require('../fakes/agent-messages');
const { silentLog } = require('../fakes/helpers'); 

runShellContract('AgentShell + memory agent', (t) => {
  const clock = createFakeClock();
  const launcher = memoryLauncher({ beatMs: 0 }); // beats are the test's to send
  const shell = createAgentShell({ launcher, entry: 'memory', env: ENV, expected: CAPS, clock, log: silentLog });
  t.after(() => shell.stop());
  const control = (type, payload) => launcher.made.at(-1)?.control(type, payload);
  return {
    shell,
    drive: {
      frame: (f) => control('fake.frame', f),
      stall: () => { control('fake.stall'); return () => control('fake.release'); },
    },
  };
});