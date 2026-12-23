/**
 * @file renderer-address-tabs.js: the "+" button and the address box for address tabs.
 *
 * Electron type: RENDERER PROCESS (app screen script, a part of renderer.js).
 *   Why: It draws and drives part of the interface, which is the renderer's job. Like renderer.js it is
 *   sandboxed and asks the main process for everything through window.portal. index.html loads it with a
 *   <script> tag before renderer.js; classic scripts on one page share one global scope, so its top-level
 *   names (functions, state) are visible to the other renderer-*.js files and renderer.js.
 *
 * Moved out of renderer.js: "ADDRESS TABS". renderer.js calls initAddressTabs() once at start-up.
 */

// =================================================================================================
// ADDRESS TABS: THE "+" BUTTON AND THE ADDRESS BOX
//   Any web address, opened in a tab on this computer (not through the server).
// =================================================================================================
// Web pages are native views drawn over the window, so hide them while a dialog is open.
/** Bring back the web page that was showing before a dialog or menu hid it. */
const restoreView = () => (activeTabId ? window.portal.selectTab(activeTabId) : null);

/** The "+" button: ask for an address and open it in a new tab. */
async function addAddressTab() {
  await window.portal.selectTab('tool:menu'); // hide web pages so the dialog is visible
  // "Remind URL on start" off: only ask for the address, and use the default choice from the settings menu.
  if (!remindOnStart()) {
    const address = await Tools.ask('Open an address', 'Type a web address, e.g. 192.168.0.154:9090 or example.com. It opens in a tab on this computer, not through the server.', '', 'Open');
    if (!address || !address.trim()) return restoreView();
    return openAddressTab(address, startDefault());
  }
  const answer = await Tools.askCheck(
    'Open an address',
    'Type a web address, e.g. 192.168.0.154:9090 or example.com. It opens in a tab on this computer, not through the server.',
    '',
    'Open',
    'Remember site data (stay signed in next time)',
    features.tabs.remember_site_data,
    // While typing, say whether this site already has remembered data.
    async (address) => ((await window.portal.siteDataKnown(address)) ? 'This page has been previously remembered. If it is unticked it will forget.' : ''),
  );
  if (!answer || !answer.value.trim()) return restoreView();
  return openAddressTab(answer.value, answer.checked);
}

/**
 * Open an address in a new tab and show it.
 * @param {string} address - what was typed
 * @param {boolean} remember - whether to remember the site's data
 */
async function openAddressTab(address, remember) {
  const r = await window.portal.newLocalTab(address, remember);
  if (r.error) {
    await Tools.confirm("Can't open that", r.error, 'OK');
    return restoreView();
  }
  tabs.push({ id: r.page.id, name: r.page.name, url: r.page.url, site: siteOf(r.page.url), remember: r.page.remember, local: true });
  await window.portal.selectTab(r.page.id);
  Tools.hide();
  renderTabs(r.page.id);
}

/**
 * Close a tab opened with "+", and if it was showing, swap to another tab.
 * With "Remind me every time about tab saving on address change or close" on, it first confirms whether the site's data is remembered.
 * @param {object} t - the tab
 */
async function closeLocalTab(t) {
  if (remindTabSaving()) {
    await window.portal.selectTab('tool:menu'); // dialogs are drawn under web pages
    const ok = await confirmLeaving(t, 'close');
    if (!ok) return restoreView();
  }
  await window.portal.closeLocalTab(t.id);
  tabs = tabs.filter((x) => x !== t);
  if (activeTabId !== t.id) return renderTabs(activeTabId);
  // Prefer the first server web page, otherwise the first tab of any kind.
  const next = tabs.find((x) => !x.tool && !x.local) || tabs[0];
  if (next) await window.portal.selectTab(next.id);
  if (next?.tool) Tools.show(next.tool);
  else Tools.hide();
  renderTabs(next?.id ?? null);
}

// =================================================================================================
// REMEMBERING SITE DATA IN ADDRESS TABS
//   Each "+" tab either remembers its site's data (cookies, sign-ins) on this computer or forgets it when the
//   app closes. With "Remind URL on start" (settings cog, on by default) the choice is asked whenever a tab
//   opens an address or moves to a different site; off, the default chosen there (Remember or Forget) is used.
//   With "Remind me every time about tab saving on address change or close" (on by default) it is also
//   confirmed before leaving a site or closing the tab. The button next to the address box changes it any time.
// =================================================================================================
const REMIND_KEY = 'remind-tab-saving'; // localStorage keys for the cog menu settings
const START_KEY = 'remind-url-on-start';
const DEFAULT_KEY = 'tab-saving-default';

/**
 * Read a setting kept in localStorage.
 * @param {string} key
 * @param {string} fallback - used when nothing is saved (or storage can't be read)
 * @returns {string}
 */
function readSetting(key, fallback) {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

/**
 * Save a setting in localStorage.
 * @param {string} key
 * @param {string} value
 */
function saveSetting(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* not saved; it stays as it is for this session */
  }
}

/**
 * "Remind URL on start" (settings cog, on by default): ask "Remember this site?" when a tab opens an address
 * or moves to a different site. Off: the default below is used without asking.
 * @returns {boolean}
 */
const remindOnStart = () => readSetting(START_KEY, 'on') !== 'off';
/** @param {boolean} on */
const setRemindOnStart = (on) => saveSetting(START_KEY, on ? 'on' : 'off');

/**
 * The choice used without asking when "Remind URL on start" is off: true for "Remember", false for "Forget".
 * Until it is set, it follows tabs.remember_site_data in config.yaml.
 * @returns {boolean}
 */
const startDefault = () => readSetting(DEFAULT_KEY, features?.tabs.remember_site_data === false ? 'forget' : 'remember') === 'remember';
/** @param {'remember'|'forget'} value */
const setStartDefault = (value) => saveSetting(DEFAULT_KEY, value);

/**
 * "Remind me every time about tab saving on address change or close": confirm the remember choice before
 * leaving a site or closing an address tab (on by default).
 * @returns {boolean}
 */
function remindTabSaving() {
  return readSetting(REMIND_KEY, 'on') !== 'off';
}

/**
 * Turn "Remind me every time about tab saving on address change or close" on or off.
 * @param {boolean} on
 */
function setRemindTabSaving(on) {
  saveSetting(REMIND_KEY, on ? 'on' : 'off');
}

/**
 * The site an address belongs to: host and port for IP addresses and localhost, otherwise the last two parts
 * of the name (three for names like example.com.au). Same rule as siteKey() in main-links.js.
 * @param {string} url
 * @returns {string} e.g. "example.com"; '' if it isn't a web address
 */
function siteOf(url) {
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

/** Show the "Remember site data" button next to the address box, for the address tab on screen. */
function renderRememberBtn() {
  const t = tabs.find((x) => x.id === activeTabId);
  const btn = $('site-remember');
  btn.hidden = !t?.local;
  if (!t?.local) return;
  btn.textContent = t.remember ? 'Remembered' : 'Not remembered';
  btn.classList.toggle('on', Boolean(t.remember));
  btn.setAttribute('aria-pressed', String(Boolean(t.remember)));
  btn.title = t.remember
    ? `Site data for ${t.url} is kept on this computer, so you stay signed in. Click to forget it.`
    : `Site data for ${t.url} is forgotten when the app closes. Click to remember it.`;
}

/**
 * Ask whether to remember site data for an address a tab is moving to.
 * @param {string} url - the full address
 * @param {boolean} known - whether that site has remembered data from before
 * @param {string} ok - the OK button's label
 * @returns {Promise<boolean|null>} the answer, or null if cancelled
 */
async function askRemember(url, known, ok) {
  if (!remindOnStart()) return startDefault(); // "Remind URL on start" off: use the default without asking
  const answer = await Tools.confirmCheck(
    'Remember this site?',
    `${url}\n\nRemembering keeps this site's cookies and sign-ins on this computer, so you stay signed in next time. ` +
      'Otherwise they are forgotten when the app closes.' +
      (known ? '\n\nThis site has been remembered before. Unticking forgets that data.' : ''),
    ok,
    `Remember site data for ${siteOf(url)}`,
    known || features.tabs.remember_site_data,
  );
  return answer ? answer.checked : null;
}

/**
 * Before a tab leaves a site or is closed: confirm (or change) whether that site's data is remembered.
 * @param {object} t - the tab
 * @param {'leave'|'close'} why
 * @returns {Promise<boolean>} false if the user cancelled (stay on the page / keep the tab)
 */
async function confirmLeaving(t, why) {
  const answer = await Tools.confirmCheck(
    why === 'close' ? 'Close this tab?' : 'Leave this site?',
    `${t.url}\n\n` +
      (t.remember
        ? "This site's data is remembered on this computer, so you stay signed in next time."
        : "This site's data will be forgotten when the app closes.") +
      ' Change the tick to change that.\n\nTurn these reminders off with "Remind me every time about tab saving on address change or close" in the settings menu.',
    why === 'close' ? 'Close tab' : 'Continue',
    `Remember site data for ${siteOf(t.url)}`,
    Boolean(t.remember),
  );
  if (!answer) return false;
  if (answer.checked !== Boolean(t.remember)) await window.portal.localKeepSite(t.url, answer.checked);
  return true;
}

/**
 * Move an address tab to a new address (typed, or a link to another site). For a different site it first
 * confirms the old site's choice (if reminders are on) and asks whether to remember the new one.
 * @param {object} t - the tab
 * @param {string} input - what was typed, or where a link leads
 * @returns {Promise<{url?: string, error?: string, cancelled?: boolean}>}
 */
async function goTo(t, input) {
  const r = await window.portal.localResolve(input);
  if (r.error) return r;
  let remember; // undefined: same site, keep the tab's choice
  if (r.site !== t.site) {
    t.busy = true; // ignore further "leaving" messages from this tab while asking
    await window.portal.selectTab('tool:menu'); // dialogs are drawn under web pages
    try {
      if (remindTabSaving() && !(await confirmLeaving(t, 'leave'))) return { cancelled: true };
      remember = await askRemember(r.url, r.known, 'Open');
      if (remember === null) return { cancelled: true };
    } finally {
      t.busy = false;
      await restoreView();
    }
  }
  const nav = await window.portal.localNavigate(t.id, r.url, remember);
  if (nav.url) {
    Object.assign(t, { url: nav.url, site: siteOf(nav.url), name: siteOf(nav.url) || t.name, remember: nav.remember });
    renderTabs(activeTabId);
  }
  return nav;
}

// =================================================================================================
// INIT: CONNECT THIS PART TO THE PAGE
//   renderer.js calls initAddressTabs() once at start-up. It adds this part's event listeners (clicks,
//   typing) and its window.portal.on...() listeners for messages from the main process.
// =================================================================================================
/** Add this part's event listeners. Called once by renderer.js. */
function initAddressTabs() {
  // ---- ADDRESS TABS: THE "+" BUTTON AND THE ADDRESS BOX ----
  // Typing a new address in the address box and pressing Enter loads it in the current tab.
  $('local-url').addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return;
    const t = tabs.find((x) => x.id === activeTabId);
    if (!t) return;
    const r = await goTo(t, $('local-url').value);
    if (r.cancelled) {
      $('local-url').value = t.url; // stayed on the page
      return;
    }
    // Mark the box red with the error as a tooltip if the address was refused.
    $('local-url').classList.toggle('bad', Boolean(r.error));
    $('local-url').title = r.error || '';
    if (r.url) {
      $('local-url').value = r.url;
      $('local-url').blur();
    }
  });
  // A link or the page itself wants to go to a different site: main-links.js stopped it so we can ask first.
  window.portal.onLocalLeaving(async (id, url) => {
    const t = tabs.find((x) => x.id === id);
    if (!t || t.busy) return;
    await goTo(t, url);
    if (id === activeTabId) $('local-url').value = t.url;
  });
  // The "Remembered / Not remembered" button: change the choice for the site on screen.
  $('site-remember').addEventListener('click', async () => {
    const t = tabs.find((x) => x.id === activeTabId);
    if (!t?.local) return;
    const r = await window.portal.localSetRemember(t.id, !t.remember);
    if (typeof r.remember === 'boolean') t.remember = r.remember;
    renderRememberBtn();
  });
  // The page moved to a new address by itself (a link or redirect): keep the address box up to date.
  window.portal.onLocalUrl(async (id, url) => {
    const t = tabs.find((x) => x.id === id);
    if (!t) return;
    t.url = url;
    // Don't overwrite what the user is typing.
    if (id === activeTabId && document.activeElement !== $('local-url')) $('local-url').value = url;
    if (id === activeTabId) renderRememberBtn();
    // A redirect landed on a different site (it couldn't be stopped first): ask about the new site now.
    const site = siteOf(url);
    if (!site || site === t.site || t.busy) return;
    t.site = site;
    t.name = site;
    renderTabs(activeTabId);
    t.busy = true;
    await window.portal.selectTab('tool:menu');
    try {
      const { known } = await window.portal.localResolve(url);
      const remember = await askRemember(url, known, 'OK');
      if (remember !== null && remember !== t.remember) {
        const r = await window.portal.localSetRemember(t.id, remember);
        if (typeof r.remember === 'boolean') t.remember = r.remember;
      }
    } finally {
      t.busy = false;
      await restoreView();
      renderRememberBtn();
    }
  });
}
