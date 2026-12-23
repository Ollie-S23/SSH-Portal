/**
 * @file main-tool-helpers.js: helpers shared by the Files and Terminal tabs.
 *
 * Electron type: MAIN PROCESS (a part of main.js).
 *   Why: They register ipcMain handlers and open SFTP on the live SSH connection, both main-process only.
 *
 * Moved out of main.js: "FILES AND TERMINAL TABS: SHARED HELPERS". Used by main-files.js and
 * main-terminal.js.
 */

const { ipcMain } = require('electron');
const { Remote } = require('./sftp');
const { state, F } = require('./main-state');

// =================================================================================================
// FILES AND TERMINAL TABS: SHARED HELPERS
//   tool() registers a handler that checks config.yaml and the connection and turns errors into { error }.
//   str() is the standard check for a path or name sent by the screen.
// =================================================================================================
const OFF_TOOL = 'This tool is turned off in config.yaml.';
const termOn = () => F.tools.terminal;

/**
 * Wrap a handler: checks the connection and turns errors into { error } for the screen.
 * @param {string} name - IPC channel name
 * @param {() => boolean} enabled - whether config.yaml allows this tool
 * @param {(d: object) => Promise<object>} fn - the work; receives the single argument object from the screen
 */
function tool(name, enabled, fn) {
  ipcMain.handle(name, async (_e, d = {}) => {
    if (!enabled()) return { error: OFF_TOOL };
    if (!state.session) return { error: 'Not connected.' };
    try {
      return await fn(d);
    } catch (err) {
      return { error: err.message };
    }
  });
}

/**
 * The value if it is a non-empty string no longer than max, otherwise null.
 * @param {unknown} v
 * @param {number} [max]
 * @returns {string|null}
 */
const str = (v, max = 4096) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null);
const filesOn = () => F.tools.file_browser;

/**
 * The server's file system (SFTP), opened the first time the Files tab needs it.
 * @returns {Promise<Remote>}
 */
async function getRemote() {
  if (!state.session) throw new Error('Not connected.');
  if (!state.session.remote) state.session.remote = await Remote.open(state.session.conn);
  return state.session.remote;
}

module.exports = { OFF_TOOL, termOn, tool, str, filesOn, getRemote };
