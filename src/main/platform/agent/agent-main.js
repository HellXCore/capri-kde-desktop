'use strict';

// The platform agent's entry: one process, one wire, one backend. It waits for the host's hello,
// selects the backend from the environment facts, starts it, and only then says ready. From then
// on it is a pump: the backend's events go out (frames and pointer reports coalesced to at most
// sixty a second, latest wins), the host's commands and requests go to the backend, and a beat
// says the process is alive. Every failure is typed and reported, never an unhandled crash: a
// backend that cannot start is logged, said to be degraded, and the process lets go — the host's
// supervisor owns the retry.
//
// The factory takes its world in arguments (transport, clock, log, backends), so the whole agent
// runs in one process over a memory pair in tests. The block at the bottom is the process wiring:
// the utility process's parent port, or the fork channel when run as a plain Node child.

const { PROTO, CATALOG, createCodec, encode } = require('./protocol');
const { selectBackend, createBackend, BACKENDS } = require('./backends');

const BEAT_MS = 2000;
const COALESCE_MS = 1000 / 60; // at most sixty frames / pointer reports a second, per channel
const COALESCED = new Set(['frame', 'pointer']);
// the requests the OS services answer, whatever the backend; the window-bound ones stay on it
const OS_REQUESTS = new Set(['os.media', 'os.launchables', 'os.launch', 'os.search', 'os.screenshot', 'os.terminal']);

/** @typedef {import('./protocol').Envelope} Envelope */
/** @typedef {import('./protocol').Transport} Transport */
/** @typedef {import('./backends').Backend} Backend */
/** @typedef {import('./backends').BackendContext} BackendContext */
/** @typedef {import('../../core/ports').Clock} Clock */
/** @typedef {import('../../core/ports').Logger} Logger */
/** @typedef {import('../../core/ports').DisplayInfo} DisplayInfo */
/** @typedef {import('../../core/env').EnvFacts} EnvFacts */
/** @typedef {ReturnType<typeof createCodec>} Codec */
/** @typedef {{ env: EnvFacts, displays: DisplayInfo[], overlay: { pid: number, title: string, xid: number|null } }} Hello */

/** @param {string} code @param {string} msg @returns {Error & { code: string }} */
const failure = (code, msg) => Object.assign(new Error(msg), { code });

/** @param {string} what */
const notWired = (what) => () => { throw failure('not-wired', `${what} is not wired into this agent`); };

/**
 * The way out: events to the host, the beat, and the coalescing of the two fast channels. A frame
 * or pointer report goes out at once when its channel is quiet; whatever arrives while a send is
 * still within its window replaces the pending value, and the latest one goes out when the window
 * ends. A steady stream therefore leaves at most one message per window, and a lone one never waits.
 * @param {{ transport: Transport, codec: Codec, clock: Clock, log: Logger, beatMs?: number, coalesceMs?: number }} o
 */
function createOutbox({ transport, codec, clock, log, beatMs = BEAT_MS, coalesceMs = COALESCE_MS }) {
  let stopped = false;
  /** @type {any} */ let beatTimer = null;
  /** @type {Map<string, unknown>} */ const latest = new Map();
  /** @type {Map<string, any>} */ const timers = new Map();

  /** @param {string} type @param {unknown} payload */
  const send = (type, payload) => {
    if (stopped) return false;
    try {
      transport.send(codec.encode({ kind: 'evt', type, payload }));
      return true;
    } catch (err) {
      log.error(`${type} send failed: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  };

  /** @param {string} type */
  const flush = (type) => {
    const payload = latest.get(type);
    latest.delete(type);
    send(type, payload);
    timers.set(type, clock.setTimeout(() => {
      timers.delete(type);
      if (latest.has(type)) flush(type);
    }, coalesceMs));
  };

  /** @param {string} type @param {unknown} payload */
  const emit = (type, payload) => {
    if (stopped) return;
    if (!COALESCED.has(type)) { send(type, payload); return; }
    latest.set(type, payload);
    if (!timers.has(type)) flush(type);
  };

  const beat = () => {
    beatTimer = clock.setTimeout(() => {
      beatTimer = null;
      send('beat', { t: clock.now() });
      if (!stopped) beat();
    }, beatMs);
  };

  return {
    send, emit, beat,
    stop() {
      stopped = true;
      if (beatTimer !== null) clock.clearTimeout(beatTimer);
      beatTimer = null;
      for (const h of timers.values()) clock.clearTimeout(h);
      timers.clear();
      latest.clear();
    },
  };
}

/**
 * @param {{
 *   transport: Transport, clock: Clock, log: Logger,
 *   backends?: Record<string, () => Backend>,
 *   exec?: import('../../core/ports').Exec,
 *   connectBus?: () => Promise<unknown>,
 *   services?: { command: (cmd: string, payload: object, opts?: object) => Promise<unknown>,
 *     screensaver?: (onLock: (locked: boolean) => void) => { stop: () => Promise<void> } } | null,
 *   beatMs?: number, coalesceMs?: number,
 *   onExit?: () => void,
 * }} o
 */
function startAgent({
  transport, clock, log, backends = BACKENDS,
  exec = notWired('exec'), connectBus = notWired('connectBus'),
  services = null, beatMs = BEAT_MS, coalesceMs = COALESCE_MS, onExit = () => {},
}) {
  if (!transport || typeof transport.send !== 'function' || typeof transport.onMessage !== 'function') {
    throw new TypeError('startAgent: a transport is required');
  }
  if (!clock || typeof clock.setTimeout !== 'function' || typeof clock.clearTimeout !== 'function') {
    throw new TypeError('startAgent: a clock is required');
  }
  if (!log || typeof log.warn !== 'function') throw new TypeError('startAgent: a log is required');
  const codec = createCodec({ log });
  const out = createOutbox({ transport, codec, clock, log, beatMs, coalesceMs });

  /** @type {'waiting'|'starting'|'ready'|'stopped'} */
  let state = 'waiting';
  /** @type {Backend|null} */ let backend = null;
  /** @type {{ stop: () => Promise<void> }|null} */ let screensaver = null;
  /** @type {DisplayInfo[]} */ let displays = [];
  /** @type {{ pid: number, title: string, xid: number|null }} */
  let identity = { pid: 0, title: '', xid: null };
  /** @type {Envelope[]} */ const queue = []; // what arrives while the backend is starting
  /** @type {any} */ let letGo = null;        // the tick that lets the last words out first

  // A let-go can land while an await is in flight, so the state is read through a call: nothing
  // here may assume it is still what this function last set it to.
  const isStopped = () => state === 'stopped';

  const shutdown = async () => {
    if (isStopped()) return;
    state = 'stopped';
    out.stop();
    if (letGo !== null) clock.clearTimeout(letGo);
    letGo = null;
    queue.length = 0;
    const lock = screensaver;
    screensaver = null;
    if (lock) await lock.stop();
    const b = backend;
    backend = null;
    if (b) {
      try { await b.stop(); } catch (err) {
        log.warn(`backend stop failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    transport.close();
    onExit();
  };

  /** @param {unknown} err */
  const fail = (err) => {
    if (isStopped() || letGo !== null) return;
    const e = err instanceof Error ? err : failure('start-failed', String(err));
    log.error(e.message);
    out.send('health', { state: 'degraded', reason: e.message.slice(0, 300) });
    // The wire carries a copy, not the object: closing in the same breath drops what was just
    // said, and the reason is the one thing the host needs. Let go on the next turn instead.
    letGo = clock.setTimeout(() => { letGo = null; void shutdown(); }, 0);
  };

  /** @param {Envelope} msg @param {unknown} payload */
  const reply = (msg, payload) => {
    if (isStopped()) return;
    try {
      transport.send(codec.encode({ kind: 'res', type: msg.type, id: msg.id, payload }));
    } catch (err) {
      log.error(`reply to ${msg.type} failed: ${err instanceof Error ? err.message : String(err)}`);
      refuse(msg, failure('reply-invalid', 'the answer does not fit the protocol'));
    }
  };

  /** @param {Envelope} msg @param {unknown} err */
  const refuse = (msg, err) => {
    if (isStopped()) return;
    const code = err && typeof err === 'object' && 'code' in err && typeof err.code === 'string' ? err.code : 'error';
    const message = err instanceof Error ? err.message : String(err);
    try {
      transport.send(codec.encode({ kind: 'res', type: msg.type, id: msg.id, err: { code: code.slice(0, 80), msg: message.slice(0, 500) } }));
    } catch (e) {
      log.error(`refusal of ${msg.type} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  /** @param {Hello} hello */
  const begin = async (hello) => {
    if (state !== 'waiting') { log.warn(`hello ignored (${state})`); return; }
    state = 'starting';
    const env = hello.env;
    displays = hello.displays;
    identity = hello.overlay;
    log.info(`hello: ${env.server}/${env.desktop}${env.plasma ? `, plasma ${env.plasma}` : ''}`);
    try {
      const id = selectBackend(env);
      const b = createBackend(id, backends);
      backend = b;
      /** @type {BackendContext} */
      const ctx = {
        env, clock, log, exec, connectBus, services,
        displays: () => displays.map((d) => ({ ...d, bounds: { ...d.bounds }, workArea: { ...d.workArea } })),
        identity: () => ({ ...identity }),
        emit: out.emit,
      };
      await b.start(ctx);
      if (isStopped()) return; // let go while the backend was coming up
      if (!out.send('ready', { proto: PROTO, caps: b.describe() })) {
        throw failure('invalid-caps', 'the backend report does not fit the protocol');
      }
      state = 'ready';
      out.beat();
      // The lock watch is the agent's own, not the backend's: every desktop with a session bus
      // has a screensaver, Tier 2 included. It supervises itself; each (re)start reads GetActive.
      if (services?.screensaver) {
        screensaver = services.screensaver((locked) => out.emit('fact', { kind: 'lock', locked }));
      }
      log.info(`serving (${id})`);
      for (const msg of queue.splice(0)) void handle(msg);
    } catch (err) {
      fail(err);
    }
  };

  /** @param {Envelope} msg */
  const handle = async (msg) => {
    const payload = /** @type {Record<string, unknown>} */ (msg.payload ?? {});
    if (msg.kind === 'req') {
      const b = backend;
      try {
        if (!b) throw failure('not-ready', 'the backend is not running');
        const result = services && OS_REQUESTS.has(msg.type)
          ? await services.command(msg.type, payload, { methods: b.describe().screenshot })
          : await b.command(msg.type, payload);
        reply(msg, result === undefined ? null : result);
      } catch (err) {
        refuse(msg, err);
      }
      return;
    }
    switch (msg.type) {
      case 'hello':
        return begin(/** @type {Hello} */ (msg.payload));
      case 'displays':
        displays = /** @type {{ list: DisplayInfo[] }} */ (msg.payload).list;
        return;
      case 'shutdown':
        return shutdown();
      default: {
        const b = backend;
        if (!b) return;
        try {
          await b.command(msg.type, payload);
        } catch (err) {
          log.warn(`${msg.type} refused: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
  };

  /** @param {unknown} raw */
  const onMessage = (raw) => {
    const msg = codec.read(raw);
    if (!msg || isStopped()) return;
    if (CATALOG[msg.type].dir !== 'host-to-agent' || (msg.kind !== 'cmd' && msg.kind !== 'req')) {
      log.warn(`${msg.type} (${msg.kind}) is not the host's to send`);
      return;
    }
    if (msg.type === 'shutdown') { void shutdown(); return; }
    if (state === 'waiting' && msg.type !== 'hello') {
      log.warn(`${msg.type} before hello: dropped`);
      return;
    }
    if (state === 'starting' && msg.type !== 'hello') { queue.push(msg); return; }
    void handle(msg);
  };

  transport.onMessage(onMessage);
  transport.onClose((reason) => {
    if (isStopped()) return;
    log.warn(`host went away (${reason || 'the transport closed'})`);
    void shutdown();
  });

  return { stop: shutdown, state: () => state };
}

module.exports = { startAgent, BEAT_MS, COALESCE_MS };

// The process wiring. The agent speaks through the protocol, not stdout: its log rides the wire
// as log events. The casts are the two process shapes @types/node does not know: the utility
// process's parentPort, and the fork channel on the global process.
if (require.main === module) {
  const { parentPortTransport } = require('./transport/parent-port');
  const { nodeIpcTransport } = require('./transport/node-ipc');
  const { createLogger } = require('../../core/log');
  const { Bus } = require('./lib/dbus-mini');
  const { createServices } = require('./services');
  const { execFile } = require('node:child_process');
  const port = /** @type {any} */ (process).parentPort;
  const transport = port ? parentPortTransport(port) : nodeIpcTransport(/** @type {any} */ (process));
  /** @type {Clock} */
  const clock = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(() => fn(), ms), clearTimeout: (h) => clearTimeout(h) };
  // The x11 backend's tools fallback (xprop/xwininfo) runs through this; the native reads need no exec.
  /** @type {import('../../core/ports').Exec} */
  const exec = (cmd, args) => new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 3000, maxBuffer: 4 * 1024 * 1024 }, (err, out) => (err ? reject(err) : resolve(String(out))));
  });
  /** @param {'debug'|'info'|'warn'|'error'} level */
  const say = (level) => (/** @type {string} */ msg) => {
    try {
      transport.send(encode({ kind: 'evt', type: 'log', payload: { level, msg: String(msg).slice(0, 2000) } }));
    } catch { /* intentional: the wire is gone; the exit path settles the process */ }
  };
  const log = createLogger({ scope: 'agent', sink: { debug: say('debug'), info: say('info'), warn: say('warn'), error: say('error') } });
  // The kwin backend's session bus; the other backends never ask for it.
  const connectBus = () => Bus.connect();
  const services = createServices({ exec, connectBus, clock, log });
  startAgent({ transport, clock, log, exec, connectBus, services, onExit: () => process.exit(0) });
}