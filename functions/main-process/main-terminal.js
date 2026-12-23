/**
 * @file main-terminal.js: the Terminal tab: shells on the server and on this computer, and the clipboard.
 *
 * Electron type: MAIN PROCESS (a part of main.js).
 *   Why: SSH shell channels, node-pty (localterm.js) and the clipboard are main-process only. tool-terminal.js
 *   draws the terminals.
 *
 * Moved out of main.js: "TERMINAL TAB" and "CLIPBOARD".
 */

const { ipcMain, clipboard } = require('electron');
const localTerm = require('./localterm');
const { state, F } = require('./main-state');
const { OFF_TOOL, termOn, tool } = require('./main-tool-helpers');

// =================================================================================================
// TERMINAL TAB: SHELLS ON THE SERVER AND ON THIS COMPUTER
//   kind 'ssh' opens a shell channel on the SSH login; kind 'local' starts PowerShell or the login shell
//   here (localterm.js). Output goes to the screen as 'term-data' messages.
// =================================================================================================
// Terminals: any number of sessions. kind "ssh" is a shell on the server over the same SSH login, kind "local" is a
// shell on this computer. Each session has an id made by the screen (t1, t2, ...). --
const MAX_TERMINALS = 12;
const ID_RE = /^t\d{1,5}$/; // terminal ids made by tool-terminal.js
/** Whether config.yaml allows this kind of terminal. */
const kindOn = (kind) => termOn() && (kind === 'ssh' || (kind === 'local' && F.tools.local_terminal));

// =================================================================================================
// REGISTER: CONNECT THIS PART TO THE APP SCREEN
//   main.js calls register() once at start-up. It adds the ipcMain handlers that answer window.portal
//   (see preload.js) and any app events this part needs.
// =================================================================================================
/** Add this part's ipcMain handlers and app events. Called once by main.js. */
function register() {
  // ---- TERMINAL TAB: SHELLS ON THE SERVER AND ON THIS COMPUTER ----
  // Start a shell for a terminal tab. Output is pushed to the screen with 'term-data'; the end with 'term-exit'.
  tool('term-open', () => true, async (d) => {
    const id = String(d.id || '');
    const kind = d.kind === 'local' ? 'local' : 'ssh';
    if (!ID_RE.test(id)) return { error: 'Bad terminal id.' };
    if (!kindOn(kind)) return { error: OFF_TOOL };
    if (state.session.terms.has(id)) return { ok: true, running: true };
    if (state.session.terms.size >= MAX_TERMINALS) return { error: `At most ${MAX_TERMINALS} terminals can be open. Close one first.` };
    // Keep the size within sensible limits.
    const cols = Math.min(Math.max(Number(d.cols) || 80, 10), 500);
    const rows = Math.min(Math.max(Number(d.rows) || 24, 2), 200);
    const mine = state.session;
    const emit = (text) => state.win?.webContents.send('term-data', id, text);
    /** The shell ended: forget it (unless it was already replaced) and tell the screen, unless we're disconnecting. */
    const ended = (self) => {
      if (mine.terms.get(id) === self) mine.terms.delete(id);
      if (!mine.closing) state.win?.webContents.send('term-exit', id);
    };
    if (kind === 'local') {
      const handle = localTerm.open({ cols, rows, onData: emit, onExit: () => ended(handle) });
      mine.terms.set(id, handle);
      return { ok: true };
    }
    // A shell on the server: an interactive SSH channel with a pseudo-terminal.
    const stream = await new Promise((resolve, reject) => {
      state.session.conn.shell({ term: 'xterm-256color', cols, rows }, (err, s) => (err ? reject(err) : resolve(s)));
    });
    mine.terms.set(id, stream);
    stream.on('data', (chunk) => emit(chunk.toString('utf8')));
    stream.stderr?.on('data', (chunk) => emit(chunk.toString('utf8')));
    stream.on('close', () => ended(stream));
    return { ok: true };
  });

  // Keystrokes from the screen (64 KB at most per call).
  ipcMain.handle('term-write', (_e, id, data) => {
    if (termOn() && state.session?.terms.has(id) && typeof data === 'string' && data.length <= 65536) state.session.terms.get(id).write(data);
  });

  // The terminal was resized. Both ssh2 streams and localterm handles have setWindow(rows, cols, ...).
  ipcMain.handle('term-resize', (_e, id, cols, rows) => {
    if (termOn() && state.session?.terms.has(id) && Number.isInteger(cols) && Number.isInteger(rows) && cols > 0 && rows > 0) {
      state.session.terms.get(id).setWindow(rows, cols, 0, 0);
    }
  });

  // The tab was closed: end its shell.
  ipcMain.handle('term-close', (_e, id) => {
    const t = state.session?.terms.get(id);
    state.session?.terms.delete(id); // delete first, so the exit isn't reported back to the screen
    try {
      t?.close();
    } catch {
      /* already closed */
    }
  });

  // ===============================================================================================
  // CLIPBOARD: COPY AND PASTE FOR THE TERMINAL
  //   The sandboxed screen can't reach the clipboard itself, so it asks here.
  // ===============================================================================================
  // Copy / paste for the terminal, through the system clipboard (works in and outside the app)
  ipcMain.handle('clipboard-write', (_e, text) => {
    if (typeof text === 'string' && text.length <= 5_000_000) clipboard.writeText(text);
  });
  ipcMain.handle('clipboard-read', () => clipboard.readText());
}

module.exports = { register };
