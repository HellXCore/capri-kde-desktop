'use strict';

// Reports about devices, from /sys and /proc: the removable drives mounted (usb) and the last
// device plugged in or out (plug). USB devices only; a phone shows up as several devices one after
// the other, so after a change the list is looked at again and the one that says the most wins.
// The filesystem, the paths and the timers are handed in.

const fs = require('node:fs');
const path = require('node:path');

const VAGUE = /composite|hub|concentrateur|input device|hid|mass storage|stockage|g.n.ri|virtu|num.rat|interface|host|h.te|bus|port|endpoint|service|profil|protocol|p.riph.rique|dispositivo/i;

/** @param {string} cls @param {string} name */
const score = (cls, name) => {
  let s = cls === 'WPD' ? 6
    : cls === 'AudioEndpoint' ? 5
      : cls === 'Camera' || cls === 'Image' ? 4
        : ['HIDClass', 'Keyboard', 'Mouse'].includes(cls) ? 3
          : cls === 'Bluetooth' ? 2 : 1;
  if (VAGUE.test(name)) s -= 4;
  return s;
};

/** @param {Array<{ name: string, class: string }>} list */
function best(list) {
  let top = -Infinity;
  let pick = null;
  for (const d of list) {
    if (!d.name) continue;
    const s = score(d.class, d.name);
    if (s > top) { top = s; pick = d; }
  }
  return pick;
}

/** @param {Array<{ cls: string, protocol?: string }>} interfaces */
function classify(interfaces) {
  const has = (/** @type {string} */ code) => interfaces.some((i) => i.cls === code);
  if (has('06')) return 'WPD';
  if (has('0e')) return 'Camera';
  if (has('01')) return 'AudioEndpoint';
  const hid = interfaces.find((i) => i.cls === '03');
  if (hid) return hid.protocol === '01' ? 'Keyboard' : hid.protocol === '02' ? 'Mouse' : 'HIDClass';
  if (has('e0')) return 'Bluetooth';
  if (has('08')) return 'DiskDrive';
  return 'USB';
}

/**
 * @param {{ fs?: typeof fs, sysfs?: string, mounts?: string, intervalMs?: number, settleMs?: number,
 *           onChange?: () => void, clock: import('../../../core/ports').Clock }} o
 */
function createDevices({
  fs: f = fs, sysfs = '/sys', mounts = '/proc/self/mounts', intervalMs = 5000, settleMs = 1200,
  onChange = () => {}, clock,
}) {
  const read = (/** @type {string} */ file) => { try { return f.readFileSync(file, 'utf8').trim(); } catch { return ''; } };

  function usbDevices() {
    const dir = path.join(sysfs, 'bus', 'usb', 'devices');
    let entries = [];
    try { entries = f.readdirSync(dir); } catch { return new Map(); }
    const out = new Map();
    for (const id of entries) {
      if (id.includes(':') || /^usb\d+$/.test(id)) continue;
      const baseDir = path.join(dir, id);
      if (read(path.join(baseDir, 'bDeviceClass')) === '09') continue;
      const interfaces = entries.filter((e) => e.startsWith(`${id}:`)).map((e) => ({
        cls: read(path.join(dir, e, 'bInterfaceClass')).toLowerCase(),
        protocol: read(path.join(dir, e, 'bInterfaceProtocol')),
      }));
      out.set(id, { name: read(path.join(baseDir, 'product')), class: classify(interfaces) });
    }
    return out;
  }

  const unescapeMount = (/** @type {string} */ s) => s.replace(/\\([0-7]{3})/g,
    (/** @type {string} */ _m, /** @type {string} */ o) => String.fromCharCode(parseInt(o, 8)));

  function removableDrives() {
    /** @type {string[]} */
    const names = [];
    for (const line of read(mounts).split('\n')) {
      const [device, mountpoint] = line.split(' ');
      if (!device || !device.startsWith('/dev/') || !mountpoint) continue;
      const name = path.basename(device);
      let disk = name;
      try {
        const real = f.realpathSync(path.join(sysfs, 'class', 'block', name));
        if (f.existsSync(path.join(real, 'partition'))) disk = path.basename(path.dirname(real));
      } catch { continue; }
      const removable = read(path.join(sysfs, 'block', disk, 'removable')) === '1' || read(path.join(sysfs, 'block', disk, 'device', 'type')) === 'SD';
      const label = path.basename(unescapeMount(mountpoint));
      if (removable && label && !names.includes(label)) names.push(label);
    }
    return names;
  }

  /** @type {Map<string, { name: string, class: string }> | null} */
  let devices = null;
  /** @type {string[]} */
  let usb = [];
  /** @type {{ n: number, in: boolean, name: string, class: string } | null} */
  let plug = null;
  let plugs = 0;
  /** @type {any} */
  let tick = null;
  /** @type {any} */
  let settle = null;

  const settled = () => {
    settle = null;
    const now = usbDevices();
    // armed only from poll(), after the first look: devices is a Map by then
    const was = /** @type {Map<string, { name: string, class: string }>} */ (devices);
    const added = [...now].filter(([id]) => !was.has(id)).map(([, d]) => d);
    const removed = [...was].filter(([id]) => !now.has(id)).map(([, d]) => d);
    devices = now;
    const plugged = added.length > 0;
    const pick = best(plugged ? added : removed);
    if (!pick) return;
    plugs += 1;
    plug = { n: plugs, in: plugged, name: pick.name, class: pick.class };
    onChange();
  };

  const poll = () => {
    const now = usbDevices();
    const was = devices;
    if (!was) devices = now;
    else if (!settle && (now.size !== was.size || [...now.keys()].some((id) => !was.has(id)))) {
      settle = clock.setTimeout(settled, settleMs);
    }
    const drives = removableDrives();
    if (JSON.stringify(drives) !== JSON.stringify(usb)) {
      usb = drives;
      onChange();
    }
  };

  return {
    start() {
      if (tick !== null) return;
      poll();
      // a self-rescheduling one-shot on the injected clock: the port's Clock has no setInterval
      const beat = () => { tick = clock.setTimeout(() => { poll(); beat(); }, intervalMs); };
      beat();
    },
    stop() {
      if (tick !== null) clock.clearTimeout(tick);
      if (settle !== null) clock.clearTimeout(settle);
      tick = null;
      settle = null;
    },
    poll,
    snapshot: () => ({ usb: usb.slice(), plug: plug && { ...plug } }),
  };
}

module.exports = { createDevices, classify, best };