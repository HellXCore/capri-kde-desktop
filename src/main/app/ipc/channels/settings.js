'use strict';

// The settings window's own channels, answered only for that window. settings:set keeps its
// semantics in settings-patch.checkPatch (per-field errors the window shows): the registry checks
// the role and the shape, checkPatch checks the keys — refusing here would lose the field errors.

const { v, ValidationError } = require('../../../core/validate');

const nullable = (inner) => (value, path) => (value === null ? null : inner(value, path));
const object = (value, path) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ValidationError(path || '', 'expected an object');
  }
  return value;
};

function registerSettingsChannels(define, deps) {
  define({ name: 'settings:view', kind: 'invoke', from: ['settings'], handler: () => deps.settingsView() });
  define({ name: 'settings:close', kind: 'send', from: ['settings'], handler: () => deps.settingsClose() });
  define({ name: 'settings:menu', kind: 'send', from: ['settings'], handler: () => deps.settingsMenu() });
  define({ name: 'settings:set', kind: 'invoke', from: ['settings'], schema: object, handler: (patch) => deps.settingsSet(patch) });
  define({
    name: 'settings:key', kind: 'invoke', from: ['settings'],
    schema: v.obj({ provider: v.str({ max: 80 }), key: v.str({ max: 4096 }) }),
    handler: (input) => deps.settingsKey(input),
  });
  define({ name: 'settings:reset', kind: 'invoke', from: ['settings'], handler: () => deps.settingsReset() });
  define({ name: 'settings:restart', kind: 'send', from: ['settings'], handler: () => deps.settingsRestart() });
  define({
    name: 'settings:ready', kind: 'send', from: ['settings'],
    schema: v.obj({ sections: v.int(0), focused: nullable(v.str({ max: 120 })) }),
    handler: (info) => deps.settingsReady(info),
  });
}

module.exports = { registerSettingsChannels };