// discover.js: the auto-detect feature.
// Asks the server which ports are listening, then tests each one for a web page (HTTP or HTTPS).

const tls = require('tls');

const PROBE_TIMEOUT_MS = 2000;
const MAX_CONCURRENT = 6;

/**
 * Run a command on the server and return its output.
 * @param {import('ssh2').Client} conn
 * @param {string} command
 * @returns {Promise<string>}
 */
function exec(conn, command) {
  return new Promise((resolve, reject) => {
    conn.exec(command, (err, stream) => {
      if (err) return reject(err);
      let out = '';
      stream.on('data', (chunk) => {
        if (out.length < 200000) out += chunk;
      });
      stream.stderr.on('data', () => {});
      stream.on('close', () => resolve(out));
      stream.on('error', reject);
    });
  });
}

/**
 * Read listening TCP ports from `ss -Hltn` or `netstat -ltn` output.
 * A port bound only to loopback is marked `local` (needs an SSH tunnel).
 * @param {string} text
 * @returns {{port: number, local: boolean}[]}
 */
function parseListeners(text) {
  const byPort = new Map();
  for (const line of text.split('\n')) {
    const token = line.trim().split(/\s+/).find((t) => /^.+:\d+$/.test(t));
    if (!token) continue;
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

/**
 * Send one plain GET through the SSH connection and report whether the port speaks HTTP.
 * @returns {Promise<{title: string}|null>}
 */
function probeOnce(conn, port, useTls) {
  return new Promise((resolve) => {
    conn.forwardOut('127.0.0.1', 0, '127.0.0.1', port, (err, stream) => {
      if (err) return resolve(null);
      const socket = useTls ? tls.connect({ socket: stream, rejectUnauthorized: false }) : stream;
      let data = '';
      let done = false;
      const finish = (result) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        socket.destroy();
        stream.destroy();
        resolve(result);
      };
      const check = () => {
        if (!data.startsWith('HTTP/')) return null;
        const m = /<title[^>]*>([^<]{1,60})/i.exec(data);
        return { title: m ? m[1].trim() : '' };
      };
      const timer = setTimeout(() => finish(check()), PROBE_TIMEOUT_MS);
      socket.on('data', (chunk) => {
        if (data.length < 16384) data += chunk.toString('latin1');
        if (data.length >= 16384) finish(check());
      });
      socket.on('end', () => finish(check()));
      socket.on('close', () => finish(check()));
      socket.on('error', () => finish(check()));
      const request = 'GET / HTTP/1.0\r\nHost: localhost\r\nUser-Agent: ssh-portal\r\nConnection: close\r\n\r\n';
      if (useTls) socket.once('secureConnect', () => socket.write(request));
      else socket.write(request);
    });
  });
}

/** Try plain HTTP first, then HTTPS. */
async function probePort(conn, port) {
  const http = await probeOnce(conn, port, false);
  if (http) return { scheme: 'http', title: http.title };
  const https = await probeOnce(conn, port, true);
  if (https) return { scheme: 'https', title: https.title };
  return null;
}

/**
 * Find the web pages a server is serving.
 * @param {import('ssh2').Client} conn
 * @param {Set<number>} skip - ports to ignore (SSH itself, ports the user already listed)
 * @returns {Promise<{port: number, local: boolean, scheme: string, title: string}[]>}
 */
async function discover(conn, skip = new Set()) {
  const text = await exec(conn, 'ss -Hltn 2>/dev/null || netstat -ltn 2>/dev/null');
  const listeners = parseListeners(text).filter((l) => l.port !== 22 && !skip.has(l.port));
  const found = [];
  let next = 0;
  const worker = async () => {
    while (next < listeners.length) {
      const l = listeners[next++];
      const hit = await probePort(conn, l.port);
      if (hit) found.push({ ...l, ...hit });
    }
  };
  await Promise.all(Array.from({ length: MAX_CONCURRENT }, worker));
  return found.sort((a, b) => a.port - b.port);
}

module.exports = { discover, parseListeners, probePort };
