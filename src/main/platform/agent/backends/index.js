'use strict';

// Which backend serves these facts, and the registry of the ones this build carries. The choice is
// a pure function of EnvFacts, tested as a table: Plasma 6 on Wayland/XWayland is the KWin backend,
// a real X11 session is the X11 one, everything else is honest Tier 2 degradation. A selected
// backend this build does not carry is a typed refusal, never a silent fallback: the host expected
// the same one, and a mismatch must be visible rather than papered over.

const { createGenericBackend, describeGeneric } = require('./generic');
const { createX11Backend, describeX11 } = require('./x11');
const { createKwinBackend, describeKwin } = require('./kwin');

/** @typedef {import('../../../core/env').EnvFacts} EnvFacts */
/** @typedef {import('../../../core/ports').Capabilities} Capabilities */
/** @typedef {import('../../../core/ports').Clock} Clock */
/** @typedef {import('../../../core/ports').Logger} Logger */
/** @typedef {import('../../../core/ports').Exec} Exec */
/** @typedef {import('../../../core/ports').DisplayInfo} DisplayInfo */

/**
 * What a backend is handed when it starts. Everything it may touch comes through here: the facts,
 * the clock, the log, the outside world (exec, the session bus), and the way back to the host.
 * `displays` and `identity` are getters: the host may say them again while the backend runs.
 * @typedef {Object} BackendContext
 * @property {EnvFacts} env
 * @property {Clock} clock
 * @property {Logger} log
 * @property {Exec} exec
 * @property {() => Promise<unknown>} connectBus the session bus client; opaque until the agent's own lib carries it
 * @property {() => DisplayInfo[]} displays
 * @property {() => { pid: number, title: string, xid: number|null }} identity the overlay, as hello named it
 * @property {(type: string, payload: object) => void} emit an event to the host
 * @property {any} [services] the OS services (media, entries, apps, games, devices, screenshot,
 *   terminal); absent in bare unit harnesses, always present when the agent wires them 
*/

/**
 * @typedef {Object} Backend
 * @property {'kwin'|'x11'|'generic'} id
 * @property {() => Capabilities} describe
 * @property {(ctx: BackendContext) => Promise<void>} start throws a PlatformError
 * @property {() => Promise<void>} stop
 * @property {(cmd: string, payload: Record<string, unknown>) => Promise<unknown>} command
 */

/** @param {EnvFacts} env @returns {'kwin'|'x11'|'generic'} */
function selectBackend(env) {
  if (env.plasma === 6 && (env.server === 'wayland' || env.server === 'xwayland')) return 'kwin';
  if (env.server === 'x11') return 'x11';
  return 'generic';
}

/** @type {Readonly<Record<string, () => Backend>>} */
const BACKENDS = Object.freeze({ generic: createGenericBackend, x11: createX11Backend, kwin: createKwinBackend });

/**
 * @param {string} id
 * @param {Record<string, () => Backend>} [factories]
 * @returns {Backend}
 */
function createBackend(id, factories = BACKENDS) {
  const make = Object.hasOwn(factories, id) ? factories[id] : null;
  if (!make) throw Object.assign(new Error(`no ${id} backend in this build`), { code: 'unsupported-backend' });
  return make();
}

/**
 * What the selected backend is expected to offer, from the facts alone: the host needs it before
 * the agent is up, and a backend that has not started has no facts to describe itself with.
 * @param {EnvFacts} env @returns {Capabilities}
 */
function describeFor(env) {
  const id = selectBackend(env);
  if (id === 'kwin') return describeKwin(env);
  return id === 'x11' ? describeX11() : describeGeneric(env);
}

module.exports = { selectBackend, createBackend, describeFor, BACKENDS };