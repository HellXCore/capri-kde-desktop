'use strict';

// The overlay window's channels: window placement and input, screens, its config door, the frame
// it reads, its menu and panel. config:set is a closed schema of the known config keys (DEFAULTS
// minus apiKeys — keys have their own path), so a patch can no longer write arbitrary fields; the
// key set is pinned against config.DEFAULTS by tests/ipc-registry.test.js.

const { v, ValidationError } = require('../../../core/validate');

const nullable = (inner) => (value, path) => (value === null ? null : inner(value, path));
const zoneRect = v.obj({ x: v.num(), y: v.num(), width: v.num(), height: v.num() });

// The config keys the overlay may write, typed. Enums come from the composition root (the same
// lists her menu and settings window use). An empty patch changes nothing and is refused.
function configPatchSchema({ langs, providers, assistants, claudeModes }) {
  const patch = v.obj({
    scale: v.opt(v.num(0.3, 1)),
    muted: v.opt(v.bool()),
    volume: v.opt(v.num(0, 1)),
    lang: v.opt(v.oneOf(['auto', ...langs])),
    displayId: v.opt(nullable(v.int())),
    wander: v.opt(v.bool()),
    possess: v.opt(v.bool()),
    visible: v.opt(v.bool()),
    welcomed: v.opt(v.bool()),
    assistant: v.opt(v.oneOf(['auto', ...assistants])),
    linked: v.opt(v.bool()),
    chatModel: v.opt(nullable(v.str({ max: 200 }))),
    provider: v.opt(v.oneOf(providers)),
    customUrl: v.opt(v.str({ max: 2048 })),
    claudeCwd: v.opt(nullable(v.str({ max: 4096 }))),
    userName: v.opt(v.str({ max: 100 })),
    persona: v.opt(v.str({ max: 2000 })),
    myLines: v.opt(v.arr(v.str({ max: 200 }), { max: 30 })),
    memories: v.opt(v.arr(v.str({ max: 200 }), { max: 30 })),
    claudeMode: v.opt(v.oneOf(claudeModes)),
    claude: v.opt(v.bool()),
    rest: v.opt(v.oneOf(['corner', 'taskbar'])),
    motion: v.opt(v.oneOf(['auto', 'full', 'reduced'])),
    motionAsked: v.opt(v.bool()),
    render: v.opt(v.oneOf(['auto', 'gl', 'software'])),
    follow: v.opt(v.bool()),
    jealous: v.opt(v.bool()),
    reminders: v.opt(v.arr(v.obj({
      id: v.str({ max: 40 }), at: v.num(), text: v.str({ max: 200 }), made: v.num(),
    }), { max: 100 })),
    bond: v.opt(nullable(v.obj({
      xp: v.num(0), first: v.str({ max: 20 }), last: v.str({ max: 20 }),
      days: v.int(0), streak: v.int(0),
      caps: v.obj({
        date: v.str({ max: 20 }),
        day: v.opt(v.num(0)), time: v.opt(v.num(0)), chat: v.opt(v.num(0)),
        click: v.opt(v.num(0)), claude: v.opt(v.num(0)), remind: v.opt(v.num(0)),
      }),
    }))),
    initiative: v.opt(v.oneOf(['quiet', 'normal', 'active'])),
    pcReact: v.opt(v.bool()),
    watchScreen: v.opt(v.bool()),
    lookAsked: v.opt(v.bool()),
  }, { strict: true });
  return (value, path) => {
    const out = patch(value, path);
    if (!Object.keys(out).length) throw new ValidationError(path || '', 'an empty patch changes nothing');
    return out;
  };
}

function registerOverlayChannels(define, deps) {
  define({ name: 'renderer:ready', kind: 'send', from: ['overlay'], handler: () => deps.rendererReady() });
  define({ name: 'overlay:interactive', kind: 'send', from: ['overlay'], schema: v.bool(), handler: (on) => deps.setInteractive(on) });
  define({
    name: 'overlay:shape', kind: 'send', from: ['overlay'],
    schema: v.obj({ rects: v.arr(zoneRect, { max: 64 }), dpr: v.num(0) }),
    handler: (z) => deps.setShape(z),
  });
  define({ name: 'overlay:rearm', kind: 'send', from: ['overlay'], handler: () => deps.rearm() });
  define({ name: 'overlay:focus', kind: 'send', from: ['overlay'], schema: v.bool(), handler: (on) => deps.focusOverlay(on) });
  define({ name: 'overlay:cursor', kind: 'invoke', from: ['overlay'], handler: () => deps.cursor() });
  define({ name: 'screens:list', kind: 'invoke', from: ['overlay'], handler: () => deps.screensList() });
  define({ name: 'screens:move', kind: 'invoke', from: ['overlay'], schema: v.int(), handler: (id) => deps.screensMove(id) });
  define({ name: 'config:get', kind: 'invoke', from: ['overlay'], handler: () => deps.configGet() });
  define({ name: 'config:set', kind: 'invoke', from: ['overlay'], schema: configPatchSchema(deps), handler: (patch) => deps.configSet(patch) });
  define({ name: 'windows:get', kind: 'invoke', from: ['overlay'], handler: () => deps.windowsGet() });
  define({ name: 'menu:open', kind: 'send', from: ['overlay'], handler: () => deps.openMenu() });
  define({
    name: 'panel:copy', kind: 'invoke', from: ['overlay'],
    schema: v.obj({ x: v.int(0), y: v.int(0), width: v.int(1), height: v.int(1) }),
    handler: (rect) => deps.copyPanel(rect),
  });
  define({ name: 'sounds:list', kind: 'invoke', from: ['overlay'], handler: () => deps.listSounds() });
}

module.exports = { registerOverlayChannels, configPatchSchema };