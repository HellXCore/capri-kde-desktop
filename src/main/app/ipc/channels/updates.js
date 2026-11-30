'use strict';

// The app's updates, driven from the settings window only.

const { v } = require('../../../core/validate');

function registerUpdatesChannels(define, deps) {
  define({ name: 'updates:check', kind: 'invoke', from: ['settings'], handler: () => deps.updatesCheck() });
  define({ name: 'updates:download', kind: 'invoke', from: ['settings'], handler: () => deps.updatesDownload() });
  define({ name: 'updates:install', kind: 'invoke', from: ['settings'], schema: v.bool(), handler: (confirmed) => deps.updatesInstall(confirmed) });
  define({ name: 'updates:page', kind: 'send', from: ['settings'], handler: () => deps.updatesPage() });
}

module.exports = { registerUpdatesChannels };