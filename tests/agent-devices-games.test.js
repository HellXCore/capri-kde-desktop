'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDevices, classify, best } = require('../src/main/platform/agent/services/devices');
const { createGames, gameIn } = require('../src/main/platform/agent/services/games');
const { createServices } = require('../src/main/platform/agent/services');
const { createFakeClock } = require('./fakes/fake-clock');

test('classify/best: a phone before its storage, a vague name loses', () => {
  assert.equal(classify([{ cls: '08' }, { cls: '06' }]), 'WPD');
  assert.equal(classify([{ cls: '03', protocol: '01' }]), 'Keyboard');
  assert.equal(classify([{ cls: '0e' }]), 'Camera');
  assert.equal(best([{ name: 'USB Composite Device', class: 'USB' }, { name: 'Galaxy S21', class: 'WPD' }]).name, 'Galaxy S21');
});

function sysfs(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-sys-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const usb = path.join(dir, 'bus', 'usb', 'devices');
  fs.mkdirSync(usb, { recursive: true });
  fs.mkdirSync(path.join(usb, '1-1'));
  fs.writeFileSync(path.join(usb, '1-1', 'product'), 'STICK');
  fs.writeFileSync(path.join(usb, '1-1', 'bDeviceClass'), '00');
  fs.mkdirSync(path.join(usb, '1-1:1.0'));
  fs.writeFileSync(path.join(usb, '1-1:1.0', 'bInterfaceClass'), '08');
  return dir;
}

test('devices: a mounted removable drive is reported; a new device settles into a plug event', (t) => {
  const dir = sysfs(t);
  const mounts = path.join(dir, 'mounts');
  fs.writeFileSync(mounts, '/dev/sdb1 /run/media/u/STICK ext4 0 0\n');
  // a partition on a removable disk: class/block/sdb1 -> block/sdb/sdb1, with the partition
  // marker that tells the reader to look at the whole disk (sdb) for `removable`
  fs.mkdirSync(path.join(dir, 'block', 'sdb', 'sdb1'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'block', 'sdb', 'removable'), '1');
  fs.writeFileSync(path.join(dir, 'block', 'sdb', 'sdb1', 'partition'), '1');
  fs.mkdirSync(path.join(dir, 'class', 'block'), { recursive: true });
  fs.symlinkSync(path.join(dir, 'block', 'sdb', 'sdb1'), path.join(dir, 'class', 'block', 'sdb1'));

  const clock = createFakeClock();
  const changes = [];
  const dev = createDevices({ sysfs: dir, mounts, clock, onChange: () => changes.push(dev.snapshot()) });
  dev.start();
  assert.deepEqual(dev.snapshot().usb, ['STICK']);
  // a phone appears: the settle timer fires and reports the plug
  fs.mkdirSync(path.join(dir, 'bus', 'usb', 'devices', '1-2'));
  fs.writeFileSync(path.join(dir, 'bus', 'usb', 'devices', '1-2', 'product'), 'Galaxy');
  fs.writeFileSync(path.join(dir, 'bus', 'usb', 'devices', '1-2', 'bDeviceClass'), '00');
  dev.poll();
  clock.advance(2000); // the settle timer fires and reports the plug
  const plug = dev.snapshot().plug;
  assert.equal(plug.in, true);
  assert.equal(plug.name, 'Galaxy');
  dev.stop();
  assert.equal(clock.pending, 0);
});

test('gameIn: a library folder is the game, the launcher and Proton are not', () => {
  assert.equal(gameIn('/home/u/.steam/steam/steamapps/common/Night City/game.exe'), 'Night City');
  assert.equal(gameIn('/home/u/.steam/steam/steamapps/common/Proton 9/proton'), '');
  assert.equal(gameIn('/usr/bin/steam'), '');
});

test('games: a Steam manifest names the folder; a parent process carries the Windows path', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-proc-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const lib = path.join(dir, 'Steam');
  fs.mkdirSync(path.join(lib, 'steamapps'), { recursive: true });
  fs.writeFileSync(path.join(lib, 'steamapps', 'appmanifest_730.acf'), '"appid" "730"\n"installdir" "Counter-Strike 2"\n');
  fs.mkdirSync(path.join(dir, '42'));
  fs.writeFileSync(path.join(dir, '42', 'stat'), '42 (wine) S 1 0 0');
  fs.writeFileSync(path.join(dir, '42', 'cmdline'), 'C:\\steamapps\\common\\Night City\\game.exe\0');
  const games = createGames({ env: { XDG_DATA_HOME: dir }, home: dir, proc: dir });
  assert.equal(games.gameOf(0, 'steam_app_730'), 'Counter-Strike 2');
  assert.equal(games.gameOf(42, ''), 'Night City');
  assert.equal(games.watcher(42, ''), 'Night City');
});

test('services: the devices watcher runs on the Clock the agent hands it', () => {
  const clock = createFakeClock();
  const services = createServices({
    exec: async () => '',
    connectBus: async () => { throw new Error('no bus here'); },
    clock, log: { debug() {}, info() {}, warn() {}, error() {} },
  });
  const watch = services.devices(() => {});
  assert.doesNotThrow(() => watch.start()); // was: timers.setInterval is not a function
  clock.advance(15000); // three beats: the poll reschedules itself on the same clock
  assert.equal(clock.pending, 1, 'the next beat is armed on the injected clock');
  watch.stop();
  assert.equal(clock.pending, 0);
});