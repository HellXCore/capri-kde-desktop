'use strict';

// The tray icon's Electron adapter: it owns the Tray and its menu, and rebuilds the menu only when
// the menu key changes — not on every config write. The template itself is a pure projection
// (core/views/tray.js); this file only binds its action names to the handlers it was handed, and
// refuses a template whose action has no handler (a wiring bug, caught at build time).

const { viewTray, selectMenuKey } = require('../core/views/tray');

function bindActions(items, actions) {
  return items.map((item) => {
    const out = { ...item };
    if (out.submenu) out.submenu = bindActions(out.submenu, actions);
    if (out.action) {
      const { action, args } = out;
      delete out.action;
      delete out.args;
      const fn = actions[action];
      if (typeof fn !== 'function') throw new Error(`tray: no handler for action ${action}`);
      // the menu item itself comes along: a checkbox's new checked state is what the handler saves
      out.click = (menuItem) => fn(args || {}, menuItem);
    }
    return out;
  });
}

/**
 * @param {{ Tray: Function, Menu: { buildFromTemplate: Function }, icon: unknown,
 *           store: { get: Function, subscribe: Function }, dicts: object, actions: Record<string, Function>,
 *           clock: { now(): number }, name?: string }} o
 */
function createTray({ Tray, Menu, icon, store, dicts, actions, clock, name = 'Capri' }) {
  const tray = new Tray(icon);
  tray.setToolTip(name);
  tray.on('click', () => actions.command({ name: 'status' }));
  let menu = null;
  const rebuild = () => {
    menu = Menu.buildFromTemplate(bindActions(viewTray(store.get(), dicts, clock.now()), actions));
    tray.setContextMenu(menu);
  };
  const off = store.subscribe(selectMenuKey, rebuild);
  rebuild();
  return {
    rebuild, // a forced rebuild: a click that changed nothing the key sees (a cancelled toggle)
    menu: () => menu,
    popup: (window) => menu?.popup({ window }),
    close() { off(); tray.destroy?.(); },
  };
}

module.exports = { createTray };