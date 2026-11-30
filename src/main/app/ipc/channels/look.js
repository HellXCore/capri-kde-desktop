'use strict';

// She looks at the screen and feels the PC: the picture, what her AI says about it, where the
// model runs, and how hard the processor works.

const { v } = require('../../../core/validate');
const { message } = require('./chat');

function registerLookChannels(define, deps) {
  define({ name: 'look:snap', kind: 'invoke', from: ['overlay'], handler: () => deps.lookSnap() });
  define({
    name: 'look:say', kind: 'invoke', from: ['overlay'],
    schema: v.obj({
      id: v.str({ max: 80 }), persona: v.str({ max: 20000 }), prompt: v.str({ max: 20000 }),
      history: v.opt(v.arr(message, { max: 100 })),
    }),
    handler: (request) => deps.lookSay(request),
  });
  define({ name: 'look:where', kind: 'invoke', from: ['overlay'], handler: () => deps.lookWhere() });
  define({ name: 'pc:cpu', kind: 'invoke', from: ['overlay'], handler: () => deps.cpu() });
}

module.exports = { registerLookChannels };