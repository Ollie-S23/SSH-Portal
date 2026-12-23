/**
 * @file store.js: saves connections (never passwords) and server host-key fingerprints to disk,
 * keeps the Recent list trimmed, and checks the web page list a connection is given.
 *
 * Electron type: MAIN PROCESS (helper module, loaded by main.js, main-connection.js and main-saved.js with require; uses no Electron APIs).
 *   Why: It reads and writes JSON files in the app's data folder with fs, which the sandboxed screen can't reach.
 *   main.js passes it the folder path, so it needs no Electron itself.
 */

const fs = require('fs');
const path = require('path');

// =================================================================================================
// CONNECTION LIST HELPERS: IDS, TRIMMING RECENT, COPY NAMES
// =================================================================================================
/**
 * Unique id for a connection: host, port and username.
 * The host is lower-cased because host names are case-insensitive.
 * @param {{host: string, port: number, username: string}} conn
 * @returns {string} e.g. "myserver:22:pi"
 */
function connectionId({ host, port, username }) {
  return `${String(host).toLowerCase()}:${port}:${username}`;
}

/**
 * Add or replace a connection and trim old unsaved ones.
 * @param {object[]} list - existing connections
 * @param {object} entry - {name, host, port, username, authType, keyPath, pages, saved}
 * @param {number} [now] - timestamp used as lastUsed
 * @param {number} [maxRecents] - how many unsaved (recent-only) entries to keep
 * @returns {object[]} a new list; the input list is not changed
 */
function upsertConnection(list, entry, now = Date.now(), maxRecents = 15) {
  const id = entry.id || connectionId(entry); // copies carry their own id (base id + #2, #3, ...)
  // Remove any old entry with the same id, then add the new one at the end.
  const next = [...list.filter((c) => c.id !== id), { ...entry, id, lastUsed: now }];
  // Recent-only entries, newest first; anything past maxRecents is dropped. Saved entries are never dropped.
  const unsaved = next.filter((c) => !c.saved).sort((a, b) => b.lastUsed - a.lastUsed);
  const drop = new Set(unsaved.slice(maxRecents).map((c) => c.id));
  return next.filter((c) => !drop.has(c.id));
}

/**
 * Name for a "Save as copy": "x - Copy", then "x - Copy(2)", "x - Copy(3)", ... first one not taken.
 * Copying a copy starts again from the original name, so names don't pile up.
 * @param {string[]} taken - labels already in use
 * @param {string} base - the original name (or its user@host label if it had none)
 * @param {number} [max] - longest name allowed
 * @returns {string}
 */
function copyName(taken, base, max = 40) {
  // Strip an existing " - Copy" / " - Copy(n)" suffix to get back to the original name.
  const root = String(base).replace(/ - Copy(\(\d+\))?$/, '') || String(base);
  const used = new Set(taken.map((s) => String(s).toLowerCase())); // compare case-insensitively
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? ' - Copy' : ` - Copy(${n})`;
    // Shorten the root if needed so the suffix always fits within max.
    const name = root.slice(0, Math.max(1, max - suffix.length)) + suffix;
    if (!used.has(name.toLowerCase())) return name;
  }
}

// =================================================================================================
// CHECKING THE WEB PAGE LIST
// =================================================================================================
/**
 * Validate the web pages a connection should open.
 * Fills in defaults (scheme http, path "/") and normalises each page.
 * @param {unknown} pages - untrusted input from the screen
 * @returns {{pages: {name: string, scheme: string, port: number, path: string, tunnel: boolean}[]} | {error: string}}
 */
function cleanPages(pages) {
  if (!Array.isArray(pages)) return { error: 'Pages must be a list.' };
  if (pages.length > 12) return { error: 'Too many pages (maximum 12).' };
  const out = [];
  for (const p of pages) {
    const name = String(p?.name ?? '').trim();
    const scheme = p?.scheme === 'https' ? 'https' : 'http'; // anything other than https becomes http
    const port = Number(p?.port);
    let pagePath = String(p?.path ?? '/').trim() || '/';
    if (!pagePath.startsWith('/')) pagePath = '/' + pagePath;
    if (!name || name.length > 30) return { error: 'Each page needs a name (up to 30 characters).' };
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return { error: `Page "${name}" needs a port from 1 to 65535.` };
    }
    // Spaces, angle brackets and quotes would break the URL.
    if (/[\s<>"]/.test(pagePath)) return { error: `Page "${name}": the path has invalid characters.` };
    out.push({ name, scheme, port, path: pagePath, tunnel: Boolean(p?.tunnel) });
  }
  return { pages: out };
}

// =================================================================================================
// SAVING TO DISK (connections.json, known_hosts.json)
// =================================================================================================
/**
 * Tiny JSON store in the app's data folder. Never holds passwords or passphrases.
 * @param {string} dir - folder to keep the JSON files in (created when first written)
 * @returns {{
 *   getConnections: () => object[],
 *   setConnections: (list: object[]) => void,
 *   getKnownHost: (key: string) => string|undefined,
 *   setKnownHost: (key: string, fingerprint: string) => void,
 *   removeKnownHost: (key: string) => void
 * }}
 */
function createStore(dir) {
  /** Read and parse a JSON file, or return fallback if it is missing or broken. */
  const read = (name, fallback) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    } catch {
      return fallback;
    }
  };
  /** Write data as pretty-printed JSON; failures are ignored. */
  const write = (name, data) => {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, name), JSON.stringify(data, null, 2));
    } catch {
      /* not critical */
    }
  };
  return {
    /** All saved and recent connections. */
    getConnections() {
      const list = read('connections.json', []);
      return Array.isArray(list) ? list : []; // guard against a hand-edited file
    },
    /** Replace the whole connection list. */
    setConnections: (list) => write('connections.json', list),
    /** The remembered host-key fingerprint for a connection id, if any. */
    getKnownHost: (key) => read('known_hosts.json', {})[key],
    /** Remember a server's host-key fingerprint (trust on first use). */
    setKnownHost(key, fingerprint) {
      const all = read('known_hosts.json', {});
      all[key] = fingerprint;
      write('known_hosts.json', all);
    },
    /** Forget a server's fingerprint, e.g. when its entry is deleted. */
    removeKnownHost(key) {
      const all = read('known_hosts.json', {});
      delete all[key];
      write('known_hosts.json', all);
    },
  };
}

module.exports = { connectionId, upsertConnection, copyName, cleanPages, createStore };
