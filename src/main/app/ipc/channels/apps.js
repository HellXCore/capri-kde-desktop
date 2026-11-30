'use strict';

// Opening and closing things on the desktop: the open apps, the launchables, media keys, music,
// websites and a web search.

const { v } = require('../../../core/validate');

const ACTIONS = ['play', 'pause', 'next', 'previous', 'volup', 'voldown', 'mute'];

function registerAppsChannels(define, deps) {
  define({ name: 'apps:list', kind: 'invoke', from: ['overlay'], handler: () => deps.appsList() });
  define({ name: 'apps:find', kind: 'invoke', from: ['overlay'], schema: v.str({ max: 200 }), handler: (wanted) => deps.appsFind(wanted) });
  define({
    name: 'apps:close', kind: 'invoke', from: ['overlay'],
    schema: v.obj({ name: v.str({ max: 200 }), force: v.bool() }),
    handler: (request) => deps.appsClose(request),
  });
  define({ name: 'apps:findLaunch', kind: 'invoke', from: ['overlay'], schema: v.str({ max: 300 }), handler: (text) => deps.appsFindLaunch(text) });
  define({
    name: 'apps:launch', kind: 'invoke', from: ['overlay'],
    schema: v.obj({
      kind: v.oneOf(['app', 'steam', 'epic', 'file', 'folder', 'known']),
      id: v.str({ max: 4096 }),
      name: v.opt(v.str({ max: 300 })),
      risky: v.opt(v.bool()),
    }),
    handler: (item) => deps.appsLaunch(item),
  });
  define({ name: 'apps:media', kind: 'invoke', from: ['overlay'], schema: v.oneOf(ACTIONS), handler: (action) => deps.appsMedia(action) });
  define({ name: 'apps:music', kind: 'invoke', from: ['overlay'], schema: v.str({ max: 200 }), handler: (query) => deps.appsMusic(query) });
  define({ name: 'apps:youtube', kind: 'invoke', from: ['overlay'], schema: v.str({ max: 200 }), handler: (query) => deps.appsYoutube(query) });
  define({ name: 'apps:roblox', kind: 'invoke', from: ['overlay'], schema: v.str({ max: 100 }), handler: (query) => deps.appsRoblox(query) });
  define({ name: 'apps:site', kind: 'invoke', from: ['overlay'], schema: v.str({ max: 2048 }), handler: (address) => deps.appsSite(address) });
  define({ name: 'web:search', kind: 'invoke', from: ['overlay'], schema: v.str({ max: 300 }), handler: (query) => deps.webSearch(query) });
}

module.exports = { registerAppsChannels };