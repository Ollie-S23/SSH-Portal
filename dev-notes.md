<a id="dev-top"></a>

# SSH Portal: developer notes

How SSH Portal's code is organised, how its parts talk to each other, and how to add to it. For installing and using
the app, see the [README](README.md). Extra themes live in the separate
[SSH Portal Themes](https://github.com/Ollie-S23/SSH-Portal-Themes) repository.

**Contents:** [How the app is built](#how-the-app-is-built) · [Folder layout](#folder-layout) ·
[Electron file types](#electron-file-types) · [How the screen talks to the main process](#how-the-screen-talks-to-the-main-process) ·
[Adding a feature](#adding-a-feature) · [window.portal reference](#windowportal-reference) · [Code reference](#code-reference) ·
[References](#references)

## How the app is built

SSH Portal is an [Electron](https://www.electronjs.org/) app: a Node.js program (the **main process**) that opens a
window showing a web page (the **renderer**, `index.html`). The two run in separate processes and only talk through
messages. A small **preload** script sits between them and decides exactly which messages the page may send.

What happens when you run `npm start`:

1. Electron reads `"main"` in `package.json` and runs `functions/main-process/main.js`.
2. `main.js` calls `register()` on each `main-<job>.js` part. Each one adds its `ipcMain.handle('name', …)` handlers,
   the answers to what the screen can ask for. `main-state.js` reads `config.yaml` as it loads.
3. When Electron is ready, `main.js` creates the data store (`store.js`), starts watching downloads, and opens the
   window with `functions/preload/preload.js` attached.
4. The preload runs first inside the window and exposes `window.portal` (see [window.portal reference](#windowportal-reference)).
5. `index.html` loads the renderer scripts in order. `renderer.js` comes last: it calls each part's `init…()` to hook up
   buttons, then asks the main process for the config, themes and saved connections.
6. After you sign in, each web page tab is a separate Chromium view (`WebContentsView`) that the main process places
   under the tab bar (`main-web-views.js`). Those pages are sandboxed and get no `window.portal`.

### npm scripts (package.json)

| Script | What it does |
| --- | --- |
| `npm start` | Runs the app from the source code |
| `npm run dist` | Builds for the system you run it on, using the `win`, `mac` and `linux` targets in `build` |
| `npm run dist:win` / `dist:mac` / `dist:linux` | Builds for one system: Windows installer + portable `.exe`; macOS `.dmg` + `.zip`; Linux AppImage + `.deb` |
| `npm run dist:installer` | Windows installer only. Used by the update button on Windows, including copies installed before macOS and Linux support, so keep its name |
| `npm run dist:update:mac` / `dist:update:appimage` / `dist:update:deb` | What the update button builds on macOS (the `.app` folder) and Linux (AppImage or `.deb`); see `TARGETS` in `updater.js` |

`build.publish` is `null` because the app has its own updater and doesn't publish to GitHub releases. The macOS and
Linux icon is `style/icons/SSH_Portal_Icon_1024.png`, a square copy of the app icon (macOS needs a square image of at
least 512 pixels). macOS builds aren't code-signed.

<p align="right">(<a href="#dev-top">back to top</a>)</p>

## Folder layout

    README.md             for people using the app
    dev-notes.md          this file, for developers
    index.html            the app screen
    config.yaml           turns features on/off (true/false)
    functions/            all JavaScript, one folder per Electron type (see the table below)
      main-process/       the main process: main.js starts the app and calls the main-*.js parts
      preload/            preload.js, the bridge that gives the screen window.portal
      renderer/           the app screen: renderer.js starts it and calls the renderer-*.js parts
      build-scripts/      stamp.js, run before building the installer
    style/style.css       main stylesheet (layout; loads the themes)
    style/themes/         one Theme_<Name>.css per theme, plus Theme_TEMPLATE.css
    style/icons/          icons (SSH_Portal_Icon_Sqaure.png is the app icon; SSH_Portal_Icon_1024.png is the
                          square copy used for macOS and Linux builds)
    images/               screenshots used in this README

Files named `main-<job>.js` and `renderer-<job>.js` are parts of `main.js` and `renderer.js`, one job each (for
example `main-downloads.js` and `renderer-downloads.js` are the two halves of the download button). The other files
are helpers with their own names (`sftp.js`, `store.js` ...).

<p align="right">(<a href="#dev-top">back to top</a>)</p>

## Electron file types

An Electron app is split into three kinds of script: the **main process** (one Node.js process with full system
access that runs the app), **renderer processes** (sandboxed web pages, one per window or view) and **preload
scripts** (a small bridge that runs inside a page before its own scripts). Electron only finds the main file by
itself, through `"main"` in `package.json`; the preload is named in `webPreferences.preload` and renderer scripts
are ordinary `<script>` tags. Each file below says the same at the top of the file.

**functions/main-process/** (main process)

| File | Job | Why it is main process |
| --- | --- | --- |
| `main.js` | Entry point: calls each part's `register()`, then opens the window | Named by `"main"` in `package.json`. Only the main process can create windows |
| `main-state.js` | Shared state (`state.win`, `state.session` ...) and the config.yaml switches | The window, views and SSH connection are main-process objects every part needs |
| `main-links.js` | Which addresses belong to the server; opening links | Uses the live connection and `shell.openExternal` |
| `main-web-views.js` | Web page tabs (WebContentsView), full screen, reload, page colours | Only the main process can create web page views |
| `main-page-menu.js` | Right-click menu on web pages | `Menu` and the clipboard are main-process APIs |
| `main-connection.js` | Sign in, disconnect, self-signed certificates | ssh2, tunnels, key files and certificate events need Node / `app` |
| `main-saved.js` | Saved and Recent lists | Written to a JSON file on disk |
| `main-themes.js` | List, import, export and delete themes | Native file dialogs and `fs` |
| `main-address-tabs.js` | The "+" address tabs | Manages Electron sessions and cookies |
| `main-tool-helpers.js` | Helpers shared by the Files and Terminal tabs | Registers `ipcMain` handlers and opens SFTP |
| `main-files.js` | Files tab: local files, server files, copying | `fs`, the Recycle Bin and SFTP |
| `main-terminal.js` | Terminal tab and its clipboard | SSH shells, node-pty and the clipboard |
| `main-downloads.js` | Files web pages download | DownloadItem, sessions, `shell.openPath`, taskbar progress |
| `main-updates.js` | "Check for updates" on Windows, macOS and Linux | Native dialogs; starts the installer, swaps the macOS `.app`, replaces the AppImage or opens the `.deb`; quits or restarts the app |
| `ssh.js` | Helper: opens SSH connections with ssh2 | The sandboxed screen can't use the network |
| `tunnel.js` | Helper: listens on a local TCP port with Node's `net` | Node only |
| `discover.js` | Helper: runs commands and probes ports through ssh2 and Node's `tls` | Node only |
| `sftp.js` | Helper: reads and writes files locally (`fs`) and on the server (SFTP) | Node only |
| `localterm.js` | Helper: starts a local shell with node-pty, a native Node module | Node only |
| `store.js` | Helper: saves connections and host keys to JSON files with `fs` | Node only |
| `config.js` | Helper: reads `config.yaml` from disk before the window exists | Node only |
| `themes.js` | Helper: checks, copies and deletes theme files with `fs` | Node only |
| `updater.js` | Helper: calls GitHub and runs npm, tar and taskkill / kill with `child_process` | Node only |

**functions/preload/** (preload script)

| File | Job | Why it is a preload script |
| --- | --- | --- |
| `preload.js` | Exposes `window.portal` | Attached by `webPreferences.preload`; the only screen-side code allowed to use `ipcRenderer` and `contextBridge` |

**functions/renderer/** (renderer: the app screen, loaded by `<script>` tags in `index.html`)

| File | Job | Why it is renderer |
| --- | --- | --- |
| `renderer.js` | Starts the screen: calls each part's `init...()`, then loads settings, themes and connections | Draws and drives the interface; no Node access, asks the main process through `window.portal` |
| `renderer-state.js` | Shorthand (`$`), presets and what the screen is showing | Loaded first; the other parts use it |
| `renderer-connect-form.js` | Web page rows, filling the form, Saved / Recent lists, password show / hide | Interface code |
| `renderer-connect-buttons.js` | Connect, New, presets, Browse, Save, Save as copy | Interface code |
| `renderer-tab-bar.js` | The tab bar, switching between it and the connect screen | Interface code |
| `renderer-address-tabs.js` | The "+" button and address box | Interface code |
| `renderer-themes.js` | Theme dropdown and manager | Interface code |
| `renderer-updates.js` | "Check for updates" button | Interface code |
| `renderer-downloads.js` | Download button and "Recent downloads" list | Interface code |
| `renderer-cog.js` | Settings cog: reload, full screen, theme, disconnect | Interface code |
| `tools.js` | Builds page elements and dialogs and switches the tool panel | Interface code |
| `tool-files.js` | Draws the Files tab; the file and SFTP work happens in the main process | Interface code |
| `tool-terminal.js` | Draws terminals with xterm.js; the shells run in the main process | Interface code |
| `fuzzy.js` | File-name search for the Files tab (also loadable in Node for tests) | Interface code |
| `theme-init.js` | Applies the saved theme before the first frame is drawn (in `<head>`) | Interface code |

**Other files**

| File | Electron type | Why it is that type |
| --- | --- | --- |
| `functions/build-scripts/stamp.js` | Build script (plain Node) | Run before `npm run dist`, `dist:win`, `dist:mac` and `dist:linux` (their `pre…` scripts); never runs inside the app |
| `functions/build-info.json` | Data read by the main process | Written by `stamp.js`; tells `updater.js` which commit this build is. Stays in `functions/` because older installed versions write it there when they update |
| `functions/updater.js` | None (never loaded) | Stand-in so copies installed before the folders existed can still update; can be deleted once they have |
| `index.html` | Renderer page | Loaded into the window by `win.loadFile()`; the server's web pages are separate views, not part of it |
| `style/style.css`, `style/themes/*.css` | Renderer stylesheets | Style the app screen only |
| `config.yaml` | Data read by the main process | Feature switches, read by `config.js` at start-up |
| `package.json` | Project file | Names the main file (`"main"`), the npm scripts and the electron-builder settings |

<p align="right">(<a href="#dev-top">back to top</a>)</p>

## How the screen talks to the main process

The screen (renderer) is sandboxed: it can't use Node, the file system or the network. Everything it needs goes through
`window.portal`, in one of two directions.

**Requests (screen asks, main answers): a promise**

```js
// 1. renderer/renderer-downloads.js: call it like any async function
const r = await window.portal.downloadOpen(d.id);     // a Promise
msg.textContent = r?.error || '';                     // show any problem under the list

// 2. preload/preload.js: one line per request, passing the arguments on
downloadOpen: (id) => ipcRenderer.invoke('download-open', id),

// 3. main-process/main-downloads.js, inside register(): the answer
ipcMain.handle('download-open', async (_event, id) => {
  const d = downloadById(id);                           // check everything the screen sends
  if (!d || d.info.state !== 'completed') return { error: 'That download is not finished.' };
  const problem = await shell.openPath(d.info.path);
  return problem ? { error: problem } : { ok: true };   // this value resolves the promise in step 1
});
```

`ipcRenderer.invoke` returns a promise that resolves with whatever the handler returns, once it has finished (async
handlers are awaited). If the handler throws, the promise rejects, so handlers here return `{ error: '…' }` instead
and the screen shows the message.

**Messages (main tells the screen, no answer): a listener**

```js
// 1. main process: push a message to the window
state.win?.webContents.send('download', info);

// 2. preload: let the screen register a callback for it
onDownload: (callback) => ipcRenderer.on('download', (_event, info) => callback(info)),

// 3. renderer, inside the part's init…(): react to it
window.portal.onDownload((info) => { /* update the list */ });
```

**Rules every request follows**

- Values sent either way must be plain data (strings, numbers, booleans, arrays, plain objects): they are copied with
  the [structured clone algorithm](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Structured_clone_algorithm).
  Functions, DOM elements and class instances can't be sent.
- The main process never trusts what the screen sends: it checks types, lengths and paths, and checks the
  `config.yaml` switch (`F.<section>.<key>`) before doing anything, returning `{ error: OFF }` when a feature is off.
- The preload only exposes named functions, never `ipcRenderer` itself, so the screen can't send arbitrary messages.
- Passwords are passed to `connect` and never stored or sent back.

<p align="right">(<a href="#dev-top">back to top</a>)</p>

## Adding a feature

Example: a "bookmarks" feature with a request (list bookmarks) and a message (bookmarks changed). Name new files after
their job: `main-<job>.js` for a main-process part, `renderer-<job>.js` for a screen part.

**1. The main-process part:** `functions/main-process/main-bookmarks.js`

```js
const { ipcMain } = require('electron');
const { state, F, OFF } = require('./main-state');

/** Add this part's ipcMain handlers. Called once by main.js. */
function register() {
  ipcMain.handle('get-bookmarks', () => {
    if (!F.tabs.bookmarks) return { error: OFF };           // optional config.yaml switch (step 6)
    return { bookmarks: state.store.getBookmarks() };
  });
}

/** Tell the screen the list changed (call this after saving). */
function sendBookmarks(list) {
  state.win?.webContents.send('bookmarks-changed', list);
}

module.exports = { register, sendBookmarks };
```

**2. Switch it on in `main.js`:** one line in the parts list.

```js
require('./main-bookmarks').register(); // the bookmarks list
```

**3. Let the screen reach it in `preload.js`:** one line per request or message.

```js
getBookmarks: () => ipcRenderer.invoke('get-bookmarks'),
onBookmarks: (callback) => ipcRenderer.on('bookmarks-changed', (_event, list) => callback(list)),
```

**4. The screen part:** `functions/renderer/renderer-bookmarks.js`

```js
/** Draw the bookmarks list. */
function renderBookmarks(list) { /* build elements with textContent, never innerHTML */ }

/** Add this part's event listeners. Called once by renderer.js. */
function initBookmarks() {
  $('bookmarks-btn').addEventListener('click', async () => {
    const result = await window.portal.getBookmarks();
    if (result.error) setStatus(result.error, 'error');
    else renderBookmarks(result.bookmarks);
  });
  window.portal.onBookmarks(renderBookmarks);
}
```

**5. Load and start it:** add `<script src="functions/renderer/renderer-bookmarks.js"></script>` to `index.html`
before `renderer.js`, and `initBookmarks();` to the parts list at the top of `renderer.js`.

**6. Optional switch:** add `bookmarks: { type: 'boolean', default: true }` to the `tabs` section of `SCHEMA` in
`main-process/config.js`, document it in `config.yaml`, and hide the button in `applyConfig()` when it's off.

Only change `createWindow()` or `app.whenReady()` in `main.js` if the part must do something when the app starts or
the window opens (as `watchDownloads()` does). A new request for an existing part (say, a new Files action) only needs
steps 1 (inside that part's `register()`), 3 and 4.

<p align="right">(<a href="#dev-top">back to top</a>)</p>

## window.portal reference

Every request and message between the screen and the main process. "Request" returns a promise; "message" is a
listener the screen registers with `window.portal.on…()`.

| `window.portal.` | Kind | Channel | Main-process file | What it does |
| --- | --- | --- | --- | --- |
| `getState()` | request | `get-state` | `main-state.js` | The saved and recent connections |
| `getConfig()` | request | `get-config` | `main-state.js` | The config.yaml switches and any warnings |
| `setTheme(colors)` | request | `set-theme` | `main-web-views.js` | Send the active theme's colours (window background, error page) |
| `listThemes()` | request | `list-themes` | `main-themes.js` | Built-in and imported themes (imported ones with their CSS) |
| `importThemes()` | request | `import-themes` | `main-themes.js` | Pick theme files, check them and copy the good ones in |
| `exportTheme(id)` | request | `export-theme` | `main-themes.js` | Save a theme as a file |
| `exportTemplate()` | request | `export-template` | `main-themes.js` | Save Theme_TEMPLATE.css |
| `deleteTheme(id)` | request | `delete-theme` | `main-themes.js` | Delete an imported theme (asks first) |
| `updateApp()` | request | `update-app` | `main-updates.js` | Check GitHub, build the update and install it |
| `onUpdateStatus(callback)` | message | `update-status` | `main-updates.js` | Progress text while an update builds |
| `connect(details)` | request | `connect` | `main-connection.js` | Check the form, sign in, open tunnels, auto-detect, remember the connection |
| `pickKey()` | request | `pick-key` | `main-connection.js` | File picker for a private key |
| `deleteConnection(id)` | request | `delete-connection` | `main-saved.js` | Remove a saved or recent entry |
| `saveConnection(details)` | request | `save-connection` | `main-saved.js` | Save the form without connecting (Save / Save changes / Save as copy) |
| `clearRecents()` | request | `clear-recents` | `main-saved.js` | Forget every unsaved connection |
| `selectTab(id)` | request | `select-tab` | `main-web-views.js` | Show a web page tab, or hide them all for a tool |
| `setFullscreen(on)` | request | `set-fullscreen` | `main-web-views.js` | Enter or leave full screen |
| `onFullscreen(cb)` | message | `fullscreen-changed` | `main-web-views.js` | Full screen started or ended |
| `localList(dir)` | request | `local-list` | `main-files.js` | List a folder on this computer |
| `localDrives()` | request | `local-drives` | `main-files.js` | Drive roots (A:\ to Z:\, or /) |
| `localMkdir(dir, name)` | request | `local-mkdir` | `main-files.js` | New folder on this computer |
| `localMkfile(dir, name)` | request | `local-mkfile` | `main-files.js` | New empty file on this computer |
| `localMove(paths, destDir)` | request | `local-move` | `main-files.js` | Move items into another local folder |
| `localRename(from, newName)` | request | `local-rename` | `main-files.js` | Rename a local item |
| `localDelete(paths)` | request | `local-delete` | `main-files.js` | Send local items to the Recycle Bin / Trash |
| `remoteList(dir)` | request | `remote-list` | `main-files.js` | List a server folder |
| `remoteMkfile(dir, name)` | request | `remote-mkfile` | `main-files.js` | New empty file on the server |
| `remoteMkdir(dir, name)` | request | `remote-mkdir` | `main-files.js` | New folder on the server |
| `remoteMove(paths, destDir)` | request | `remote-move` | `main-files.js` | Move items into another server folder |
| `remoteRename(from, newName)` | request | `remote-rename` | `main-files.js` | Rename a server item |
| `remoteDelete(paths)` | request | `remote-delete` | `main-files.js` | Delete server items (permanent) |
| `transferConflicts(direction, destDir, names)` | request | `transfer-conflicts` | `main-files.js` | Names that already exist where a copy is going |
| `transfer(direction, items, destDir)` | request | `transfer` | `main-files.js` | Copy files or folders up, down, or between local folders |
| `pathForFile(file)` | local | none | none (runs in preload) | Path of a file dropped from another app (`webUtils.getPathForFile`) |
| `cancelTransfer()` | request | `cancel-transfer` | `main-files.js` | Cancel the running copy |
| `onProgress(callback)` | message | `progress` | `main-files.js` | Copy progress (bytes done, total, current file) |
| `termOpen(id, kind, cols, rows)` | request | `term-open` | `main-terminal.js` | Start a shell (server or this computer) |
| `termWrite(id, data)` | request | `term-write` | `main-terminal.js` | Send keystrokes to a shell |
| `termResize(id, cols, rows)` | request | `term-resize` | `main-terminal.js` | Resize a shell |
| `termClose(id)` | request | `term-close` | `main-terminal.js` | End a shell |
| `onTermData(callback)` | message | `term-data` | `main-terminal.js` | Output from a shell |
| `onTermExit(callback)` | message | `term-exit` | `main-terminal.js` | A shell ended |
| `siteDataKnown(input)` | request | `site-data-known` | `main-address-tabs.js` | Whether an address has remembered cookies |
| `newLocalTab(input, remember)` | request | `new-local-tab` | `main-address-tabs.js` | Open a "+" address tab |
| `closeLocalTab(id)` | request | `close-local-tab` | `main-address-tabs.js` | Close an address tab |
| `localNavigate(id, input, remember)` | request | `local-navigate` | `main-address-tabs.js` | Load a new address in an address tab; `remember` is the answer for a new site |
| `onLocalUrl(cb)` | message | `local-url` | `main-web-views.js` | An address tab moved to a new address |
| `localResolve(input)` | request | `local-resolve` | `main-address-tabs.js` | The full address, its site, and whether that site has remembered data |
| `localSetRemember(id, remember)` | request | `local-set-remember` | `main-address-tabs.js` | Change "Remember site data" for the site a tab shows (moves its cookies to the other storage) |
| `localKeepSite(url, remember)` | request | `local-keep-site` | `main-address-tabs.js` | Keep a site's cookies on disk, or forget them, when leaving it or closing its tab |
| `onLocalLeaving(cb)` | message | `local-leaving` | `main-links.js` | An address tab wants to go to a different site; the screen asks first, then calls `localNavigate` |
| `clipboardWrite(text)` | request | `clipboard-write` | `main-terminal.js` | Copy text to the system clipboard |
| `clipboardRead()` | request | `clipboard-read` | `main-terminal.js` | Read text from the system clipboard |
| `downloadCancel(id)` | request | `download-cancel` | `main-downloads.js` | Cancel a download |
| `downloadOpen(id)` | request | `download-open` | `main-downloads.js` | Open a finished download |
| `downloadShow(id)` | request | `download-show` | `main-downloads.js` | Show a download in File Explorer |
| `downloadFolder()` | request | `download-folder` | `main-downloads.js` | Open the Downloads folder |
| `downloadClear()` | request | `download-clear` | `main-downloads.js` | Forget finished downloads |
| `onDownload(callback)` | message | `download` | `main-downloads.js` | A download started, progressed or finished |
| `reload()` | request | `reload` | `main-web-views.js` | Reload the web page on screen |
| `disconnect()` | request | `disconnect` | `main-connection.js` | Close the connection and everything it opened |
| `onLost(callback)` | message | `lost` | `main-connection.js` | The SSH connection dropped |

<p align="right">(<a href="#dev-top">back to top</a>)</p>

## Code reference

Every function, class and method, file by file. The same descriptions are in the `/** … */` comment above each one in
the code; search for the name to find it. Indented entries belong to the item above them.

### Main process: `functions/main-process/`

**`main.js`**: The app's entry point (Electron main process).

- Top level: one `require('./main-<job>').register()` line per part, then the window and start-up code below.
- `createWindow()`: Create the main window and load the app screen into it.

**`main-address-tabs.js`**: The "+" address tabs (any website, opened from this computer).

- `normalizeUrl(input)`: Turn what the user typed into a full http(s) URL.
- `localPage(id)`: The address tab with this id, if it exists.
- `keptStorage()` / `tempStorage()`: The storage of remembered address tabs (`persist:portal-local`, on disk) and of the others (`portal-local-temp`, in memory).
- `cookieFor(c, hostname)`: Whether a cookie belongs to a site (parent and sub-domains count).
- `forgetSiteData(url)`: Delete the cookies and storage kept on disk for a site (used when "Remember site data" is unticked).
- `copySiteCookies(from, to, url)`: Copy a site's cookies from one storage to the other, so changing "Remember site data" keeps you signed in.
- `siteDataKnown(url)`: Whether a site has cookies kept on disk from an earlier remembered visit.
- `switchStorage(page, remember, url)`: Move a tab to the other storage by closing its web view and making a new one at that address.
- `register()`: Called once by `main.js`. Adds the ipcMain handlers `site-data-known`, `local-resolve`, `local-set-remember`, `local-keep-site`, `new-local-tab`, `close-local-tab`, `local-navigate`.

**`main-connection.js`**: Signing in, disconnecting, and the certificate rule for the connected server.

- `teardown()`: Close everything that belongs to the current connection: copies, SFTP, terminals, web views, tunnels and SSH.
- `register()`: Called once by `main.js`. Adds the ipcMain handlers `disconnect`, `pick-key`, `connect` and the app 'certificate-error' event.

**`main-downloads.js`**: Files that web pages download (the download button's list).

- `saveAs(wc, url)`: Download an address and let the user choose where to save it (the right-click menu's "Save … as…").
- `freeDownloadPath(dir, name)`: A free file path in a folder: name, then "name (1)", "name (2)" ...
- `downloadInfo(id, item)`: What the screen needs to show one download.
- `updateTaskbar()`: Show the overall progress of running downloads on the taskbar icon (-1 hides it).
- `trimDownloads()`: Drop the oldest finished downloads so the list stays short (the files are not touched).
- `watchDownloads(ses)`: Report every download one session starts (the web page tabs use three sessions, see app.whenReady in main.js).
- `downloadById(id)`: The download with this id, if any.
- `register()`: Called once by `main.js`. Adds the ipcMain handlers `download-cancel`, `download-open`, `download-show`, `download-folder`, `download-clear`.

**`main-files.js`**: The Files tab: this computer's files, the server's files, and copying between them.

- `register()`: Called once by `main.js`. Adds the ipcMain handlers `local-list`, `local-drives`, `local-mkdir`, `local-mkfile`, `local-rename`, `local-move`, `local-delete`, `remote-list`, `remote-mkdir`, `remote-mkfile`, `remote-rename`, `remote-move`, `remote-delete`, `transfer-conflicts`, `transfer`, `cancel-transfer`.

**`main-links.js`**: Which web addresses belong to this connection, and opening links.

- `effectivePort(u)`: The port a URL really uses, filling in the default for its scheme.
- `isOwn(u)`: Whether a URL is the connected server itself or one of its tunnels.
- `siteKey(url)`: The site an address belongs to (host and port for IP addresses, otherwise e.g. "example.com"), used to tell when an address tab moves to a different site.
- `askBeforeNewSite(page, url)`: For an address tab going to a different site, tell the screen ('local-leaving') instead of loading it, so it can ask about site data first.
- `openLink(wc, page, url)`: Open a link in the tab if it is allowed there (the server and its tunnels, or any web address in an address tab); send other websites to the normal browser.

**`main-page-menu.js`**: The right-click menu on web pages.

- `showPageMenu(wc, page, params)`: Build and show the right-click menu for a web page.

**`main-saved.js`**: The Saved and Recent connection lists.

- `register()`: Called once by `main.js`. Adds the ipcMain handlers `delete-connection`, `save-connection`, `clear-recents`.

**`main-state.js`**: The main process's shared state and the config.yaml switches.

- `state`: the shared values every part reads and changes: `win` (the window), `views` (web page views by tab id), `currentId`, `full`, `store` (saved data), `session` (the live connection) and `palette` (page colours).
- `config`, `F`, `OFF`: the loaded config.yaml, its feature switches (`F.tabs.reload_button` …) and the "turned off" error text.
- `register()`: Called once by `main.js`. Adds the ipcMain handlers `get-state`, `get-config`.

**`main-terminal.js`**: The Terminal tab: shells on the server and on this computer, and the clipboard.

- `kindOn(kind)`: Whether config.yaml allows this kind of terminal.
- `register()`: Called once by `main.js`. Adds the ipcMain handlers `term-open`, `term-write`, `term-resize`, `term-close`, `clipboard-write`, `clipboard-read`.

**`main-themes.js`**: Listing, importing, exporting and deleting themes.

- `importedThemesDir()`: Folder for imported themes (only known once the app is ready, so it's a function).
- `loadThemes()`: Read the built-in and imported themes.
- `saveThemeFile(defaultName, text)`: Ask where to save a theme file, then write it.
- `register()`: Called once by `main.js`. Adds the ipcMain handlers `list-themes`, `import-themes`, `export-theme`, `export-template`, `delete-theme`.

**`main-tool-helpers.js`**: Helpers shared by the Files and Terminal tabs.

- `termOn()`: Whether config.yaml allows the Terminal tab.
- `tool(name, enabled, fn)`: Wrap a handler: checks the connection and turns errors into { error } for the screen.
- `str(v, max?)`: The value if it is a non-empty string no longer than max, otherwise null.
- `filesOn()`: Whether config.yaml allows the Files tab.
- `getRemote()`: The server's file system (SFTP), opened the first time the Files tab needs it.

**`main-updates.js`**: The "Check for updates" button.

- `canWrite(dir)`: Whether the app may write in a folder (needed to replace the app there).
- `updateTarget()`: Which kind of update this copy needs (Windows installer, macOS app, Linux AppImage or .deb) and what it replaces.
- `installWindows(installer)`: Start the installer on its own so it keeps running after the app quits, then quit.
- `installMac(newApp, target)`: Write a small script that waits for the app to close, swaps the old .app for the new one and opens it; then quit.
- `installAppImage(newFile, target)`: Put the new AppImage in place of the running one, then restart into it.
- `installDeb(deb)`: Save the .deb in Downloads and open it in the system's software installer (the app keeps running).
- `updateApp()`: Check for an update, ask the user, build it for this system, then install it.
- `register()`: Called once by `main.js`. Adds the ipcMain handlers `update-app` and the app 'will-quit' event.

**`main-web-views.js`**: The web page tabs: one sandboxed Chromium view per tab, full screen, reload.

- `errorPage(page, detail)`: Build a small error page (as a data: URL) for a tab whose page failed to load.
- `layout()`: Size the visible web page to fill the window below the tab bar (or below the thin strip in full screen).
- `ensureView(page)`: Get the web view for a tab, creating and loading it the first time.
- `setFull(on)`: Enter or leave full screen for the current web page.
- `dropView(id)`: Close a tab's web view; the next ensureView() makes a new one (e.g. in the other storage).
- `showTab(id)`: Show one tab: a web page (its view is made visible) or a tool ("tool:..." ids hide every web page).
- `register()`: Called once by `main.js`. Adds the ipcMain handlers `set-theme`, `select-tab`, `set-fullscreen`, `reload`.

**`config.js`**: Reads config.yaml, the file that switches app features on and off.

- `defaults()`: Build a settings object where every key holds its default value.
- `stripComment(line)`: Remove a trailing # comment, leaving any # inside quotes alone.
- `convert(raw, rule)`: Convert the text after "key:" using the setting's type.
- `parseConfig(text)`: Read the text of a config file.
- `loadConfig(candidates)`: Load the first config.yaml found in the given paths.

**`discover.js`**: The auto-detect feature.

- `exec(conn, command)`: Run a command on the server and return its output.
- `parseListeners(text)`: Read listening TCP ports from `ss -Hltn` or `netstat -ltn` output.
- `probeOnce(conn, port, useTls)`: Send one plain GET through the SSH connection and report whether the port speaks HTTP.
- `probePort(conn, port)`: Try plain HTTP first, then HTTPS.
- `discover(conn, skip?)`: Find the web pages a server is serving.

**`localterm.js`**: A command-line session on THIS computer (PowerShell on Windows, your login shell on macOS/Linux), for the "This computer" terminal tab.

- `defaultShell()`: The program to run: PowerShell (or cmd) on Windows, otherwise $SHELL, falling back to bash then sh.
- `open(o)`: Start a shell on this computer inside a pseudo-terminal.
  - `write(text)`: Send keystrokes to the shell.
  - `setWindow(rows, cols)`: Resize the pseudo-terminal to the given rows and columns.
  - `close()`: End the shell.

**`sftp.js`**: The server's files over the SSH login (SFTP, through ssh2). Used by the Files tab.

- `fail(what, err)`: Make an error with a plain prefix, e.g. "Can't list /etc: Permission denied".
- `call(what, fn)`: Turn a callback-style SFTP call into a promise, prefixing any error with `what`.
- class `Remote`: One SFTP session on the server, with promise-based helpers.
  - `constructor(sftp)`: Wrap an open ssh2 SFTP object (use Remote.open() instead of calling this).
  - static `open(conn)`: Open SFTP on an existing SSH login.
  - `close()`: End the SFTP session (the SSH connection itself stays open).
  - `realpath(p)`: The absolute, resolved form of a server path (e.g. "." becomes the home folder).
  - `list(dir)`: Entries of a folder.
  - `statOrNull(p)`: Details of a server path, or null if it doesn't exist (or can't be read).
  - `mkdir(p)`: Create one folder (its parent must already exist).
  - `createFile(p)`: Create a new empty file.
  - `mkdirp(p)`: Create a folder and any missing parent folders (like `mkdir -p`).
  - `rename(from, to)`: Rename or move a file or folder on the server.
  - `remove(p)`: Delete a file, a link, or a folder with everything in it.
  - `size(p)`: Total bytes in a file or folder on the server.
  - static `localSize(p)`: Total bytes in a file or folder on this computer.
  - static `copyLocal(from, localDir, {…}?)`: Copy one local file or folder into another local folder.
  - `upload(localPath, remoteDir, {…}?)`: Copy one local file or folder into a server folder.
  - `copyUp(localPath, target, name, signal, onBytes)`: Stream one local file to a server path.
  - `download(remotePath, localDir, {…}?)`: Copy one server file or folder into a local folder.

**`ssh.js`**: Opens the SSH login (password or key file) and keeps the connection open. Also checks the server's host key hasn't changed and turns errors into plain messages.

- `friendlyError(err, ctx?)`: Turn an ssh2 error into a short message a person can act on.
- `openSsh({…})`: Open an SSH connection (same handshake as `ssh user@host -p port`) and keep it open.

**`store.js`**: Saves connections (never passwords) and server host-key fingerprints to disk, keeps the Recent list trimmed, and checks the web page list a connection is given.

- `connectionId({…})`: Unique id for a connection: host, port and username.
- `upsertConnection(list, entry, now?, maxRecents?)`: Add or replace a connection and trim old unsaved ones.
- `copyName(taken, base, max?)`: Name for a "Save as copy": "x - Copy", then "x - Copy(2)", "x - Copy(3)", ...
- `cleanPages(pages)`: Validate the web pages a connection should open.
- `createStore(dir)`: Tiny JSON store in the app's data folder.
  - `getConnections()`: All saved and recent connections.
  - `setConnections(list)`: Replace the whole connection list.
  - `getKnownHost(key)`: The remembered host-key fingerprint for a connection id, if any.
  - `setKnownHost(key, fingerprint)`: Remember a server's host-key fingerprint (trust on first use).
  - `removeKnownHost(key)`: Forget a server's fingerprint, e.g. when its last saved entry is deleted.

**`themes.js`**: Everything to do with theme files, with no Electron code so it can be tested alone.

- `stripComments(text, errors)`: Remove /* comments *\/ from CSS text.
- `allowedIds(name, ending)`: The ids a theme file may use in its rule, from the parts of its file name.
- `parenthesesBalanced(value)`: True if every "(" has a matching ")" in order.
- `parseTheme(text, allowDefaultSelector)`: Read a theme file's single rule into an id and a map of settings.
- `validateThemeCss(fileName, text, {…}?)`: Check a theme file: correct format, correct file name, and a unique name.
- `readThemeDir(dir, {…}?)`: List the themes in a folder.
- `importThemeFile(sourcePath, {…})`: Check a theme file and, if it passes, copy it into the app's themes folder.
- `removeThemeFile(userDir, fileName)`: Delete an imported theme file (only inside the app's themes folder).
- `forExport(css)`: Make a theme's text ready to save as a starting point for a new theme.

**`tunnel.js`**: Forwards a local port through the SSH connection to a port on the server, so web pages that only listen on the server's localhost can be opened in a tab.

- `openTunnel(conn, remotePort)`: Listen on a random local port and forward every connection through the SSH connection to 127.0.0.1:<remotePort> on the server.

**`updater.js`**: The "Check for updates" button on the launch screen (Windows, macOS and Linux).

- `TARGETS`: for each kind of update (`win-installer`, `mac-app`, `linux-appimage`, `linux-deb`), the npm script that builds it and the file it makes.
- `toolEnv()`: The environment for build commands; on macOS and Linux it adds the login shell's PATH so npm is found when the app was opened from the Dock or a menu.
- `run(file, args, cwd)`: Run a program (without a shell) and return its trimmed standard output.
- `gitInfo()`: The commit in the project folder, and whether it has edits that aren't committed.
- `currentBuild(packaged)`: Which commit this copy of the app came from.
- `api(url)`: GET a GitHub API URL and return the parsed JSON.
- `check(packaged)`: Compare this copy with GitHub.
- `step(command, cwd, log)`: Run one build command (fixed text only, never user input), writing its output to the log.
- `findArtifact(dist, match)`: Find what a build made in dist/: a file, or the macOS .app inside dist/mac*.
- `build({…})`: Download and build one commit for the given target.
- `cancel()`: Stop a build that is still running (used when the app closes): taskkill on Windows, the whole process group on macOS and Linux.

### Preload: `functions/preload/`

**`preload.js`**: A small safe bridge between the app screen (functions/renderer) and the main process (functions/main-process).

- `window.portal`: the object the screen uses. Every entry is listed in [window.portal reference](#windowportal-reference).

### Renderer: `functions/renderer/`

**`renderer.js`**: The code behind the app screen (index.html), and where it starts.

- Top level: one `init<Part>()` call per renderer part, then the start-up function below.
- `(top-level function that runs at load)`: Start-up: load the config.yaml switches, themes and connections, then fill the form with the most recent connection.

**`renderer-address-tabs.js`**: The "+" button and the address box for address tabs.

- `restoreView()`: Bring back the web page that was showing before a dialog or menu hid it.
- `addAddressTab()`: The "+" button: ask for an address and open it in a new tab.
- `closeLocalTab(t)`: Close a tab opened with "+" (after the reminder, if it's on), and if it was showing, swap to another tab.
- `openAddressTab(address, remember)`: Open an address in a new tab and show it (used by the "+" button).
- `readSetting(key, fallback)` / `saveSetting(key, value)`: Read or save one of the cog menu settings in localStorage.
- `remindOnStart()` / `setRemindOnStart(on)`: "Remind URL on start" (on by default): ask "Remember this site?" for each new site.
- `startDefault()` / `setStartDefault(value)`: The choice used without asking when "Remind URL on start" is off ("remember" or "forget"; until set, follows `tabs.remember_site_data`).
- `remindTabSaving()` / `setRemindTabSaving(on)`: Read or change "Remind me every time about tab saving on address change or close" (on by default).
- `siteOf(url)`: The site an address belongs to; the same rule as `siteKey()` in `main-links.js`.
- `renderRememberBtn()`: Show the "Remembered / Not remembered" button next to the address box for the address tab on screen.
- `askRemember(url, known, ok)`: Ask whether to remember site data for an address a tab is moving to (shows the address); with "Remind URL on start" off, returns the default without asking.
- `confirmLeaving(t, why)`: Before leaving a site or closing its tab, confirm or change whether its data is remembered (shows the address).
- `goTo(t, input)`: Move an address tab to a new address, asking about site data first when it's a different site.
- `initAddressTabs()`: Called once by `renderer.js`. Adds this part's event listeners and `window.portal.on…()` listeners.

**`renderer-cog.js`**: The settings cog menu: reload, full screen, theme, disconnect.

- `setCog(open)`: Open or close the settings cog menu.
- `initCog()`: Called once by `renderer.js`. Also hooks up the tab saving settings: the two reminder tick boxes and the default for new sites. Adds this part's event listeners and `window.portal.on…()` listeners.

**`renderer-connect-buttons.js`**: The connect form's buttons: Connect, New, presets, Browse, Save and Save as copy.

- `formDetails()`: The form's saveable details (no password or passphrase).
- `saveEntry(extra, doneText)`: Save the form as a connection and update the lists.
- `initConnectButtons()`: Called once by `renderer.js`. Adds this part's event listeners and `window.portal.on…()` listeners.

**`renderer-connect-form.js`**: The connect form: web page rows, filling the form, the Saved / Recent lists.

- `addPageRow(page?)`: Add one editable web page row (name, scheme, port, path, tunnel, remove) to the form.
- `collectPages()`: Read the web page rows from the form.
- `setPages(pages)`: Replace every web page row with the given pages.
- `updateAuthFields()`: Show the password field or the key-file fields, to match the chosen sign-in method.
- `updateSaveBtn()`: Label the Save button "Save changes" when a saved entry is loaded, otherwise "Save".
- `snapshot()`: The saveable parts of the form as one string, so two states can be compared.
- `updateCopyBtn()`: Show "Save as copy" only while a saved entry is loaded and the form has been changed.
- `fillForm(c?)`: Load a connection into the form (or clear the form when called with nothing).
- `listItem(c)`: One entry in the Saved or Recent list: click it to load it, × to delete it.
- `renderLists()`: Redraw the Saved list (alphabetical) and the Recent list (10 most recently used).
- `applyConfig()`: Show or hide parts of the screen to match the feature switches in config.yaml.
- `initConnectForm()`: Called once by `renderer.js`. Adds this part's event listeners and `window.portal.on…()` listeners.

**`renderer-downloads.js`**: The download button and its "Recent downloads" list.

- `fileIcon()`: A small file icon for a list row.
- `downloadStatus(d)`: The status line of a download: "45.0 KB · Done", "1.2 MB of 5.0 MB", "Cancelled" ...
- `renderDownloads()`: Redraw the download button (with its progress ring) and, when it is open, the list.
- `openDownload(d)`: Open a finished download with its usual program, showing any problem in the list.
- `clearDownloads()`: Forget finished downloads (the files stay in the folder).
- `setDownloads(open)`: Open or close the download list.
- `initDownloads()`: Called once by `renderer.js`. Adds this part's event listeners and `window.portal.on…()` listeners.

**`renderer-state.js`**: Shorthand, presets and what the screen is showing.

- `features`, `connections`, `editingId`, `loadedSnap`, `activeTabId`, `tabs`, `PRESETS`: what the screen is showing, shared by every renderer part.
- `$(id)`: Shorthand for document.getElementById.
- `label(c)`: How a connection is named in the lists: its name, or user@host if it has none.
- `detail(c)`: The second line in the lists: user@host:port.
- `setStatus(text, kind?)`: Show a message under the connect form.

**`renderer-tab-bar.js`**: The tab bar after connecting, and switching between it and the connect screen.

- `renderTabs(activeId)`: Redraw the tab bar with one tab highlighted.
- `showConnected(result)`: Switch from the connect form to the tab bar after a successful login.
- `showConnectScreen(message?, kind?)`: Go back to the connect form (after disconnecting or losing the connection).

**`renderer-themes.js`**: The theme dropdown and theme manager (choose, import, export, delete).

- `themeMessage(lines, isError?)`: Show a message in the theme box.
- `adoptImportedThemes()`: Load every imported theme's CSS into the page as its own stylesheet.
- `renderThemeOptions()`: Fill the theme drop-downs (launch screen and cog menu) with "Built-in" and "Imported" groups.
- `currentPalette()`: Read the active theme's main colours by giving a hidden element each CSS variable as its colour.
- `applyTheme(id)`: Switch to a theme (or the default, if that theme doesn't exist), remember it, and tell main-web-views.js its colours.
- `refreshThemes(preferId)`: Reload the theme list from the main process, redraw the drop-downs and apply the saved (or preferred) theme.
- `saveThemeFile(request)`: Wait for an export (theme or template) and say where it was saved.
- `initThemes()`: Called once by `renderer.js`. Adds this part's event listeners and `window.portal.on…()` listeners.

**`renderer-updates.js`**: The "Check for updates" button.

- `updateMessage(text, isError?)`: Show a message under the "Check for updates" button.
- `initUpdates()`: Called once by `renderer.js`. Adds this part's event listeners and `window.portal.on…()` listeners.

**`fuzzy.js`**: The search behind the Files tab. It finds names even if you skip letters or make a small typo.

- module `Fuzzy`: Fuzzy name matcher.
  - `isWordStart(name, i)`: Whether position i starts a word inside name (start of name, or after a space, dot, dash, etc.).
  - `typos(a, b)`: Typing mistakes between two words: a wrong, missing, extra or swapped letter each count as 1.
  - `spread(word, name)`: Shortest stretch of name holding all the letters of word in order, or 0 if there is none.
  - `scoreWord(word, name)`: Score one typed word against a name.
  - `score(query, name)`: How well name matches what was typed: 0 is no match, higher is better.

**`theme-init.js`**: Applies the saved theme as the page loads.

- `(top-level function that runs at load)`: Apply the saved theme to <html data-theme> before the first frame is drawn.

**`tool-files.js`**: The "Files" tab. Two folders side by side: this computer on the left, the server on the right.

- `(top-level function that runs at load)`: Builds the Files tab and registers it with Tools.register('files', …).
  - `extension(name)`: The lower-case extension of a file name, or '' if it has none.
  - `typeName(e)`: The text in the Type column: "Folder", "PNG file", or just "File" if there is no extension.
  - `icon(kind)`: Make a small inline SVG icon.
  - `ofType(list)`: Make a filter test that passes files whose extension is in a space-separated list.
  - `loadSort(side)`: Load a side's saved sort order, or name ascending if none (or it's invalid).
  - `makePane(side, title)`: One side of the file manager.
    - `join(name)`: Full path of an item in the current folder.
    - `byColumn(a, b)`: Sort comparator for the chosen column, with name as the tie-breaker.
    - `visible()`: What is on screen: filtered, searched, then sorted.
    - `selectedEntries()`: The selected items that are on screen, in screen order.
    - `say(text, error?)`: Show a message under the list (red when error is true).
    - `viewChanged()`: The search, filter or sort changed.
    - `setSearch(text)`: Apply new search text.
    - `clearView()`: Reset the search box and filter to show everything (doesn't redraw).
    - `sortBy(column)`: A column heading was clicked: sort by it, or flip the direction if it's already the sort column.
    - `renderHeader()`: Update the header labels, adding ▲ or ▼ to the column being sorted on.
    - `navigate(target)`: Open a folder and show its contents.
    - `refresh()`: Reload the current folder.
    - `render()`: Redraw the list: header, ".." row, one row per visible entry, and the status line.
    - `moveInto(destPath, destName)`: Move the selected items into a folder on this same side (they are dragged onto it).
    - `dropTarget(row, destPath, destName, blocked)`: Make a row a drop target for items dragged from this same side.
    - `btn(text, fn)`: A plain button that runs fn when clicked.
    - `fromOutside(ev)`: True when the drag comes from another app rather than from inside SSH Portal.

**`tool-terminal.js`**: The "Terminal" tab: any number of shell sessions (on the server or on this computer), each in its own small tab, drawn with xterm.js.

- `(top-level function that runs at load)`: Builds the Terminal tab and registers it with Tools.register('terminal', …).
  - `themeColours()`: Read the terminal colours from the active theme so the terminals always match the rest of the app.
  - `refit(s)`: Resize the terminal to fill its box.
  - `start(s)`: Start (or restart) the shell for a session through main-terminal.js.
  - `create(kind)`: Make a new session (a new tab) and show it.
  - `flash(text)`: Show a short message next to the buttons for 4 seconds.
  - `swap(id)`: Swap to another session.
  - `closeSession(id)`: Close one session: end its shell, remove its tab and show another one.
  - `dropAll()`: Remove every session from the screen (main-connection.js closes the shells itself on disconnect).

**`tools.js`**: Shared helpers for the built-in tools (Files and Terminal): building page elements, formatting sizes and dates, small question/confirm dialogs, and showing one tool at a time in the panel. Loaded before tool-files.js, tool-terminal.js and the renderer-*.js files.

- module `Tools`: Shared helpers for the tool panel.
  - `el(tag, props?, ...children)`: Make an element.
  - `fmtSize(bytes)`: A byte count as text, e.g. 1536 becomes "1.5 KB".
  - `fmtTime(ms)`: A timestamp as "YYYY-MM-DD HH:MM" in local time.
  - `fmtMode(mode)`: A permission number as text, e.g. "rwxr-xr-x".
  - `openDialog({…})`: Show the shared modal dialog and wait for the user to close it.
  - `ask(title, text, value?, ok?)`: Ask for a line of text.
  - `askCheck(title, text, value, ok, checkText, checkValue, note)`: Ask for a line of text plus a tick box.
  - `confirm(title, text, ok?, danger?)`: Ask yes/no.
  - `confirmCheck(title, text, ok, checkText, checkValue)`: Ask yes/no with a tick box; resolves to { checked } or null.
  - `register(name, tool)`: Called once by `main.js`. Adds the ipcMain handlers .
  - `show(name)`: Show one tool in the panel and hide the others.
  - `hide()`: Hide the tool panel.
  - `reset(newContext?)`: Called after connecting (context.home is this computer's home folder) and after disconnecting.
  - `onProgress(fn)`: Listen for transfer progress messages from main-files.js.

### Build scripts: `functions/build-scripts/`

**`stamp.js`**: Runs before "npm run dist". Notes which commit is being built, so that the finished app's "Check for updates" button can tell whether GitHub has something newer.

- No functions: it asks git for the current commit (`gitInfo()` in `updater.js`) and writes `functions/build-info.json`.

<p align="right">(<a href="#dev-top">back to top</a>)</p>

## References

**Project structure and IPC** (`main-process/`, `preload/`, `renderer/`)
- Electron process model (main, renderer, preload): https://www.electronjs.org/docs/latest/tutorial/process-model
- Inter-process communication (invoke / handle, send / on): https://www.electronjs.org/docs/latest/tutorial/ipc
- `ipcRenderer.invoke` (returns a promise): https://www.electronjs.org/docs/latest/api/ipc-renderer#ipcrendererinvokechannel-args
- `ipcMain.handle`: https://www.electronjs.org/docs/latest/api/ipc-main#ipcmainhandlechannel-listener
- `webContents.send` (main to screen messages): https://www.electronjs.org/docs/latest/api/web-contents#contentssendchannel-args
- Preload scripts and sandbox limits: https://www.electronjs.org/docs/latest/tutorial/tutorial-preload , https://www.electronjs.org/docs/latest/tutorial/sandbox
- Structured clone (what can be sent over IPC): https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Structured_clone_algorithm
- Promises and async / await: https://developer.mozilla.org/en-US/docs/Learn_web_development/Extensions/Async_JS/Promises
- Node modules (`require`, `module.exports`): https://nodejs.org/api/modules.html
- Classic `<script>` tags share one global scope: https://developer.mozilla.org/en-US/docs/Web/HTML/Element/script
- JSDoc (the `/** … */` comments above each function): https://jsdoc.app/

**SSH connection, tunnels and auto-detect** (`ssh.js`, `tunnel.js`, `discover.js`)
- ssh2 (SSH client for Node: shell, SFTP, `forwardOut`): https://github.com/mscdex/ssh2
- SSH protocol, RFC 4251 (architecture): https://www.rfc-editor.org/rfc/rfc4251
- RFC 4252 (authentication: password, public key): https://www.rfc-editor.org/rfc/rfc4252
- RFC 4253 (transport, host keys and fingerprints): https://www.rfc-editor.org/rfc/rfc4253
- RFC 4254 (channels: shell, port forwarding): https://www.rfc-editor.org/rfc/rfc4254
- Node.js `net` and `tls` (port probing, certificate checks): https://nodejs.org/api/net.html, https://nodejs.org/api/tls.html

**Terminal tab** (`tool-terminal.js`, `localterm.js`)
- xterm.js (terminal screen): https://xtermjs.org/ , addon guide: https://xtermjs.org/docs/guides/using-addons , fit addon: https://xtermjs.org/docs/api/addons/fit
- node-pty prebuilt (local shell): https://github.com/homebridge/node-pty-prebuilt-multiarch
- Pseudo-terminals on Linux/Mac: https://man7.org/linux/man-pages/man7/pty.7.html
- Pseudo-terminals on Windows (ConPTY): https://devblogs.microsoft.com/commandline/windows-command-line-introducing-the-windows-pseudo-console-conpty/
- PuTTY user manual (look and feel only): https://www.chiark.greenend.org.uk/~sgtatham/putty/docs.html

**Files tab** (`sftp.js`, `tool-files.js`, `fuzzy.js`)
- SFTP protocol drafts (v3 is what OpenSSH speaks): https://datatracker.ietf.org/doc/html/draft-ietf-secsh-filexfer-02 , latest draft: https://datatracker.ietf.org/doc/html/draft-ietf-secsh-filexfer-13
- SFTP overview: https://en.wikipedia.org/wiki/SSH_File_Transfer_Protocol
- WinSCP Commander interface (two panes, F5/F7/F2; look and feel only): https://winscp.net/eng/docs/ui_commander , shortcuts: https://winscp.net/eng/docs/ui_commander_key , file panels: https://winscp.net/eng/docs/ui_file_panel
- Electron `shell.trashItem` (local deletes go to the Recycle Bin / Trash): https://www.electronjs.org/docs/latest/api/shell

**Electron app structure** (`main.js`, `preload.js`, `renderer.js`)
- WebContentsView (the server's pages and address tabs): https://www.electronjs.org/docs/latest/api/web-contents-view
- BrowserWindow (full screen, bounds): https://www.electronjs.org/docs/latest/api/browser-window
- ipcMain / ipcRenderer (`window.portal` calls): https://www.electronjs.org/docs/latest/api/ipc-main
- contextBridge and context isolation: https://www.electronjs.org/docs/latest/api/context-bridge , https://www.electronjs.org/docs/latest/tutorial/context-isolation
- Process sandbox and security checklist: https://www.electronjs.org/docs/latest/tutorial/security
- Sessions and partitions (address tabs: remembered vs forgotten site data): https://www.electronjs.org/docs/latest/api/session
- App events, including `certificate-error`: https://www.electronjs.org/docs/latest/api/app
- Clipboard (terminal copy / paste): https://www.electronjs.org/docs/latest/api/clipboard
- Dialogs (open / save pickers): https://www.electronjs.org/docs/latest/api/dialog

**Config, themes and screens** (`config.js`, `themes.js`, `style/`)
- YAML 1.2 (the `config.yaml` format): https://yaml.org/spec/1.2.2/
- CSS custom properties (theme colours): https://developer.mozilla.org/en-US/docs/Web/CSS/Using_CSS_custom_properties
- `<dialog>` element (prompts and the Remember site data box): https://developer.mozilla.org/en-US/docs/Web/HTML/Element/dialog
- Content Security Policy: https://developer.mozilla.org/en-US/docs/Web/HTTP/CSP
- Node.js `fs` and `path` (saved connections, theme files): https://nodejs.org/api/fs.html , https://nodejs.org/api/path.html

**Packaging**
- electron-builder (`npm run dist`, portable `.exe`, `asarUnpack` for node-pty): https://www.electron.build/
- electron-builder targets for macOS (dmg, zip, dir) and Linux (AppImage, deb): https://www.electron.build/mac , https://www.electron.build/linux
- AppImage (the `APPIMAGE` variable and running without installing): https://docs.appimage.org/
- Electron `app.relaunch` (restarting into the new AppImage): https://www.electronjs.org/docs/latest/api/app#apprelaunchoptions

<p align="right">(<a href="#dev-top">back to top</a>)</p>
