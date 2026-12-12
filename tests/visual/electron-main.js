'use strict';

// Runs the visual harness page in Electron's own Chromium: node_modules/.bin/electron tests/visual/electron-main.js <url>
// The window is never shown. Software GL, so the pictures do not depend on this machine's graphics card.

const { app, BrowserWindow } = require('electron');

const url = process.argv.find((a) => a.startsWith('http://'));
if (!url) { console.error('usage: electron electron-main.js <url>'); process.exit(2); }

app.commandLine.appendSwitch('use-angle', 'swiftshader');
app.commandLine.appendSwitch('enable-unsafe-swiftshader');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.disableHardwareAcceleration();

app.whenReady().then(() => {
  const win = new BrowserWindow({ show: false, width: 1280, height: 720, webPreferences: { backgroundThrottling: false } });
  win.loadURL(url);
});
app.on('window-all-closed', () => app.quit());
