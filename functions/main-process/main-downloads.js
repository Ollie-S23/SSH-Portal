/**
 * @file main-downloads.js: files that web pages download (the download button's list).
 *
 * Electron type: MAIN PROCESS (a part of main.js).
 *   Why: DownloadItem, sessions, Save As dialogs, shell.openPath and the taskbar progress bar are main-process
 *   APIs. renderer-downloads.js draws the button and list.
 *
 * Moved out of main.js: "DOWNLOADS". main.js calls watchDownloads() for each web page session.
 */

const { app, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { state, F } = require('./main-state');

// =================================================================================================
// DOWNLOADS: FILES THAT WEB PAGES DOWNLOAD (the download button in the tab bar)
//   Each session the web page tabs use fires 'will-download' when a page starts a download. The file is
//   saved straight to the Downloads folder (with " (1)" added if the name is taken, like a browser), or
//   wherever the user picks in a Save As box for the right-click menu's "Save … as…". Its
//   progress is sent to the screen as 'download' messages for the download button's list.
// =================================================================================================
const downloads = new Map(); // id -> { item: DownloadItem, info: what the screen is sent }
let downloadCount = 0; // makes ids d1, d2, ... (never reused)
const MAX_DOWNLOADS = 30; // finished downloads kept in the list
const askWhere = new Set(); // addresses started by "Save … as…": these show the Save As box
let lastSaveDir = ''; // folder last picked in the Save As box (offered first next time)

/**
 * Download an address and let the user choose where to save it (the right-click menu's "Save … as…").
 * @param {Electron.WebContents} wc the page the address came from
 * @param {string} url
 */
function saveAs(wc, url) {
  askWhere.add(url);
  wc.downloadURL(url);
}

/**
 * A free file path in a folder: name, then "name (1)", "name (2)" ... Downloads still in progress count as taken.
 * @param {string} dir - folder to save in
 * @param {string} name - file name the website suggested
 * @returns {string}
 */
function freeDownloadPath(dir, name) {
  const ext = path.extname(name);
  const base = path.basename(name, ext);
  const busy = new Set([...downloads.values()].filter((d) => d.info.state === 'progressing').map((d) => d.info.path.toLowerCase()));
  let target = path.join(dir, name);
  for (let n = 1; fs.existsSync(target) || busy.has(target.toLowerCase()); n++) target = path.join(dir, `${base} (${n})${ext}`);
  return target;
}

/**
 * What the screen needs to show one download.
 * @param {string} id
 * @param {Electron.DownloadItem} item
 * @returns {{id: string, name: string, path: string, folder: string, received: number, total: number, state: string, paused: boolean}}
 */
function downloadInfo(id, item) {
  const where = item.getSavePath();
  return {
    id,
    name: path.basename(where),
    path: where,
    folder: path.dirname(where),
    received: item.getReceivedBytes(),
    total: item.getTotalBytes(), // 0 when the server doesn't say
    state: item.getState(), // 'progressing' | 'completed' | 'cancelled' | 'interrupted'
    paused: item.isPaused(),
  };
}

/** Show the overall progress of running downloads on the taskbar icon (-1 hides it). */
function updateTaskbar() {
  const running = [...downloads.values()].map((d) => d.info).filter((i) => i.state === 'progressing' && i.total > 0);
  const total = running.reduce((n, i) => n + i.total, 0);
  state.win?.setProgressBar(total ? running.reduce((n, i) => n + i.received, 0) / total : -1);
}

/** Drop the oldest finished downloads so the list stays short (the files are not touched). */
function trimDownloads() {
  const done = [...downloads.keys()].filter((id) => downloads.get(id).info.state !== 'progressing');
  for (const id of done.slice(0, Math.max(0, done.length - MAX_DOWNLOADS))) downloads.delete(id);
}

/**
 * Report every download one session starts (the web page tabs use three sessions, see app.whenReady in main.js).
 * @param {Electron.Session} ses
 */
function watchDownloads(ses) {
  ses.on('will-download', (_event, item) => {
    if (!F.tabs.downloads_button) return; // switched off: Electron asks where to save, as before
    const id = `d${++downloadCount}`;
    // Ask where to save for "Save … as…" (or every time, with tabs.downloads_ask_where); otherwise save
    // straight to Downloads. basename: never trust a folder part in the file name a website suggests.
    const ask = askWhere.delete(item.getURLChain()[0] || item.getURL()) || F.tabs.downloads_ask_where;
    const name = path.basename(item.getFilename()) || 'download';
    if (ask) item.setSaveDialogOptions({ title: 'Save as', defaultPath: freeDownloadPath(lastSaveDir || app.getPath('downloads'), name) });
    else item.setSavePath(freeDownloadPath(app.getPath('downloads'), name));
    /** Send this download's latest state to the screen. */
    const send = () => {
      // Save As box still open (no path yet), or closed with Cancel: nothing to show.
      if (!item.getSavePath()) return;
      if (ask) lastSaveDir = path.dirname(item.getSavePath());
      const info = downloadInfo(id, item);
      downloads.set(id, { item, info });
      state.win?.webContents.send('download', info);
      updateTaskbar();
    };
    item.on('updated', send);
    item.once('done', () => {
      send();
      trimDownloads();
    });
    send();
  });
}

/**
 * The download with this id, if any.
 * @param {unknown} id
 */
const downloadById = (id) => (typeof id === 'string' ? downloads.get(id) : undefined);

// =================================================================================================
// REGISTER: CONNECT THIS PART TO THE APP SCREEN
//   main.js calls register() once at start-up. It adds the ipcMain handlers that answer window.portal
//   (see preload.js) and any app events this part needs.
// =================================================================================================
/** Add this part's ipcMain handlers and app events. Called once by main.js. */
function register() {
  // ---- DOWNLOADS: FILES THAT WEB PAGES DOWNLOAD (the download button in the tab bar) ----
  ipcMain.handle('download-cancel', (_e, id) => {
    const d = downloadById(id);
    if (d && d.info.state === 'progressing') d.item.cancel();
  });
  // Open a finished file with its usual program (like clicking it in a browser's download list).
  ipcMain.handle('download-open', async (_e, id) => {
    const d = downloadById(id);
    if (!d || d.info.state !== 'completed') return { error: 'That download is not finished.' };
    const problem = await shell.openPath(d.info.path); // '' when it worked
    return problem ? { error: problem } : { ok: true };
  });
  // Show the file, selected, in File Explorer / Finder.
  ipcMain.handle('download-show', (_e, id) => {
    const d = downloadById(id);
    if (d && d.info.state === 'completed') shell.showItemInFolder(d.info.path);
  });
  ipcMain.handle('download-folder', () => shell.openPath(app.getPath('downloads')));
  // Forget finished downloads (the files themselves stay where they are).
  ipcMain.handle('download-clear', () => {
    for (const [id, d] of downloads) if (d.info.state !== 'progressing') downloads.delete(id);
    return [...downloads.values()].map((d) => d.info);
  });
}

module.exports = { register, saveAs, watchDownloads };
