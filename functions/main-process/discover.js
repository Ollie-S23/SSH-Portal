/**
 * @file discover.js: the auto-detect feature.
 *
 * Electron type: MAIN PROCESS (helper module, loaded by main-connection.js with require; uses no Electron APIs).
 *   Why: It runs commands on the server and probes ports through ssh2 and Node's tls module, which the sandboxed
 *   screen can't use. Free of Electron, so it can be tested with plain Node.
 *
 * Asks the server which ports are listening, then tests each one for a web page (HTTP or HTTPS).
 * All probing goes through the existing SSH connection, so it also finds pages that only
 * listen on the server's own localhost.
 */

const tls = require('tls');

/** How long to wait for a port to answer before giving up on it. */
const PROBE_TIMEOUT_MS = 2000;
/** How many ports are probed at the same time. */
const MAX_CONCURRENT = 6;

// =================================================================================================
// STEP 1: ASK THE SERVER WHICH PORTS ARE LISTENING
// =================================================================================================
/**
 * Run a command on the server and return its output.
 * Standard output is capped at about 200 KB; standard error is read and thrown away
 * (it must still be drained or the command can stall).
 * @param {import('ssh2').Client} conn - an open SSH connection
 * @param {string} command - shell command to run on the server
 * @returns {Promise<string>} everything the command printed to standard output
 */
function exec(conn, command) {
  return new Promise((resolve, reject) => {
    conn.exec(command, (err, stream) => {
      if (err) return reject(err);
      let out = '';
      stream.on('data', (chunk) => {
        if (out.length < 200000) out += chunk; // cap memory use on huge outputs
      });
      stream.stderr.on('data', () => {}); // drain stderr so the channel doesn't block
      stream.on('close', () => resolve(out));
      stream.on('error', reject);
    });
  });
}

/**
 * Read listening TCP ports from `ss -Hltn` or `netstat -ltn` output.
 * A port bound only to loopback is marked `local` (needs an SSH tunnel).
 * @param {string} text - raw command output, one socket per line
 * @returns {{port: number, local: boolean}[]} unique ports, lowest first
 */
function parseListeners(text) {
  const byPort = new Map();
  for (const line of text.split('\n')) {
    // The local address is the first column shaped like "host:port" (e.g. 0.0.0.0:80 or [::1]:3000).
    const token = line.trim().split(/\s+/).find((t) => /^.+:\d+$/.test(t));
    if (!token) continue;
    // Split on the LAST colon, since IPv6 addresses contain colons too.
    const idx = token.lastIndexOf(':');
    const host = token.slice(0, idx);
    const port = Number(token.slice(idx + 1));
    if (!Number.isInteger(port) || port < 1 || port > 65535) continue;
    const local = host.startsWith('127.') || host === '[::1]';
    // The same port can show up for IPv4 and IPv6; reachable beats loopback-only.
    byPort.set(port, { port, local: (byPort.get(port)?.local ?? true) && local });
  }
  return [...byPort.values()].sort((a, b) => a.port - b.port);
}

// =================================================================================================
// STEP 2: TEST EACH PORT FOR A WEB PAGE
// =================================================================================================
/**
 * Send one plain GET through the SSH connection and report whether the port speaks HTTP.
 * @param {import('ssh2').Client} conn - an open SSH connection
 * @param {number} port - port on the server to test
 * @param {boolean} useTls - true to wrap the connection in TLS (HTTPS)
 * @returns {Promise<{title: string}|null>} the page's <title> (or '') if it answered with HTTP, otherwise null
 */
function probeOnce(conn, port, useTls) {
  return new Promise((resolve) => {
    // Open a direct TCP channel from the server to its own port.
    conn.forwardOut('127.0.0.1', 0, '127.0.0.1', port, (err, stream) => {
      if (err) return resolve(null);
      // Self-signed certificates are common on home servers, so don't verify them here.
      const socket = useTls ? tls.connect({ socket: stream, rejectUnauthorized: false }) : stream;
      let data = '';
      let done = false;
      /** Settle the promise once and clean up every resource. */
      const finish = (result) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        socket.destroy();
        stream.destroy();
        resolve(result);
      };
      /** Decide from what was received so far: an HTTP status line means it is a web server. */
      const check = () => {
        if (!data.startsWith('HTTP/')) return null;
        const m = /<title[^>]*>([^<]{1,60})/i.exec(data);
        return { title: m ? m[1].trim() : '' };
      };
      const timer = setTimeout(() => finish(check()), PROBE_TIMEOUT_MS);
      socket.on('data', (chunk) => {
        // 16 KB is plenty to see the status line and usually the <title>.
        if (data.length < 16384) data += chunk.toString('latin1');
        if (data.length >= 16384) finish(check());
      });
      // Any way the socket ends, judge whatever arrived.
      socket.on('end', () => finish(check()));
      socket.on('close', () => finish(check()));
      socket.on('error', () => finish(check()));
      // HTTP/1.0 with "Connection: close" makes the server hang up after replying.
      const request = 'GET / HTTP/1.0\r\nHost: localhost\r\nUser-Agent: ssh-portal\r\nConnection: close\r\n\r\n';
      // With TLS, wait for the handshake before sending.
      if (useTls) socket.once('secureConnect', () => socket.write(request));
      else socket.write(request);
    });
  });
}

/**
 * Try plain HTTP first, then HTTPS.
 * @param {import('ssh2').Client} conn - an open SSH connection
 * @param {number} port - port on the server to test
 * @returns {Promise<{scheme: 'http'|'https', title: string}|null>} how to open the page, or null if it isn't a web server
 */
async function probePort(conn, port) {
  const http = await probeOnce(conn, port, false);
  if (http) return { scheme: 'http', title: http.title };
  const https = await probeOnce(conn, port, true);
  if (https) return { scheme: 'https', title: https.title };
  return null;
}

// =================================================================================================
// PUTTING IT TOGETHER
// =================================================================================================
/**
 * Find the web pages a server is serving.
 * @param {import('ssh2').Client} conn - an open SSH connection
 * @param {Set<number>} skip - ports to ignore (SSH itself, ports the user already listed)
 * @returns {Promise<{port: number, local: boolean, scheme: string, title: string}[]>} web pages found, lowest port first
 */
async function discover(conn, skip = new Set()) {
  // Prefer `ss`; fall back to `netstat` on systems that don't have it.
  const text = await exec(conn, 'ss -Hltn 2>/dev/null || netstat -ltn 2>/dev/null');
  const listeners = parseListeners(text).filter((l) => l.port !== 22 && !skip.has(l.port));
  const found = [];
  let next = 0; // index of the next port to probe, shared by all workers
  // Each worker keeps taking the next untested port until none are left.
  const worker = async () => {
    while (next < listeners.length) {
      const l = listeners[next++];
      const hit = await probePort(conn, l.port);
      if (hit) found.push({ ...l, ...hit });
    }
  };
  // Run MAX_CONCURRENT workers in parallel and wait for all of them.
  await Promise.all(Array.from({ length: MAX_CONCURRENT }, worker));
  // Workers finish out of order, so sort the results again.
  return found.sort((a, b) => a.port - b.port);
}

module.exports = { discover, parseListeners, probePort };
