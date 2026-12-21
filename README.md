# SSH Portal

Small Electron app. Sign in to any SSH server, then open its web pages in tabs inside the app.

## Run it (Windows PowerShell, needs Node.js LTS from nodejs.org)

    npm install
    npm start

## Build the app (optional)

    npm run dist

Two files appear in the `dist` folder: `SSH Portal Setup <version>.exe` installs the app (Start menu, Installed apps),
and `SSH Portal <version>.exe` is portable and runs without installing.

## Updating

Click **Check for updates** at the bottom left of the launch screen. If the `main` branch on GitHub is newer, the app
downloads it, builds it on your computer, installs it and reopens. This needs Windows and Node.js, and takes a few minutes.
The portable version also updates to the installed app. Your own `config.yaml` is kept: it is copied to the app's data folder
(`%APPDATA%`), and one placed next to the `.exe` still takes priority. If a build fails, see `update.log` in that folder.

## Folder layout

    index.html            the app screen
    config.yaml           turns features on/off (true/false)
    functions/            all JavaScript (main.js starts the app; config.js reads config.yaml)
    style/style.css       main stylesheet (layout; loads the themes)
    style/themes/         one Theme_<Name>.css per theme, plus Theme_TEMPLATE.css
    style/icons/          icons (SSH_Portal_Icon_Sqaure.png is the app icon)

## Electron file types

An Electron app is split into three kinds of script: the **main process** (one Node.js process with full system
access that runs the app), **renderer processes** (sandboxed web pages, one per window or view) and **preload
scripts** (a small bridge that runs inside a page before its own scripts). Electron only finds the main file by
itself, through `"main"` in `package.json`; the preload is named in `webPreferences.preload` and renderer scripts
are ordinary `<script>` tags. Each file below says the same at the top of the file.

| File | Electron type | Why it is that type |
| --- | --- | --- |
| `functions/main.js` | Main process (entry point) | Named by `"main"` in `package.json`. Only the main process can create windows and web page views, show dialogs, use the clipboard and Recycle Bin, and answer the screen's `ipcMain` requests |
| `functions/ssh.js` | Main process (helper) | Opens SSH connections with ssh2; the sandboxed screen can't use the network |
| `functions/tunnel.js` | Main process (helper) | Listens on a local TCP port with Node's `net` |
| `functions/discover.js` | Main process (helper) | Runs commands and probes ports through ssh2 and Node's `tls` |
| `functions/sftp.js` | Main process (helper) | Reads and writes files locally (`fs`) and on the server (SFTP) |
| `functions/localterm.js` | Main process (helper) | Starts a local shell with node-pty, a native Node module |
| `functions/store.js` | Main process (helper) | Saves connections and host keys to JSON files with `fs` |
| `functions/config.js` | Main process (helper) | Reads `config.yaml` from disk before the window exists |
| `functions/themes.js` | Main process (helper) | Checks, copies and deletes theme files with `fs` |
| `functions/updater.js` | Main process (helper) | Calls GitHub and runs npm, tar and taskkill with `child_process` |
| `functions/preload.js` | Preload script | Attached to the app window by `webPreferences.preload`; the only screen-side code allowed to use `ipcRenderer` and `contextBridge`, so it exposes `window.portal` |
| `functions/renderer.js` | Renderer (app screen script) | Draws the connect form, lists, tab bar and themes; no Node access, asks main.js through `window.portal` |
| `functions/tools.js` | Renderer (app screen script) | Builds page elements and dialogs and switches the tool panel |
| `functions/tool-files.js` | Renderer (app screen script) | Draws the Files tab; the file and SFTP work itself happens in the main process |
| `functions/tool-terminal.js` | Renderer (app screen script) | Draws terminals with xterm.js; the shells run in the main process |
| `functions/fuzzy.js` | Renderer (app screen script) | File-name search for the Files tab (also loadable in Node for tests) |
| `functions/theme-init.js` | Renderer (app screen script, in `<head>`) | Applies the saved theme before the first frame is drawn |
| `functions/stamp.js` | Build script (plain Node) | Run by `npm run dist` (`predist`); never runs inside the app |
| `index.html` | Renderer page | Loaded into the window by `win.loadFile()`; the server's web pages are separate views, not part of it |
| `style/style.css`, `style/themes/*.css` | Renderer stylesheets | Style the app screen only |
| `config.yaml` | Data read by the main process | Feature switches, read by `config.js` at start-up |
| `package.json` | Project file | Names the main file (`"main"`), the npm scripts and the electron-builder settings |
| `functions/build-info.json` | Data read by the main process | Written by `stamp.js`; tells `updater.js` which commit this build is |

## Using it

- **Address, port, username**: any SSH server. Port defaults to 22.
- **Sign in with**: password, or a private key file (with optional passphrase).
- **Web pages**: the pages to open after a successful login. Use the preset dropdown
  or add your own (name, http/https, port, path).
  - Without "SSH tunnel" the page opens directly at `address:port`.
  - With "SSH tunnel" the page is reached through the SSH connection, at the server's own
    localhost. Use this for services that aren't exposed to the network.
    (Some apps, such as Homepage, only answer to certain hostnames. A tunnelled page uses
    127.0.0.1, which they may refuse.)
- **Auto-detect web pages**: after login the app asks the server which TCP ports are listening
  (`ss`, or `netstat` as a fallback), sends one plain `GET /` to each over the SSH connection, and adds
  a tab for every port that answers HTTP or HTTPS. Ports bound only to localhost are tunnelled
  automatically. Up to 12 are added, and the tab names come from each page's title.
  This needs a normal shell login on the server. Ports you listed by hand are not added twice.
- **Theme**: bottom of the left sidebar. Built-in: Futuristic (Blue, Red, Green) and Basic (White, Black). The default is Black (`DEFAULT_THEME` in `functions/theme-init.js`).
  Your choice is remembered. If the chosen theme is ever removed, the app goes back to the default and says so.
  - **Import…** adds one or more `Theme_<Name>.css` files (the name may end in `_futuristic` or `_basic`, as the built-in ones do). They are checked first (file name format, one rule, every setting present, unique id and display name, no `@import`/`url()`/markup) and a clear reason is shown for any that are refused. Importing a file with the same id as a theme you already imported **replaces** it (edit the file, import again); built-in themes can't be replaced.
  - **More themes**: the [SSH Portal Themes](https://github.com/Ollie-S23/SSH-Portal-Themes) library has additional themes. Download a theme's `.css` file, then add it with **Import…**.
  - **Export…** saves the selected theme as a file. **Template…** saves `Theme_TEMPLATE.css`, which explains every setting and the file name format (`Theme_<Name>.css`, optionally ending `_futuristic` or `_basic`; letters/numbers/hyphens, unique id). The id in the rule is the lowercase name; with an ending it can also be `<name>-futuristic` / `<name>-basic`, so `Theme_Orange_futuristic.css` and `Theme_Orange_basic.css` can both be imported.
  - **Delete** removes an imported theme (built-in ones cannot be deleted). Imported themes live in the app's data folder, in `themes`.
  - To make a built-in theme the default, move the `:root,` prefix in its file and change `DEFAULT_THEME`.
  - Checker code: `functions/themes.js`.
- **Files tab**: after connecting, two panes like WinSCP: this computer on the left, the server on the right.
  Browse (double-click to open a folder, type a path, Up, Refresh, drive list), make folders (F7) and empty files (Shift+F4), rename (F2),
  delete (Delete key; local files go to the Recycle Bin / Trash), and copy files or whole folders between the two:
  select items and use "Upload →" or "← Download" (or drag across, or F5). Drag items onto a folder (or onto `..`) in the same list to move them into it; nothing is overwritten. It asks before replacing anything that already exists,
  shows progress, and can be cancelled. Needs SFTP on the server.
  - **Drag in from other apps**: drop files or folders from File Explorer, the desktop or another program onto either side.
    They are copied into the folder open there (the originals stay where they are), and it asks before replacing anything.
  - **Sort**: click Name, Type, Size, Modified or Permissions; click again to reverse. Folders stay on top. The order is remembered.
  - **Filter**: the drop-down shows only folders, files, or one kind of file (images, documents, code and so on).
  - **Search** (Ctrl+F): finds names in the open folder, best match first, even with skipped letters or small typos
    (`cfgyml` or `confg` finds `config.yaml`). It doesn't look inside subfolders. Esc shows everything again.
  - Anything hidden by a search or filter is unselected, so it can't be deleted or copied by accident.
- **Terminal tab**: after connecting, a tab with command-line sessions, like PuTTY. "+ Server" opens a shell on the server
  over the same SSH login; "+ This computer" opens a shell on your own computer (PowerShell on Windows, your login shell on Mac/Linux).
  Open up to 12, switch between them with the small tabs, close one with its ×. Tab completion works.
  Copy: select text and press Ctrl+C (with nothing selected, Ctrl+C is the normal interrupt) or Ctrl+Shift+C. Paste: Ctrl+V,
  Ctrl+Shift+V, or right-click. Right-click also copies a selection.
- **Right-click menu** on web pages: save or copy an image, open, save or copy a link, cut/copy/paste in text
  boxes, and back/forward/reload on the page. "Save image as…" and "Save link as…" go into the download list.
- **Downloads**: a file a web page downloads (in any tab) is saved to your Downloads folder, with " (1)" added if
  the name is taken. A download button appears in the tab bar: its ring fills while files download, and clicking it
  shows the recent downloads with their size, state and folder. Click a finished file's name to open it, or
  "Show in folder" to see it in File Explorer. The taskbar icon shows progress too. Switch it off with
  `tabs.downloads_button` in config.yaml (downloads then ask where to save). Right-click "Save image as…" /
  "Save link as…" always ask where to save; set `tabs.downloads_ask_where: true` to be asked for every download.
- **Saved / Recent**: click an entry to fill the form. Tick "Keep in the Saved list" to pin it when you connect,
  or press **Save** (next to Connect) to save the details without connecting. After you load a saved entry and
  edit it, the button reads **Save changes** and updates that entry. Once you change a field, **Save as copy**
  appears and saves the changes as a new entry instead. If you left the name alone the copy is named
  "name - Copy", then "name - Copy(2)", "name - Copy(3)" and so on. Passwords are never saved.
  Recent keeps the last 15 unsaved connections.
- If SSH fails, you get "Failed: <reason>" and no pages open.

## Security notes

- Passwords and key passphrases are never saved. Only address, port, username, key file path
  and the page list are stored (in the app's data folder).
- The first time you connect, the server's host key fingerprint is remembered. If it changes
  later, the connection is refused. Deleting the entry from the lists clears it.
- Self-signed certificates are accepted only for https pages you listed, for that server.
- Links to other websites open in your normal browser.

## References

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

## Turning features on and off (config.yaml)

`config.yaml` lists every feature with a comment. Change `true` to `false` to turn one off, or comment the line out
(`#`) to use its default (on). Close and reopen the app to apply. Switched-off features are hidden and also refused by the program.
Sections: `connection` (password / key login, auto-detect and its page limit, custom pages, SSH tunnels, self-signed certificates),
`saved` (Saved list, Recent list and its size), `tabs` (Reload, Disconnect, Full screen, "+" address tab, remember site data), `tools` (Files, Terminal, This computer shell), `themes` (theme picker, import, export, template, delete), `updates` (Check for updates button).
The app looks for it next to the `.exe` first, so the portable build can be changed without rebuilding; otherwise it uses the copy built in.
The server identity check (host key) and "passwords are never stored" can't be turned off.
