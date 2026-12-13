// localterm.js: a command-line session on THIS computer (PowerShell on Windows, your login shell on macOS/Linux),
// for the "This computer" terminal tab. It needs a pseudo-terminal, which the node-pty package provides (ready-made
// files for Windows, macOS and Linux are included, nothing is compiled). Electron-free so it can be tested on its own.
// Reference: https://github.com/homebridge/node-pty-prebuilt-multiarch

const os = require('os');

/** The program to run: PowerShell (or cmd) on Windows, otherwise $SHELL, falling back to bash then sh. */
function defaultShell() {
  if (process.platform === 'win32') return process.env.SSHPORTAL_SHELL || 'powershell.exe';
  return process.env.SSHPORTAL_SHELL || process.env.SHELL || '/bin/bash';
}

/**
 * @param {{cols?: number, rows?: number, cwd?: string, onData: (text: string) => void, onExit: (code: number|null) => void}} o
 * @returns {{write: (text: string) => void, setWindow: (rows: number, cols: number) => void, close: () => void}}
 */
function open(o) {
  let pty;
  try {
    pty = require('@homebridge/node-pty-prebuilt-multiarch');
  } catch {
    throw new Error('The local terminal component is missing. Run "npm install" in the SSH Portal folder, then start the app again.');
  }
  let term;
  try {
    term = pty.spawn(defaultShell(), [], {
      name: 'xterm-256color',
      cols: Math.max(2, o.cols || 80),
      rows: Math.max(2, o.rows || 24),
      cwd: o.cwd || os.homedir(),
      env: process.env,
    });
  } catch (err) {
    throw new Error(`Can't start a shell on this computer: ${err.message}`);
  }
  term.onData((d) => o.onData(d));
  let ended = false;
  term.onExit(({ exitCode }) => {
    if (ended) return;
    ended = true;
    o.onExit(exitCode);
  });
  return {
    write: (text) => !ended && term.write(text),
    setWindow: (rows, cols) => {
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
