/**
 * @file main-updates.js: the "Check for updates" button.
 *
 * Electron type: MAIN PROCESS (a part of main.js).
 *   Why: It shows native dialogs, starts the installer or swaps in the new app (child_process, fs) and quits or
 *   relaunches the app, all main-process only. updater.js does the GitHub check and the build.
 *
 * Moved out of main.js: "UPDATES".
 */

const { app, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const updater = require('./updater');
const { state, config, F, OFF } = require('./main-state');

// =================================================================================================
// UPDATES: THE "CHECK FOR UPDATES" BUTTON
//   updater.js compares this copy with GitHub and builds the new version; this part asks the user,
//   then installs it the way this system needs: the installer on Windows, swapping the .app on macOS,
//   replacing the AppImage on Linux, or opening the .deb in the software installer.
// =================================================================================================
let updating = false; // stops two updates running at once

/**
 * Whether the app may write in a folder (needed to replace the app there).
 * @param {string} dir
 * @returns {boolean}
 */
function canWrite(dir) {
  try {
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Which kind of update this copy needs (a key of updater.TARGETS) and, for macOS and AppImage, what it replaces.
 * @returns {{target: string, install: string|null}|null} null when this system has no in-app updates
 */
function updateTarget() {
  if (process.platform === 'win32') return { target: 'win-installer', install: null };
  if (process.platform === 'darwin') {
    // An installed app runs from ".../SSH Portal.app/Contents/MacOS/SSH Portal". Run from source, the update is
    // installed into Applications (or ~/Applications when Applications can't be written to).
    const bundle = path.resolve(process.execPath, '..', '..', '..');
    if (app.isPackaged && bundle.endsWith('.app')) return { target: 'mac-app', install: bundle };
    const apps = canWrite('/Applications') ? '/Applications' : path.join(app.getPath('home'), 'Applications');
    return { target: 'mac-app', install: path.join(apps, 'SSH Portal.app') };
  }
  if (process.platform === 'linux') {
    // The AppImage runtime sets APPIMAGE to the file's own path. Anything else (the .deb, or running from
    // source) gets a .deb to install.
    if (process.env.APPIMAGE) return { target: 'linux-appimage', install: process.env.APPIMAGE };
    return { target: 'linux-deb', install: null };
  }
  return null;
}

/**
 * Windows: start the installer on its own (detached) so it keeps running after this app quits, then quit.
 * The installer replaces the app, then opens the new version.
 * @param {string} installer - path of "SSH Portal Update.exe"
 */
async function installWindows(installer) {
  await new Promise((resolve, reject) => {
    const p = spawn(installer, [], { detached: true, stdio: 'ignore' });
    p.once('error', reject);
    p.once('spawn', resolve);
    p.unref();
  });
  app.quit();
}

/**
 * macOS: a small script waits for this app to close, swaps the old .app for the new one, then opens it.
 * The app can't replace its own bundle while it is running, so the script does it after the app quits.
 * @param {string} newApp - the built "SSH Portal Update.app"
 * @param {string} target - the .app to replace (or create)
 */
async function installMac(newApp, target) {
  const dir = path.dirname(target);
  fs.mkdirSync(dir, { recursive: true });
  if (!canWrite(dir)) throw new Error(`SSH Portal can't replace itself in ${dir}. The new version is at ${newApp}: drag it there yourself.`);
  const script = path.join(app.getPath('temp'), 'ssh-portal-update.sh');
  // $1 = this app's process id, $2 = the new .app, $3 = where it goes. Paths are passed as arguments, never
  // written into the script, so spaces and quotes in them are safe.
  fs.writeFileSync(
    script,
    [
      '#!/bin/sh',
      '# Written by SSH Portal: wait for it to close, swap in the new app, then open it.',
      'while kill -0 "$1" 2>/dev/null; do sleep 0.5; done',
      'rm -rf "$3" && ditto "$2" "$3" && rm -rf "$2"',
      'open "$3"',
      '',
    ].join('\n'),
  );
  spawn('/bin/sh', [script, String(process.pid), newApp, target], { detached: true, stdio: 'ignore' }).unref();
  app.quit();
}

/**
 * Linux AppImage: put the new AppImage in place of the running one, then restart into it.
 * Renaming over a running file is safe on Linux: the old one keeps running until it closes.
 * @param {string} newFile - the built "SSH Portal Update.AppImage"
 * @param {string} target - the AppImage this app was started from
 */
function installAppImage(newFile, target) {
  if (!canWrite(path.dirname(target))) throw new Error(`SSH Portal can't replace itself in ${path.dirname(target)}. The new version is at ${newFile}.`);
  const next = `${target}.new`;
  fs.copyFileSync(newFile, next); // same folder as the target, so the rename below is one step
  fs.chmodSync(next, 0o755);
  fs.renameSync(next, target);
  fs.rmSync(newFile, { force: true });
  app.relaunch({ execPath: target, args: [] });
  app.quit();
}

/**
 * Linux .deb: installing needs administrator rights, so open the package in the system's software installer
 * and let the user install it there. The app keeps running.
 * @param {string} deb - the built "ssh-portal-update.deb"
 * @returns {Promise<string>} the message for the screen
 */
async function installDeb(deb) {
  const keep = path.join(app.getPath('downloads'), 'ssh-portal-update.deb');
  fs.copyFileSync(deb, keep);
  fs.rmSync(deb, { force: true });
  const problem = await shell.openPath(keep); // '' when it opened
  return problem
    ? `The update is saved as ${keep}. Install it with: sudo apt install "${keep}", then reopen SSH Portal.`
    : `The update opened in your software installer (${keep}). Install it, then reopen SSH Portal.`;
}

/**
 * Check for an update, ask the user, build it, then run the installer and quit.
 * @returns {Promise<{message: string}>} text to show under the button
 */
async function updateApp() {
  const { target, install } = updateTarget();
  const status = (text) => state.win?.webContents.send('update-status', text);
  const found = await updater.check(app.isPackaged);
  if (found.state === 'current') return { message: 'You have the latest version.' };

  // Build the text of the "update?" question.
  const notes = [];
  if (found.state === 'unknown') notes.push("This copy can't be compared with GitHub, so the version there may not be newer.");
  else notes.push(`What's new:\n${found.changes.slice(0, 8).map((c) => `- ${c.slice(0, 120)}`).join('\n')}`);
  if (found.dirty) notes.push('This copy has changes that are not on GitHub. The updated app will not include them.');
  notes.push(
    target === 'linux-deb'
      ? 'The update is built on this computer, which takes a few minutes. It then opens in your software installer for you to install.'
      : 'The update is built on this computer, which takes a few minutes. SSH Portal is then installed and reopened.',
  );
  const answer = await dialog.showMessageBox(state.win, {
    type: 'question',
    buttons: ['Update', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
    message: found.state === 'unknown' ? 'Install the version on GitHub?' : 'An update is available',
    detail: notes.join('\n\n'),
  });
  if (answer.response !== 0) return { message: 'Update cancelled.' };

  const built = await updater.build({
    sha: found.latest,
    tempDir: app.getPath('temp'),
    log: path.join(app.getPath('userData'), 'update.log'),
    onStatus: status,
    target,
  });

  // The .deb is installed by the user in the software installer, so nothing here closes.
  if (target === 'linux-deb') return { message: await installDeb(built) };

  if (state.session) {
    // someone connected while it was building
    const ready = await dialog.showMessageBox(state.win, {
      type: 'question',
      buttons: ['Disconnect and install', 'Not now'],
      defaultId: 1,
      cancelId: 1,
      message: 'The update is ready',
      detail: 'Installing it closes your connection, including any terminals and file copies.',
    });
    if (ready.response !== 0) return { message: 'Update not installed.' };
  }

  // Keep a copy of an edited config.yaml in the data folder, since the installer replaces the app's folder.
  if (app.isPackaged && config.source && !config.source.startsWith(app.getAppPath())) {
    const keep = path.join(app.getPath('userData'), 'config.yaml');
    if (path.resolve(config.source) !== path.resolve(keep)) fs.copyFileSync(config.source, keep);
  }
  status('Installing…');
  if (target === 'win-installer') await installWindows(built);
  else if (target === 'mac-app') await installMac(built, install);
  else installAppImage(built, install);
  return { message: 'Installing…' };
}

// =================================================================================================
// REGISTER: CONNECT THIS PART TO THE APP SCREEN
//   main.js calls register() once at start-up. It adds the ipcMain handlers that answer window.portal
//   (see preload.js) and any app events this part needs.
// =================================================================================================
/** Add this part's ipcMain handlers and app events. Called once by main.js. */
function register() {
  // ---- UPDATES: THE "CHECK FOR UPDATES" BUTTON ----
  ipcMain.handle('update-app', async () => {
    if (!F.updates.update_button) return { error: OFF };
    if (!updateTarget()) return { error: "Updating from the app isn't available on this system." };
    if (updating) return { error: 'An update is already running.' };
    updating = true;
    try {
      return await updateApp();
    } catch (err) {
      return { error: err.message };
    } finally {
      updating = false;
    }
  });
  // Don't leave a half-finished build running after the app closes.
  app.on('will-quit', () => updater.cancel());
}

module.exports = { register };
