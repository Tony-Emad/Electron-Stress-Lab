'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  run: (opts) => ipcRenderer.invoke('stress:run', opts),
  stop: () => ipcRenderer.invoke('stress:stop'),
  historyList: () => ipcRenderer.invoke('history:list'),
  historyClear: () => ipcRenderer.invoke('history:clear'),
  historyDelete: (id) => ipcRenderer.invoke('history:delete', id),
  inspectCurl: (curl) => ipcRenderer.invoke('curl:inspect', curl),
  onProgress: (cb) => {
    const handler = (_e, p) => cb(p);
    ipcRenderer.on('stress:progress', handler);
    return () => ipcRenderer.removeListener('stress:progress', handler);
  },
  onMenuAction: (cb) => {
    const handler = (_e, action) => cb(action);
    ipcRenderer.on('menu:action', handler);
    return () => ipcRenderer.removeListener('menu:action', handler);
  },
});
