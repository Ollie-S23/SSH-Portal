# SSH Portal

Small Electron app. Sign in to any SSH server, then open its web pages in tabs inside the app.

## Run it (Windows PowerShell, needs Node.js LTS from nodejs.org)

    npm install
    npm start

## Build a single .exe (optional)

    npm run dist

The portable .exe appears in the `dist` folder.

## Folder layout

    index.html            the app screen
    config.yaml           turns features on/off (true/false)
    functions/            all JavaScript (main.js starts the app; config.js reads config.yaml)
    style/style.css       main stylesheet (layout; loads the themes)
    style/themes/         one Theme_<Name>.css per theme, plus Theme_TEMPLATE.css
    style/icons/          icons (SSH_Portal_Icon_Sqaure.png is the app icon)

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
  - **Import…** adds one or more `Theme_<Name>.css` files. They are checked first (file name format, one rule, every setting present, unique id and display name, no `@import`/`url()`/markup) and a clear reason is shown for any that are refused.
  - **Export…** saves the selected theme as a file. **Template…** saves `Theme_TEMPLATE.css`, which explains every setting and the file name format (`Theme_<Name>.css`, letters/numbers/hyphens, unique).
  - **Delete** removes an imported theme (built-in ones cannot be deleted). Imported themes live in the app's data folder, in `themes`.
  - To make a built-in theme the default, move the `:root,` prefix in its file and change `DEFAULT_THEME`.
  - Checker code: `functions/themes.js`.
- **Files tab**: after connecting, two panes like WinSCP: this computer on the left, the server on the right.
  Browse (double-click to open a folder, type a path, Up, Refresh, drive list), make folders (F7), rename (F2),
  delete (Delete key; local files go to the Recycle Bin / Trash), and copy files or whole folders between the two:
  select items and use "Upload →" or "← Download" (or drag across, or F5). It asks before replacing anything that already exists,
  shows progress, and can be cancelled. Needs SFTP on the server.
- **Terminal tab**: after connecting, a tab with command-line sessions, like PuTTY. "+ Server" opens a shell on the server
  over the same SSH login; "+ This computer" opens a shell on your own computer (PowerShell on Windows, your login shell on Mac/Linux).
  Open up to 12, switch between them with the small tabs, close one with its ×. Tab completion works.
  Copy: select text and press Ctrl+C (with nothing selected, Ctrl+C is the normal interrupt) or Ctrl+Shift+C. Paste: Ctrl+V,
  Ctrl+Shift+V, or right-click. Right-click also copies a selection.
- **Saved / Recent**: click an entry to fill the form. Tick "Keep in the Saved list" to pin it.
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

- https://www.electronjs.org/docs/latest/api/web-contents-view
- https://www.electronjs.org/docs/latest/tutorial/security
- https://github.com/mscdex/ssh2
- https://www.electron.build/
- https://xtermjs.org/
- https://github.com/homebridge/node-pty-prebuilt-multiarch

## Turning features on and off (config.yaml)

`config.yaml` lists every feature with a comment. Change `true` to `false` to turn one off, or comment the line out
(`#`) to use its default (on). Close and reopen the app to apply. Switched-off features are hidden and also refused by the program.
Sections: `connection` (password / key login, auto-detect and its page limit, custom pages, SSH tunnels, self-signed certificates),
`saved` (Saved list, Recent list and its size), `tabs` (Reload, Disconnect, Full screen, "+" address tab, remember site data), `tools` (Files, Terminal, This computer shell), `themes` (theme picker, import, export, template, delete).
The app looks for it next to the `.exe` first, so the portable build can be changed without rebuilding; otherwise it uses the copy built in.
The server identity check (host key) and "passwords are never stored" can't be turned off.
