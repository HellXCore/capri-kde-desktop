'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');
const { createConfigRepo, DEFAULTS } = require('./core/config');

// Electron-bound shim over the repository in core/config.js, kept for the consumers and tests
// that still require this path. The composition root builds its own repository (main.js);
// this shim goes away with the rest of the legacy wiring.
const repo = createConfigRepo({
  file: () => path.join(app.getPath('userData'), 'config.json'),
  fs,
  log: { error: (msg) => console.error(`[capri] ${msg}`) },
});

module.exports = { load: repo.load, save: repo.save, commit: repo.commit, file: repo.file, DEFAULTS };