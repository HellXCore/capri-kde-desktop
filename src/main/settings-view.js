'use strict';

// The binding of the settings projection (core/views/settings.js): the label dictionaries and the
// scale steps live on this side, the view itself is pure and takes them as inputs. Kept for the
// consumers and tests that still require this path.

const { TRAY, SETTINGS, LANGS } = require('./labels');
const { SCALES } = require('./settings-patch');
const { settingsView: view, SECTIONS } = require('./core/views/settings');

const dicts = { tray: TRAY, settings: SETTINGS, langs: LANGS, scales: SCALES };

function settingsView(facts) {
  return view(facts, dicts);
}

module.exports = { settingsView, SECTIONS };
