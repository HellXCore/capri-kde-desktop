'use strict';

// Her memory of your chats, across restarts: { history, claude }. Persisted at most once a
// second: the timer and the pending patch are this store's own.

function createMemoryStore({ file, fs, log = console }) {
  let timer = null;
  let pending = {};
  const read = () => {
    try {
      return JSON.parse(fs.readFileSync(file(), 'utf8'));
    } catch {
      return {};
    }
  };
  const save = (patch) => {
    Object.assign(pending, patch);
    if (timer) clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        await fs.promises.writeFile(file(), JSON.stringify({ ...read(), ...pending }));
      } catch (err) {
        log.error(`[capri] could not save her memory: ${err.message}`);
      }
      pending = {};
      timer = null;
    }, 1000);
  };
  return { read, save };
}

module.exports = { createMemoryStore };