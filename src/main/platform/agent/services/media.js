'use strict';

// The media keys on Linux: pause/play/next/previous go to the player over MPRIS (D-Bus), the volume
// through PipeWire (wpctl) or PulseAudio (pactl). Keys cannot be typed into a Wayland session, so
// this talks to the players instead. The bus connection and the tool runner are handed in.

const { execFile } = require('node:child_process');
const { Bus } = require('../lib/dbus-mini');

const MPRIS = 'org.mpris.MediaPlayer2.';
const PLAYER = { path: '/org/mpris/MediaPlayer2', iface: 'org.mpris.MediaPlayer2.Player' };
const CALL_MS = 1500;

const player = (/** @type {string} */ destination, /** @type {string} */ member, /** @type {any[]} */ args) =>
  ({ destination, ...PLAYER, member, args, timeout: CALL_MS });

/** @param {any} bus @param {string} name */
async function status(bus, name) {
  try {
    const [value] = await bus.call({
      destination: name, path: PLAYER.path, iface: 'org.freedesktop.DBus.Properties', member: 'Get',
      args: [['s', PLAYER.iface], ['s', 'PlaybackStatus']], timeout: CALL_MS,
    });
    return String(value);
  } catch {
    return null; // intentional: not answering is not a player to send to
  }
}

/** @param {any} bus */
async function players(bus) {
  const [names] = await bus.call({
    destination: 'org.freedesktop.DBus', path: '/org/freedesktop/DBus', iface: 'org.freedesktop.DBus', member: 'ListNames',
  });
  const found = await Promise.all(names.filter((/** @type {string} */ n) => n.startsWith(MPRIS))
    .map(async (/** @type {string} */ name) => ({ name, status: await status(bus, name) })));
  /** @type {Record<string, number>} */
  const rank = { Playing: 0, Paused: 1, Stopped: 2 };
  return found.filter((p) => p.status)
    .sort((a, b) => rank[/** @type {string} */ (a.status)] - rank[/** @type {string} */ (b.status)]);
}

// Which players an action goes to, and what to tell them.
/** @param {string} action @param {Array<{ name: string, status: string|null }>} list */
function plan(action, list) {
  const playing = list.filter((p) => p.status === 'Playing');
  switch (action) {
    case 'pause':
      return playing.map((p) => [p.name, 'Pause']);
    case 'play': {
      if (playing.length) return [];
      const one = list.find((p) => p.status === 'Paused') || list[0];
      return one ? [[one.name, 'Play']] : [];
    }
    case 'next':
    case 'previous': {
      const one = playing[0] || list[0];
      return one ? [[one.name, action === 'next' ? 'Next' : 'Previous']] : [];
    }
    default:
      return [];
  }
}

/** @param {string} cmd @param {string[]} args @returns {Promise<string>} */
const run = (cmd, args) => new Promise((resolve, reject) => {
  execFile(cmd, args, { timeout: 4000 }, (err, out) => (err ? reject(err) : resolve(String(out))));
});

/** @type {Record<string, Array<[string, string[]]>>} */
const VOLUME = {
  volup: [['wpctl', ['set-volume', '-l', '1.0', '@DEFAULT_AUDIO_SINK@', '10%+']], ['pactl', ['set-sink-volume', '@DEFAULT_SINK@', '+10%']]],
  voldown: [['wpctl', ['set-volume', '@DEFAULT_AUDIO_SINK@', '10%-']], ['pactl', ['set-sink-volume', '@DEFAULT_SINK@', '-10%']]],
  mute: [['wpctl', ['set-mute', '@DEFAULT_AUDIO_SINK@', 'toggle']], ['pactl', ['set-sink-mute', '@DEFAULT_SINK@', 'toggle']]],
};

/** @param {string} action @param {(cmd: string, args: string[]) => Promise<string>} [exec] */
async function volume(action, exec = run) {
  for (const [cmd, args] of VOLUME[action]) {
    try {
      await exec(cmd, args);
      return true;
    } catch (err) {
      if (/** @type {any} */ (err).code !== 'ENOENT') return false; // intentional: it is there and failed
    }
  }
  return false;
}

/** @param {string} action @param {{ connect?: () => Promise<any>, exec?: (cmd: string, args: string[]) => Promise<string> }} [o] */
async function media(action, { connect = () => Bus.connect(), exec = run } = {}) {
  if (VOLUME[action]) return volume(action, exec);
  if (!['pause', 'play', 'next', 'previous'].includes(action)) return false;
  /** @type {any} */
  let bus;
  try {
    bus = await connect();
    const steps = plan(action, await players(bus));
    if (!steps.length) return false;
    const results = await Promise.allSettled(steps.map(([/** @type {string} */ name, /** @type {string} */ member]) => bus.call(player(name, member, []))));
    return results.some((r) => r.status === 'fulfilled');
  } catch {
    return false; // intentional: no bus or no player is a "nothing reacted", not a crash
  } finally {
    bus?.close();
  }
}

module.exports = { media, plan, players, volume };