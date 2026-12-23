/**
 * @file main-files.js: the Files tab: this computer's files, the server's files, and copying between them.
 *
 * Electron type: MAIN PROCESS (a part of main.js).
 *   Why: It uses Node's fs, the Recycle Bin (shell.trashItem) and SFTP (sftp.js), none of which the sandboxed
 *   screen can reach. tool-files.js draws the tab.
 *
 * Moved out of main.js: "FILES TAB, LEFT SIDE", "FILES TAB, RIGHT SIDE" and "COPYING".
 */

const { ipcMain, shell } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { Remote } = require('./sftp');
const { state } = require('./main-state');
const { OFF_TOOL, filesOn, getRemote, str, tool } = require('./main-tool-helpers');

// =================================================================================================
// REGISTER: CONNECT THIS PART TO THE APP SCREEN
//   main.js calls register() once at start-up. It adds the ipcMain handlers that answer window.portal
//   (see preload.js) and any app events this part needs.
// =================================================================================================
/** Add this part's ipcMain handlers and app events. Called once by main.js. */
function register() {
  // ===============================================================================================
  // FILES TAB, LEFT SIDE: THIS COMPUTER'S FILES (Node's fs)
  //   List, create, rename, move and delete on this computer. Deleted items go to the Recycle Bin / Trash.
  // ===============================================================================================
  // List a local folder (the home folder by default).
  ipcMain.handle('local-list', (_e, dir) => {
    if (!filesOn()) return { error: OFF_TOOL };
    try {
      const where = path.resolve(str(dir) || os.homedir());
      const entries = [];
      for (const name of fs.readdirSync(where)) {
        try {
          const s = fs.statSync(path.join(where, name)); // follows links, so a link to a folder opens like a folder
          entries.push({ name, isDir: s.isDirectory(), size: s.size, mtimeMs: s.mtimeMs });
        } catch {
          /* skip files that can't be read */
        }
      }
      return { path: where, parent: path.dirname(where), entries };
    } catch (err) {
      return { error: `Can't open that folder: ${err.message}` };
    }
  });

  // Drive roots that exist (A:\ to Z:\ on Windows; just "/" elsewhere).
  ipcMain.handle('local-drives', () => {
    if (process.platform !== 'win32') return ['/'];
    const out = [];
    for (let c = 65; c <= 90; c++) {
      // 65..90 are the character codes for A..Z
      const root = `${String.fromCharCode(c)}:\\`;
      if (fs.existsSync(root)) out.push(root);
    }
    return out;
  });

  // New local folder. Names with slashes are refused so nothing is created outside dir.
  ipcMain.handle('local-mkdir', (_e, dir, name) => {
    if (!filesOn()) return { error: OFF_TOOL };
    try {
      if (!str(dir) || !str(name, 255) || /[\\/]/.test(name)) return { error: 'Enter a folder name without slashes.' };
      fs.mkdirSync(path.join(dir, name));
      return { ok: true };
    } catch (err) {
      return { error: err.message };
    }
  });

  // New empty local file.
  ipcMain.handle('local-mkfile', (_e, dir, name) => {
    if (!filesOn()) return { error: OFF_TOOL };
    try {
      if (!str(dir) || !str(name, 255) || /[\\/]/.test(name)) return { error: 'Enter a file name without slashes.' };
      fs.writeFileSync(path.join(dir, name), '', { flag: 'wx' }); // wx: never overwrite an existing file
      return { ok: true };
    } catch (err) {
      return { error: err.code === 'EEXIST' ? `${name} already exists.` : err.message };
    }
  });

  // Rename a local item within its folder; never overwrites.
  ipcMain.handle('local-rename', (_e, from, newName) => {
    if (!filesOn()) return { error: OFF_TOOL };
    try {
      if (!str(from) || !str(newName, 255) || /[\\/]/.test(newName)) return { error: 'Enter a name without slashes.' };
      const to = path.join(path.dirname(from), newName);
      if (fs.existsSync(to)) return { error: `${newName} already exists.` };
      fs.renameSync(from, to);
      return { ok: true };
    } catch (err) {
      return { error: err.message };
    }
  });

  // Move files and folders into another folder on this computer (drag onto a folder). Never overwrites.
  ipcMain.handle('local-move', (_e, paths, destDir) => {
    if (!filesOn()) return { error: OFF_TOOL };
    if (!Array.isArray(paths) || !str(destDir)) return { error: 'Nothing to move.' };
    const dest = path.resolve(destDir);
    let moved = 0;
    const skipped = []; // "name: reason" for each item not moved
    for (const p of paths.slice(0, 1000)) {
      if (!str(p)) continue;
      const from = path.resolve(p);
      const name = path.basename(from);
      const to = path.join(dest, name);
      try {
        if (from === to) continue; // already in that folder
        if (dest === from || dest.startsWith(from + path.sep)) skipped.push(`${name}: can't move a folder into itself`);
        else if (fs.existsSync(to)) skipped.push(`${name}: already exists there`);
        else {
          fs.renameSync(from, to);
          moved++;
        }
      } catch (err) {
        // rename can't cross drives on Windows (EXDEV).
        skipped.push(`${name}: ${err.code === 'EXDEV' ? "can't move between drives, copy it instead" : err.message}`);
      }
    }
    return { ok: true, moved, skipped };
  });

  // Local files go to the Recycle Bin / Trash, so a slip can be undone.
  ipcMain.handle('local-delete', async (_e, paths) => {
    if (!filesOn()) return { error: OFF_TOOL };
    try {
      for (const p of Array.isArray(paths) ? paths.slice(0, 1000) : []) if (str(p)) await shell.trashItem(p);
      return { ok: true };
    } catch (err) {
      return { error: err.message };
    }
  });

  // ===============================================================================================
  // FILES TAB, RIGHT SIDE: THE SERVER'S FILES (SFTP, see sftp.js)
  //   The same actions on the server over the SSH login. Server deletes are permanent (SFTP has no bin).
  // ===============================================================================================
  // List a server folder; "." (the default) resolves to the user's home folder.
  tool('remote-list', filesOn, async (d) => {
    const remote = await getRemote();
    const dir = await remote.realpath(str(d.path) || '.');
    return { path: dir, entries: await remote.list(dir) };
  });

  // New server folder.
  tool('remote-mkdir', filesOn, async (d) => {
    if (!str(d.dir) || !str(d.name, 255) || d.name.includes('/')) return { error: 'Enter a folder name without slashes.' };
    await (await getRemote()).mkdir(`${d.dir.replace(/\/$/, '')}/${d.name}`);
    return { ok: true };
  });

  // New empty server file.
  tool('remote-mkfile', filesOn, async (d) => {
    if (!str(d.dir) || !str(d.name, 255) || d.name.includes('/')) return { error: 'Enter a file name without slashes.' };
    const remote = await getRemote();
    const target = `${d.dir.replace(/\/$/, '')}/${d.name}`;
    if (await remote.statOrNull(target)) return { error: `${d.name} already exists.` };
    await remote.createFile(target);
    return { ok: true };
  });

  // Rename a server item within its folder; never overwrites.
  tool('remote-rename', filesOn, async (d) => {
    if (!str(d.from) || !str(d.newName, 255) || d.newName.includes('/')) return { error: 'Enter a name without slashes.' };
    const remote = await getRemote();
    const to = `${d.from.slice(0, d.from.lastIndexOf('/'))}/${d.newName}`;
    if (await remote.statOrNull(to)) return { error: `${d.newName} already exists.` };
    await remote.rename(d.from, to);
    return { ok: true };
  });

  // Move files and folders into another folder on the server (drag onto a folder). Never overwrites.
  tool('remote-move', filesOn, async (d) => {
    if (!Array.isArray(d.paths) || !str(d.destDir)) return { error: 'Nothing to move.' };
    const remote = await getRemote();
    const dest = d.destDir.replace(/\/+$/, '') || '/';
    let moved = 0;
    const skipped = [];
    for (const from of d.paths.slice(0, 1000)) {
      if (!str(from)) continue;
      const name = from.slice(from.lastIndexOf('/') + 1);
      const to = `${dest === '/' ? '' : dest}/${name}`; // avoid "//name" at the root
      try {
        if (from === to) continue; // already in that folder
        if (dest === from || dest.startsWith(`${from}/`)) skipped.push(`${name}: can't move a folder into itself`);
        else if (await remote.statOrNull(to)) skipped.push(`${name}: already exists there`);
        else {
          await remote.rename(from, to);
          moved++;
        }
      } catch (err) {
        skipped.push(`${name}: ${err.message}`);
      }
    }
    return { ok: true, moved, skipped };
  });

  // Delete server items for good (there is no bin over SFTP). The root folder is never deleted.
  tool('remote-delete', filesOn, async (d) => {
    const remote = await getRemote();
    for (const p of Array.isArray(d.paths) ? d.paths.slice(0, 1000) : []) if (str(p) && p !== '/') await remote.remove(p);
    return { ok: true };
  });

  // ===============================================================================================
  // COPYING BETWEEN THIS COMPUTER AND THE SERVER: UPLOAD, DOWNLOAD, CANCEL
  //   One copy runs at a time (session.op); the Files tab queues the rest (see tool-files.js).
  //   Progress is pushed to the screen as 'progress' messages.
  // ===============================================================================================
  /** Names that already exist in the destination folder (so the screen can ask before replacing). */
  tool('transfer-conflicts', filesOn, async (d) => {
    const names = (Array.isArray(d.names) ? d.names : []).filter((n) => str(n, 255));
    if (!str(d.destDir)) return { conflicts: [] };
    if (d.direction === 'up') {
      // Uploading: look in the server folder.
      const there = new Set((await (await getRemote()).list(d.destDir)).map((e) => e.name));
      return { conflicts: names.filter((n) => there.has(n)) };
    }
    // Downloading or copying locally: look in the local folder.
    const fold = (n) => (process.platform === 'win32' ? n.toLowerCase() : n); // Windows ignores capitals in names
    const there = new Set(fs.readdirSync(d.destDir).map(fold));
    return { conflicts: names.filter((n) => there.has(fold(n))) };
  });

  /** Copy files or folders: direction 'up' (this computer to the server), 'down', or 'local' (dropped from another app onto this computer's side). */
  tool('transfer', filesOn, async (d) => {
    if (state.session.op) return { error: 'A copy is already running. Wait for it or cancel it.' };
    const items = (Array.isArray(d.items) ? d.items : []).filter((p) => str(p)).slice(0, 1000);
    const destDir = str(d.destDir);
    if (!items.length || !destDir || !['up', 'down', 'local'].includes(d.direction)) return { error: 'Choose something to copy first.' };
    const remote = d.direction === 'local' ? null : await getRemote();
    const ctl = new AbortController(); // 'cancel-transfer' aborts this
    state.session.op = ctl;
    const mine = state.session; // the session may be replaced while we await, so keep our own reference
    try {
      // Work out the total size first so the progress bar can show a percentage.
      let total = 0;
      for (const p of items) total += d.direction === 'down' ? await remote.size(p) : Remote.localSize(p);
      let done = 0;
      let last = 0;
      let current = '';
      /** Send progress to the screen, at most every 100 ms unless forced. */
      const send = (force) => {
        const now = Date.now();
        if (!force && now - last < 100) return;
        last = now;
        state.win?.webContents.send('progress', { done, total, file: current });
      };
      const opts = {
        signal: ctl.signal,
        onBytes: (n) => {
          done += n;
          send(false);
        },
        onFile: (name) => {
          current = name;
          send(true); // always show a new file name straight away
        },
      };
      for (const p of items) {
        if (d.direction === 'up') await remote.upload(p, destDir, opts);
        else if (d.direction === 'down') await remote.download(p, destDir, opts);
        else await Remote.copyLocal(p, destDir, opts);
      }
      send(true);
      return { ok: true, bytes: done };
    } catch (err) {
      return { error: err.message === 'Cancelled' ? 'Cancelled.' : err.message };
    } finally {
      if (mine.op === ctl) mine.op = null;
    }
  });

  ipcMain.handle('cancel-transfer', () => state.session?.op?.abort());
}

module.exports = { register };
