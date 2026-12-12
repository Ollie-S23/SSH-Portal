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
    functions/            all JavaScript (main.js starts the app)
    style/style.css       styles and themes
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
- **Theme**: bottom of the left sidebar. Futuristic (Blue, Red, Green) or Basic (White, Black).
  Your choice is remembered. To add a theme, add a `:root[data-theme="..."]` block in `style/style.css`,
  an `<option>` in `index.html`, the name in `functions/theme-init.js`, and a colour entry in `PALETTE` in `functions/main.js`.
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
