/**
 * @file renderer-state.js: shorthand, presets and what the screen is showing.
 *
 * Electron type: RENDERER PROCESS (app screen script, a part of renderer.js).
 *   Why: It draws and drives part of the interface, which is the renderer's job. Like renderer.js it is
 *   sandboxed and asks the main process for everything through window.portal. index.html loads it with a
 *   <script> tag before renderer.js; classic scripts on one page share one global scope, so its top-level
 *   names (functions, state) are visible to the other renderer-*.js files and renderer.js.
 *
 * Moved out of renderer.js: "SET-UP". Loaded first, because every other part uses $(), features, tabs and
 * the other values here.
 */

// =================================================================================================
// SET-UP: SHORTHAND, PRESETS AND WHAT THE SCREEN IS SHOWING
//   Settings from config.yaml, the saved connections, the entry being edited and the open tabs.
// =================================================================================================
/**
 * Shorthand for document.getElementById.
 * @param {string} id
 * @returns {HTMLElement}
 */
const $ = (id) => document.getElementById(id);

// Feature switches from config.yaml (filled in at start; every feature on until then).
let features = null;

/** Common self-hosted web apps offered in the "+ Add preset…" drop-down, with their usual ports. */
const PRESETS = [
  { name: 'Cockpit', scheme: 'https', port: 9090, path: '/' },
  { name: 'Homepage', scheme: 'http', port: 3000, path: '/' },
  { name: 'Jellyfin', scheme: 'http', port: 8096, path: '/' },
  { name: 'Adminer', scheme: 'http', port: 8080, path: '/' },
  { name: 'Portainer', scheme: 'https', port: 9443, path: '/' },
  { name: 'Proxmox', scheme: 'https', port: 8006, path: '/' },
  { name: 'Pi-hole', scheme: 'http', port: 80, path: '/admin' },
  { name: 'Grafana', scheme: 'http', port: 3000, path: '/' },
];

let connections = []; // saved and recent connections, as kept by the main process (store.js)
let editingId = null; // id of the entry loaded into the form, so Save updates it
let loadedSnap = null; // the form as it was loaded, to tell when a field has been changed
let activeTabId = null; // id of the tab on screen
let tabs = []; // Terminal and Files first, then the web pages: { id, name, tool? }

/**
 * How a connection is named in the lists: its name, or user@host if it has none.
 * @param {object} c - a connection
 * @returns {string}
 */
const label = (c) => c.name || `${c.username}@${c.host}`;
/**
 * The second line in the lists: user@host:port.
 * @param {object} c - a connection
 * @returns {string}
 */
const detail = (c) => `${c.username}@${c.host}:${c.port}`;

/**
 * Show a message under the connect form.
 * @param {string} text
 * @param {''|'error'} [kind] - CSS class for the message
 */
function setStatus(text, kind = '') {
  const el = $('status');
  el.textContent = text;
  el.className = kind;
}
