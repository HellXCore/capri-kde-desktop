'use strict';

// The demo playback (scripts/demo-sequence.js), in her language, and the little fake terminal
// she takes over during it: a window opened without stealing focus; closing it drops her off it.

const demoSteps = require('../../../scripts/demo-sequence');

const DEMO_TERMINAL = `<body style="margin:0;background:#14101c;color:#8f8aa3;font:13px/1.7 Consolas,monospace;padding:14px 18px">
<div style="color:#36ff7a">PS C:\\night-city-api&gt; npm test -- gigs</div>
<div>&nbsp;&nbsp;GET /gigs</div><div style="color:#36ff7a">&nbsp;&nbsp;&nbsp;&nbsp;✓ returns 20 items per page</div>
<div style="color:#36ff7a">&nbsp;&nbsp;&nbsp;&nbsp;✓ paginates with a cursor</div><div style="color:#36ff7a">&nbsp;&nbsp;&nbsp;&nbsp;✓ rejects a bad cursor</div>
<div>&nbsp;&nbsp;6 passing (212ms)</div><div style="color:#36ff7a">PS C:\\night-city-api&gt; _</div></body>`;

function createDemo({ BrowserWindow, host, desktop, configRepo, alwaysOnTop }) {
  let timer = null;
  let demoWin = null;

  // One timer, owned by the player; asking again restarts the sequence.
  const play = () => {
    clearTimeout(timer);
    const seq = demoSteps(host.resolveLang(configRepo.load().lang));
    let i = 0;
    const next = () => {
      if (i >= seq.length) return;
      const [delay, evt] = seq[i++];
      timer = setTimeout(() => {
        desktop.overlay()?.webContents.send('claude:event', evt);
        next();
      }, delay);
    };
    next();
  };

  const window = (open) => {
    demoWin?.destroy();
    demoWin = null;
    if (!open || !desktop.availableNow().windowTracking) return false;
    const b = desktop.overlay().getBounds();
    demoWin = new BrowserWindow({
      x: Math.round(b.x + b.width * 0.5 - 310), y: Math.round(b.y + b.height * 0.42), width: 620, height: 300,
      show: false, alwaysOnTop, title: 'night-city-api — npm test', backgroundColor: '#14101c', autoHideMenuBar: true,
    });
    demoWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(DEMO_TERMINAL)}`);
    demoWin.once('ready-to-show', () => demoWin?.showInactive());
    demoWin.on('closed', () => { demoWin = null; });
    return true;
  };

  return { play, window };
}

module.exports = { createDemo };