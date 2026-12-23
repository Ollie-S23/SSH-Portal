/**
 * @file main-address-tabs.js: the "+" address tabs (any website, opened from this computer).
 *
 * Electron type: MAIN PROCESS (a part of main.js).
 *   Why: They are web views with their own storage (Electron sessions and cookies), which only the main
 *   process can manage.
 *
 * Moved out of main.js: "ADDRESS TABS".
 */

const { ipcMain, session } = require('electron');
const { state, F, OFF } = require('./main-state');
const { siteKey } = require('./main-links');
const { ensureView, showTab, dropView } = require('./main-web-views');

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
const localPage = (id) => state.session?.pages.find((p) => p.local && p.id === id);

/** The storage of remembered address tabs (kept on disk). */
const keptStorage = () => session.fromPartition('persist:portal-local');
/** The storage of address tabs that aren't remembered (in memory, gone when the app closes). */
const tempStorage = () => session.fromPartition('portal-local-temp');

/**
 * Whether a cookie belongs to a site. Cookies can belong to a parent or sub-domain, so compare both ways.
 * @param {Electron.Cookie} c
 * @param {string} hostname
 * @returns {boolean}
 */
function cookieFor(c, hostname) {
  const d = c.domain.replace(/^\./, '');
  return hostname === d || hostname.endsWith(`.${d}`) || d.endsWith(`.${hostname}`);
}

// Opening an address with "Remember site data" unticked also forgets anything saved earlier for that site.
/**
 * Delete the cookies and storage kept on disk for a site.
 * @param {string} url
 * @returns {Promise<void>}
 */
async function forgetSiteData(url) {
  try {
    const u = new URL(url);
    const ses = keptStorage();
    await ses.clearStorageData({ origin: u.origin });
    for (const c of await ses.cookies.get({})) {
      if (cookieFor(c, u.hostname)) await ses.cookies.remove(`${c.secure ? 'https' : 'http'}://${c.domain.replace(/^\./, '')}${c.path}`, c.name);
    }
  } catch {
    /* best effort */
  }
}

/**
 * Copy a site's cookies from one storage to the other, so changing "Remember site data" keeps you signed in.
 * (Cookies hold sign-ins; other site storage isn't copied.)
 * @param {Electron.Session} from
 * @param {Electron.Session} to
 * @param {string} url - an address on the site
 * @returns {Promise<void>}
 */
async function copySiteCookies(from, to, url) {
  try {
    const { hostname } = new URL(url);
    for (const c of await from.cookies.get({})) {
      if (!cookieFor(c, hostname)) continue;
      const domain = c.domain.replace(/^\./, '');
      await to.cookies
        .set({
          url: `${c.secure ? 'https' : 'http'}://${domain}${c.path}`,
          name: c.name,
          value: c.value,
          ...(c.hostOnly ? {} : { domain: c.domain }),
          path: c.path,
          secure: c.secure,
          httpOnly: c.httpOnly,
          ...(c.expirationDate ? { expirationDate: c.expirationDate } : {}),
          ...(c.sameSite && c.sameSite !== 'unspecified' ? { sameSite: c.sameSite } : {}),
        })
        .catch(() => {}); // skip any cookie the other storage refuses
    }
  } catch {
    /* best effort */
  }
}

/**
 * Has this address saved cookies from an earlier "remembered" visit? (so the questions can say so)
 * @param {string} url
 * @returns {Promise<boolean>}
 */
async function siteDataKnown(url) {
  try {
    const { hostname } = new URL(url);
    return (await keptStorage().cookies.get({})).some((c) => cookieFor(c, hostname));
  } catch {
    return false;
  }
}

/**
 * Switch a tab between the kept and the temporary storage: its web view is closed and made again in the
 * other storage (see ensureView), at the address given.
 * @param {object} page - the address tab
 * @param {boolean} remember
 * @param {string} url
 */
function switchStorage(page, remember, url) {
  Object.assign(page, { remember, url, site: siteKey(url) });
  dropView(page.id);
  if (state.currentId === page.id) showTab(page.id); // on screen: make the new view straight away
}

// =================================================================================================
// REGISTER: CONNECT THIS PART TO THE APP SCREEN
//   main.js calls register() once at start-up. It adds the ipcMain handlers that answer window.portal
//   (see preload.js) and any app events this part needs.
// =================================================================================================
/** Add this part's ipcMain handlers and app events. Called once by main.js. */
function register() {
  // ---- ADDRESS TABS: THE "+" BUTTON (ANY WEBSITE, OPENED FROM THIS COMPUTER, NOT THROUGH THE SERVER) ----
  // Has this address got saved cookies from an earlier "remembered" visit? (so the prompt can say so)
  ipcMain.handle('site-data-known', async (_e, input) => {
    const url = normalizeUrl(input);
    return url ? siteDataKnown(url) : false;
  });

  // The full address for what was typed, and whether that site has remembered data. The screen uses it to
  // decide whether the tab is moving to a different site before asking about site data.
  ipcMain.handle('local-resolve', async (_e, input) => {
    const url = normalizeUrl(input);
    if (!url) return { error: BAD_ADDRESS };
    return { url, site: siteKey(url), known: await siteDataKnown(url) };
  });

  // The "Remember site data" button next to the address box: change it for the site the tab is showing.
  // Its cookies are copied to the other storage first, so you stay signed in.
  ipcMain.handle('local-set-remember', async (_e, id, remember) => {
    const page = localPage(id);
    if (!page || typeof remember !== 'boolean') return { error: 'That tab is closed.' };
    if (remember === page.remember) return { remember };
    const now = state.views[id]?.webContents.getURL();
    const url = siteKey(now) ? now : page.url;
    await copySiteCookies(remember ? tempStorage() : keptStorage(), remember ? keptStorage() : tempStorage(), url);
    if (!remember) await forgetSiteData(url);
    switchStorage(page, remember, url);
    return { remember };
  });

  // Leaving a site, or closing its tab, after the user changed their mind about remembering it: keep its
  // cookies on disk (copied from the temporary storage) or forget them.
  ipcMain.handle('local-keep-site', async (_e, input, remember) => {
    const url = normalizeUrl(input);
    if (!url || typeof remember !== 'boolean') return { error: BAD_ADDRESS };
    if (remember) await copySiteCookies(tempStorage(), keptStorage(), url);
    else await forgetSiteData(url);
    return { ok: true };
  });

  // Open a new address tab. Its view is created when the screen selects it.
  ipcMain.handle('new-local-tab', async (_e, input, remember) => {
    if (!F.tabs.new_tab_button || !state.session) return { error: OFF };
    if (state.session.pages.filter((p) => p.local).length >= MAX_LOCAL_TABS) return { error: `Up to ${MAX_LOCAL_TABS} address tabs at once.` };
    const url = normalizeUrl(input);
    if (!url) return { error: BAD_ADDRESS };
    const keep = typeof remember === 'boolean' ? remember : F.tabs.remember_site_data;
    if (!keep) await forgetSiteData(url);
    const page = { id: `l${++localCount}`, name: new URL(url).host, url, site: siteKey(url), local: true, remember: keep };
    state.session.pages.push(page);
    return { page: { id: page.id, name: page.name, url: page.url, site: page.site, remember: keep } };
  });

  ipcMain.handle('close-local-tab', (_e, id) => {
    const page = localPage(id);
    if (!page) return false;
    dropView(id);
    state.session.pages = state.session.pages.filter((p) => p !== page);
    if (state.currentId === id) state.currentId = null;
    return true;
  });

  // Load a new address in an existing address tab. remember (optional) is the answer to "Remember site data?"
  // for a new site: unticked forgets what was kept for it before, and a change moves the tab to the other storage.
  ipcMain.handle('local-navigate', async (_e, id, input, remember) => {
    const page = localPage(id);
    if (!page) return { error: 'That tab is closed.' };
    const url = normalizeUrl(input);
    if (!url) return { error: BAD_ADDRESS };
    if (remember === false) await forgetSiteData(url);
    if (typeof remember === 'boolean' && remember !== page.remember) {
      switchStorage(page, remember, url); // the new view loads url (now, or when the tab is next selected)
      return { url, remember };
    }
    Object.assign(page, { url, site: siteKey(url) });
    ensureView(page).webContents.loadURL(url);
    return { url, remember: page.remember };
  });
}

module.exports = { register };
