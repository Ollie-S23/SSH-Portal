/**
 * @file renderer.js: the code behind the app screen (index.html), and where it starts.
 *
 * Electron type: RENDERER PROCESS (app screen script, loaded by the last <script> tag in index.html).
 *   Why: It draws and drives the interface (DOM, forms, tabs), which is the renderer's job. The page is sandboxed,
 *   so it has no Node access and asks the main process for everything through window.portal (see preload.js).
 *
 * The screen's code is split by job into the renderer-*.js files next to this one (connect form, tab bar,
 * themes, downloads ...), which index.html loads first. This file puts them together: it calls each part's
 * init...() to hook up its buttons and messages, then loads the settings, themes and connections.
 */

// =================================================================================================
// THE PARTS OF THE APP SCREEN
//   Each init...() adds that part's event listeners (clicks, typing) and its window.portal.on...() listeners.
//   The functions are defined in the renderer-*.js files. Called in this order so listeners on the same
//   element (e.g. the document's click and Escape handlers) run in the same order as before the split.
// =================================================================================================
initAddressTabs(); // renderer-address-tabs.js: the address box
initThemes(); // renderer-themes.js: theme dropdown and manager
initUpdates(); // renderer-updates.js: "Check for updates"
initConnectButtons(); // renderer-connect-buttons.js: Connect, New, presets, Browse, Save, Save as copy
initConnectForm(); // renderer-connect-form.js: password show / hide
initDownloads(); // renderer-downloads.js: the download button and list
initCog(); // renderer-cog.js: reload, full screen, theme, disconnect, lost connection

// =================================================================================================
// START-UP: LOAD SETTINGS, THEMES AND CONNECTIONS
// =================================================================================================
// Load the settings, themes and connections, then fill the form with the most recently used connection.
(async () => {
  const config = await window.portal.getConfig();
  features = config.features;
  applyConfig();
  await refreshThemes();
  // Fill the presets drop-down; option values are indexes into PRESETS.
  $('preset').add(new Option('+ Add preset…', ''));
  PRESETS.forEach((p, i) => $('preset').add(new Option(`${p.name} (${p.scheme} ${p.port})`, String(i))));
  connections = (await window.portal.getState()).connections;
  renderLists();
  const last = [...connections].sort((a, b) => b.lastUsed - a.lastUsed)[0];
  fillForm(last);
  // Problems found in config.yaml are shown under the form.
  if (config.warnings.length) setStatus(config.warnings.join('\n'), 'error');
})();
