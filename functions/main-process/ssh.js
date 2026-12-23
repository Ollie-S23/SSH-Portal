/**
 * @file ssh.js: opens the SSH login (password or key file) and keeps the connection open.
 * Also checks the server's host key hasn't changed and turns errors into plain messages.
 *
 * Electron type: MAIN PROCESS (helper module, loaded by main-connection.js with require; uses no Electron APIs).
 *   Why: It opens network connections through ssh2, which the sandboxed screen can't do. Keeping it free of Electron
 *   lets it be tested with plain Node.
 */

const { Client } = require('ssh2');

// =================================================================================================
// PLAIN-ENGLISH ERROR MESSAGES
// =================================================================================================
/**
 * Turn an ssh2 error into a short message a person can act on.
 * @param {Error & {level?: string, code?: string}} err - the error from ssh2 or the network
 * @param {{hostKeyChanged?: boolean, usedKey?: boolean, passphraseGiven?: boolean}} [ctx] - what was attempted,
 *   so the message can be specific (e.g. "wrong passphrase" vs "needs a passphrase")
 * @returns {string} a plain-English message
 */
function friendlyError(err, ctx = {}) {
  // A changed host key is the most important case, so it's checked first.
  if (ctx.hostKeyChanged) {
    return "The server's identity changed (host key mismatch). If you reinstalled it, delete this entry from the lists and connect again. Otherwise someone may be intercepting the connection.";
  }
  const msg = String(err.message || '');
  // ssh2 sets `level` for errors from the SSH protocol itself.
  if (err.level === 'client-authentication') {
    return ctx.usedKey ? 'The server rejected that key (or the username).' : 'Wrong username or password.';
  }
  if (err.level === 'client-timeout') return 'Timed out connecting to the server.';
  // Key-file problems are only reported in the message text.
  if (/passphrase/i.test(msg)) {
    return ctx.passphraseGiven ? 'Wrong passphrase for that key.' : 'This key needs a passphrase.';
  }
  if (/parse privatekey/i.test(msg)) return "Couldn't read that key file (unsupported format?).";
  // Network errors from Node carry a `code`.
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

// =================================================================================================
// LOGGING IN AND CHECKING THE SERVER'S IDENTITY
// =================================================================================================
/**
 * Open an SSH connection (same handshake as `ssh user@host -p port`) and keep it open.
 * Pass `knownFingerprint` (sha256 hex) to refuse a server whose host key changed.
 * The promise never rejects: failures resolve to `{ok: false, error}`.
 * @param {{host: string, port?: number, username: string, password?: string,
 *   privateKey?: Buffer|string, passphrase?: string, knownFingerprint?: string}} opts
 * @returns {Promise<{ok: true, conn: Client, fingerprint: string|null} | {ok: false, error: string}>}
 */
function openSsh({ host, port = 22, username, password, privateKey, passphrase, knownFingerprint }) {
  return new Promise((resolve) => {
    const conn = new Client();
    const ctx = { hostKeyChanged: false, usedKey: Boolean(privateKey), passphraseGiven: Boolean(passphrase) };
    let finished = false; // guards against resolving twice (e.g. 'error' followed by 'close')
    let fingerprint = null; // the server's host key hash, filled in during the handshake

    /** Resolve with a failure, using the given text or a friendly version of the error. */
    const fail = (err) => {
      if (finished) return;
      finished = true;
      conn.end();
      resolve({ ok: false, error: typeof err === 'string' ? err : friendlyError(err, ctx) });
    };

    // Logged in successfully.
    conn.on('ready', () => {
      if (finished) return;
      finished = true;
      resolve({ ok: true, conn, fingerprint });
    });
    conn.on('error', fail);
    // A close before 'ready' means the server hung up during login.
    conn.on('close', () => fail('Connection closed unexpectedly.'));

    try {
      conn.connect({
        host,
        port,
        username,
        password,
        privateKey,
        passphrase,
        readyTimeout: 10000, // give up on the handshake after 10 s
        keepaliveInterval: 15000, // ping every 15 s so idle connections aren't dropped
        hostHash: 'sha256',
        // Called with the host key's hash; returning false aborts the connection.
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
      // connect() throws synchronously for bad options, such as an unreadable key.
      fail(err);
    }
  });
}

module.exports = { openSsh, friendlyError };
