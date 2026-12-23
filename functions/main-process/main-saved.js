/**
 * @file main-saved.js: the Saved and Recent connection lists.
 *
 * Electron type: MAIN PROCESS (a part of main.js).
 *   Why: The lists are a JSON file on disk (store.js); the sandboxed screen cannot write files.
 *
 * Moved out of main.js: "SAVED AND RECENT CONNECTIONS". Uses the same form checks as main-connection.js.
 */

const { ipcMain } = require('electron');
const { upsertConnection, copyName, cleanPages, connectionId } = require('./store');
const { state, F } = require('./main-state');
const { HOST_RE, USER_RE } = require('./main-connection');

// =================================================================================================
// REGISTER: CONNECT THIS PART TO THE APP SCREEN
//   main.js calls register() once at start-up. It adds the ipcMain handlers that answer window.portal
//   (see preload.js) and any app events this part needs.
// =================================================================================================
/** Add this part's ipcMain handlers and app events. Called once by main.js. */
function register() {
  // ===============================================================================================
  // SAVED AND RECENT CONNECTIONS: DELETE, SAVE, SAVE AS COPY, CLEAR
  //   The Saved and Recent lists on the connect screen. Passwords are never part of what is saved.
  // ===============================================================================================
  // Remove one saved/recent connection.
  ipcMain.handle('delete-connection', (_e, id) => {
    const list = state.store.getConnections();
    const rest = list.filter((c) => c.id !== id);
    state.store.setConnections(rest);
    // Forget the server's identity too, unless another entry uses the same host and port.
    const hostKey = String(id).split(':').slice(0, 2).join(':'); // "host:port:user" -> "host:port"
    if (!rest.some((c) => `${c.host}:${c.port}` === hostKey)) state.store.removeKnownHost(hostKey);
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
    let list = state.store.getConnections();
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
    state.store.setConnections(list);
    return { ok: true, id, connections: list };
  });

  // Forget every connection that isn't saved.
  ipcMain.handle('clear-recents', () => {
    const keep = state.store.getConnections().filter((c) => c.saved);
    state.store.setConnections(keep);
    return keep;
  });
}

module.exports = { register };
