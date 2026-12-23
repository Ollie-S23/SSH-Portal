<a id="readme-top"></a>

<!-- PROJECT SHIELDS -->
[![Contributors][contributors-shield]][contributors-url]
[![Forks][forks-shield]][forks-url]
[![Stargazers][stars-shield]][stars-url]
[![Issues][issues-shield]][issues-url]
[![MIT License][license-shield]][license-url]
[![LinkedIn][linkedin-shield]][linkedin-url]

<!-- PROJECT LOGO -->
<br />
<div align="center">
  <a href="https://github.com/Ollie-S23/SSH-Portal">
    <img src="style/icons/SSH_Portal_Icon_Sqaure.png" alt="SSH Portal logo" width="80" height="80">
  </a>

  <h3 align="center">SSH Portal</h3>

  <p align="center">
    Sign in to any SSH server, then open its web pages, files and terminal in tabs inside one app.
    <br />
    <a href="dev-notes.md"><strong>Developer notes »</strong></a>
    <br />
    <br />
    <a href="#usage">See it in use</a>
    &middot;
    <a href="https://github.com/Ollie-S23/SSH-Portal/issues/new?labels=bug">Report Bug</a>
    &middot;
    <a href="https://github.com/Ollie-S23/SSH-Portal/issues/new?labels=enhancement">Request Feature</a>
  </p>
</div>

<!-- TABLE OF CONTENTS -->
<details>
  <summary>Table of Contents</summary>
  <ol>
    <li>
      <a href="#about-the-project">About The Project</a>
      <ul>
        <li><a href="#built-with">Built With</a></li>
      </ul>
    </li>
    <li>
      <a href="#getting-started">Getting Started</a>
      <ul>
        <li><a href="#prerequisites">Prerequisites</a></li>
        <li><a href="#installation">Installation</a></li>
        <li><a href="#build-the-app-optional">Build the app</a></li>
        <li><a href="#updating">Updating</a></li>
      </ul>
    </li>
    <li>
      <a href="#usage">Usage</a>
      <ul>
        <li><a href="#using-it">Using it</a></li>
        <li><a href="#turning-features-on-and-off-configyaml">Turning features on and off</a></li>
        <li><a href="#security-notes">Security notes</a></li>
      </ul>
    </li>
    <li><a href="#roadmap">Roadmap</a></li>
    <li><a href="#contributing">Contributing</a></li>
    <li><a href="#license">License</a></li>
    <li><a href="#contact">Contact</a></li>
    <li><a href="#acknowledgments">Acknowledgments</a></li>
    <li><a href="dev-notes.md">Developer notes (separate file)</a></li>
  </ol>
</details>

<!-- ABOUT THE PROJECT -->
## About The Project

> **This README is for people using SSH Portal.** If you want to read or change the code, see
> [dev-notes.md](dev-notes.md): how the app is built, how its files talk to each other, how to add a feature, and a
> reference of every function.
>
> **More themes** are available in the [SSH Portal Themes](https://github.com/Ollie-S23/SSH-Portal-Themes) library:
> download a theme's `.css` file and add it with **Import…** under Theme on the launch screen.

[![SSH Portal showing a server's dashboard in a tab][product-screenshot]](https://github.com/Ollie-S23/SSH-Portal)

SSH Portal is a small desktop app for home servers and homelabs. You sign in once over SSH, and the server's web pages
(Cockpit, Portainer, Jellyfin, Pi-hole, your own dashboards …) open as tabs inside the app, even ones that only listen
on the server itself, through an SSH tunnel.

Here's what it does:
* Opens the server's web pages in tabs, with optional SSH tunnels and auto-detection of the ports that serve web pages
* A **Files** tab with two panes (this computer and the server, over SFTP) for copying, moving, renaming and deleting
* A **Terminal** tab with shells on the server and on your own computer
* "+" tabs for any other website, a download list and a right-click menu like a normal browser
* Saved and recent connections (never passwords), themes you can import and export, and switches in `config.yaml`
  to turn any feature off

<p align="right">(<a href="#readme-top">back to top</a>)</p>

### Built With

* [![Electron][Electron-badge]][Electron-url]
* [![Node.js][Node-badge]][Node-url]
* [![JavaScript][JS-badge]][JS-url]
* [![HTML5][HTML-badge]][HTML-url]
* [![CSS3][CSS-badge]][CSS-url]
* [ssh2](https://github.com/mscdex/ssh2) (SSH, SFTP and tunnels), [xterm.js](https://xtermjs.org/) (terminal screen),
  [node-pty](https://github.com/homebridge/node-pty-prebuilt-multiarch) (local shell) and
  [electron-builder](https://www.electron.build/) (Windows installer)

<p align="right">(<a href="#readme-top">back to top</a>)</p>

<!-- GETTING STARTED -->
## Getting Started

To run SSH Portal from the source code, or build your own installer, follow these steps.

### Prerequisites

* [Node.js LTS](https://nodejs.org/) (includes npm). Check it's installed:
  ```sh
  node --version
  npm --version
  ```
* [Git](https://git-scm.com/), to clone the project
* An SSH server to connect to (any Linux server, Raspberry Pi, NAS …)

### Installation

1. Clone the repo
   ```sh
   git clone https://github.com/Ollie-S23/SSH-Portal.git
   cd SSH-Portal
   ```
2. Install the npm packages
   ```sh
   npm install
   ```
3. Start the app
   ```sh
   npm start
   ```
4. Optional: change what's switched on in `config.yaml` (see [Turning features on and off](#turning-features-on-and-off-configyaml))

### Build the app (optional)

Build on the system you want the app for (electron-builder makes macOS apps only on a Mac):

    npm run dist

`npm run dist` builds for the computer you run it on. The files appear in the `dist` folder:

| System | Command | What you get |
| --- | --- | --- |
| Windows | `npm run dist` or `npm run dist:win` | `SSH Portal Setup <version>.exe` installs the app (Start menu, Installed apps); `SSH Portal <version>.exe` is portable and runs without installing |
| macOS | `npm run dist` or `npm run dist:mac` | `SSH Portal-<version>.dmg` (open it and drag the app to Applications) and a `.zip` of the app |
| Linux | `npm run dist` or `npm run dist:linux` | `SSH Portal-<version>.AppImage` (make it executable and run it, no install) and `ssh-portal_<version>_amd64.deb` (install with `sudo apt install ./ssh-portal_<version>_amd64.deb`) |

The macOS app isn't signed with an Apple developer certificate. A copy you build yourself opens normally; a copy
downloaded from somewhere else needs right-click, then **Open** the first time.

### Updating

Click **Check for updates** at the bottom left of the launch screen. If the `main` branch on GitHub is newer, the app
downloads it and builds it on your computer, then installs it. This needs [Node.js](https://nodejs.org/) and takes a few
minutes. How it is installed depends on your system:

- **Windows**: the installer runs and the new version opens. The portable version also updates to the installed app.
- **macOS**: the app closes, the new `SSH Portal.app` replaces the old one, and it opens again. When you run it from the
  source code, the update is installed into Applications.
- **Linux, AppImage**: the AppImage file is replaced with the new one and the app restarts.
- **Linux, .deb or source code**: the new `.deb` is saved in Downloads and opens in your software installer. Install it
  there, then reopen SSH Portal.

Your own `config.yaml` is kept: it is copied to the app's data folder (`%APPDATA%\ssh-portal` on Windows,
`~/Library/Application Support/ssh-portal` on macOS, `~/.config/ssh-portal` on Linux), and one placed next to the app
(the Windows `.exe` or the Linux AppImage) still takes priority. If a build fails, see `update.log` in that folder.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

<!-- USAGE EXAMPLES -->
## Usage

### Using it

![The connect screen with a saved connection and one web page](images/connect-screen.png)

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
- **Theme**: bottom of the left sidebar. Built-in: Futuristic (Blue, Red, Green) and Basic (White, Black). The default is Black (`DEFAULT_THEME` in `functions/renderer/theme-init.js`).
  Your choice is remembered. If the chosen theme is ever removed, the app goes back to the default and says so.
  - **Import…** adds one or more `Theme_<Name>.css` files (the name may end in `_futuristic` or `_basic`, as the built-in ones do). They are checked first (file name format, one rule, every setting present, unique id and display name, no `@import`/`url()`/markup) and a clear reason is shown for any that are refused. Importing a file with the same id as a theme you already imported **replaces** it (edit the file, import again); built-in themes can't be replaced.
  - **More themes**: the [SSH Portal Themes](https://github.com/Ollie-S23/SSH-Portal-Themes) library has additional themes. Download a theme's `.css` file, then add it with **Import…**.
  - **Export…** saves the selected theme as a file. **Template…** saves `Theme_TEMPLATE.css`, which explains every setting and the file name format (`Theme_<Name>.css`, optionally ending `_futuristic` or `_basic`; letters/numbers/hyphens, unique id). The id in the rule is the lowercase name; with an ending it can also be `<name>-futuristic` / `<name>-basic`, so `Theme_Orange_futuristic.css` and `Theme_Orange_basic.css` can both be imported.
  - **Delete** removes an imported theme (built-in ones cannot be deleted). Imported themes live in the app's data folder, in `themes`.
  - To make a built-in theme the default, move the `:root,` prefix in its file and change `DEFAULT_THEME`.
  - Checker code: `functions/main-process/themes.js`.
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

  ![The Files tab: this computer on the left, the server on the right](images/files-tab.png)

- **Terminal tab**: after connecting, a tab with command-line sessions, like PuTTY. "+ Server" opens a shell on the server
  over the same SSH login; "+ This computer" opens a shell on your own computer (PowerShell on Windows, your login shell on Mac/Linux).
  Open up to 12, switch between them with the small tabs, close one with its ×. Tab completion works.
  Copy: select text and press Ctrl+C (with nothing selected, Ctrl+C is the normal interrupt) or Ctrl+Shift+C. Paste: Ctrl+V,
  Ctrl+Shift+V, or right-click. Right-click also copies a selection.

  ![The Terminal tab with a shell on the server](images/terminal-tab.png)

- **Address tabs ("+")**: the "+" at the end of the tab bar opens any web address in a tab on this computer (not through
  the server). Type a new address in the box at the top and press Enter to go there.
  - **Remember site data**: each address tab either keeps the site's cookies and sign-ins on this computer (so you stay
    signed in next time) or forgets them when the app closes. You choose when you open the tab, and you're asked again
    whenever the tab moves to a different site, whether you typed the address, clicked a link or were redirected.
    Each question shows the address it is about.
  - The **Remembered / Not remembered** button next to the address box shows the choice for the site on screen; click
    it to change it. You stay signed in either way: the site's cookies move with the choice.
  - **Remind URL on start** (in the settings cog, on by default): asks "Remember this site?" whenever a tab opens an
    address or moves to a different site. Turn it off to stop asking: a **Default for new sites** drop-down appears
    (**Remember** or **Forget**), and that choice is used. You can still change any tab with the button next to the
    address box.
  - **Remind me every time about tab saving on address change or close** (in the settings cog, on by default): before
    a tab leaves a site or is closed, it shows that site's address and whether its data is remembered, so you can
    change your mind or cancel. Turn it off to close tabs and change sites without the reminder.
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

### Turning features on and off (config.yaml)

`config.yaml` lists every feature with a comment. Change `true` to `false` to turn one off, or comment the line out
(`#`) to use its default (on). Close and reopen the app to apply. Switched-off features are hidden and also refused by the program.
Sections: `connection` (password / key login, auto-detect and its page limit, custom pages, SSH tunnels, self-signed certificates),
`saved` (Saved list, Recent list and its size), `tabs` (Reload, Disconnect, Full screen, "+" address tab, remember site data), `tools` (Files, Terminal, This computer shell), `themes` (theme picker, import, export, template, delete), `updates` (Check for updates button).
The app looks for it in these places, in order, and uses the first one it finds:

1. Next to the app, so a built copy can be changed without rebuilding: next to the `.exe` on Windows (installed or
   portable) or next to the `.AppImage` file on Linux.
2. The app's data folder: `%APPDATA%\ssh-portal` on Windows, `~/Library/Application Support/ssh-portal` on macOS,
   `~/.config/ssh-portal` on Linux. Use this on macOS and for the Linux `.deb`. The update button also keeps a copy here.
3. The copy built into the app.

The server identity check (host key) and "passwords are never stored" can't be turned off.

### Security notes

- Passwords and key passphrases are never saved. Only address, port, username, key file path
  and the page list are stored (in the app's data folder).
- The first time you connect, the server's host key fingerprint is remembered. If it changes
  later, the connection is refused. Deleting the entry from the lists clears it.
- Self-signed certificates are accepted only for https pages you listed, for that server.
- Links to other websites open in your normal browser.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

<!-- ROADMAP -->
## Roadmap

- [x] Web page tabs with SSH tunnels and auto-detect
- [x] Files tab (two panes, SFTP, drag and drop, copy queue)
- [x] Terminal tab (server and this computer)
- [x] Themes with import, export and a template
- [x] Download list and right-click menu on web pages
- [x] Code sorted into `main-process/`, `preload/` and `renderer/` folders
- [x] Builds and in-app updates for macOS and Linux
- [ ] Check the sender of every IPC message (an item on Electron's security checklist)

See the [open issues](https://github.com/Ollie-S23/SSH-Portal/issues) for proposed features and known issues.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

<!-- CONTRIBUTING -->
## Contributing

Suggestions and fixes are welcome. Read [dev-notes.md](dev-notes.md) first: it explains where code goes and how to
[add a feature](dev-notes.md#adding-a-feature).

1. Fork the project
2. Create your feature branch (`git checkout -b feature/AmazingFeature`)
3. Commit your changes (`git commit -m 'Add some AmazingFeature'`)
4. Push to the branch (`git push origin feature/AmazingFeature`)
5. Open a pull request

<p align="right">(<a href="#readme-top">back to top</a>)</p>

<!-- LICENSE -->
## License

Distributed under the MIT License. See `LICENSE` for more information.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

<!-- CONTACT -->
## Contact

Oliver Scott - [GitHub](https://github.com/Ollie-S23) - [LinkedIn](https://www.linkedin.com/in/oliverscottmelbourne) - oliverscott.business@gmail.com

Project Link: [https://github.com/Ollie-S23/SSH-Portal](https://github.com/Ollie-S23/SSH-Portal)

<p align="right">(<a href="#readme-top">back to top</a>)</p>

<!-- ACKNOWLEDGMENTS -->
## Acknowledgments

* [Electron](https://www.electronjs.org/)
* [ssh2](https://github.com/mscdex/ssh2)
* [xterm.js](https://xtermjs.org/)
* [node-pty prebuilt](https://github.com/homebridge/node-pty-prebuilt-multiarch)
* [electron-builder](https://www.electron.build/)
* [SSH Portal Themes](https://github.com/Ollie-S23/SSH-Portal-Themes), the extra theme library
* [Best-README-Template](https://github.com/othneildrew/Best-README-Template), the layout of this README
* [Img Shields](https://shields.io)

<p align="right">(<a href="#readme-top">back to top</a>)</p>

<!-- MARKDOWN LINKS & IMAGES -->
<!-- https://www.markdownguide.org/basic-syntax/#reference-style-links -->
[contributors-shield]: https://img.shields.io/github/contributors/Ollie-S23/SSH-Portal.svg?style=for-the-badge
[contributors-url]: https://github.com/Ollie-S23/SSH-Portal/graphs/contributors
[forks-shield]: https://img.shields.io/github/forks/Ollie-S23/SSH-Portal.svg?style=for-the-badge
[forks-url]: https://github.com/Ollie-S23/SSH-Portal/network/members
[stars-shield]: https://img.shields.io/github/stars/Ollie-S23/SSH-Portal.svg?style=for-the-badge
[stars-url]: https://github.com/Ollie-S23/SSH-Portal/stargazers
[issues-shield]: https://img.shields.io/github/issues/Ollie-S23/SSH-Portal.svg?style=for-the-badge
[issues-url]: https://github.com/Ollie-S23/SSH-Portal/issues
[license-shield]: https://img.shields.io/github/license/Ollie-S23/SSH-Portal.svg?style=for-the-badge
[license-url]: https://github.com/Ollie-S23/SSH-Portal/blob/main/LICENSE
[linkedin-shield]: https://img.shields.io/badge/-LinkedIn-black.svg?style=for-the-badge&logo=linkedin&colorB=555
[linkedin-url]: https://www.linkedin.com/in/oliverscottmelbourne
[product-screenshot]: images/screenshot.png
[Electron-badge]: https://img.shields.io/badge/Electron-2B2E3A?style=for-the-badge&logo=electron&logoColor=9FEAF9
[Electron-url]: https://www.electronjs.org/
[Node-badge]: https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white
[Node-url]: https://nodejs.org/
[JS-badge]: https://img.shields.io/badge/JavaScript-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black
[JS-url]: https://developer.mozilla.org/en-US/docs/Web/JavaScript
[HTML-badge]: https://img.shields.io/badge/HTML5-E34F26?style=for-the-badge&logo=html5&logoColor=white
[HTML-url]: https://developer.mozilla.org/en-US/docs/Web/HTML
[CSS-badge]: https://img.shields.io/badge/CSS3-1572B6?style=for-the-badge&logo=css3&logoColor=white
[CSS-url]: https://developer.mozilla.org/en-US/docs/Web/CSS
