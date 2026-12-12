// preload.js: a small safe bridge between the app screen (renderer.js) and main.js.
// It exposes only the listed actions to the screen as window.portal.

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('portal', {
  getState: () => ipcRenderer.invoke('get-state'),
  setTheme: (theme) => ipcRenderer.invoke('set-theme', theme),
  connect: (details) => ipcRenderer.invoke('connect', details),
  pickKey: () => ipcRenderer.invoke('pick-key'),
  deleteConnection: (id) => ipcRenderer.invoke('delete-connection', id),
  clearRecents: () => ipcRenderer.invoke('clear-recents'),
  selectTab: (id) => ipcRenderer.invoke('select-tab', id),
  reload: () => ipcRenderer.invoke('reload'),
  disconnect: () => ipcRenderer.invoke('disconnect'),
  onLost: (callback) => ipcRenderer.on('lost', (_event, message) => callback(message)),
});
