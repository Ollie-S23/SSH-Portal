/**
 * @file renderer-updates.js: the "Check for updates" button.
 *
 * Electron type: RENDERER PROCESS (app screen script, a part of renderer.js).
 *   Why: It draws and drives part of the interface, which is the renderer's job. Like renderer.js it is
 *   sandboxed and asks the main process for everything through window.portal. index.html loads it with a
 *   <script> tag before renderer.js; classic scripts on one page share one global scope, so its top-level
 *   names (functions, state) are visible to the other renderer-*.js files and renderer.js.
 *
 * Moved out of renderer.js: "UPDATES". renderer.js calls initUpdates() once at start-up.
 */

// =================================================================================================
// UPDATES: THE "CHECK FOR UPDATES" BUTTON
// =================================================================================================
/**
 * Show a message under the "Check for updates" button.
 * @param {string} text
 * @param {boolean} [isError]
 */
function updateMessage(text, isError = false) {
  $('update-msg').textContent = text;
  $('update-msg').className = isError ? 'error' : '';
}

// =================================================================================================
// INIT: CONNECT THIS PART TO THE PAGE
//   renderer.js calls initUpdates() once at start-up. It adds this part's event listeners (clicks,
//   typing) and its window.portal.on...() listeners for messages from the main process.
// =================================================================================================
/** Add this part's event listeners. Called once by renderer.js. */
function initUpdates() {
  // ---- UPDATES: THE "CHECK FOR UPDATES" BUTTON ----
  // Progress messages while an update is downloading/building.
  window.portal.onUpdateStatus((text) => updateMessage(text));
  $('update-btn').addEventListener('click', async () => {
    $('update-btn').disabled = true; // prevent a second check while one is running
    updateMessage('Checking GitHub…');
    const result = await window.portal.updateApp();
    updateMessage(result.error || result.message, Boolean(result.error));
    $('update-btn').disabled = false;
  });
}
