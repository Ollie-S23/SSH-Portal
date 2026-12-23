/**
 * @file localterm.js: a command-line session on THIS computer (PowerShell on Windows, your login shell on macOS/Linux),
 * for the "This computer" terminal tab.
 *
 * Electron type: MAIN PROCESS (helper module, loaded by main-terminal.js with require; uses no Electron APIs).
 *   Why: It starts a shell through node-pty, a native Node module that only the main process can load. Free of
 *   Electron, so it can be tested with plain Node.
 *
 * It needs a pseudo-terminal, which the node-pty package provides (ready-made files for Windows, macOS
 * and Linux are included, nothing is compiled). Electron-free so it can be tested on its own.
 * Reference: https://github.com/homebridge/node-pty-prebuilt-multiarch
 */

const os = require('os');

/**
 * The program to run: PowerShell (or cmd) on Windows, otherwise $SHELL, falling back to bash then sh.
 * The SSHPORTAL_SHELL environment variable overrides the choice on every platform.
 * @returns {string} path or name of the shell executable
 */
function defaultShell() {
  if (process.platform === 'win32') return process.env.SSHPORTAL_SHELL || 'powershell.exe';
  return process.env.SSHPORTAL_SHELL || process.env.SHELL || '/bin/bash';
}

/**
 * Start a shell on this computer inside a pseudo-terminal.
 * @param {{cols?: number, rows?: number, cwd?: string, onData: (text: string) => void, onExit: (code: number|null) => void}} o
 *   cols/rows: starting terminal size; cwd: starting folder (defaults to the home folder);
 *   onData: called with everything the shell prints; onExit: called once when the shell ends
 * @returns {{write: (text: string) => void, setWindow: (rows: number, cols: number) => void, close: () => void}}
 *   write: send keystrokes; setWindow: resize; close: end the shell
 * @throws {Error} when node-pty is not installed or the shell can't be started
 */
function open(o) {
  let pty;
  try {
    // Loaded lazily so the rest of the app still works if the native module is missing.
    pty = require('@homebridge/node-pty-prebuilt-multiarch');
  } catch {
    throw new Error('The local terminal component is missing. Run "npm install" in the SSH Portal folder, then start the app again.');
  }
  let term;
  try {
    term = pty.spawn(defaultShell(), [], {
      name: 'xterm-256color', // tells programs the terminal supports 256 colours
      cols: Math.max(2, o.cols || 80),
      rows: Math.max(2, o.rows || 24),
      cwd: o.cwd || os.homedir(),
      env: process.env,
    });
  } catch (err) {
    throw new Error(`Can't start a shell on this computer: ${err.message}`);
  }
  term.onData((d) => o.onData(d));
  let ended = false; // set once the shell has exited or been closed, so nothing is sent to a dead pty
  term.onExit(({ exitCode }) => {
    if (ended) return;
    ended = true;
    o.onExit(exitCode);
  });
  return {
    write: (text) => !ended && term.write(text),
    setWindow: (rows, cols) => {
      // node-pty takes (cols, rows), the opposite order to this function.
      if (!ended && rows > 0 && cols > 0) term.resize(cols, rows);
    },
    close: () => {
      if (ended) return;
      ended = true;
      try {
        term.kill();
      } catch {
        /* already gone */
      }
    },
  };
}

module.exports = { open, defaultShell };
