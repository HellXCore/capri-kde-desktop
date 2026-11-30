'use strict';

// Her chat and the assistant she watches: the model conversation, its memory, the hooks and the
// demo window. The message shape is shared with look.js (a chat history rides along with a look).

const { v } = require('../../../core/validate');

const message = v.obj({
  role: v.oneOf(['system', 'user', 'assistant']),
  content: v.str({ max: 100000 }),
});

function registerChatChannels(define, deps) {
  define({ name: 'chat:status', kind: 'invoke', from: ['overlay'], handler: () => deps.chatStatus() });
  define({
    name: 'chat:send', kind: 'invoke', from: ['overlay'],
    schema: v.obj({ id: v.int(0), messages: v.arr(message, { max: 100 }) }),
    handler: (request) => deps.chatSend(request),
  });
  define({ name: 'chat:stop', kind: 'send', from: ['overlay'], schema: v.int(0), handler: (id) => deps.chatStop(id) });
  define({ name: 'chat:memory', kind: 'invoke', from: ['overlay'], handler: () => deps.chatMemory() });
  define({
    name: 'chat:remember', kind: 'send', from: ['overlay'],
    schema: v.arr(message, { max: 100 }), handler: (history) => deps.chatRemember(history),
  });
  define({ name: 'chat:ollama', kind: 'send', from: ['overlay'], handler: () => deps.openOllama() });
  define({ name: 'hooks:status', kind: 'invoke', from: ['overlay'], handler: () => deps.hooksStatus() });
  define({ name: 'hooks:install', kind: 'invoke', from: ['overlay'], handler: () => deps.hooksInstall() });
  define({ name: 'claude:found', kind: 'invoke', from: ['overlay'], handler: () => deps.claudeFound() });
  define({ name: 'claude:help', kind: 'send', from: ['overlay'], handler: () => deps.claudeHelp() });
  define({ name: 'demo:window', kind: 'invoke', from: ['overlay'], schema: v.bool(), handler: (open) => deps.demoWindow(open) });
}

module.exports = { registerChatChannels, message };