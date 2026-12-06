'use strict';

// The profiler window's whole reach into main (--dev --profile-window): the records main sends
// every tick. Nothing goes back; the window only reads.

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('perf', {
  onTick: (fn) => {
    const listener = (_e, record) => fn(record);
    ipcRenderer.on('perf:tick', listener);
    return () => ipcRenderer.removeListener('perf:tick', listener);
  },
});