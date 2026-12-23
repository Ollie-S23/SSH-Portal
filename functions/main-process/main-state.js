/**
 * @file main-state.js: the main process's shared state and the config.yaml switches.
 *
 * Electron type: MAIN PROCESS (a part of main.js).
 *   Why: The window, the web page views and the live SSH connection are main-process objects, and every
 *   main-*.js part needs the same ones. They are kept on one `state` object so a change one part makes
 *   (for example connecting, which sets state.session) is seen by all the others.
 *
 * Moved out of main.js: the app state from "SET-UP", "CONFIG.YAML", the page colours' starting values, and
 * the 'get-state' and 'get-config' handlers from "IPC".
 */

const { app, ipcMain } = require('electron');
const path = require('path');
const { loadConfig } = require('./config');

// =================================================================================================
// APP STATE: WHAT CHANGES WHILE THE APP RUNS
//   The window, the open web page views and the live connection (`state.session`). Each part reads and
//   changes these as state.<name>, e.g. state.win or state.session.
// =================================================================================================
const state = {
  win: null, // the app's single BrowserWindow
  full: false, // full screen: tab bar hidden, current page fills the window
  store: null, // the JSON store (see store.js), created once the app is ready
  views: {}, // page id -> WebContentsView
  currentId: null, // id of the web page on screen, or null when a tool (or nothing) is showing
  /**
   * Set while connected:
   * { host, conn, pages: [{id, name, url}], tunnels, tunnelPorts: Set<number>,
   *   certTargets: Set<"host:port">, closing: boolean }
   * Also: remote (SFTP, opened on first use), terms (terminal id -> session), op (AbortController of the running copy).
   */
  session: null,
  // Colours for the pages the main process draws itself (window background, page-load error screens).
  // renderer-themes.js sends the active theme's colours ('set-theme' in main-web-views.js); these are only
  // the starting values (the default theme) until it does.
  palette: { bg: '#1e1e1e', text: '#e6e6e6', accent: '#4fa3ff', danger: '#ff7b7b' },
};

// =================================================================================================
// CONFIG.YAML: WHICH FEATURES ARE SWITCHED ON
//   Read once at start (see config.js). Handlers in the main-*.js parts check F.<section>.<key> and refuse
//   with OFF when a feature is switched off, so it can't be reached even by calling window.portal directly.
// =================================================================================================
// Feature switches from config.yaml. Looked for next to the app first (so it can be edited without
// rebuilding): beside the portable .exe or the installed one on Windows, beside the .AppImage file on Linux
// (APPIMAGE is set by the AppImage runtime; the program itself runs from a temporary folder). Then in the
// app's data folder, then in the project folder or inside the packaged app.
const besideApp = process.env.PORTABLE_EXECUTABLE_DIR || (process.env.APPIMAGE && path.dirname(process.env.APPIMAGE)) || path.dirname(process.execPath);
const config = loadConfig([
  ...(app.isPackaged ? [path.join(besideApp, 'config.yaml')] : []),
  // a copy kept by the updater, because installing a new version clears the folder the .exe is in
  ...(app.isPackaged ? [path.join(app.getPath('userData'), 'config.yaml')] : []),
  path.join(__dirname, '..', '..', 'config.yaml'),
]);
/** Shorthand for the feature switches, e.g. F.tabs.reload_button. */
const F = config.features;
/** Error returned when the screen asks for something config.yaml has switched off. */
const OFF = 'Turned off in config.yaml.';

// =================================================================================================
// REGISTER: CONNECT THIS PART TO THE APP SCREEN
//   main.js calls register() once at start-up. It adds the ipcMain handlers that answer window.portal
//   (see preload.js) and any app events this part needs.
// =================================================================================================
/** Add this part's ipcMain handlers and app events. Called once by main.js. */
function register() {
  // ---- IPC: FIRST THINGS THE SCREEN ASKS FOR ----
  ipcMain.handle('get-state', () => ({ connections: state.store.getConnections() }));
  ipcMain.handle('get-config', () => ({ features: F, warnings: config.warnings }));
}

module.exports = { register, state, config, F, OFF };
