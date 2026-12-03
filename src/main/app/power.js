'use strict';

// Screen locked / asleep: Electron's powerMonitor plus the lock facts the platform agent reports
// (its screensaver watch owns the session bus now). The watch itself is power.js; this wires the
// agent's fact channel into it. Her overlay is rearmed after sleep and unlock, once the desktop
// has settled.

const { watchPower } = require('../power');

/**
 * @param {{ powerMonitor: any, shell: import('../core/ports').DesktopShell,
 *           onChange: (state: { away: boolean, why: string[] }) => void, onRearm: () => void }} o
 */
function createPowerWatch({ powerMonitor, shell, onChange, onRearm }) {
  powerMonitor.on('resume', () => setTimeout(onRearm, 2000));
  powerMonitor.on('unlock-screen', () => setTimeout(onRearm, 1000));
  // The agent's last word about the lock; null until it has said anything. Its watch reads
  // GetActive on every (re)start, so an agent restart restores the state rather than losing it.
  let locked = null;
  const watch = watchPower({
    power: powerMonitor, onChange,
    isLocked: async () => locked,
  });

  const onFact = (/** @type {any} */ fact) => {
    if (fact?.kind !== 'lock') return;
    locked = Boolean(fact.locked);
    watch.emit(locked ? 'lock-screen' : 'unlock-screen');
  };
  const off = shell.observe.facts.subscribe(onFact);
  onFact(shell.observe.facts.last?.()); // a watch created after the agent's first fact still learns it
  const stop = watch.stop;
  watch.stop = () => { off(); stop(); };
  return watch;
}

module.exports = { createPowerWatch };