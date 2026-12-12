'use strict';
// The only bridge between the widget's UI and the app. The UI can save
// settings and hand a key over to be encrypted, but it can never read a key back.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('widget', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (s) => ipcRenderer.invoke('settings:save', s),
  addPlatform: (type, name) => ipcRenderer.invoke('platform:add', { type, name }),
  removePlatform: (id) => ipcRenderer.invoke('platform:remove', id),
  setKey: (id, key) => ipcRenderer.invoke('key:set', { id, key }),
  removeKey: (id) => ipcRenderer.invoke('key:remove', id),
  testKey: (id, key, extra) => ipcRenderer.invoke('key:test', { id, key, extra }),
  getUsage: () => ipcRenderer.invoke('usage:get'),
  refresh: () => ipcRenderer.invoke('usage:refresh'),
  getHistory: (days) => ipcRenderer.invoke('history:get', days),
  exportReport: (days) => ipcRenderer.invoke('history:export', days),
  setHeight: (h) => ipcRenderer.send('window:height', h),
  hide: () => ipcRenderer.send('window:hide'),
  setOnTop: (on) => ipcRenderer.send('window:ontop', on),
  openLink: (url) => ipcRenderer.send('open:link', url),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.send('update:install'),
  setPreview: (on) => ipcRenderer.send('preview:set', !!on),
  on: (channel, fn) => {
    if (['usage', 'refreshing', 'settings', 'navigate'].includes(channel)) ipcRenderer.on(channel, (_e, data) => fn(data));
  },
});
