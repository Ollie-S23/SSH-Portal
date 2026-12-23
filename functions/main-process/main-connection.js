/**
 * @file main-connection.js: signing in, disconnecting, and the certificate rule for the connected server.
 *
 * Electron type: MAIN PROCESS (a part of main.js).
 *   Why: SSH (ssh2), tunnels (net), reading the key file (fs) and certificate-error events all need Node or
 *   the app object, which only the main process has.
 *
 * Moved out of main.js: "CONNECTING", "DISCONNECTING" (with the Disconnect button's handler) and
 * "CERTIFICATES".
 */

const { app, ipcMain, dialog } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { openSsh } = require('./ssh');
const { openTunnel } = require('./tunnel');
const { discover } = require('./discover');
const { upsertConnection, cleanPages, connectionId } = require('./store');
const { state, F, OFF } = require('./main-state');
const { effectivePort } = require('./main-links');
const { setFull } = require('./main-web-views');

// =================================================================================================
// DISCONNECTING: CLOSING EVERYTHING A CONNECTION OPENED
//   Used by Disconnect and when the connection drops: copies, SFTP, terminals, web views, tunnels, then SSH.
// =================================================================================================
/** Close everything that belongs to the current connection: copies, SFTP, terminals, web views, tunnels and SSH. */
function teardown() {
  if (!state.session) return;
  if (state.full) setFull(false);
  state.session.closing = true; // so the 'close' handlers below don't report a lost connection
  state.session.op?.abort(); // stop a running copy
  try {
    state.session.remote?.close();
  } catch {
    /* already closed */
  }
  for (const t of state.session.terms.values()) {
    try {
      t?.close();
    } catch {
      /* already closed */
    }
  }
  for (const v of Object.values(state.views)) {
    state.win.contentView.removeChildView(v);
    v.webContents.close();
  }
  state.views = {};
  state.currentId = null;
  state.session.tunnels.forEach((t) => t.close());
  state.session.conn.end();
  state.session = null;
}

// =================================================================================================
// CONNECTING: SIGN IN, OPEN TUNNELS, AUTO-DETECT PAGES, REMEMBER THE CONNECTION
//   'pick-key' shows the key file picker. 'connect' checks the form, logs in (ssh.js), opens a tunnel for
//   each tunnelled page (tunnel.js), runs auto-detect (discover.js) and saves the details without the
//   password (store.js).
// =================================================================================================
// Allowed characters for a host name / IP address and for a username (also blocks anything shell-like).
const HOST_RE = /^[a-zA-Z0-9.-]+$/;
const USER_RE = /^[a-zA-Z0-9_.-]+$/;

// =================================================================================================
// REGISTER: CONNECT THIS PART TO THE APP SCREEN
//   main.js calls register() once at start-up. It adds the ipcMain handlers that answer window.portal
//   (see preload.js) and any app events this part needs.
// =================================================================================================
/** Add this part's ipcMain handlers and app events. Called once by main.js. */
function register() {
  // ---- DISCONNECTING: CLOSING EVERYTHING A CONNECTION OPENED ----
  // The Disconnect button in the settings cog.
  ipcMain.handle('disconnect', () => {
    if (F.tabs.disconnect_button) teardown();
  });

  // ===============================================================================================
  // CERTIFICATES: SELF-SIGNED HTTPS IS ACCEPTED ONLY FOR THIS SERVER
  //   Chromium asks here when an https page has a certificate problem. Only the connected server's pages
  //   (session.certTargets) are let through; every other certificate error is refused.
  // ===============================================================================================
  // Servers often use self-signed certificates (Cockpit, Proxmox, Portainer).
  // Accept a certificate problem only for an https page the user listed for the
  // connected server, or its tunnel. Every other certificate error is rejected.
  app.on('certificate-error', (event, _wc, url, _error, _cert, callback) => {
    try {
      const u = new URL(url);
      const own = state.session && state.session.certTargets.has(`${u.hostname}:${effectivePort(u)}`);
      const serverAddress = state.session && F.connection.accept_self_signed_certs && u.hostname === state.session.host; // address tabs on the server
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

  // ---- CONNECTING: SIGN IN, OPEN TUNNELS, AUTO-DETECT PAGES, REMEMBER THE CONNECTION ----
  // File picker for the private key, starting in ~/.ssh.
  ipcMain.handle('pick-key', async () => {
    if (!F.connection.key_file_login) return null;
    const result = await dialog.showOpenDialog(state.win, {
      title: 'Choose your private key file',
      defaultPath: path.join(os.homedir(), '.ssh'),
      properties: ['openFile', 'showHiddenFiles'],
    });
    return result.canceled ? null : result.filePaths[0];
  });

  // Connect: check the form, log in, set up tunnels and auto-detect, then remember the connection.
  ipcMain.handle('connect', async (_e, d = {}) => {
    if (state.session) return { ok: false, error: 'Already connected. Disconnect first.' };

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
      knownFingerprint: state.store.getKnownHost(hostKey),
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

    state.session = { host, conn, pages, tunnels, tunnelPorts, certTargets, closing: false, remote: null, terms: new Map(), op: null };
    conn.on('error', () => {}); // errors are followed by 'close', handled below
    // If the connection drops (not because we closed it), clean up and tell the screen.
    conn.on('close', () => {
      if (state.session && state.session.conn === conn && !state.session.closing) {
        teardown();
        state.win.webContents.send('lost', 'The SSH connection was lost.');
      }
    });

    // Remember the server's identity (first use) and the connection details.
    // Passwords and passphrases are never stored.
    if (result.fingerprint) state.store.setKnownHost(hostKey, result.fingerprint);
    const keepSaved = Boolean(d.save) && F.saved.saved_list;
    const baseId = connectionId({ host, port, username });
    // Keep a loaded copy's own id ("base#2") only if it still points at the same host, port and user.
    const wantId = String(d.entryId || '');
    const entryId = wantId && wantId.split('#')[0] === baseId ? wantId : baseId;
    if (keepSaved || F.saved.recent_list) {
      state.store.setConnections(
        upsertConnection(
          state.store.getConnections(),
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
}

module.exports = { register, HOST_RE, USER_RE };
