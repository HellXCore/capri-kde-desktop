'use strict';

// The stow shortcut (Ctrl+Alt+C) for the agent path. The platform owns it while the agent is ready
// and says it can (caps.hotkey — the KWin script's ShortcutHandler); otherwise Electron's own
// globalShortcut stands in, and hands it back when the platform returns. No latch: every health
// change is re-evaluated, so a degraded agent that recovers takes the shortcut back (R8).
// globalShortcut is injected, so this runs under node --test on a FakeShell (no Electron).

const STOW = { id: 'stow', accel: 'Ctrl+Alt+C' };

/**
 * @param {{
 *   shell: import('../core/ports').DesktopShell,
 *   globalShortcut: {
 *     register(accel: string, fn: () => void): boolean,
 *     unregister(accel: string): void,
 *     isRegistered(accel: string): boolean,
 *   },
 *   onStow: () => void,
 * }} o
 * @returns {{ stop(): void }}
 */
function createHotkeys({ shell, globalShortcut, onStow }) {
  const mine = () => globalShortcut.isRegistered(STOW.accel);
  const apply = (health) => {
    const platformOwns = health?.state === 'ready' && shell.caps().hotkey;
    if (platformOwns) { if (mine()) globalShortcut.unregister(STOW.accel); return; }
    if (!mine()) globalShortcut.register(STOW.accel, onStow);
  };
  const off = shell.health.subscribe(apply);
  shell.control.hotkey(STOW.id, STOW.accel).catch(() => {}); // intentional: the wish is replayed on every ready
  apply(shell.health.last?.());
  return {
    stop() {
      off();
      if (mine()) globalShortcut.unregister(STOW.accel);
    },
  };
}

module.exports = { createHotkeys, STOW };