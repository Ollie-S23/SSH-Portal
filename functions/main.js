// main.js: the app's entry point (Electron main process).
// Opens the window, signs in over SSH, builds the tabs for the server's web pages,
// sets up tunnels and auto-detect, and saves connections.

const { app, BrowserWindow, WebContentsView, ipcMain, shell, dialog } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { openSsh } = require('./ssh');
const { openTunnel } = require('./tunnel');
const { discover } = require('./discover');
const { createStore, upsertConnection, cleanPages } = require('./store');

// Must match the height of #bar in style.css.
const BAR_HEIGHT = 44;

const HOST_RE = /^[a-zA-Z0-9.-]+$/;
const USER_RE = /^[a-zA-Z0-9_.-]+$/;

let win = null;
let store = null;
let views = {}; // page id -> WebContentsView
let currentId = null;
/**
 * Set while connected:
 * { host, conn, pages: [{id, name, url}], tunnels, tunnelPorts: Set<number>,
 *   certTargets: Set<"host:port">, closing: boolean }
 */
let session = null;

const effectivePort = (u) => u.port || (u.protocol === 'https:' ? '443' : '80');

// A URL belongs to this session if it is the server itself or one of our tunnels.
function isOwn(u) {
  if (!session) return false;
  if (u.hostname === session.host) return true;
  return u.hostname === '127.0.0.1' && session.tunnelPorts.has(Number(u.port));
}

// Colours used by the pages the main process draws itself (window background, load errors).
// Keep in step with the themes in style.css.
const PALETTE = {
  blue: { bg: '#020b14', text: '#9fe8ff', accent: '#00e5ff', danger: '#ff6b6b' },
  red: { bg: '#0f0305', text: '#ffd0d0', accent: '#ff4d4d', danger: '#ffd166' },
  green: { bg: '#010f07', text: '#b8ffd6', accent: '#39ff88', danger: '#ff6b6b' },
  white: { bg: '#f0f0f0', text: '#222222', accent: '#0066cc', danger: '#c00000' },
  black: { bg: '#1e1e1e', text: '#e6e6e6', accent: '#4fa3ff', danger: '#ff7b7b' },
};
let theme = 'blue';

function errorPage(page, detail) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const c = PALETTE[theme];
  const html = `<body style="background:${c.bg};color:${c.text};font-family:Segoe UI,sans-serif;text-align:center;padding-top:15vh">
    <h2 style="color:${c.danger}">Couldn't open ${esc(page.name)}</h2>
    <p>${esc(detail)}</p>
    <p>The SSH login works, but this page didn't load. The service may be stopped,<br>
    on a different port, or not listening where you expect. <a style="color:${c.accent}" href="${esc(page.url)}">Retry</a></p></body>`;
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(html);
}

function layout() {
  if (!win || !currentId || !views[currentId]) return;
  const { width, height } = win.getContentBounds();
  views[currentId].setBounds({ x: 0, y: BAR_HEIGHT, width, height: height - BAR_HEIGHT });
}

function ensureView(page) {
  if (views[page.id]) return views[page.id];
  const view = new WebContentsView({
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  const wc = view.webContents;

  // Links that open a new window stay in the tab if they are on the server;
  // other websites go to the normal browser.
  wc.setWindowOpenHandler(({ url }) => {
    try {
      const u = new URL(url);
      if (isOwn(u)) wc.loadURL(url);
      else if (u.protocol === 'http:' || u.protocol === 'https:') shell.openExternal(url);
    } catch {
      /* ignore bad URLs */
    }
    return { action: 'deny' };
  });
  wc.on('will-navigate', (event, url) => {
    try {
      const u = new URL(url);
      if (u.protocol === 'data:' || isOwn(u)) return;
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

  win.contentView.addChildView(view);
  wc.loadURL(page.url);
  views[page.id] = view;
  return view;
}

function showTab(id) {
  const page = session?.pages.find((p) => p.id === id);
  if (!page) return false;
  const view = ensureView(page);
  for (const [otherId, v] of Object.entries(views)) v.setVisible(otherId === id);
  currentId = id;
  layout();
  return true;
}

function teardown() {
  if (!session) return;
  session.closing = true;
  for (const v of Object.values(views)) {
    win.contentView.removeChildView(v);
    v.webContents.close();
  }
  views = {};
  currentId = null;
  session.tunnels.forEach((t) => t.close());
  session.conn.end();
  session = null;
}

// Servers often use self-signed certificates (Cockpit, Proxmox, Portainer).
// Accept a certificate problem only for an https page the user listed for the
// connected server, or its tunnel. Every other certificate error is rejected.
app.on('certificate-error', (event, _wc, url, _error, _cert, callback) => {
  try {
    const u = new URL(url);
    if (session && session.certTargets.has(`${u.hostname}:${effectivePort(u)}`)) {
      event.preventDefault();
      callback(true);
      return;
    }
  } catch {
    /* fall through */
  }
  callback(false);
});

ipcMain.handle('get-state', () => ({ connections: store.getConnections() }));

ipcMain.handle('set-theme', (_e, name) => {
  if (!Object.hasOwn(PALETTE, name)) return;
  theme = name;
  win.setBackgroundColor(PALETTE[name].bg);
});

ipcMain.handle('pick-key', async () => {
  const result = await dialog.showOpenDialog(win, {
    title: 'Choose your private key file',
    defaultPath: path.join(os.homedir(), '.ssh'),
    properties: ['openFile', 'showHiddenFiles'],
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('connect', async (_e, d = {}) => {
  if (session) return { ok: false, error: 'Already connected. Disconnect first.' };

  const host = String(d.host || '').trim().toLowerCase();
  const port = Number(d.port || 22);
  const username = String(d.username || '').trim();
  const authType = d.authType === 'key' ? 'key' : 'password';
  const keyPath = String(d.keyPath || '').trim();
  const name = String(d.name || '').trim().slice(0, 40);

  if (!HOST_RE.test(host)) return { ok: false, error: 'Enter a valid IP address or hostname.' };
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, error: 'Port must be 1 to 65535.' };
  if (!USER_RE.test(username)) return { ok: false, error: 'Enter a valid username.' };
  const cleaned = cleanPages(d.pages);
  if (cleaned.error) return { ok: false, error: cleaned.error };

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

  const hostKey = `${host}:${port}`;
  const result = await openSsh({
    host,
    port,
    username,
    password,
    privateKey,
    passphrase: d.passphrase ? String(d.passphrase) : undefined,
    knownFingerprint: store.getKnownHost(hostKey),
  });
  if (!result.ok) return result;
  const conn = result.conn;

  // Build the page list. Tunnelled pages go through the SSH connection to the
  // server's own localhost; the others are opened directly.
  const tunnels = [];
  const tunnelPorts = new Set();
  const certTargets = new Set();
  const pages = [];
  const addPage = async (p) => {
    let pageHost = host;
    let pagePort = p.port;
    if (p.tunnel) {
      const t = await openTunnel(conn, p.port);
      tunnels.push(t);
      tunnelPorts.add(t.port);
      pageHost = '127.0.0.1';
      pagePort = t.port;
    }
    if (p.scheme === 'https') certTargets.add(`${pageHost}:${pagePort}`);
    pages.push({ id: `p${pages.length}`, name: p.name, url: `${p.scheme}://${pageHost}:${pagePort}${p.path}` });
  };
  try {
    for (const p of cleaned.pages) await addPage(p);
  } catch (err) {
    tunnels.forEach((t) => t.close());
    conn.end();
    return { ok: false, error: `Couldn't set up an SSH tunnel: ${err.message}` };
  }

  // Optional: ask the server which ports are serving web pages and add a tab for each.
  // Ports bound only to localhost are reached through an SSH tunnel automatically.
  let notice = '';
  if (d.autoDetect) {
    try {
      const found = (await discover(conn, new Set(cleaned.pages.map((p) => p.port)))).slice(0, 12);
      const used = new Set(pages.map((p) => p.name));
      for (const f of found) {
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

  session = { host, conn, pages, tunnels, tunnelPorts, certTargets, closing: false };
  conn.on('error', () => {});
  conn.on('close', () => {
    if (session && session.conn === conn && !session.closing) {
      teardown();
      win.webContents.send('lost', 'The SSH connection was lost.');
    }
  });

  // Remember the server's identity (first use) and the connection details.
  // Passwords and passphrases are never stored.
  if (result.fingerprint) store.setKnownHost(hostKey, result.fingerprint);
  store.setConnections(
    upsertConnection(store.getConnections(), {
      name,
      host,
      port,
      username,
      authType,
      keyPath: authType === 'key' ? keyPath : '',
      pages: cleaned.pages,
      autoDetect: Boolean(d.autoDetect),
      saved: Boolean(d.save),
    }),
  );

  return {
    ok: true,
    label: `${username}@${host}:${port}${notice}`,
    pages: pages.map(({ id, name: pageName }) => ({ id, name: pageName })),
  };
});

ipcMain.handle('delete-connection', (_e, id) => {
  const list = store.getConnections();
  const rest = list.filter((c) => c.id !== id);
  store.setConnections(rest);
  // Forget the server's identity too, unless another entry uses the same host and port.
  const hostKey = String(id).split(':').slice(0, 2).join(':');
  if (!rest.some((c) => `${c.host}:${c.port}` === hostKey)) store.removeKnownHost(hostKey);
  return rest;
});

ipcMain.handle('clear-recents', () => {
  const keep = store.getConnections().filter((c) => c.saved);
  store.setConnections(keep);
  return keep;
});

ipcMain.handle('select-tab', (_e, id) => showTab(id));

ipcMain.handle('reload', () => {
  if (currentId && views[currentId]) views[currentId].webContents.reloadIgnoringCache();
});

ipcMain.handle('disconnect', () => teardown());

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 860,
    minHeight: 560,
    backgroundColor: '#020b14',
    title: 'SSH Portal',
    icon: path.join(__dirname, '..', 'style', 'icons', 'SSH_Portal_Icon_Sqaure.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, '..', 'index.html'));
  win.on('resize', layout);
}

app.whenReady().then(() => {
  store = createStore(app.getPath('userData'));
  createWindow();
});
app.on('window-all-closed', () => app.quit());
