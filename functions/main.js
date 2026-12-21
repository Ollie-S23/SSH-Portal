/**
 * @file main.js: the app's entry point (Electron main process).
 *
 * Electron type: MAIN PROCESS (the entry point).
 *   Why: package.json's "main" field points here, so Electron runs this file first. Only the main process may create
 *   windows and web page views (WebContentsView), show dialogs, use the clipboard and Recycle Bin, and handle
 *   certificate errors, so all of that lives here, along with the ipcMain handlers that answer the screen's
 *   requests.
 *
 * Opens the window, signs in over SSH, builds the tabs for the server's web pages,
 * sets up tunnels and auto-detect, and saves connections. Also answers every request
 * the app screen makes through window.portal (see preload.js), each as an ipcMain.handle below.
 */

// =================================================================================================
// SET-UP: LIBRARIES, CONSTANTS AND APP STATE
//   Loads Electron, Node and this project's modules, then the few variables that change while the app runs:
//   the window, the open web page views, and the live connection (`session`).
// =================================================================================================
const { app, BrowserWindow, WebContentsView, ipcMain, shell, dialog, clipboard, Menu } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { spawn } = require('child_process');
const { openSsh } = require('./ssh');
const { openTunnel } = require('./tunnel');
const { discover } = require('./discover');
const localTerm = require('./localterm');
const { Remote } = require('./sftp');
const themesLib = require('./themes');
const updater = require('./updater');
const { loadConfig } = require('./config');
const { createStore, upsertConnection, copyName, cleanPages, connectionId } = require('./store');

// Must match the height of #bar in style.css.
const BAR_HEIGHT = 44;
const FULL_STRIP = 6; // thin clickable strip kept at the top in full screen

// Allowed characters for a host name / IP address and for a username (also blocks anything shell-like).
const HOST_RE = /^[a-zA-Z0-9.-]+$/;
const USER_RE = /^[a-zA-Z0-9_.-]+$/;

let win = null; // the app's single BrowserWindow
let full = false; // full screen: tab bar hidden, current page fills the window
let store = null; // the JSON store (see store.js), created once the app is ready
let views = {}; // page id -> WebContentsView
let currentId = null; // id of the web page on screen, or null when a tool (or nothing) is showing
/**
 * Set while connected:
 * { host, conn, pages: [{id, name, url}], tunnels, tunnelPorts: Set<number>,
 *   certTargets: Set<"host:port">, closing: boolean }
 * Also: remote (SFTP, opened on first use), terms (terminal id -> session), op (AbortController of the running copy).
 */
let session = null;

// =================================================================================================
// CONFIG.YAML: WHICH FEATURES ARE SWITCHED ON
//   Read once at start (see config.js). Handlers below check F.<section>.<key> and refuse with OFF
//   when a feature is switched off, so it can't be reached even by calling window.portal directly.
// =================================================================================================
// Feature switches from config.yaml. Looked for next to the .exe first (so it can be edited
// without rebuilding), then in the project folder or inside the packaged app.
const config = loadConfig([
  ...(app.isPackaged ? [path.join(process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath), 'config.yaml')] : []),
  // a copy kept by the updater, because installing a new version clears the folder the .exe is in
  ...(app.isPackaged ? [path.join(app.getPath('userData'), 'config.yaml')] : []),
  path.join(__dirname, '..', 'config.yaml'),
]);
/** Shorthand for the feature switches, e.g. F.tabs.reload_button. */
const F = config.features;
/** Error returned when the screen asks for something config.yaml has switched off. */
const OFF = 'Turned off in config.yaml.';

// =================================================================================================
// URL CHECKS: DOES A WEB ADDRESS BELONG TO THIS CONNECTION?
//   Used by the link rules and the certificate rule to tell the server's own pages from other websites.
// =================================================================================================
/**
 * The port a URL really uses, filling in the default for its scheme.
 * @param {URL} u
 * @returns {string}
 */
const effectivePort = (u) => u.port || (u.protocol === 'https:' ? '443' : '80');

// A URL belongs to this session if it is the server itself or one of our tunnels.
/**
 * @param {URL} u
 * @returns {boolean}
 */
function isOwn(u) {
  if (!session) return false;
  if (u.hostname === session.host) return true;
  return u.hostname === '127.0.0.1' && session.tunnelPorts.has(Number(u.port));
}

// =================================================================================================
// PAGE COLOURS AND THE "COULDN'T OPEN" ERROR PAGE
//   Colours for the window background and for the page shown when a web page fails to load.
//   renderer.js sends them from the active theme (see 'set-theme' below).
// =================================================================================================
// Colours for the pages this process draws itself (window background, page-load error screens).
// renderer.js reads them from the active theme and sends them here, so they always match.
// These are only the starting values (the default theme) until it does.
/** A #hex, rgb() or rgba() colour, the only forms accepted from the screen. */
const COLOR_RE = /^(#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*[0-9.]+\s*)?\))$/;
let palette = { bg: '#1e1e1e', text: '#e6e6e6', accent: '#4fa3ff', danger: '#ff7b7b' };

/**
 * Build a small error page (as a data: URL) for a tab whose page failed to load.
 * @param {{name: string, url: string, local?: boolean}} page - the tab
 * @param {string} detail - Chromium's error description
 * @returns {string} a data: URL
 */
function errorPage(page, detail) {
  // Escape text placed into the HTML so a page name or error can't inject markup.
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const c = palette;
  const html = `<body style="background:${c.bg};color:${c.text};font-family:Segoe UI,sans-serif;text-align:center;padding-top:15vh">
    <h2 style="color:${c.danger}">Couldn't open ${esc(page.name)}</h2>
    <p>${esc(detail)}</p>
    <p>${page.local ? 'Check the address and that the site is reachable from this computer.' : "The SSH login works, but this page didn't load. The service may be stopped,<br>on a different port, or not listening where you expect."} <a style="color:${c.accent}" href="${esc(page.url)}">Retry</a></p></body>`;
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(html);
}

// =================================================================================================
// WEB PAGE VIEWS: SHOWING THE SERVER'S PAGES WITH ELECTRON'S CHROMIUM
//   Each web page tab is a WebContentsView: its own sandboxed Chromium browser, placed under the tab bar.
//   ensureView() creates and loads it, layout() sets its position and size, showTab() swaps which one is
//   visible, setFull() handles full screen. The link rules in ensureView() keep pages on the server and
//   send other websites to the normal browser.
// =================================================================================================
/** Size the visible web page to fill the window below the tab bar (or below the thin strip in full screen). */
function layout() {
  if (!win || !currentId || !views[currentId]) return;
  const { width, height } = win.getContentBounds();
  const top = full ? FULL_STRIP : BAR_HEIGHT;
  views[currentId].setBounds({ x: 0, y: top, width, height: height - top });
}

/**
 * Open a link in the tab if it is allowed there (the server and its tunnels, or any web address in an
 * address tab); send other websites to the normal browser. Used for "open in new window" links and the
 * right-click menu's "Open link".
 * @param {Electron.WebContents} wc the tab's page
 * @param {{local?: boolean}} page the tab
 * @param {string} url
 */
function openLink(wc, page, url) {
  try {
    const u = new URL(url);
    if (isOwn(u) || (page.local && /^https?:$/.test(u.protocol))) wc.loadURL(url);
    else if (u.protocol === 'http:' || u.protocol === 'https:') shell.openExternal(url);
  } catch {
    /* ignore bad URLs */
  }
}

// =================================================================================================
// RIGHT-CLICK MENU ON WEB PAGES
//   Electron has no built-in right-click menu, so this builds one from what was clicked (the
//   'context-menu' event's params): an image, a link, a text box, selected text, or the page itself.
//   "Save image" / "Save link" use downloadURL(), so the file goes through the download list.
// =================================================================================================
/**
 * Build and show the right-click menu for a web page.
 * @param {Electron.WebContents} wc the page that was right-clicked
 * @param {{local?: boolean}} page the tab
 * @param {Electron.ContextMenuParams} params what was under the mouse
 */
function showPageMenu(wc, page, params) {
  const items = [];
  const sep = () => items.length && items[items.length - 1].type !== 'separator' && items.push({ type: 'separator' });
  const web = (url) => /^(https?|data|blob):/i.test(url || '');

  if (params.linkURL && web(params.linkURL)) {
    items.push(
      { label: 'Open link', click: () => openLink(wc, page, params.linkURL) },
      { label: 'Open link in your browser', visible: /^https?:/i.test(params.linkURL), click: () => shell.openExternal(params.linkURL) },
      { label: 'Save link as…', click: () => saveAs(wc, params.linkURL) },
      { label: 'Copy link address', click: () => clipboard.writeText(params.linkURL) },
    );
  }
  if (params.mediaType === 'image' && web(params.srcURL)) {
    sep();
    items.push(
      { label: 'Save image as…', click: () => saveAs(wc, params.srcURL) },
      { label: 'Copy image', click: () => wc.copyImageAt(params.x, params.y) },
      { label: 'Copy image address', visible: !/^data:/i.test(params.srcURL), click: () => clipboard.writeText(params.srcURL) },
    );
  }
  if (params.isEditable) {
    sep();
    const f = params.editFlags;
    items.push(
      { label: 'Undo', enabled: f.canUndo, click: () => wc.undo() },
      { label: 'Redo', enabled: f.canRedo, click: () => wc.redo() },
      { type: 'separator' },
      { label: 'Cut', enabled: f.canCut, click: () => wc.cut() },
      { label: 'Copy', enabled: f.canCopy, click: () => wc.copy() },
      { label: 'Paste', enabled: f.canPaste, click: () => wc.paste() },
      { label: 'Select all', enabled: f.canSelectAll, click: () => wc.selectAll() },
    );
  } else if (params.selectionText.trim()) {
    sep();
    items.push({ label: 'Copy', click: () => wc.copy() });
  }
  if (!items.length) {
    // right-click on the page itself
    const nav = wc.navigationHistory;
    items.push(
      { label: 'Back', enabled: nav.canGoBack(), click: () => nav.goBack() },
      { label: 'Forward', enabled: nav.canGoForward(), click: () => nav.goForward() },
      { label: 'Reload', click: () => wc.reload() },
      { type: 'separator' },
      { label: 'Select all', click: () => wc.selectAll() },
    );
  }
  Menu.buildFromTemplate(items).popup({ window: win });
}

/**
 * Get the web view for a tab, creating and loading it the first time.
 * @param {{id: string, url: string, name: string, local?: boolean, remember?: boolean}} page
 * @returns {WebContentsView}
 */
function ensureView(page) {
  if (views[page.id]) return views[page.id];
  // Web pages run sandboxed with no access to Node or the app.
  const view = new WebContentsView({
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // address tabs: own cookies, kept on disk or forgotten when the app closes (tabs.remember_site_data)
      ...(page.local ? { partition: page.remember ? 'persist:portal-local' : 'portal-local-temp' } : {}),
    },
  });
  const wc = view.webContents;

  // Links that open a new window stay in the tab if they are on the server;
  // other websites go to the normal browser.
  wc.setWindowOpenHandler(({ url }) => {
    openLink(wc, page, url);
    return { action: 'deny' }; // never open a real new window
  });
  // Same rule for links clicked inside the page.
  wc.on('will-navigate', (event, url) => {
    try {
      const u = new URL(url);
      // Allowed: data: pages (the built-in error page), the server and its tunnels, and any web address in an address tab.
      if (u.protocol === 'data:' || isOwn(u) || (page.local && /^https?:$/.test(u.protocol))) return;
      event.preventDefault();
      if (u.protocol === 'http:' || u.protocol === 'https:') shell.openExternal(url);
    } catch {
      event.preventDefault();
    }
  });
  wc.on('did-fail-load', (_e, code, desc, _url, isMainFrame) => {
    if (!isMainFrame || code === -3) return; // -3 = aborted (normal during redirects)
    wc.loadURL(errorPage(page, desc));
  });

  if (page.local) {
    // keep the address box in step with where the page really is
    const report = (_e, url) => win?.webContents.send('local-url', page.id, url);
    wc.on('did-navigate', report);
    wc.on('did-navigate-in-page', report);
  }

  // Right-click menu (Electron shows none by default): save/copy images, copy links, cut/copy/paste.
  wc.on('context-menu', (_e, params) => showPageMenu(wc, page, params));

  // Esc leaves full screen (the page itself never sees it while in full screen)
  wc.on('before-input-event', (event, input) => {
    if (full && input.type === 'keyDown' && input.key === 'Escape') {
      event.preventDefault();
      setFull(false);
    }
  });

  win.contentView.addChildView(view);
  wc.loadURL(page.url);
  views[page.id] = view;
  return view;
}

/**
 * Enter or leave full screen for the current web page.
 * @param {boolean} on
 * @returns {boolean} whether the app is now in full screen
 */
function setFull(on) {
  on = Boolean(on) && F.tabs.fullscreen_button && Boolean(currentId); // only a web page can go full screen
  if (on === full) return full;
  full = on;
  if (win) {
    win.setFullScreen(on);
    layout();
    win.webContents.send('fullscreen-changed', on); // the screen hides its tab bar
  }
  return full;
}

/**
 * Show one tab: a web page (its view is made visible) or a tool ("tool:..." ids hide every web page).
 * @param {string} id
 * @returns {boolean} false if there is no such page
 */
function showTab(id) {
  if (full) setFull(false);
  if (String(id).startsWith('tool:')) {
    // Files and Terminal are drawn by the app screen itself, so hide every web page behind it.
    for (const v of Object.values(views)) v.setVisible(false);
    currentId = null;
    return true;
  }
  const page = session?.pages.find((p) => p.id === id);
  if (!page) return false;
  const view = ensureView(page);
  for (const [otherId, v] of Object.entries(views)) v.setVisible(otherId === id);
  currentId = id;
  layout();
  return true;
}

// =================================================================================================
// DISCONNECTING: CLOSING EVERYTHING A CONNECTION OPENED
//   Used by Disconnect and when the connection drops: copies, SFTP, terminals, web views, tunnels, then SSH.
// =================================================================================================
/** Close everything that belongs to the current connection: copies, SFTP, terminals, web views, tunnels and SSH. */
function teardown() {
  if (!session) return;
  if (full) setFull(false);
  session.closing = true; // so the 'close' handlers below don't report a lost connection
  session.op?.abort(); // stop a running copy
  try {
    session.remote?.close();
  } catch {
    /* already closed */
  }
  for (const t of session.terms.values()) {
    try {
      t?.close();
    } catch {
      /* already closed */
    }
  }
  for (const v of Object.values(views)) {
    win.contentView.removeChildView(v);
    v.webContents.close();
  }
  views = {};
  currentId = null;
  session.tunnels.forEach((t) => t.close());
  session.conn.end();
  session = null;
}

// =================================================================================================
// CERTIFICATES: SELF-SIGNED HTTPS IS ACCEPTED ONLY FOR THIS SERVER
//   Chromium asks here when an https page has a certificate problem. Only the connected server's pages
//   (session.certTargets) are let through; every other certificate error is refused.
// =================================================================================================
// Servers often use self-signed certificates (Cockpit, Proxmox, Portainer).
// Accept a certificate problem only for an https page the user listed for the
// connected server, or its tunnel. Every other certificate error is rejected.
app.on('certificate-error', (event, _wc, url, _error, _cert, callback) => {
  try {
    const u = new URL(url);
    const own = session && session.certTargets.has(`${u.hostname}:${effectivePort(u)}`);
    const serverAddress = session && F.connection.accept_self_signed_certs && u.hostname === session.host; // address tabs on the server
    if (own || serverAddress) {
      event.preventDefault(); // needed for callback(true) to take effect
      callback(true);
      return;
    }
  } catch {
    /* fall through */
  }
  callback(false);
});

// =================================================================================================
// IPC: REQUESTS FROM THE APP SCREEN (window.portal)
//   Every ipcMain.handle('name') below answers window.portal.<name>() from preload.js. Each returns a plain
//   object such as { ok: true } or { error: 'message' }. First: app state, config and theme colours.
// =================================================================================================

ipcMain.handle('get-state', () => ({ connections: store.getConnections() }));
ipcMain.handle('get-config', () => ({ features: F, warnings: config.warnings }));

// The screen sends the active theme's colours; check every one before using it.
ipcMain.handle('set-theme', (_e, colors) => {
  const next = {};
  for (const key of ['bg', 'text', 'accent', 'danger']) {
    if (typeof colors?.[key] !== 'string' || !COLOR_RE.test(colors[key])) return; // ignore anything odd
    next[key] = colors[key];
  }
  palette = next;
  win.setBackgroundColor(palette.bg); // shown while pages load or resize
});

// =================================================================================================
// THEMES: LIST, IMPORT, EXPORT, TEMPLATE AND DELETE
//   Built-in themes live in style/themes, imported ones in the app's data folder (userData/themes).
//   The checking and file work is in themes.js; these handlers add the file pickers and questions.
// =================================================================================================

const BUILTIN_THEMES_DIR = path.join(__dirname, '..', 'style', 'themes');
/** Folder for imported themes (only known once the app is ready, so it's a function). */
const importedThemesDir = () => path.join(app.getPath('userData'), 'themes');

/**
 * Read the built-in and imported themes. Imported themes may not reuse a built-in id or name.
 * @returns {{builtin: object[], imported: object[], problems: {fileName: string, errors: string[]}[]}}
 */
function loadThemes() {
  const builtin = themesLib.readThemeDir(BUILTIN_THEMES_DIR, { builtin: true });
  const imported = themesLib.readThemeDir(importedThemesDir(), {
    existingIds: builtin.themes.map((t) => t.id),
    existingNames: builtin.themes.map((t) => t.name),
  });
  return { builtin: builtin.themes, imported: imported.themes, problems: [...builtin.problems, ...imported.problems] };
}

// Built-in CSS is already loaded by style.css, so only imported themes send their CSS text.
ipcMain.handle('list-themes', () => {
  const { builtin, imported, problems } = loadThemes();
  return {
    themes: [
      ...builtin.map(({ id, name }) => ({ id, name, builtin: true })),
      ...imported.map(({ id, name, css }) => ({ id, name, builtin: false, css })),
    ],
    problems,
  };
});

// Let the user pick one or more .css files, check each, and copy the good ones into the themes folder.
ipcMain.handle('import-themes', async () => {
  if (!F.themes.import) return { canceled: true };
  const pick = await dialog.showOpenDialog(win, {
    title: 'Import theme',
    filters: [{ name: 'Theme CSS', extensions: ['css'] }],
    properties: ['openFile', 'multiSelections'],
  });
  if (pick.canceled) return { canceled: true };
  const { builtin, imported: already } = loadThemes();
  // Ids and names already taken; updated after each file so two files in one import can't clash.
  const ids = new Set([...builtin, ...already].map((t) => t.id));
  const names = new Set([...builtin, ...already].map((t) => t.name));
  // Imported themes can be replaced by importing a file with the same id. Built-in ones cannot.
  const replace = already.map(({ id, name, fileName }) => ({ id, name, fileName }));
  const imported = [];
  const errors = [];
  for (const file of pick.filePaths) {
    const result = themesLib.importThemeFile(file, { userDir: importedThemesDir(), existingIds: ids, existingNames: names, replace });
    if (result.ok) {
      const at = replace.findIndex((r) => r.id === result.theme.id);
      if (at !== -1) {
        names.delete(replace[at].name); // the old name is free again
        replace.splice(at, 1); // a second file with the same id in this import is refused, not applied on top
      }
      ids.add(result.theme.id);
      names.add(result.theme.name);
      imported.push({ id: result.theme.id, name: result.theme.name, replaced: result.replaced });
    } else {
      errors.push({ fileName: path.basename(file), errors: result.errors });
    }
  }
  return { canceled: false, imported, errors };
});

/**
 * Ask where to save a theme file, then write it.
 * @param {string} defaultName - suggested file name
 * @param {string} text - file contents
 * @returns {Promise<{path: string} | {canceled: true} | {error: string}>}
 */
async function saveThemeFile(defaultName, text) {
  const result = await dialog.showSaveDialog(win, {
    title: 'Save theme file',
    defaultPath: path.join(app.getPath('documents'), defaultName),
    filters: [{ name: 'Theme CSS', extensions: ['css'] }],
  });
  if (result.canceled || !result.filePath) return { canceled: true };
  try {
    fs.writeFileSync(result.filePath, text);
    return { path: result.filePath };
  } catch (err) {
    return { error: `Couldn't save the file: ${err.message}` };
  }
}

// Save a copy of any theme (built-in or imported) as a starting point for a new one.
ipcMain.handle('export-theme', (_e, id) => {
  if (!F.themes.export) return { error: OFF };
  const { builtin, imported } = loadThemes();
  const theme = typeof id === 'string' ? [...builtin, ...imported].find((t) => t.id === id) : null;
  if (!theme) return { error: 'That theme no longer exists.' };
  return saveThemeFile(theme.fileName, themesLib.forExport(theme.css));
});

// Save the documented template that lists every theme setting.
ipcMain.handle('export-template', () => {
  if (!F.themes.template) return { error: OFF };
  let text;
  try {
    text = fs.readFileSync(path.join(BUILTIN_THEMES_DIR, 'Theme_TEMPLATE.css'), 'utf8');
  } catch {
    return { error: "Couldn't find Theme_TEMPLATE.css in style/themes." };
  }
  return saveThemeFile('Theme_TEMPLATE.css', text);
});

// Delete an imported theme after asking. Built-in themes can't be deleted.
ipcMain.handle('delete-theme', async (_e, id) => {
  if (!F.themes.delete) return { error: OFF };
  const { imported } = loadThemes();
  const theme = typeof id === 'string' ? imported.find((t) => t.id === id) : null;
  if (!theme) return { error: 'Only imported themes can be deleted.' };
  const answer = await dialog.showMessageBox(win, {
    type: 'question',
    buttons: ['Delete', 'Cancel'],
    defaultId: 1, // Cancel is the default, so Enter doesn't delete by accident
    cancelId: 1,
    message: `Delete the theme "${theme.name}"?`,
    detail: 'The app will go back to the default theme.',
  });
  if (answer.response !== 0) return { canceled: true };
  return themesLib.removeThemeFile(importedThemesDir(), theme.fileName) ? { ok: true } : { error: "Couldn't delete the theme file." };
});

// =================================================================================================
// CONNECTING: SIGN IN, OPEN TUNNELS, AUTO-DETECT PAGES, REMEMBER THE CONNECTION
//   'pick-key' shows the key file picker. 'connect' checks the form, logs in (ssh.js), opens a tunnel for
//   each tunnelled page (tunnel.js), runs auto-detect (discover.js) and saves the details without the
//   password (store.js).
// =================================================================================================
// File picker for the private key, starting in ~/.ssh.
ipcMain.handle('pick-key', async () => {
  if (!F.connection.key_file_login) return null;
  const result = await dialog.showOpenDialog(win, {
    title: 'Choose your private key file',
    defaultPath: path.join(os.homedir(), '.ssh'),
    properties: ['openFile', 'showHiddenFiles'],
  });
  return result.canceled ? null : result.filePaths[0];
});

// Connect: check the form, log in, set up tunnels and auto-detect, then remember the connection.
ipcMain.handle('connect', async (_e, d = {}) => {
  if (session) return { ok: false, error: 'Already connected. Disconnect first.' };

  // Clean up the form values; never trust what the screen sends.
  const host = String(d.host || '').trim().toLowerCase();
  const port = Number(d.port || 22);
  const username = String(d.username || '').trim();
  const authType = d.authType === 'key' ? 'key' : 'password';
  const keyPath = String(d.keyPath || '').trim();
  const name = String(d.name || '').trim().slice(0, 40);

  if (!HOST_RE.test(host)) return { ok: false, error: 'Enter a valid IP address or hostname.' };
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, error: 'Port must be 1 to 65535.' };
  if (!USER_RE.test(username)) return { ok: false, error: 'Enter a valid username.' };
  if (authType === 'password' && !F.connection.password_login) return { ok: false, error: `Password login is ${OFF.toLowerCase()}` };
  if (authType === 'key' && !F.connection.key_file_login) return { ok: false, error: `Key file login is ${OFF.toLowerCase()}` };
  const cleaned = cleanPages(F.connection.custom_pages ? d.pages : []);
  if (cleaned.error) return { ok: false, error: cleaned.error };

  // Get the password or read the key file.
  let password;
  let privateKey;
  if (authType === 'password') {
    password = String(d.password || '');
    if (!password) return { ok: false, error: 'Enter the password.' };
  } else {
    if (!keyPath) return { ok: false, error: 'Choose a key file.' };
    try {
      privateKey = fs.readFileSync(keyPath);
    } catch {
      return { ok: false, error: "Couldn't read that key file." };
    }
  }

  // Log in, refusing the server if its host key differs from the one remembered last time.
  const hostKey = `${host}:${port}`;
  const result = await openSsh({
    host,
    port,
    username,
    password,
    privateKey,
    passphrase: d.passphrase ? String(d.passphrase) : undefined,
    knownFingerprint: store.getKnownHost(hostKey),
  });
  if (!result.ok) return result;
  const conn = result.conn;

  // Build the page list. Tunnelled pages go through the SSH connection to the
  // server's own localhost; the others are opened directly.
  const tunnels = [];
  const tunnelPorts = new Set();
  const certTargets = new Set();
  const pages = [];
  /** Add one tab, opening a tunnel for it first if needed. */
  const addPage = async (p) => {
    let pageHost = host;
    let pagePort = p.port;
    if (p.tunnel && F.connection.ssh_tunnels) {
      const t = await openTunnel(conn, p.port);
      tunnels.push(t);
      tunnelPorts.add(t.port);
      pageHost = '127.0.0.1';
      pagePort = t.port;
    }
    // Allow a self-signed certificate for exactly this host:port.
    if (p.scheme === 'https' && F.connection.accept_self_signed_certs) certTargets.add(`${pageHost}:${pagePort}`);
    // tab label shows the server's own port, e.g. "Homepage (3000)" (not when the name already has it)
    const label = p.name.includes(String(p.port)) ? p.name : `${p.name} (${p.port})`;
    pages.push({ id: `p${pages.length}`, name: label, url: `${p.scheme}://${pageHost}:${pagePort}${p.path}` });
  };
  try {
    for (const p of cleaned.pages) await addPage(p);
  } catch (err) {
    // A tunnel failed: undo everything opened so far.
    tunnels.forEach((t) => t.close());
    conn.end();
    return { ok: false, error: `Couldn't set up an SSH tunnel: ${err.message}` };
  }

  // Optional: ask the server which ports are serving web pages and add a tab for each.
  // Ports bound only to localhost are reached through an SSH tunnel automatically.
  let notice = ''; // added to the host label, e.g. " · 3 detected"
  const wantDetect = Boolean(d.autoDetect) && F.connection.auto_detect;
  if (wantDetect) {
    try {
      // Pages that only listen on the server's localhost need a tunnel, so skip them if tunnels are off.
      const found = (await discover(conn, new Set(cleaned.pages.map((p) => p.port))))
        .filter((f) => F.connection.ssh_tunnels || !f.local)
        .slice(0, F.connection.auto_detect_max_pages);
      const used = new Set(pages.map((p) => p.name));
      for (const f of found) {
        // Name the tab after the page's <title>, or its port; add the port if the name is already used.
        let pageName = f.title ? f.title.slice(0, 24) : `Port ${f.port}`;
        if (used.has(pageName)) pageName = `${pageName} (${f.port})`;
        used.add(pageName);
        await addPage({ name: pageName, scheme: f.scheme, port: f.port, path: '/', tunnel: f.local });
      }
      notice = ` · ${found.length} detected`;
    } catch {
      notice = ' · auto-detect failed';
    }
  }

  session = { host, conn, pages, tunnels, tunnelPorts, certTargets, closing: false, remote: null, terms: new Map(), op: null };
  conn.on('error', () => {}); // errors are followed by 'close', handled below
  // If the connection drops (not because we closed it), clean up and tell the screen.
  conn.on('close', () => {
    if (session && session.conn === conn && !session.closing) {
      teardown();
      win.webContents.send('lost', 'The SSH connection was lost.');
    }
  });

  // Remember the server's identity (first use) and the connection details.
  // Passwords and passphrases are never stored.
  if (result.fingerprint) store.setKnownHost(hostKey, result.fingerprint);
  const keepSaved = Boolean(d.save) && F.saved.saved_list;
  const baseId = connectionId({ host, port, username });
  // Keep a loaded copy's own id ("base#2") only if it still points at the same host, port and user.
  const wantId = String(d.entryId || '');
  const entryId = wantId && wantId.split('#')[0] === baseId ? wantId : baseId;
  if (keepSaved || F.saved.recent_list) {
    store.setConnections(
      upsertConnection(
        store.getConnections(),
        {
          id: entryId,
          name,
          host,
          port,
          username,
          authType,
          keyPath: authType === 'key' ? keyPath : '',
          pages: cleaned.pages,
          autoDetect: wantDetect,
          saved: keepSaved,
        },
        Date.now(),
        F.saved.recent_max,
      ),
    );
  }

  // Only ids and names go back to the screen; URLs (and tunnel ports) stay here.
  return {
    ok: true,
    label: `${username}@${host}:${port}${notice}`,
    pages: pages.map(({ id, name: pageName }) => ({ id, name: pageName })),
    tools: { files: F.tools.file_browser, terminal: F.tools.terminal, localTerminal: F.tools.terminal && F.tools.local_terminal },
  };
});

// =================================================================================================
// SAVED AND RECENT CONNECTIONS: DELETE, SAVE, SAVE AS COPY, CLEAR
//   The Saved and Recent lists on the connect screen. Passwords are never part of what is saved.
// =================================================================================================
// Remove one saved/recent connection.
ipcMain.handle('delete-connection', (_e, id) => {
  const list = store.getConnections();
  const rest = list.filter((c) => c.id !== id);
  store.setConnections(rest);
  // Forget the server's identity too, unless another entry uses the same host and port.
  const hostKey = String(id).split(':').slice(0, 2).join(':'); // "host:port:user" -> "host:port"
  if (!rest.some((c) => `${c.host}:${c.port}` === hostKey)) store.removeKnownHost(hostKey);
  return rest;
});

// Save the form to the Saved list without connecting. Never takes a password or passphrase.
// When an existing saved entry was loaded and edited, replaceId makes the edit replace it
// (even if the host, port or username changed) instead of adding a second copy.
ipcMain.handle('save-connection', (_e, d = {}) => {
  if (!F.saved.saved_list) return { ok: false, error: 'The Saved list is turned off.' };
  // Same checks as 'connect'.
  const host = String(d.host || '').trim().toLowerCase();
  const port = Number(d.port || 22);
  const username = String(d.username || '').trim();
  const authType = d.authType === 'key' ? 'key' : 'password';
  const keyPath = String(d.keyPath || '').trim();
  const name = String(d.name || '').trim().slice(0, 40);
  if (!HOST_RE.test(host)) return { ok: false, error: 'Enter a valid IP address or hostname.' };
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, error: 'Port must be 1 to 65535.' };
  if (!USER_RE.test(username)) return { ok: false, error: 'Enter a valid username.' };
  const cleaned = cleanPages(F.connection.custom_pages ? d.pages : []);
  if (cleaned.error) return { ok: false, error: cleaned.error };

  const entry = {
    name,
    host,
    port,
    username,
    authType,
    keyPath: authType === 'key' ? keyPath : '',
    pages: cleaned.pages,
    autoDetect: Boolean(d.autoDetect) && F.connection.auto_detect,
    saved: true,
  };
  const base = connectionId(entry);
  let list = store.getConnections();
  const oldId = String(d.replaceId || '');
  let id = base;
  if (d.asCopy) {
    // Save as copy: always a new entry. Keeps the typed name if it was changed,
    // otherwise "name - Copy", "name - Copy(2)", ...
    const old = list.find((c) => c.id === oldId && c.saved);
    if (!old) return { ok: false, error: 'Load a saved entry first, then change it to save a copy.' };
    const labelOf = (c) => c.name || `${c.username}@${c.host}`;
    if (name === String(old.name || '')) entry.name = copyName(list.map(labelOf), labelOf(old));
    // Find a free id: base, then base#2, base#3, ...
    for (let n = 2; list.some((c) => c.id === id); n++) id = `${base}#${n}`;
  } else {
    // Save / Save changes: update the loaded entry (a copy keeps its own id while the address is unchanged).
    if (oldId && oldId.split('#')[0] === base) id = oldId;
    // The address changed: remove the old saved entry so it's replaced, not duplicated.
    if (oldId && oldId !== id) list = list.filter((c) => !(c.id === oldId && c.saved));
  }
  entry.id = id;
  list = upsertConnection(list, entry, Date.now(), F.saved.recent_max);
  store.setConnections(list);
  return { ok: true, id, connections: list };
});

// Forget every connection that isn't saved.
ipcMain.handle('clear-recents', () => {
  const keep = store.getConnections().filter((c) => c.saved);
  store.setConnections(keep);
  return keep;
});

// =================================================================================================
// TAB BAR CONTROLS: SWITCH TAB, FULL SCREEN, RELOAD, DISCONNECT
// =================================================================================================
ipcMain.handle('select-tab', (_e, id) => showTab(id));
ipcMain.handle('set-fullscreen', (_e, on) => setFull(on));

// Reload the web page on screen, skipping the cache.
ipcMain.handle('reload', () => {
  if (!F.tabs.reload_button) return;
  if (currentId && views[currentId]) views[currentId].webContents.reloadIgnoringCache();
});

ipcMain.handle('disconnect', () => {
  if (F.tabs.disconnect_button) teardown();
});

// =================================================================================================
// ADDRESS TABS: THE "+" BUTTON (ANY WEBSITE, OPENED FROM THIS COMPUTER, NOT THROUGH THE SERVER)
//   Ordinary browser tabs. They keep cookies in their own storage (persist:portal-local), which can be
//   forgotten per site when "Remember site data" is unticked.
// =================================================================================================

const MAX_LOCAL_TABS = 12;
let localCount = 0; // makes ids l1, l2, ... (never reused)

/**
 * Turn what the user typed into a full http(s) URL.
 * @param {unknown} input - e.g. "192.168.0.10:8080" or "example.com/path"
 * @returns {string|null} the URL, or null if it isn't a usable web address
 */
function normalizeUrl(input) {
  let s = typeof input === 'string' ? input.trim() : '';
  if (!s || s.length > 2048) return null;
  // No scheme typed: add one.
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    // plain addresses: http for localhost, IPs and host:port, https for everything else
    const plain = /^(localhost|\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:]+\])(:\d+)?([/?#]|$)/i.test(s) || /^[^/\s]+:\d+([/?#]|$)/.test(s);
    s = (plain ? 'http://' : 'https://') + s;
  }
  try {
    const u = new URL(s);
    // Only web addresses: never file:, javascript: or similar.
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}
const BAD_ADDRESS = 'Enter a web address such as 192.168.0.154:9090 or example.com.';
/**
 * The address tab with this id, if it exists.
 * @param {string} id
 */
const localPage = (id) => session?.pages.find((p) => p.local && p.id === id);

// Opening an address with "Remember site data" unticked also forgets anything saved earlier for that site.
/**
 * @param {string} url
 * @returns {Promise<void>}
 */
async function forgetSiteData(url) {
  try {
    const u = new URL(url);
    const ses = require('electron').session.fromPartition('persist:portal-local');
    await ses.clearStorageData({ origin: u.origin });
    // Cookies can belong to a parent or sub-domain, so compare domains both ways.
    for (const c of await ses.cookies.get({})) {
      const d = c.domain.replace(/^\./, '');
      if (u.hostname === d || u.hostname.endsWith(`.${d}`) || d.endsWith(`.${u.hostname}`)) {
        await ses.cookies.remove(`${c.secure ? 'https' : 'http'}://${d}${c.path}`, c.name);
      }
    }
  } catch {
    /* best effort */
  }
}

// Has this address got saved cookies from an earlier "remembered" visit? (so the prompt can say so)
ipcMain.handle('site-data-known', async (_e, input) => {
  const url = normalizeUrl(input);
  if (!url) return false;
  try {
    const host = new URL(url).hostname;
    const ses = require('electron').session.fromPartition('persist:portal-local');
    return (await ses.cookies.get({})).some((c) => {
      const d = c.domain.replace(/^\./, '');
      return host === d || host.endsWith(`.${d}`) || d.endsWith(`.${host}`);
    });
  } catch {
    return false;
  }
});

// Open a new address tab. Its view is created when the screen selects it.
ipcMain.handle('new-local-tab', async (_e, input, remember) => {
  if (!F.tabs.new_tab_button || !session) return { error: OFF };
  if (session.pages.filter((p) => p.local).length >= MAX_LOCAL_TABS) return { error: `Up to ${MAX_LOCAL_TABS} address tabs at once.` };
  const url = normalizeUrl(input);
  if (!url) return { error: BAD_ADDRESS };
  const keep = typeof remember === 'boolean' ? remember : F.tabs.remember_site_data;
  if (!keep) await forgetSiteData(url);
  const page = { id: `l${++localCount}`, name: new URL(url).host, url, local: true, remember: keep };
  session.pages.push(page);
  return { page: { id: page.id, name: page.name, url: page.url } };
});

ipcMain.handle('close-local-tab', (_e, id) => {
  const page = localPage(id);
  if (!page) return false;
  if (views[id]) {
    win.contentView.removeChildView(views[id]);
    views[id].webContents.close();
    delete views[id];
  }
  session.pages = session.pages.filter((p) => p !== page);
  if (currentId === id) currentId = null;
  return true;
});

// Load a new address in an existing address tab.
ipcMain.handle('local-navigate', (_e, id, input) => {
  const page = localPage(id);
  if (!page) return { error: 'That tab is closed.' };
  const url = normalizeUrl(input);
  if (!url) return { error: BAD_ADDRESS };
  page.url = url;
  ensureView(page).webContents.loadURL(url);
  return { url };
});

// =================================================================================================
// FILES AND TERMINAL TABS: SHARED HELPERS
//   tool() registers a handler that checks config.yaml and the connection and turns errors into { error }.
//   str() is the standard check for a path or name sent by the screen.
// =================================================================================================

const OFF_TOOL = 'This tool is turned off in config.yaml.';
const termOn = () => F.tools.terminal;

/**
 * Wrap a handler: checks the connection and turns errors into { error } for the screen.
 * @param {string} name - IPC channel name
 * @param {() => boolean} enabled - whether config.yaml allows this tool
 * @param {(d: object) => Promise<object>} fn - the work; receives the single argument object from the screen
 */
function tool(name, enabled, fn) {
  ipcMain.handle(name, async (_e, d = {}) => {
    if (!enabled()) return { error: OFF_TOOL };
    if (!session) return { error: 'Not connected.' };
    try {
      return await fn(d);
    } catch (err) {
      return { error: err.message };
    }
  });
}

/**
 * The value if it is a non-empty string no longer than max, otherwise null.
 * @param {unknown} v
 * @param {number} [max]
 * @returns {string|null}
 */
const str = (v, max = 4096) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null);
const filesOn = () => F.tools.file_browser;

/**
 * The server's file system (SFTP), opened the first time the Files tab needs it.
 * @returns {Promise<Remote>}
 */
async function getRemote() {
  if (!session) throw new Error('Not connected.');
  if (!session.remote) session.remote = await Remote.open(session.conn);
  return session.remote;
}

// =================================================================================================
// FILES TAB, LEFT SIDE: THIS COMPUTER'S FILES (Node's fs)
//   List, create, rename, move and delete on this computer. Deleted items go to the Recycle Bin / Trash.
// =================================================================================================

// List a local folder (the home folder by default).
ipcMain.handle('local-list', (_e, dir) => {
  if (!filesOn()) return { error: OFF_TOOL };
  try {
    const where = path.resolve(str(dir) || os.homedir());
    const entries = [];
    for (const name of fs.readdirSync(where)) {
      try {
        const s = fs.statSync(path.join(where, name)); // follows links, so a link to a folder opens like a folder
        entries.push({ name, isDir: s.isDirectory(), size: s.size, mtimeMs: s.mtimeMs });
      } catch {
        /* skip files that can't be read */
      }
    }
    return { path: where, parent: path.dirname(where), entries };
  } catch (err) {
    return { error: `Can't open that folder: ${err.message}` };
  }
});

// Drive roots that exist (A:\ to Z:\ on Windows; just "/" elsewhere).
ipcMain.handle('local-drives', () => {
  if (process.platform !== 'win32') return ['/'];
  const out = [];
  for (let c = 65; c <= 90; c++) {
    // 65..90 are the character codes for A..Z
    const root = `${String.fromCharCode(c)}:\\`;
    if (fs.existsSync(root)) out.push(root);
  }
  return out;
});

// New local folder. Names with slashes are refused so nothing is created outside dir.
ipcMain.handle('local-mkdir', (_e, dir, name) => {
  if (!filesOn()) return { error: OFF_TOOL };
  try {
    if (!str(dir) || !str(name, 255) || /[\\/]/.test(name)) return { error: 'Enter a folder name without slashes.' };
    fs.mkdirSync(path.join(dir, name));
    return { ok: true };
  } catch (err) {
    return { error: err.message };
  }
});

// New empty local file.
ipcMain.handle('local-mkfile', (_e, dir, name) => {
  if (!filesOn()) return { error: OFF_TOOL };
  try {
    if (!str(dir) || !str(name, 255) || /[\\/]/.test(name)) return { error: 'Enter a file name without slashes.' };
    fs.writeFileSync(path.join(dir, name), '', { flag: 'wx' }); // wx: never overwrite an existing file
    return { ok: true };
  } catch (err) {
    return { error: err.code === 'EEXIST' ? `${name} already exists.` : err.message };
  }
});

// Rename a local item within its folder; never overwrites.
ipcMain.handle('local-rename', (_e, from, newName) => {
  if (!filesOn()) return { error: OFF_TOOL };
  try {
    if (!str(from) || !str(newName, 255) || /[\\/]/.test(newName)) return { error: 'Enter a name without slashes.' };
    const to = path.join(path.dirname(from), newName);
    if (fs.existsSync(to)) return { error: `${newName} already exists.` };
    fs.renameSync(from, to);
    return { ok: true };
  } catch (err) {
    return { error: err.message };
  }
});

// Move files and folders into another folder on this computer (drag onto a folder). Never overwrites.
ipcMain.handle('local-move', (_e, paths, destDir) => {
  if (!filesOn()) return { error: OFF_TOOL };
  if (!Array.isArray(paths) || !str(destDir)) return { error: 'Nothing to move.' };
  const dest = path.resolve(destDir);
  let moved = 0;
  const skipped = []; // "name: reason" for each item not moved
  for (const p of paths.slice(0, 1000)) {
    if (!str(p)) continue;
    const from = path.resolve(p);
    const name = path.basename(from);
    const to = path.join(dest, name);
    try {
      if (from === to) continue; // already in that folder
      if (dest === from || dest.startsWith(from + path.sep)) skipped.push(`${name}: can't move a folder into itself`);
      else if (fs.existsSync(to)) skipped.push(`${name}: already exists there`);
      else {
        fs.renameSync(from, to);
        moved++;
      }
    } catch (err) {
      // rename can't cross drives on Windows (EXDEV).
      skipped.push(`${name}: ${err.code === 'EXDEV' ? "can't move between drives, copy it instead" : err.message}`);
    }
  }
  return { ok: true, moved, skipped };
});

// Local files go to the Recycle Bin / Trash, so a slip can be undone.
ipcMain.handle('local-delete', async (_e, paths) => {
  if (!filesOn()) return { error: OFF_TOOL };
  try {
    for (const p of Array.isArray(paths) ? paths.slice(0, 1000) : []) if (str(p)) await shell.trashItem(p);
    return { ok: true };
  } catch (err) {
    return { error: err.message };
  }
});

// =================================================================================================
// FILES TAB, RIGHT SIDE: THE SERVER'S FILES (SFTP, see sftp.js)
//   The same actions on the server over the SSH login. Server deletes are permanent (SFTP has no bin).
// =================================================================================================

// List a server folder; "." (the default) resolves to the user's home folder.
tool('remote-list', filesOn, async (d) => {
  const remote = await getRemote();
  const dir = await remote.realpath(str(d.path) || '.');
  return { path: dir, entries: await remote.list(dir) };
});

// New server folder.
tool('remote-mkdir', filesOn, async (d) => {
  if (!str(d.dir) || !str(d.name, 255) || d.name.includes('/')) return { error: 'Enter a folder name without slashes.' };
  await (await getRemote()).mkdir(`${d.dir.replace(/\/$/, '')}/${d.name}`);
  return { ok: true };
});

// New empty server file.
tool('remote-mkfile', filesOn, async (d) => {
  if (!str(d.dir) || !str(d.name, 255) || d.name.includes('/')) return { error: 'Enter a file name without slashes.' };
  const remote = await getRemote();
  const target = `${d.dir.replace(/\/$/, '')}/${d.name}`;
  if (await remote.statOrNull(target)) return { error: `${d.name} already exists.` };
  await remote.createFile(target);
  return { ok: true };
});

// Rename a server item within its folder; never overwrites.
tool('remote-rename', filesOn, async (d) => {
  if (!str(d.from) || !str(d.newName, 255) || d.newName.includes('/')) return { error: 'Enter a name without slashes.' };
  const remote = await getRemote();
  const to = `${d.from.slice(0, d.from.lastIndexOf('/'))}/${d.newName}`;
  if (await remote.statOrNull(to)) return { error: `${d.newName} already exists.` };
  await remote.rename(d.from, to);
  return { ok: true };
});

// Move files and folders into another folder on the server (drag onto a folder). Never overwrites.
tool('remote-move', filesOn, async (d) => {
  if (!Array.isArray(d.paths) || !str(d.destDir)) return { error: 'Nothing to move.' };
  const remote = await getRemote();
  const dest = d.destDir.replace(/\/+$/, '') || '/';
  let moved = 0;
  const skipped = [];
  for (const from of d.paths.slice(0, 1000)) {
    if (!str(from)) continue;
    const name = from.slice(from.lastIndexOf('/') + 1);
    const to = `${dest === '/' ? '' : dest}/${name}`; // avoid "//name" at the root
    try {
      if (from === to) continue; // already in that folder
      if (dest === from || dest.startsWith(`${from}/`)) skipped.push(`${name}: can't move a folder into itself`);
      else if (await remote.statOrNull(to)) skipped.push(`${name}: already exists there`);
      else {
        await remote.rename(from, to);
        moved++;
      }
    } catch (err) {
      skipped.push(`${name}: ${err.message}`);
    }
  }
  return { ok: true, moved, skipped };
});

// Delete server items for good (there is no bin over SFTP). The root folder is never deleted.
tool('remote-delete', filesOn, async (d) => {
  const remote = await getRemote();
  for (const p of Array.isArray(d.paths) ? d.paths.slice(0, 1000) : []) if (str(p) && p !== '/') await remote.remove(p);
  return { ok: true };
});

// =================================================================================================
// COPYING BETWEEN THIS COMPUTER AND THE SERVER: UPLOAD, DOWNLOAD, CANCEL
//   One copy runs at a time (session.op); the Files tab queues the rest (see tool-files.js).
//   Progress is pushed to the screen as 'progress' messages.
// =================================================================================================
/** Names that already exist in the destination folder (so the screen can ask before replacing). */
tool('transfer-conflicts', filesOn, async (d) => {
  const names = (Array.isArray(d.names) ? d.names : []).filter((n) => str(n, 255));
  if (!str(d.destDir)) return { conflicts: [] };
  if (d.direction === 'up') {
    // Uploading: look in the server folder.
    const there = new Set((await (await getRemote()).list(d.destDir)).map((e) => e.name));
    return { conflicts: names.filter((n) => there.has(n)) };
  }
  // Downloading or copying locally: look in the local folder.
  const fold = (n) => (process.platform === 'win32' ? n.toLowerCase() : n); // Windows ignores capitals in names
  const there = new Set(fs.readdirSync(d.destDir).map(fold));
  return { conflicts: names.filter((n) => there.has(fold(n))) };
});

/** Copy files or folders: direction 'up' (this computer to the server), 'down', or 'local' (dropped from another app onto this computer's side). */
tool('transfer', filesOn, async (d) => {
  if (session.op) return { error: 'A copy is already running. Wait for it or cancel it.' };
  const items = (Array.isArray(d.items) ? d.items : []).filter((p) => str(p)).slice(0, 1000);
  const destDir = str(d.destDir);
  if (!items.length || !destDir || !['up', 'down', 'local'].includes(d.direction)) return { error: 'Choose something to copy first.' };
  const remote = d.direction === 'local' ? null : await getRemote();
  const ctl = new AbortController(); // 'cancel-transfer' aborts this
  session.op = ctl;
  const mine = session; // the session may be replaced while we await, so keep our own reference
  try {
    // Work out the total size first so the progress bar can show a percentage.
    let total = 0;
    for (const p of items) total += d.direction === 'down' ? await remote.size(p) : Remote.localSize(p);
    let done = 0;
    let last = 0;
    let current = '';
    /** Send progress to the screen, at most every 100 ms unless forced. */
    const send = (force) => {
      const now = Date.now();
      if (!force && now - last < 100) return;
      last = now;
      win?.webContents.send('progress', { done, total, file: current });
    };
    const opts = {
      signal: ctl.signal,
      onBytes: (n) => {
        done += n;
        send(false);
      },
      onFile: (name) => {
        current = name;
        send(true); // always show a new file name straight away
      },
    };
    for (const p of items) {
      if (d.direction === 'up') await remote.upload(p, destDir, opts);
      else if (d.direction === 'down') await remote.download(p, destDir, opts);
      else await Remote.copyLocal(p, destDir, opts);
    }
    send(true);
    return { ok: true, bytes: done };
  } catch (err) {
    return { error: err.message === 'Cancelled' ? 'Cancelled.' : err.message };
  } finally {
    if (mine.op === ctl) mine.op = null;
  }
});

ipcMain.handle('cancel-transfer', () => session?.op?.abort());

// =================================================================================================
// TERMINAL TAB: SHELLS ON THE SERVER AND ON THIS COMPUTER
//   kind 'ssh' opens a shell channel on the SSH login; kind 'local' starts PowerShell or the login shell
//   here (localterm.js). Output goes to the screen as 'term-data' messages.
// =================================================================================================
// Terminals: any number of sessions. kind "ssh" is a shell on the server over the same SSH login, kind "local" is a
// shell on this computer. Each session has an id made by the screen (t1, t2, ...). --

const MAX_TERMINALS = 12;
const ID_RE = /^t\d{1,5}$/; // terminal ids made by tool-terminal.js
/** Whether config.yaml allows this kind of terminal. */
const kindOn = (kind) => termOn() && (kind === 'ssh' || (kind === 'local' && F.tools.local_terminal));

// Start a shell for a terminal tab. Output is pushed to the screen with 'term-data'; the end with 'term-exit'.
tool('term-open', () => true, async (d) => {
  const id = String(d.id || '');
  const kind = d.kind === 'local' ? 'local' : 'ssh';
  if (!ID_RE.test(id)) return { error: 'Bad terminal id.' };
  if (!kindOn(kind)) return { error: OFF_TOOL };
  if (session.terms.has(id)) return { ok: true, running: true };
  if (session.terms.size >= MAX_TERMINALS) return { error: `At most ${MAX_TERMINALS} terminals can be open. Close one first.` };
  // Keep the size within sensible limits.
  const cols = Math.min(Math.max(Number(d.cols) || 80, 10), 500);
  const rows = Math.min(Math.max(Number(d.rows) || 24, 2), 200);
  const mine = session;
  const emit = (text) => win?.webContents.send('term-data', id, text);
  /** The shell ended: forget it (unless it was already replaced) and tell the screen, unless we're disconnecting. */
  const ended = (self) => {
    if (mine.terms.get(id) === self) mine.terms.delete(id);
    if (!mine.closing) win?.webContents.send('term-exit', id);
  };
  if (kind === 'local') {
    const handle = localTerm.open({ cols, rows, onData: emit, onExit: () => ended(handle) });
    mine.terms.set(id, handle);
    return { ok: true };
  }
  // A shell on the server: an interactive SSH channel with a pseudo-terminal.
  const stream = await new Promise((resolve, reject) => {
    session.conn.shell({ term: 'xterm-256color', cols, rows }, (err, s) => (err ? reject(err) : resolve(s)));
  });
  mine.terms.set(id, stream);
  stream.on('data', (chunk) => emit(chunk.toString('utf8')));
  stream.stderr?.on('data', (chunk) => emit(chunk.toString('utf8')));
  stream.on('close', () => ended(stream));
  return { ok: true };
});

// Keystrokes from the screen (64 KB at most per call).
ipcMain.handle('term-write', (_e, id, data) => {
  if (termOn() && session?.terms.has(id) && typeof data === 'string' && data.length <= 65536) session.terms.get(id).write(data);
});

// The terminal was resized. Both ssh2 streams and localterm handles have setWindow(rows, cols, ...).
ipcMain.handle('term-resize', (_e, id, cols, rows) => {
  if (termOn() && session?.terms.has(id) && Number.isInteger(cols) && Number.isInteger(rows) && cols > 0 && rows > 0) {
    session.terms.get(id).setWindow(rows, cols, 0, 0);
  }
});

// The tab was closed: end its shell.
ipcMain.handle('term-close', (_e, id) => {
  const t = session?.terms.get(id);
  session?.terms.delete(id); // delete first, so the exit isn't reported back to the screen
  try {
    t?.close();
  } catch {
    /* already closed */
  }
});

// =================================================================================================
// CLIPBOARD: COPY AND PASTE FOR THE TERMINAL
//   The sandboxed screen can't reach the clipboard itself, so it asks here.
// =================================================================================================
// Copy / paste for the terminal, through the system clipboard (works in and outside the app)
ipcMain.handle('clipboard-write', (_e, text) => {
  if (typeof text === 'string' && text.length <= 5_000_000) clipboard.writeText(text);
});
ipcMain.handle('clipboard-read', () => clipboard.readText());

// =================================================================================================
// DOWNLOADS: FILES THAT WEB PAGES DOWNLOAD (the download button in the tab bar)
//   Each session the web page tabs use fires 'will-download' when a page starts a download. The file is
//   saved straight to the Downloads folder (with " (1)" added if the name is taken, like a browser), or
//   wherever the user picks in a Save As box for the right-click menu's "Save … as…". Its
//   progress is sent to the screen as 'download' messages for the download button's list.
// =================================================================================================
const downloads = new Map(); // id -> { item: DownloadItem, info: what the screen is sent }
let downloadCount = 0; // makes ids d1, d2, ... (never reused)
const MAX_DOWNLOADS = 30; // finished downloads kept in the list
const askWhere = new Set(); // addresses started by "Save … as…": these show the Save As box
let lastSaveDir = ''; // folder last picked in the Save As box (offered first next time)

/**
 * Download an address and let the user choose where to save it (the right-click menu's "Save … as…").
 * @param {Electron.WebContents} wc the page the address came from
 * @param {string} url
 */
function saveAs(wc, url) {
  askWhere.add(url);
  wc.downloadURL(url);
}

/**
 * A free file path in a folder: name, then "name (1)", "name (2)" ... Downloads still in progress count as taken.
 * @param {string} dir - folder to save in
 * @param {string} name - file name the website suggested
 * @returns {string}
 */
function freeDownloadPath(dir, name) {
  const ext = path.extname(name);
  const base = path.basename(name, ext);
  const busy = new Set([...downloads.values()].filter((d) => d.info.state === 'progressing').map((d) => d.info.path.toLowerCase()));
  let target = path.join(dir, name);
  for (let n = 1; fs.existsSync(target) || busy.has(target.toLowerCase()); n++) target = path.join(dir, `${base} (${n})${ext}`);
  return target;
}

/**
 * What the screen needs to show one download.
 * @param {string} id
 * @param {Electron.DownloadItem} item
 * @returns {{id: string, name: string, path: string, folder: string, received: number, total: number, state: string, paused: boolean}}
 */
function downloadInfo(id, item) {
  const where = item.getSavePath();
  return {
    id,
    name: path.basename(where),
    path: where,
    folder: path.dirname(where),
    received: item.getReceivedBytes(),
    total: item.getTotalBytes(), // 0 when the server doesn't say
    state: item.getState(), // 'progressing' | 'completed' | 'cancelled' | 'interrupted'
    paused: item.isPaused(),
  };
}

/** Show the overall progress of running downloads on the taskbar icon (-1 hides it). */
function updateTaskbar() {
  const running = [...downloads.values()].map((d) => d.info).filter((i) => i.state === 'progressing' && i.total > 0);
  const total = running.reduce((n, i) => n + i.total, 0);
  win?.setProgressBar(total ? running.reduce((n, i) => n + i.received, 0) / total : -1);
}

/** Drop the oldest finished downloads so the list stays short (the files are not touched). */
function trimDownloads() {
  const done = [...downloads.keys()].filter((id) => downloads.get(id).info.state !== 'progressing');
  for (const id of done.slice(0, Math.max(0, done.length - MAX_DOWNLOADS))) downloads.delete(id);
}

/**
 * Report every download one session starts (the web page tabs use three sessions, see app.whenReady).
 * @param {Electron.Session} ses
 */
function watchDownloads(ses) {
  ses.on('will-download', (_event, item) => {
    if (!F.tabs.downloads_button) return; // switched off: Electron asks where to save, as before
    const id = `d${++downloadCount}`;
    // Ask where to save for "Save … as…" (or every time, with tabs.downloads_ask_where); otherwise save
    // straight to Downloads. basename: never trust a folder part in the file name a website suggests.
    const ask = askWhere.delete(item.getURLChain()[0] || item.getURL()) || F.tabs.downloads_ask_where;
    const name = path.basename(item.getFilename()) || 'download';
    if (ask) item.setSaveDialogOptions({ title: 'Save as', defaultPath: freeDownloadPath(lastSaveDir || app.getPath('downloads'), name) });
    else item.setSavePath(freeDownloadPath(app.getPath('downloads'), name));
    /** Send this download's latest state to the screen. */
    const send = () => {
      // Save As box still open (no path yet), or closed with Cancel: nothing to show.
      if (!item.getSavePath()) return;
      if (ask) lastSaveDir = path.dirname(item.getSavePath());
      const info = downloadInfo(id, item);
      downloads.set(id, { item, info });
      win?.webContents.send('download', info);
      updateTaskbar();
    };
    item.on('updated', send);
    item.once('done', () => {
      send();
      trimDownloads();
    });
    send();
  });
}

/**
 * The download with this id, if any.
 * @param {unknown} id
 */
const downloadById = (id) => (typeof id === 'string' ? downloads.get(id) : undefined);

ipcMain.handle('download-cancel', (_e, id) => {
  const d = downloadById(id);
  if (d && d.info.state === 'progressing') d.item.cancel();
});
// Open a finished file with its usual program (like clicking it in a browser's download list).
ipcMain.handle('download-open', async (_e, id) => {
  const d = downloadById(id);
  if (!d || d.info.state !== 'completed') return { error: 'That download is not finished.' };
  const problem = await shell.openPath(d.info.path); // '' when it worked
  return problem ? { error: problem } : { ok: true };
});
// Show the file, selected, in File Explorer / Finder.
ipcMain.handle('download-show', (_e, id) => {
  const d = downloadById(id);
  if (d && d.info.state === 'completed') shell.showItemInFolder(d.info.path);
});
ipcMain.handle('download-folder', () => shell.openPath(app.getPath('downloads')));
// Forget finished downloads (the files themselves stay where they are).
ipcMain.handle('download-clear', () => {
  for (const [id, d] of downloads) if (d.info.state !== 'progressing') downloads.delete(id);
  return [...downloads.values()].map((d) => d.info);
});

// =================================================================================================
// UPDATES: THE "CHECK FOR UPDATES" BUTTON
//   updater.js compares this copy with GitHub and builds the new version; this part asks the user,
//   runs the installer and quits.
// =================================================================================================

let updating = false; // stops two updates running at once

/**
 * Check for an update, ask the user, build it, then run the installer and quit.
 * @returns {Promise<{message: string}>} text to show under the button
 */
async function updateApp() {
  const status = (text) => win?.webContents.send('update-status', text);
  const found = await updater.check(app.isPackaged);
  if (found.state === 'current') return { message: 'You have the latest version.' };

  // Build the text of the "update?" question.
  const notes = [];
  if (found.state === 'unknown') notes.push("This copy can't be compared with GitHub, so the version there may not be newer.");
  else notes.push(`What's new:\n${found.changes.slice(0, 8).map((c) => `- ${c.slice(0, 120)}`).join('\n')}`);
  if (found.dirty) notes.push('This copy has changes that are not on GitHub. The updated app will not include them.');
  notes.push('The update is built on this computer, which takes a few minutes. SSH Portal is then installed and reopened.');
  const answer = await dialog.showMessageBox(win, {
    type: 'question',
    buttons: ['Update', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
    message: found.state === 'unknown' ? 'Install the version on GitHub?' : 'An update is available',
    detail: notes.join('\n\n'),
  });
  if (answer.response !== 0) return { message: 'Update cancelled.' };

  const installer = await updater.build({
    sha: found.latest,
    tempDir: app.getPath('temp'),
    log: path.join(app.getPath('userData'), 'update.log'),
    onStatus: status,
  });

  if (session) {
    // someone connected while it was building
    const ready = await dialog.showMessageBox(win, {
      type: 'question',
      buttons: ['Disconnect and install', 'Not now'],
      defaultId: 1,
      cancelId: 1,
      message: 'The update is ready',
      detail: 'Installing it closes your connection, including any terminals and file copies.',
    });
    if (ready.response !== 0) return { message: 'Update not installed.' };
  }

  // Keep a copy of an edited config.yaml in the data folder, since the installer replaces the app's folder.
  if (app.isPackaged && config.source && !config.source.startsWith(app.getAppPath())) {
    const keep = path.join(app.getPath('userData'), 'config.yaml');
    if (path.resolve(config.source) !== path.resolve(keep)) fs.copyFileSync(config.source, keep);
  }
  status('Installing…');
  // Start the installer on its own (detached), so it keeps running after this app quits.
  await new Promise((resolve, reject) => {
    const p = spawn(installer, [], { detached: true, stdio: 'ignore' });
    p.once('error', reject);
    p.once('spawn', resolve);
    p.unref();
  });
  app.quit(); // the installer replaces the app, then opens the new version
  return { message: 'Installing…' };
}

ipcMain.handle('update-app', async () => {
  if (!F.updates.update_button) return { error: OFF };
  if (process.platform !== 'win32') return { error: 'Updating from the app only works on Windows.' };
  if (updating) return { error: 'An update is already running.' };
  updating = true;
  try {
    return await updateApp();
  } catch (err) {
    return { error: err.message };
  } finally {
    updating = false;
  }
});
// Don't leave a half-finished build running after the app closes.
app.on('will-quit', () => updater.cancel());

// =================================================================================================
// THE WINDOW AND START-UP
//   Creates the one BrowserWindow (sandboxed, with preload.js as its only bridge) once Electron is ready.
// =================================================================================================
/** Create the main window and load the app screen into it. */
function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 860,
    minHeight: 560,
    backgroundColor: palette.bg,
    title: 'SSH Portal',
    icon: path.join(__dirname, '..', 'style', 'icons', 'SSH_Portal_Icon_Sqaure.png'),
    // The app screen gets only window.portal (from preload.js), never Node itself.
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, '..', 'index.html'));
  win.on('resize', layout); // keep the web page sized to the window
  win.on('leave-full-screen', () => {
    if (full) setFull(false); // e.g. the OS took the window out of full screen
  });
}

// Start up: the data folder is only available once Electron is ready.
app.whenReady().then(() => {
  store = createStore(app.getPath('userData'));
  // Downloads from server pages (the default session) and from "+" address tabs (their own sessions).
  const { session } = require('electron');
  for (const ses of [session.defaultSession, session.fromPartition('persist:portal-local'), session.fromPartition('portal-local-temp')]) watchDownloads(ses);
  createWindow();
});
app.on('window-all-closed', () => app.quit());
