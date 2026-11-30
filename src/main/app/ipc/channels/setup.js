'use strict';

// Setting her up with buttons: Ollama and a model, a provider with its key or address.

const { v } = require('../../../core/validate');

function registerSetupChannels(define, deps) {
  define({ name: 'setup:info', kind: 'invoke', from: ['overlay'], handler: () => deps.setupInfo() });
  define({ name: 'setup:ollama', kind: 'invoke', from: ['overlay'], handler: () => deps.setupOllama() });
  define({ name: 'setup:install', kind: 'invoke', from: ['overlay'], handler: () => deps.setupInstall() });
  define({ name: 'setup:start', kind: 'invoke', from: ['overlay'], handler: () => deps.setupStart() });
  define({ name: 'setup:pull', kind: 'invoke', from: ['overlay'], schema: v.str({ max: 200 }), handler: (name) => deps.setupPull(name) });
  define({ name: 'setup:cancel', kind: 'send', from: ['overlay'], handler: () => deps.setupCancel() });
  define({
    name: 'setup:use', kind: 'invoke', from: ['overlay'],
    schema: v.obj({
      provider: v.str({ max: 80 }),
      key: v.opt(v.str({ max: 4096 })),
      url: v.opt(v.str({ max: 2048 })),
    }),
    handler: (choice) => deps.setupUse(choice),
  });
  define({ name: 'setup:keyPage', kind: 'send', from: ['overlay'], schema: v.str({ max: 80 }), handler: (provider) => deps.setupKeyPage(provider) });
  define({ name: 'setup:launch', kind: 'invoke', from: ['overlay'], schema: v.oneOf(['claude', 'codex']), handler: (integration) => deps.setupLaunch(integration) });
}

module.exports = { registerSetupChannels };