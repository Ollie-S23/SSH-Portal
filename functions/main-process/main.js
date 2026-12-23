/**
 * @file main.js: the app's entry point (Electron main process).
 *
 * Electron type: MAIN PROCESS (the entry point).
 *   Why: package.json's "main" field points here, so Electron runs this file first. Only the main process may create
 *   windows and web page views (WebContentsView), show dialogs, use the clipboard and Recycle Bin, and handle
 *   certificate errors, so all of that lives in this folder (functions/main-process), along with the ipcMain
 *   handlers that answer the screen's requests.
 *
 * This file puts the main process together. Each main-*.js file next to it does one job and has a register()
 * function that adds its ipcMain handlers (the answers to window.portal, see preload.js); this file calls each
 * one, then opens the window. The other files here are helpers the parts use (ssh.js, sftp.js, store.js ...).
 */

const { app, BrowserWindow } = require('electron');
const path = require('path');
const { createStore } = require('./store');
const { state } = require('./main-state');
const { layout, setFull } = require('./main-web-views');
const { watchDownloads } = require('./main-downloads');

// =================================================================================================
// THE PARTS OF THE MAIN PROCESS
//   Each register() call adds that part's ipcMain.handle('name') handlers, which answer
//   window.portal.<name>() from preload.js. Every handler returns a plain object such as { ok: true } or
//   { error: 'message' }. The order doesn't matter: nothing is asked for until the window is open.
// =================================================================================================
require('./main-state').register(); // the saved connections and config.yaml switches for the screen
require('./main-web-views').register(); // web page tabs: switch tab, full screen, reload, page colours
require('./main-connection').register(); // sign in, disconnect, self-signed certificates for the server
require('./main-saved').register(); // the Saved and Recent lists
require('./main-themes').register(); // list, import, export and delete themes
require('./main-address-tabs').register(); // the "+" address tabs
require('./main-files').register(); // the Files tab: this computer, the server, copying
require('./main-terminal').register(); // the Terminal tab and its clipboard
require('./main-downloads').register(); // files web pages download (the download button)
require('./main-updates').register(); // the "Check for updates" button

// =================================================================================================
// THE WINDOW AND START-UP
//   Creates the one BrowserWindow (sandboxed, with preload.js as its only bridge) once Electron is ready.
// =================================================================================================
/** Create the main window and load the app screen into it. */
function createWindow() {
  state.win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 860,
    minHeight: 560,
    backgroundColor: state.palette.bg,
    title: 'SSH Portal',
    icon: path.join(__dirname, '..', '..', 'style', 'icons', 'SSH_Portal_Icon_Sqaure.png'),
    // The app screen gets only window.portal (from preload.js), never Node itself.
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  state.win.setMenuBarVisibility(false);
  state.win.loadFile(path.join(__dirname, '..', '..', 'index.html'));
  state.win.on('resize', layout); // keep the web page sized to the window
  state.win.on('leave-full-screen', () => {
    if (state.full) setFull(false); // e.g. the OS took the window out of full screen
  });
}

// Start up: the data folder is only available once Electron is ready.
app.whenReady().then(() => {
  state.store = createStore(app.getPath('userData'));
  // Downloads from server pages (the default session) and from "+" address tabs (their own sessions).
  const { session } = require('electron');
  for (const ses of [session.defaultSession, session.fromPartition('persist:portal-local'), session.fromPartition('portal-local-temp')]) watchDownloads(ses);
  createWindow();
});
app.on('window-all-closed', () => app.quit());
