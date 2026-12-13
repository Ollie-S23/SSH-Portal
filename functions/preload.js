// preload.js: a small safe bridge between the app screen (renderer.js) and main.js.
// It exposes only the listed actions to the screen as window.portal.

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('portal', {
  getState: () => ipcRenderer.invoke('get-state'),
  getConfig: () => ipcRenderer.invoke('get-config'),
  setTheme: (colors) => ipcRenderer.invoke('set-theme', colors),
  listThemes: () => ipcRenderer.invoke('list-themes'),
  importThemes: () => ipcRenderer.invoke('import-themes'),
  exportTheme: (id) => ipcRenderer.invoke('export-theme', id),
  exportTemplate: () => ipcRenderer.invoke('export-template'),
  deleteTheme: (id) => ipcRenderer.invoke('delete-theme', id),
  connect: (details) => ipcRenderer.invoke('connect', details),
  pickKey: () => ipcRenderer.invoke('pick-key'),
  deleteConnection: (id) => ipcRenderer.invoke('delete-connection', id),
  clearRecents: () => ipcRenderer.invoke('clear-recents'),
  selectTab: (id) => ipcRenderer.invoke('select-tab', id),
  termOpen: (id, kind, cols, rows) => ipcRenderer.invoke('term-open', { id, kind, cols, rows }),
  termWrite: (id, data) => ipcRenderer.invoke('term-write', id, data),
  termResize: (id, cols, rows) => ipcRenderer.invoke('term-resize', id, cols, rows),
  termClose: (id) => ipcRenderer.invoke('term-close', id),
  onTermData: (callback) => ipcRenderer.on('term-data', (_event, id, data) => callback(id, data)),
  onTermExit: (callback) => ipcRenderer.on('term-exit', (_event, id) => callback(id)),
  clipboardWrite: (text) => ipcRenderer.invoke('clipboard-write', text),
  clipboardRead: () => ipcRenderer.invoke('clipboard-read'),
  reload: () => ipcRenderer.invoke('reload'),
  disconnect: () => ipcRenderer.invoke('disconnect'),
  onLost: (callback) => ipcRenderer.on('lost', (_event, message) => callback(message)),
});
