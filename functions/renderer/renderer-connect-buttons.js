/**
 * @file renderer-connect-buttons.js: the connect form's buttons: Connect, New, presets, Browse, Save and Save as copy.
 *
 * Electron type: RENDERER PROCESS (app screen script, a part of renderer.js).
 *   Why: It draws and drives part of the interface, which is the renderer's job. Like renderer.js it is
 *   sandboxed and asks the main process for everything through window.portal. index.html loads it with a
 *   <script> tag before renderer.js; classic scripts on one page share one global scope, so its top-level
 *   names (functions, state) are visible to the other renderer-*.js files and renderer.js.
 *
 * Moved out of renderer.js: "CONNECT FORM: BUTTONS AND CONNECTING" and "CONNECT FORM: SAVE, SAVE CHANGES
 * AND SAVE AS COPY". renderer.js calls initConnectButtons() once at start-up.
 */

// =================================================================================================
// CONNECT FORM: SAVE, SAVE CHANGES AND SAVE AS COPY
// =================================================================================================
// Save / Save as copy: keep the details in the Saved list without connecting (never the password).
/**
 * The form's saveable details (no password or passphrase).
 * @returns {object}
 */
function formDetails() {
  return {
    name: $('name').value,
    host: $('host').value,
    port: $('port').value,
    username: $('username').value,
    authType: $('auth-type').value,
    keyPath: $('key-path').value,
    pages: collectPages(),
    autoDetect: $('auto-detect').checked,
    replaceId: editingId,
  };
}

/**
 * Save the form as a connection and update the lists.
 * @param {{asCopy?: boolean}} extra - extra options sent to main-saved.js (asCopy saves a new entry)
 * @param {string} doneText - start of the success message, e.g. "Saved"
 */
async function saveEntry(extra, doneText) {
  const btns = [$('save-btn'), $('copy-btn')];
  btns.forEach((b) => (b.disabled = true));
  const result = await window.portal.saveConnection({ ...formDetails(), ...extra });
  btns.forEach((b) => (b.disabled = false));
  if (!result.ok) {
    setStatus(`Not saved: ${result.error}`, 'error');
    return;
  }
  connections = result.connections;
  editingId = result.id; // the form now edits the saved (or newly copied) entry
  const entry = connections.find((x) => x.id === result.id);
  $('name').value = entry.name || ''; // a copy shows its new name
  $('save').checked = true; // so Connect keeps it saved too
  loadedSnap = snapshot();
  updateSaveBtn();
  updateCopyBtn();
  renderLists();
  setStatus(`${doneText} "${label(entry)}". Passwords are never saved.`);
}

// =================================================================================================
// INIT: CONNECT THIS PART TO THE PAGE
//   renderer.js calls initConnectButtons() once at start-up. It adds this part's event listeners (clicks,
//   typing) and its window.portal.on...() listeners for messages from the main process.
// =================================================================================================
/** Add this part's event listeners. Called once by renderer.js. */
function initConnectButtons() {
  // ===============================================================================================
  // CONNECT FORM: BUTTONS AND CONNECTING
  //   New connection, Add page, presets, Browse for a key file, and Connect (sends the form to main-connection.js).
  // ===============================================================================================
  $('auth-type').addEventListener('change', updateAuthFields);
  $('new-btn').addEventListener('click', () => fillForm());
  $('add-page').addEventListener('click', () => addPageRow());
  $('clear-recents').addEventListener('click', async () => {
    connections = await window.portal.clearRecents();
    renderLists();
  });
  $('browse-btn').addEventListener('click', async () => {
    const picked = await window.portal.pickKey(); // main-connection.js shows a file picker
    if (picked) $('key-path').value = picked;
  });
  // Picking a preset adds a page row for it, then resets the drop-down to its "+ Add preset…" label.
  $('preset').addEventListener('change', () => {
    const p = PRESETS[Number($('preset').value)];
    if (p) addPageRow(p);
    $('preset').selectedIndex = 0;
  });

  // Connect: send the form to main-connection.js, which logs in and opens the tabs.
  $('connect-form').addEventListener('submit', async (event) => {
    event.preventDefault(); // stop the browser's own form submission
    const btn = $('connect-btn');
    btn.disabled = true;
    setStatus('Connecting…');

    const result = await window.portal.connect({
      name: $('name').value,
      host: $('host').value,
      port: $('port').value,
      username: $('username').value,
      authType: $('auth-type').value,
      password: $('password').value,
      keyPath: $('key-path').value,
      passphrase: $('passphrase').value,
      pages: collectPages(),
      autoDetect: $('auto-detect').checked,
      save: $('save').checked,
      entryId: editingId,
    });

    // Clear secrets from the form straight away, whatever the result.
    $('password').value = '';
    $('passphrase').value = '';
    btn.disabled = false;

    if (!result.ok) {
      setStatus(`Failed: ${result.error}`, 'error');
      return;
    }
    setStatus('');
    // Connecting updates the Recent list, so reload it.
    connections = (await window.portal.getState()).connections;
    updateSaveBtn();
    updateCopyBtn();
    renderLists();
    showConnected(result);
  });

  // ---- CONNECT FORM: SAVE, SAVE CHANGES AND SAVE AS COPY ----
  $('save-btn').addEventListener('click', () => saveEntry({}, 'Saved'));
  $('copy-btn').addEventListener('click', () => saveEntry({ asCopy: true }, 'Saved copy'));

  // "Save as copy" only shows while a saved entry is loaded and a field differs from it.
  // setTimeout lets the change (e.g. a removed page row) happen before checking.
  $('connect-form').addEventListener('input', () => setTimeout(updateCopyBtn, 0));
  $('connect-form').addEventListener('change', () => setTimeout(updateCopyBtn, 0));
  $('connect-form').addEventListener('click', () => setTimeout(updateCopyBtn, 0)); // add / remove page rows
}
