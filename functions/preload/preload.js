/**
 * @file preload.js: a small safe bridge between the app screen (functions/renderer) and the main process
 * (functions/main-process).
 *
 * Electron type: PRELOAD SCRIPT (attached to the app window by main.js through webPreferences.preload).
 *   Why: It runs inside the app screen before index.html's own scripts, in a separate isolated world, and is the
 *   only screen-side code allowed to use ipcRenderer and contextBridge. It exposes a fixed list of actions as
 *   window.portal, so the screen can ask the main process for things without getting access to Node or Electron.
 *
 * It exposes only the listed actions to the screen as window.portal. Each `invoke` call goes to an
 * `ipcMain.handle` of the same name in one of the main-*.js parts (main.js lists them) and returns a promise
 * of its result; each `on...` function registers a callback for messages that the main process pushes to the screen.
 */

const { contextBridge, ipcRenderer, webUtils } = require('electron');

/**
 * The API the renderer sees as `window.portal`.
 * @namespace portal
 */
contextBridge.exposeInMainWorld('portal', {
  // --- App state, settings and themes ---
  getState: () => ipcRenderer.invoke('get-state'),
  getConfig: () => ipcRenderer.invoke('get-config'),
  setTheme: (colors) => ipcRenderer.invoke('set-theme', colors),
  listThemes: () => ipcRenderer.invoke('list-themes'),
  importThemes: () => ipcRenderer.invoke('import-themes'),
  exportTheme: (id) => ipcRenderer.invoke('export-theme', id),
  exportTemplate: () => ipcRenderer.invoke('export-template'),
  deleteTheme: (id) => ipcRenderer.invoke('delete-theme', id),

  // --- Updates ---
  updateApp: () => ipcRenderer.invoke('update-app'),
  onUpdateStatus: (callback) => ipcRenderer.on('update-status', (_event, text) => callback(text)),

  // --- Connecting and the saved/recent lists ---
  connect: (details) => ipcRenderer.invoke('connect', details),
  pickKey: () => ipcRenderer.invoke('pick-key'),
  deleteConnection: (id) => ipcRenderer.invoke('delete-connection', id),
  saveConnection: (details) => ipcRenderer.invoke('save-connection', details),
  clearRecents: () => ipcRenderer.invoke('clear-recents'),

  // --- Tabs and window ---
  selectTab: (id) => ipcRenderer.invoke('select-tab', id),
  setFullscreen: (on) => ipcRenderer.invoke('set-fullscreen', on),
  onFullscreen: (cb) => ipcRenderer.on('fullscreen-changed', (_e, on) => cb(Boolean(on))),

  // --- File browser: this computer ---
  localList: (dir) => ipcRenderer.invoke('local-list', dir),
  localDrives: () => ipcRenderer.invoke('local-drives'),
  localMkdir: (dir, name) => ipcRenderer.invoke('local-mkdir', dir, name),
  localMkfile: (dir, name) => ipcRenderer.invoke('local-mkfile', dir, name),
  localMove: (paths, destDir) => ipcRenderer.invoke('local-move', paths, destDir),
  localRename: (from, newName) => ipcRenderer.invoke('local-rename', from, newName),
  localDelete: (paths) => ipcRenderer.invoke('local-delete', paths),

  // --- File browser: the server (SFTP); arguments are sent as one object ---
  remoteList: (dir) => ipcRenderer.invoke('remote-list', { path: dir }),
  remoteMkfile: (dir, name) => ipcRenderer.invoke('remote-mkfile', { dir, name }),
  remoteMkdir: (dir, name) => ipcRenderer.invoke('remote-mkdir', { dir, name }),
  remoteMove: (paths, destDir) => ipcRenderer.invoke('remote-move', { paths, destDir }),
  remoteRename: (from, newName) => ipcRenderer.invoke('remote-rename', { from, newName }),
  remoteDelete: (paths) => ipcRenderer.invoke('remote-delete', { paths }),

  // --- Uploads/downloads between this computer and the server ---
  transferConflicts: (direction, destDir, names) => ipcRenderer.invoke('transfer-conflicts', { direction, destDir, names }),
  transfer: (direction, items, destDir) => ipcRenderer.invoke('transfer', { direction, items, destDir }),
  pathForFile: (file) => webUtils.getPathForFile(file), // where a file dropped from another app is kept ('' if it has no file)
  cancelTransfer: () => ipcRenderer.invoke('cancel-transfer'),
  onProgress: (callback) => ipcRenderer.on('progress', (_event, info) => callback(info)),

  // --- Terminals (server and this computer), identified by id ---
  termOpen: (id, kind, cols, rows) => ipcRenderer.invoke('term-open', { id, kind, cols, rows }),
  termWrite: (id, data) => ipcRenderer.invoke('term-write', id, data),
  termResize: (id, cols, rows) => ipcRenderer.invoke('term-resize', id, cols, rows),
  termClose: (id) => ipcRenderer.invoke('term-close', id),
  onTermData: (callback) => ipcRenderer.on('term-data', (_event, id, data) => callback(id, data)),
  onTermExit: (callback) => ipcRenderer.on('term-exit', (_event, id) => callback(id)),

  // --- Extra web tabs the user opens by address ---
  siteDataKnown: (input) => ipcRenderer.invoke('site-data-known', input),
  newLocalTab: (input, remember) => ipcRenderer.invoke('new-local-tab', input, remember),
  closeLocalTab: (id) => ipcRenderer.invoke('close-local-tab', id),
  localNavigate: (id, input, remember) => ipcRenderer.invoke('local-navigate', id, input, remember),
  onLocalUrl: (cb) => ipcRenderer.on('local-url', (_e, id, url) => cb(id, url)),
  // "Remember site data" for address tabs: look up an address, change the setting, keep or forget a site
  localResolve: (input) => ipcRenderer.invoke('local-resolve', input),
  localSetRemember: (id, remember) => ipcRenderer.invoke('local-set-remember', id, remember),
  localKeepSite: (url, remember) => ipcRenderer.invoke('local-keep-site', url, remember),
  onLocalLeaving: (cb) => ipcRenderer.on('local-leaving', (_e, id, url) => cb(id, url)),

  // --- Clipboard (the renderer has no direct clipboard access) ---
  clipboardWrite: (text) => ipcRenderer.invoke('clipboard-write', text),
  clipboardRead: () => ipcRenderer.invoke('clipboard-read'),

  // --- Downloads started by web pages (the download button in the tab bar) ---
  downloadCancel: (id) => ipcRenderer.invoke('download-cancel', id),
  downloadOpen: (id) => ipcRenderer.invoke('download-open', id),
  downloadShow: (id) => ipcRenderer.invoke('download-show', id),
  downloadFolder: () => ipcRenderer.invoke('download-folder'),
  downloadClear: () => ipcRenderer.invoke('download-clear'),
  onDownload: (callback) => ipcRenderer.on('download', (_event, info) => callback(info)),

  // --- Session controls ---
  reload: () => ipcRenderer.invoke('reload'),
  disconnect: () => ipcRenderer.invoke('disconnect'),
  onLost: (callback) => ipcRenderer.on('lost', (_event, message) => callback(message)),
});
