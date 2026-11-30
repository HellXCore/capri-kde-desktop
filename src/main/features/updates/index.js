'use strict';

// The app's updates as the settings window and the menu drive them: one controller behind (check,
// download, install after an explicit confirmation, the release page), and what a status change
// tells the window, the menu and her. The controller is made by the composition root.

/** @typedef {import('../types').Store} Store */

/**
 * @param {{
 *   store: Store, controller: any, isReleasePage: (url: any) => boolean,
 *   host: {
 *     openExternal: (url: string) => unknown,
 *     sendCommand: import('../types').SendCommand,
 *     refreshSessionFacts: () => void,
 *     sendToSettings: (channel: string, payload: any) => void,
 *   },
 * }} deps
 */
function createUpdates({ store, controller, isReleasePage, host }) {
  // The updater moved: her settings window hears of it, her menu when what it offers changes, and
  // she may mention a new version once (an optional line, her initiative decides).
  /** @param {any} view */
  function changed(view) {
    host.sendToSettings('updates:status', view);
    const offered = ['available', 'downloading', 'downloaded'].includes(view.kind) ? view.version : null;
    const ui = store.get().ui;
    if (offered !== ui.updateOffered) {
      store.update('ui', { updateOffered: offered });
      host.refreshSessionFacts();
    }
    if (view.kind === 'available' && ui.updateSaid !== view.version) {
      store.update('ui', { updateSaid: view.version });
      host.sendCommand('update', { version: view.version });
    }
  }

  return {
    changed,
    check: () => controller?.check(),
    download: () => controller?.download(),
    install: (/** @type {unknown} */ confirmed) => controller?.install(async () => confirmed === true),
    page: () => { if (isReleasePage(controller?.page())) host.openExternal(controller.page()); },
  };
}

module.exports = { createUpdates };