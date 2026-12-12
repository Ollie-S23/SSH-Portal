// ssh.js: opens the SSH login (password or key file) and keeps the connection open.
// Also checks the server's host key hasn't changed and turns errors into plain messages.

const { Client } = require('ssh2');

/**
 * Turn an ssh2 error into a short message a person can act on.
 * @param {Error & {level?: string, code?: string}} err
 * @param {{hostKeyChanged?: boolean, usedKey?: boolean, passphraseGiven?: boolean}} [ctx]
 * @returns {string}
 */
function friendlyError(err, ctx = {}) {
  if (ctx.hostKeyChanged) {
    return "The server's identity changed (host key mismatch). If you reinstalled it, delete this entry from the lists and connect again. Otherwise someone may be intercepting the connection.";
  }
  const msg = String(err.message || '');
  if (err.level === 'client-authentication') {
    return ctx.usedKey ? 'The server rejected that key (or the username).' : 'Wrong username or password.';
  }
  if (err.level === 'client-timeout') return 'Timed out connecting to the server.';
  if (/passphrase/i.test(msg)) {
    return ctx.passphraseGiven ? 'Wrong passphrase for that key.' : 'This key needs a passphrase.';
  }
  if (/parse privatekey/i.test(msg)) return "Couldn't read that key file (unsupported format?).";
  switch (err.code) {
    case 'ECONNREFUSED':
      return 'Connection refused. Is SSH running on that port?';
    case 'ETIMEDOUT':
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return 'Server not reachable. Check the address and that the machine is on.';
    case 'ENOTFOUND':
      return 'Address not found. Check the IP or hostname.';
    default:
      return msg || 'Unknown error.';
  }
}

/**
 * Open an SSH connection (same handshake as `ssh user@host -p port`) and keep it open.
 * Pass `knownFingerprint` (sha256 hex) to refuse a server whose host key changed.
 * @param {{host: string, port?: number, username: string, password?: string,
 *   privateKey?: Buffer|string, passphrase?: string, knownFingerprint?: string}} opts
 * @returns {Promise<{ok: true, conn: Client, fingerprint: string|null} | {ok: false, error: string}>}
 */
function openSsh({ host, port = 22, username, password, privateKey, passphrase, knownFingerprint }) {
  return new Promise((resolve) => {
    const conn = new Client();
    const ctx = { hostKeyChanged: false, usedKey: Boolean(privateKey), passphraseGiven: Boolean(passphrase) };
    let finished = false;
    let fingerprint = null;

    const fail = (err) => {
      if (finished) return;
      finished = true;
      conn.end();
      resolve({ ok: false, error: typeof err === 'string' ? err : friendlyError(err, ctx) });
    };

    conn.on('ready', () => {
      if (finished) return;
      finished = true;
      resolve({ ok: true, conn, fingerprint });
    });
    conn.on('error', fail);
    conn.on('close', () => fail('Connection closed unexpectedly.'));

    try {
      conn.connect({
        host,
        port,
        username,
        password,
        privateKey,
        passphrase,
        readyTimeout: 10000,
        keepaliveInterval: 15000,
        hostHash: 'sha256',
        hostVerifier: (hash) => {
          fingerprint = hash;
          if (knownFingerprint && knownFingerprint !== hash) {
            ctx.hostKeyChanged = true;
            return false;
          }
          return true;
        },
      });
    } catch (err) {
      fail(err);
    }
  });
}

module.exports = { openSsh, friendlyError };
