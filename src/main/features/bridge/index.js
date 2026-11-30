'use strict';

// The local HTTP bridge the coding assistants' hooks post to, as a supervised component:
// binding the port is a start that can fail (another instance holds it), and a failure is a
// state with a retry scheduled — not a bridge that stays dead for the rest of the run.
// The wire is unchanged: POST /event with a hook object, GET /health, and the debug routes
// only when a handler was handed in (the composition root passes one under --dev only).
//
// Two refusals guard the loopback socket, both 403: any Origin header (browsers always send
// one on cross-site requests; hooks never do), and a Host that does not name this server's
// own loopback name and port — a page rebound onto 127.0.0.1 still names its own host.

const http = require('node:http');
const { supervise } = require('../../core/supervisor');

const MAX_BODY = 512 * 1024;
const BIND_HOST = '127.0.0.1';

/** @typedef {import('../../core/ports').Clock} Clock */
/** @typedef {import('../../core/ports').Logger} Logger */
/** @typedef {Record<string, any>} HookEvent */
/** @typedef {{ server: import('node:http').Server, port: number }} Handle */

/** @param {import('node:http').ServerResponse} res @param {number} status @param {unknown} body */
function send(res, status, body) {
  const json = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(json) });
  res.end(json);
}

/** @param {import('node:http').IncomingMessage} req @returns {Promise<any>} */
function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    /** @type {Buffer[]} */
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('invalid json'));
      }
    });
    req.on('error', reject);
  });
}

// The Host header must name this socket: the loopback name the server is bound to (or
// localhost, which resolves to it), and the port it actually listens on when one is named.
// Anchored whole-string: 'localhost.evil.com' and '127.0.0.1.evil.com' are not loopback.
/** @param {string} header @param {number} port @returns {boolean} */
function hostAllowed(header, port) {
  const m = /^(127\.0\.0\.1|localhost)(?::(\d+))?$/i.exec(header);
  if (!m) return false;
  return !m[2] || Number(m[2]) === port;
}

/**
 * @param {{
 *   port: number,
 *   onEvent: (evt: HookEvent) => void,
 *   debug?: ((route: string, body: Record<string, any>) => unknown) | null,
 *   clock: Clock,
 *   log: Logger,
 * }} o
 */
function createBridge({ port, onEvent, debug = null, clock, log }) {
  /** @type {Handle|null} */ let current = null;
  let boundPort = port; // the real one once listening (port 0 asks the OS for a free one)
  /** @type {{ resolve: () => void, reject: (e: Error) => void }|null} */ let firstReady = null;
  /** @type {Promise<void>|null} */ let started = null;
  let stopped = false;

  /** @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res */
  const onRequest = async (req, res) => {
    if (!hostAllowed(String(req.headers.host || ''), boundPort)) return send(res, 403, { ok: false });
    if (req.headers.origin) return send(res, 403, { ok: false });

    const url = new URL(req.url || '/', `http://${BIND_HOST}`);

    if (req.method === 'GET' && url.pathname === '/health') {
      return send(res, 200, { ok: true, name: 'capri', pid: process.pid });
    }

    if (req.method === 'POST' && url.pathname === '/event') {
      try {
        const evt = await readJson(req);
        if (!evt || typeof evt !== 'object' || typeof evt.hook_event_name !== 'string') {
          return send(res, 400, { ok: false, error: 'missing hook_event_name' });
        }
        onEvent(evt);
        return send(res, 200, { ok: true });
      } catch (err) {
        return send(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    }

    if (debug && url.pathname.startsWith('/debug/')) {
      try {
        const body = req.method === 'POST' ? await readJson(req).catch(() => ({})) : {};
        return send(res, 200, await debug(url.pathname.slice(7), body));
      } catch (err) {
        return send(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    }

    send(res, 404, { ok: false });
  };

  const sup = supervise({
    name: 'hooks bridge',
    clock,
    log,
    start: () => new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => { void onRequest(req, res); });
      const onBindError = (/** @type {Error} */ err) => reject(err);
      server.once('error', onBindError);
      server.listen(port, BIND_HOST, () => {
        server.removeListener('error', onBindError);
        const addr = server.address();
        boundPort = addr && typeof addr === 'object' ? addr.port : port;
        // Past the bind, a server error is a failure like any other: the supervisor closes
        // this socket and tries again after a backoff.
        server.on('error', (err) => { log.error(`server error: ${err.message}`); sup.failed(err); });
        log.info(`listening on ${BIND_HOST}:${boundPort}`);
        const handle = { server, port: boundPort };
        current = handle;
        resolve(handle);
      });
    }),
    stop: (handle) => new Promise((resolve) => {
      current = null;
      handle.server.close(() => resolve());
      handle.server.closeIdleConnections?.(); // a hook's keep-alive socket must not hold the close
    }),
  });
  sup.on((state) => {
    if (state === 'ready') { firstReady?.resolve(); firstReady = null; }
    if (state === 'stopped') {
      firstReady?.reject(Object.assign(new Error('the bridge is stopped'), { code: 'stopped' }));
      firstReady = null;
    }
  });

  return {
    // Resolves once the socket is listening; a taken port is retried, so this may take a while.
    start() {
      if (stopped) return Promise.reject(Object.assign(new Error('the bridge is stopped'), { code: 'stopped' }));
      if (!started) {
        started = new Promise((resolve, reject) => { firstReady = { resolve: () => resolve(), reject }; });
        sup.start();
      }
      return started;
    },
    async stop() { stopped = true; await sup.stop(); },
    state: () => sup.state(),
    on: sup.on,
    address: () => (current ? { host: BIND_HOST, port: current.port } : null),
  };
}

module.exports = { createBridge, hostAllowed };