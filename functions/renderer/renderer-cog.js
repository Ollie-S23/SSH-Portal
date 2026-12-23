/**
 * @file renderer-cog.js: the settings cog menu: reload, full screen, theme, disconnect.
 *
 * Electron type: RENDERER PROCESS (app screen script, a part of renderer.js).
 *   Why: It draws and drives part of the interface, which is the renderer's job. Like renderer.js it is
 *   sandboxed and asks the main process for everything through window.portal. index.html loads it with a
 *   <script> tag before renderer.js; classic scripts on one page share one global scope, so its top-level
 *   names (functions, state) are visible to the other renderer-*.js files and renderer.js.
 *
 * Moved out of renderer.js: "SETTINGS COG". renderer.js calls initCog() once at start-up.
 */

// =================================================================================================
// SETTINGS COG: RELOAD, FULL SCREEN, THEME, DISCONNECT
//   Web pages are drawn above the HTML, so they are hidden while the menu is open and shown again after.
// =================================================================================================
// Settings cog. Web pages are native views drawn over the window, so they are hidden while the menu
// is open (otherwise they would cover it) and brought back when it closes.
/**
 * Open or close the settings cog menu.
 * @param {boolean} open
 */
function setCog(open) {
  if (open === !$('cog-menu').hidden) return; // already in that state
  $('cog-menu').hidden = !open;
  $('cog-btn').setAttribute('aria-expanded', String(open));
  if (open) {
    $('cog-default').value = startDefault() ? 'remember' : 'forget'; // config.yaml is loaded by now
    window.portal.selectTab('tool:menu');
  }
  else if (activeTabId && $('dl-menu').hidden) window.portal.selectTab(activeTabId); // keep pages hidden if the download list is open
}

// =================================================================================================
// INIT: CONNECT THIS PART TO THE PAGE
//   renderer.js calls initCog() once at start-up. It adds this part's event listeners (clicks,
//   typing) and its window.portal.on...() listeners for messages from the main process.
// =================================================================================================
/** Add this part's event listeners. Called once by renderer.js. */
function initCog() {
  // ---- SETTINGS COG: RELOAD, FULL SCREEN, THEME, DISCONNECT ----
  $('cog-btn').addEventListener('click', (e) => {
    e.stopPropagation(); // stop the document click handler below closing it again
    setCog($('cog-menu').hidden);
  });
  // Clicking outside the menu, or pressing Escape, closes it.
  document.addEventListener('click', (e) => {
    if (!$('cog-menu').hidden && !$('cog-menu').contains(e.target)) setCog(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      setCog(false);
      setDownloads(false);
    }
  });
  $('cog-theme').addEventListener('change', () => applyTheme($('cog-theme').value));
  // Confirm "Remember site data" before leaving a site or closing an address tab (renderer-address-tabs.js).
  $('cog-remind').checked = remindTabSaving();
  $('cog-remind').addEventListener('change', () => setRemindTabSaving($('cog-remind').checked));
  // "Remind URL on start": ask "Remember this site?" for each new site; off shows the default to use instead.
  const showDefault = () => ($('cog-default-label').hidden = $('cog-start').checked);
  $('cog-start').checked = remindOnStart();
  $('cog-default').value = startDefault() ? 'remember' : 'forget';
  showDefault();
  $('cog-start').addEventListener('change', () => {
    setRemindOnStart($('cog-start').checked);
    showDefault();
  });
  $('cog-default').addEventListener('change', () => setStartDefault($('cog-default').value));

  // Full screen: main-web-views.js hides the tab bar and tells us when it starts and ends.
  window.portal.onFullscreen((on) => {
    document.body.classList.toggle('fs', on);
    $('fs-strip').hidden = !on; // a thin strip at the top to leave full screen
  });
  $('fullscreen-btn').addEventListener('click', () => {
    $('cog-menu').hidden = true;
    $('cog-btn').setAttribute('aria-expanded', 'false');
    // main-web-views.js shows the page again itself; it refuses on Files / Terminal (only web pages go full screen)
    window.portal.selectTab(activeTabId).then(() => window.portal.setFullscreen(true));
  });
  $('fs-strip').addEventListener('click', () => window.portal.setFullscreen(false));

  $('reload-btn').addEventListener('click', () => {
    setCog(false);
    window.portal.reload();
  });
  $('disconnect-btn').addEventListener('click', async () => {
    $('cog-menu').hidden = true;
    await window.portal.disconnect();
    showConnectScreen();
  });
  // The SSH connection dropped on its own.
  window.portal.onLost((message) => showConnectScreen(`Failed: ${message}`, 'error'));
}
