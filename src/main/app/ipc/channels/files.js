'use strict';

// Her file search, opening what it found, and a screenshot to keep.

const { v } = require('../../../core/validate');

function registerFilesChannels(define, deps) {
  define({
    name: 'files:search', kind: 'invoke', from: ['overlay'],
    schema: v.obj({ query: v.str({ max: 300 }), exts: v.arr(v.str({ max: 20 }), { max: 20 }) }),
    handler: (query) => deps.filesSearch(query),
  });
  define({
    name: 'files:open', kind: 'invoke', from: ['overlay'],
    schema: v.obj({ file: v.str({ max: 4096 }), reveal: v.bool() }),
    handler: (request) => deps.filesOpen(request),
  });
  define({ name: 'files:screenshot', kind: 'invoke', from: ['overlay'], handler: () => deps.filesScreenshot() });
}

module.exports = { registerFilesChannels };