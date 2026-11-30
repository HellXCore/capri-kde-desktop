'use strict';

// The one place ipcMain is touched (plan §7.11). A channel is a declaration: its name, its kind
// (invoke = request/reply, send = fire-and-forget), the window roles allowed to call it, the schema
// its payload must pass, and the handler. The registry resolves the sender's role, runs the schema,
// and only then calls the handler. A refusal (wrong role, invalid payload) is logged and dropped —
// never repaired; an invoke refusal resolves null, as the settings channels always answered a
// foreign sender. Channels that were never defined are never wired: they do not exist.

const { ValidationError } = require('../../core/validate');

const ROLES = ['overlay', 'settings'];
const KINDS = ['invoke', 'send'];

/**
 * @param {{ ipcMain: { handle: Function, on: Function }, roleOf: (sender: { id: number }) => string|null,
 *           log: { warn: Function, error: Function }, dev?: boolean }} o
 */
function createIpcRegistry({ ipcMain, roleOf, log, dev = false }) {
  if (!ipcMain || typeof ipcMain.handle !== 'function' || typeof ipcMain.on !== 'function') {
    throw new TypeError('createIpcRegistry: ipcMain is required');
  }
  if (typeof roleOf !== 'function') throw new TypeError('createIpcRegistry: roleOf is required');
  if (!log || typeof log.warn !== 'function') throw new TypeError('createIpcRegistry: a log is required');
  const specs = new Map();

  const refuse = (name, why) => { log.warn(`${name} refused: ${why}`); return null; };

  function defineChannel({ name, kind, from, schema = null, handler, devOnly = false }) {
    if (typeof name !== 'string' || !name) throw new TypeError('defineChannel: a name is required');
    if (!KINDS.includes(kind)) throw new TypeError(`defineChannel(${name}): kind must be invoke or send`);
    if (!Array.isArray(from) || !from.length || from.some((r) => !ROLES.includes(r))) {
      throw new TypeError(`defineChannel(${name}): from must name window roles (${ROLES.join(', ')})`);
    }
    if (typeof handler !== 'function') throw new TypeError(`defineChannel(${name}): a handler is required`);
    if (schema !== null && typeof schema !== 'function') throw new TypeError(`defineChannel(${name}): schema must be a validator`);
    if (specs.has(name)) throw new Error(`defineChannel: ${name} is already defined`);
    specs.set(name, { name, kind, from, schema, handler, devOnly });
    if (devOnly && !dev) return; // a dev-only channel is not wired outside --dev

    const dispatch = (sender, payload) => {
      const role = roleOf(sender);
      if (!role || !from.includes(role)) {
        return refuse(name, `role ${role || 'unknown'} is not one of ${from.join(', ')}`);
      }
      let value;
      if (schema) {
        try { value = schema(payload); } catch (err) {
          const why = err instanceof ValidationError ? err.message : String(err);
          return refuse(name, `invalid payload (${why})`);
        }
      }
      return handler(value, { role });
    };

    if (kind === 'invoke') {
      ipcMain.handle(name, (e, payload) => dispatch(e.sender, payload));
    } else {
      ipcMain.on(name, (e, payload) => {
        try { dispatch(e.sender, payload); } catch (err) {
          log.error(`${name} handler threw: ${err instanceof Error ? err.message : String(err)}`);
        }
      });
    }
  }

  return {
    defineChannel,
    has: (name) => specs.has(name),
    names: () => [...specs.keys()],
    spec: (name) => specs.get(name) || null,
  };
}

module.exports = { createIpcRegistry, ROLES };