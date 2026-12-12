'use strict';

// The window `npm run gallery` shows: Electron's Chromium on the gallery page, with the machine's own
// graphics (what she looks like on this machine). Started by scripts/gallery.js: electron scripts/gallery-electron.js <url>

const { app, BrowserWindow } = require('electron');

const url = process.argv.find((a) => a.startsWith('http://'));
if (!url) { console.error('usage: electron gallery-electron.js <url>'); process.exit(2); }

app.whenReady().then(() => {
  const win = new BrowserWindow({ width: 1400, height: 900, title: 'Capri gallery', autoHideMenuBar: true, backgroundColor: '#14141a', webPreferences: { backgroundThrottling: false } });
  win.loadURL(url);
});
app.on('window-all-closed', () => app.quit());
