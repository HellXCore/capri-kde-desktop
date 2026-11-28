'use strict';

// A picture of the screen, as base64 PNG. The stack of methods is put together outside; this runs
// what the agent can do (spectacle, the portal over dbus-mini) in order and returns the first
// picture. 'capturer' is the host's (Electron) and is skipped here; the host falls back to it on
// null. The portal Request path is predicted from our unique name and subscribed before the call,
// so a fast Response cannot be missed; a different returned handle is subscribed too.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { fileURLToPath } = require('node:url');
const { execFile } = require('node:child_process');
const { bodyValues } = require('../lib/dbus-mini');

const PORTAL = { destination: 'org.freedesktop.portal.Desktop', path: '/org/freedesktop/portal/desktop', iface: 'org.freedesktop.portal.Screenshot' };
const REQUEST_IFACE = 'org.freedesktop.portal.Request';
const PORTAL_TIMEOUT_MS = 10000;

/** @param {string} cmd @param {string[]} args @returns {Promise<void>} */
const run = (cmd, args) => /** @type {Promise<void>} */ (new Promise((resolve, reject) => {
  execFile(cmd, args, { timeout: 15000 }, (err) => (err ? reject(err) : resolve()));
}));

/** A session bus as far as the portal flow uses it. @typedef {{ unique?: string, subscribe(rule: { iface: string, member: string, path?: string }, fn: (msg: any) => void): Promise<void>, call(o: Record<string, unknown>): Promise<any[]>, close(): void }} PortalBus */
/** A portal Response as the wire carries it. @typedef {{ code: number, uri?: string }} PortalResult */

/**
 * @param {{
 *   exec?: (cmd: string, args: string[]) => Promise<unknown>, // stdout is unused: the tool writes the file
 *   connect: () => Promise<PortalBus>,
 *   clock: import('../../../core/ports').Clock,
 *   fs?: typeof fs,
 *   tmpdir?: string,
 *   portalTimeoutMs?: number,
 * }} o
 */
function createScreenshot({
  exec = run, connect, clock, fs: f = fs, tmpdir = os.tmpdir(), portalTimeoutMs = PORTAL_TIMEOUT_MS,
}) {
  /** @param {string} file @param {boolean} multi */
  async function spectacle(file, multi) {
    await exec('spectacle', ['-b', '-n', multi ? '-m' : '-f', '-o', file]);
    return f.readFileSync(file);
  }

  async function portal() {
    const bus = await connect();
    try {
      const token = `capri_${randomUUID().replace(/-/g, '_')}`;
      const sender = String(bus.unique || '').replace(/^:/, '').replace(/\./g, '_');
      const predicted = `/org/freedesktop/portal/desktop/request/${sender}/${token}`;
      /** @type {(v: PortalResult | null) => void} */
      let settle;
      const done = /** @type {Promise<PortalResult | null>} */ (new Promise((r) => { settle = r; }));
      /** @param {any} msg */
      const onResp = (msg) => {
        try {
          const [code, results] = bodyValues(msg, 'ua{sv}');
          settle({ code, uri: results && results.uri });
        } catch {
          settle(null); // intentional: a body we cannot read is no picture
        }
      };
      await bus.subscribe({ iface: REQUEST_IFACE, member: 'Response', path: predicted }, onResp);
      const [handle] = await bus.call({
        ...PORTAL, member: 'Screenshot',
        args: [['s', ''], ['a{sv}', { handle_token: { type: 's', value: token }, interactive: { type: 'b', value: false } }]],
        timeout: portalTimeoutMs,
      });
      if (handle && handle !== predicted) {
        await bus.subscribe({ iface: REQUEST_IFACE, member: 'Response', path: handle }, onResp);
      }
      const timer = clock.setTimeout(() => settle(null), portalTimeoutMs);
      const res = await done;
      clock.clearTimeout(timer);
      if (!res || res.code !== 0 || typeof res.uri !== 'string' || !res.uri.startsWith('file://')) return null;
      return f.readFileSync(fileURLToPath(res.uri));
    } finally {
      bus.close();
    }
  }

  /** @param {{ methods?: Array<'spectacle' | 'portal' | 'capturer'>, multi?: boolean }} o */
  async function grab({ methods = [], multi = false }) {
    const file = path.join(tmpdir, `capri-shot-${randomUUID()}.png`);
    try {
      for (const m of methods) {
        try {
          let buf = null;
          if (m === 'spectacle') buf = await spectacle(file, multi);
          else if (m === 'portal') buf = await portal();
          else continue; // intentional: 'capturer' lives in the host; unknown methods are skipped
          if (buf && buf.length) return buf.toString('base64');
        } catch {
          // intentional: this method is not there or failed, the next one in the stack is tried
        }
      }
      return null;
    } finally {
      try { f.rmSync(file, { force: true }); } catch { /* intentional: nothing more to clean up */ }
    }
  }

  return { grab };
}

module.exports = { createScreenshot, PORTAL_TIMEOUT_MS };