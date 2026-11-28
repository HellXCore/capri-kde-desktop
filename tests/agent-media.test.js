'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { plan, media, volume } = require('../src/main/platform/agent/services/media');

// A stand-in session bus: ListNames, Properties.Get and the Player methods, recording the calls.
function fakeBus(players) {
  const calls = [];
  return {
    calls,
    closed: false,
    async call({ destination, member, args }) {
      calls.push({ destination, member });
      if (member === 'ListNames') return [[...players.map((p) => p.name), 'org.other']];
      if (member === 'Get') {
        const p = players.find((x) => x.name === destination);
        if (!p) throw new Error('no such player');
        return [p.status];
      }
      return [];
    },
    close() { this.closed = true; },
  };
}

test('plan: pause goes to the playing ones, play to a paused one, next to the playing one', () => {
  const list = [
    { name: 'org.mpris.MediaPlayer2.a', status: 'Playing' },
    { name: 'org.mpris.MediaPlayer2.b', status: 'Paused' },
  ];
  assert.deepEqual(plan('pause', list), [['org.mpris.MediaPlayer2.a', 'Pause']]);
  assert.deepEqual(plan('play', list), []);
  assert.deepEqual(plan('play', [list[1]]), [['org.mpris.MediaPlayer2.b', 'Play']]);
  assert.deepEqual(plan('next', list), [['org.mpris.MediaPlayer2.a', 'Next']]);
  assert.deepEqual(plan('previous', [list[1]]), [['org.mpris.MediaPlayer2.b', 'Previous']]);
  assert.deepEqual(plan('pause', []), []);
});

test('media: pause reaches the playing player over the bus, and the bus is closed', async () => {
  const bus = fakeBus([{ name: 'org.mpris.MediaPlayer2.a', status: 'Playing' }]);
  const ok = await media('pause', { connect: async () => bus, exec: async () => '' });
  assert.equal(ok, true);
  assert.ok(bus.calls.some((c) => c.member === 'Pause'));
  assert.equal(bus.closed, true);
});

test('media: no player is false, not a throw; a dead bus is false too', async () => {
  const bus = fakeBus([]);
  assert.equal(await media('pause', { connect: async () => bus }), false);
  assert.equal(await media('pause', { connect: async () => { throw new Error('no bus'); } }), false);
});

test('volume: wpctl first, pactl when wpctl is not there, false when it is there and fails', async () => {
  const seen = [];
  const gone = async (cmd) => { seen.push(cmd); throw Object.assign(new Error('spawn'), { code: 'ENOENT' }); };
  assert.equal(await volume('volup', gone), false);
  assert.deepEqual(seen, ['wpctl', 'pactl']);
  const failing = async () => { throw Object.assign(new Error('boom'), { code: 1 }); };
  assert.equal(await volume('mute', failing), false);
  assert.equal(await volume('volup', async () => ''), true);
});