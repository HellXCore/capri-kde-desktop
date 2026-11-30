'use strict';

// Her guide: where the tray icon is, and the assistant's folder opened for her to point at.

function registerGuideChannels(define, deps) {
  define({ name: 'guide:tray', kind: 'invoke', from: ['overlay'], handler: () => deps.guideTray() });
  define({ name: 'guide:claudeFolder', kind: 'invoke', from: ['overlay'], handler: () => deps.guideClaudeFolder() });
}

module.exports = { registerGuideChannels };