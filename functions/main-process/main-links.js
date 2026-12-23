/**
 * @file main-links.js: which web addresses belong to this connection, and opening links.
 *
 * Electron type: MAIN PROCESS (a part of main.js).
 *   Why: The rules use the live SSH connection (state.session) and shell.openExternal, which only the main
 *   process has.
 *
 * Moved out of main.js: "URL CHECKS" and openLink() from "WEB PAGE VIEWS". Used by main-web-views.js,
 * main-page-menu.js and main-connection.js (certificates).
 */

const { shell } = require('electron');
const { state } = require('./main-state');

// =================================================================================================
// URL CHECKS: DOES A WEB ADDRESS BELONG TO THIS CONNECTION?
//   Used by the link rules and the certificate rule to tell the server's own pages from other websites.
//   openLink() applies the link rule: allowed addresses open in the tab, other websites in the normal browser.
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
  if (!state.session) return false;
  if (u.hostname === state.session.host) return true;
  return u.hostname === '127.0.0.1' && state.session.tunnelPorts.has(Number(u.port));
}

/**
 * The "site" an address belongs to, for deciding when an address tab has moved to a different site:
 * the host and port for IP addresses and localhost, otherwise the last two parts of the name (three for
 * names like example.com.au). So www.example.com and mail.example.com are the same site.
 * The same rule is in renderer-address-tabs.js (siteOf).
 * @param {string} url
 * @returns {string} e.g. "example.com" or "192.168.0.10:8080"; '' if it isn't a web address
 */
function siteKey(url) {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return '';
    const h = u.hostname;
    if (h === 'localhost' || /^[\d.]+$/.test(h) || h.includes(':') || !h.includes('.')) return u.host;
    const parts = h.split('.');
    const short = /^(co|com|net|org|gov|edu|ac)$/.test(parts[parts.length - 2]) && parts[parts.length - 1].length === 2;
    return parts.slice(short ? -3 : -2).join('.');
  } catch {
    return '';
  }
}

/**
 * Ask the screen before an address tab moves to a different site, so it can ask about site data first
 * (see renderer-address-tabs.js). The screen loads the address itself afterwards with localNavigate.
 * @param {{id: string, local?: boolean, site?: string}} page the tab
 * @param {string} url where it is going
 * @returns {boolean} true if the screen was asked (the caller must not load the address)
 */
function askBeforeNewSite(page, url) {
  if (!page.local || !page.site || siteKey(url) === page.site) return false;
  state.win?.webContents.send('local-leaving', page.id, url);
  return true;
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
    if (page.local && /^https?:$/.test(u.protocol) && askBeforeNewSite(page, url)) return; // another site: ask first
    if (isOwn(u) || (page.local && /^https?:$/.test(u.protocol))) wc.loadURL(url);
    else if (u.protocol === 'http:' || u.protocol === 'https:') shell.openExternal(url);
  } catch {
    /* ignore bad URLs */
  }
}

module.exports = { effectivePort, isOwn, openLink, siteKey, askBeforeNewSite };
