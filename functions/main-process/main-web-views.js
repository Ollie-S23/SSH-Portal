/**
 * @file main-web-views.js: the web page tabs: one sandboxed Chromium view per tab, full screen, reload.
 *
 * Electron type: MAIN PROCESS (a part of main.js).
 *   Why: Only the main process can create WebContentsView objects and place them in the window.
 *
 * Moved out of main.js: "PAGE COLOURS AND THE ERROR PAGE", "WEB PAGE VIEWS" and "TAB BAR CONTROLS"
 * (switch tab, full screen, reload).
 */

const { WebContentsView, ipcMain, shell } = require('electron');
const { state, F } = require('./main-state');
const { isOwn, openLink, siteKey, askBeforeNewSite } = require('./main-links');
const { showPageMenu } = require('./main-page-menu');

// =================================================================================================
// PAGE COLOURS AND THE "COULDN'T OPEN" ERROR PAGE
//   Colours for the window background and for the page shown when a web page fails to load.
//   renderer-themes.js sends them from the active theme (see 'set-theme' below).
// =================================================================================================
// Colours for the pages this process draws itself (window background, page-load error screens).
// renderer-themes.js reads them from the active theme and sends them here, so they always match.
// The starting values (the default theme) are state.palette in main-state.js.
/** A #hex, rgb() or rgba() colour, the only forms accepted from the screen. */
const COLOR_RE = /^(#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*[0-9.]+\s*)?\))$/;

/**
 * Build a small error page (as a data: URL) for a tab whose page failed to load.
 * @param {{name: string, url: string, local?: boolean}} page - the tab
 * @param {string} detail - Chromium's error description
 * @returns {string} a data: URL
 */
function errorPage(page, detail) {
  // Escape text placed into the HTML so a page name or error can't inject markup.
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const c = state.palette;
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
// Must match the height of #bar in style.css.
const BAR_HEIGHT = 44;
const FULL_STRIP = 6; // thin clickable strip kept at the top in full screen

/** Size the visible web page to fill the window below the tab bar (or below the thin strip in full screen). */
function layout() {
  if (!state.win || !state.currentId || !state.views[state.currentId]) return;
  const { width, height } = state.win.getContentBounds();
  const top = state.full ? FULL_STRIP : BAR_HEIGHT;
  state.views[state.currentId].setBounds({ x: 0, y: top, width, height: height - top });
}

/**
 * Get the web view for a tab, creating and loading it the first time.
 * @param {{id: string, url: string, name: string, local?: boolean, remember?: boolean}} page
 * @returns {WebContentsView}
 */
function ensureView(page) {
  if (state.views[page.id]) return state.views[page.id];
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
      // An address tab moving to a different site: stop, and let the screen ask about site data first.
      if (page.local && /^https?:$/.test(u.protocol) && askBeforeNewSite(page, url)) return event.preventDefault();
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
    const report = (_e, url) => state.win?.webContents.send('local-url', page.id, url);
    // A redirect can also change the site (it can't be stopped first); remember where the tab is now.
    wc.on('did-navigate', (e, url) => {
      if (siteKey(url)) Object.assign(page, { url, site: siteKey(url) });
      report(e, url);
    });
    wc.on('did-navigate-in-page', report);
  }

  // Right-click menu (Electron shows none by default): save/copy images, copy links, cut/copy/paste.
  wc.on('context-menu', (_e, params) => showPageMenu(wc, page, params));

  // Esc leaves full screen (the page itself never sees it while in full screen)
  wc.on('before-input-event', (event, input) => {
    if (state.full && input.type === 'keyDown' && input.key === 'Escape') {
      event.preventDefault();
      setFull(false);
    }
  });

  state.win.contentView.addChildView(view);
  wc.loadURL(page.url);
  state.views[page.id] = view;
  return view;
}

/**
 * Close a tab's web view. The next ensureView() for that tab makes a new one, e.g. in the other storage
 * partition after "Remember site data" changes.
 * @param {string} id
 */
function dropView(id) {
  const view = state.views[id];
  if (!view) return;
  state.win.contentView.removeChildView(view);
  view.webContents.close();
  delete state.views[id];
}

/**
 * Enter or leave full screen for the current web page.
 * @param {boolean} on
 * @returns {boolean} whether the app is now in full screen
 */
function setFull(on) {
  on = Boolean(on) && F.tabs.fullscreen_button && Boolean(state.currentId); // only a web page can go full screen
  if (on === state.full) return state.full;
  state.full = on;
  if (state.win) {
    state.win.setFullScreen(on);
    layout();
    state.win.webContents.send('fullscreen-changed', on); // the screen hides its tab bar
  }
  return state.full;
}

/**
 * Show one tab: a web page (its view is made visible) or a tool ("tool:..." ids hide every web page).
 * @param {string} id
 * @returns {boolean} false if there is no such page
 */
function showTab(id) {
  if (state.full) setFull(false);
  if (String(id).startsWith('tool:')) {
    // Files and Terminal are drawn by the app screen itself, so hide every web page behind it.
    for (const v of Object.values(state.views)) v.setVisible(false);
    state.currentId = null;
    return true;
  }
  const page = state.session?.pages.find((p) => p.id === id);
  if (!page) return false;
  const view = ensureView(page);
  for (const [otherId, v] of Object.entries(state.views)) v.setVisible(otherId === id);
  state.currentId = id;
  layout();
  return true;
}

// =================================================================================================
// REGISTER: CONNECT THIS PART TO THE APP SCREEN
//   main.js calls register() once at start-up. It adds the ipcMain handlers that answer window.portal
//   (see preload.js) and any app events this part needs.
// =================================================================================================
/** Add this part's ipcMain handlers and app events. Called once by main.js. */
function register() {
  // ---- PAGE COLOURS AND THE "COULDN'T OPEN" ERROR PAGE ----
  // The screen sends the active theme's colours; check every one before using it.
  ipcMain.handle('set-theme', (_e, colors) => {
    const next = {};
    for (const key of ['bg', 'text', 'accent', 'danger']) {
      if (typeof colors?.[key] !== 'string' || !COLOR_RE.test(colors[key])) return; // ignore anything odd
      next[key] = colors[key];
    }
    state.palette = next;
    state.win.setBackgroundColor(state.palette.bg); // shown while pages load or resize
  });

  // ===============================================================================================
  // TAB BAR CONTROLS: SWITCH TAB, FULL SCREEN, RELOAD (Disconnect is in main-connection.js)
  // ===============================================================================================
  ipcMain.handle('select-tab', (_e, id) => showTab(id));
  ipcMain.handle('set-fullscreen', (_e, on) => setFull(on));

  // Reload the web page on screen, skipping the cache.
  ipcMain.handle('reload', () => {
    if (!F.tabs.reload_button) return;
    if (state.currentId && state.views[state.currentId]) state.views[state.currentId].webContents.reloadIgnoringCache();
  });
}

module.exports = { register, layout, ensureView, setFull, showTab, dropView };
