'use strict';

// Screen locked / asleep: Electron's powerMonitor plus the screensaver signal on the session
// bus. The bus client is handed in (the composition root still owns that legacy require); the
// watch itself is power.js. Her overlay is rearmed after sleep and unlock, once the desktop
// has settled.

const { watchPower } = require('../power');

function createPowerWatch({ powerMonitor, app, connectBus, onChange, onRearm }) {
  powerMonitor.on('resume', () => setTimeout(onRearm, 2000));
  powerMonitor.on('unlock-screen', () => setTimeout(onRearm, 1000));
  let screenSaver = null;
  const watch = watchPower({
    power: powerMonitor, onChange,
    isLocked: async () => {
      if (!screenSaver) return null;
      const [on] = await screenSaver.call({
        destination: 'org.freedesktop.ScreenSaver', path: '/org/freedesktop/ScreenSaver',
        iface: 'org.freedesktop.ScreenSaver', member: 'GetActive',
      });
      return Boolean(on);
    },
  });

  connectBus().then((bus) => {
    app.once('will-quit', () => bus.close());
    const owners = new Map();
    let resolvedAt = 0;
    const onActive = (name) => async (msg) => {
      if (msg.signature !== 'b' || msg.buf.length < msg.bodyStart + 4) return;
      let owner = owners.get(name);
      if (owner === undefined || (owner !== msg.sender && Date.now() - resolvedAt > 5000)) {
        resolvedAt = Date.now();
        owner = await bus.getNameOwner(name).catch(() => null);
        owners.set(name, owner);
      }
      if (owner && msg.sender !== owner) return;
      watch.emit(msg.buf.readUInt32LE(msg.bodyStart) ? 'lock-screen' : 'unlock-screen');
    };
    bus.subscribe({ iface: 'org.freedesktop.ScreenSaver', member: 'ActiveChanged' },
      onActive('org.freedesktop.ScreenSaver')).catch(() => {});
    bus.subscribe({ iface: 'org.gnome.ScreenSaver', member: 'ActiveChanged' },
      onActive('org.gnome.ScreenSaver')).catch(() => {});
  }).catch(() => {});

  return watch;
}

module.exports = { createPowerWatch };