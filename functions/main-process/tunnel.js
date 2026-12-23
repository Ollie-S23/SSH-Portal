/**
 * @file tunnel.js: forwards a local port through the SSH connection to a port on the server,
 * so web pages that only listen on the server's localhost can be opened in a tab.
 *
 * Electron type: MAIN PROCESS (helper module, loaded by main-connection.js with require; uses no Electron APIs).
 *   Why: It listens on a local TCP port with Node's net module, which only the main process may use. Keeping it free
 *   of Electron lets it be tested with plain Node.
 */

const net = require('net');

/**
 * Listen on a random local port and forward every connection through the SSH
 * connection to 127.0.0.1:<remotePort> on the server.
 * @param {import('ssh2').Client} conn - an open SSH connection
 * @param {number} remotePort - port on the server (as seen from the server itself)
 * @returns {Promise<{port: number, close: () => void}>} the local port to open, and a function that shuts the tunnel
 */
function openTunnel(conn, remotePort) {
  return new Promise((resolve, reject) => {
    const sockets = new Set(); // open local connections, so close() can end them all
    // Called for every connection a tab makes to the local port.
    const server = net.createServer((sock) => {
      sockets.add(sock);
      sock.on('close', () => sockets.delete(sock));
      sock.on('error', () => sock.destroy());
      // Ask the SSH server to open a TCP connection to its own port.
      conn.forwardOut('127.0.0.1', sock.remotePort || 0, '127.0.0.1', remotePort, (err, stream) => {
        if (err) return sock.destroy();
        if (sock.destroyed) return stream.destroy(); // the tab gave up while we were waiting
        // If either side closes or fails, close the other side too.
        stream.on('error', () => sock.destroy());
        stream.on('close', () => sock.destroy());
        sock.on('close', () => stream.destroy());
        // Copy bytes both ways: local socket -> SSH channel -> local socket.
        sock.pipe(stream).pipe(sock);
      });
    });
    server.once('error', reject);
    // Port 0 lets the OS pick a free port; bind to loopback only so nothing else on the network can use it.
    server.listen(0, '127.0.0.1', () => {
      resolve({
        port: server.address().port,
        /** Stop listening and drop every open connection. */
        close() {
          for (const s of sockets) s.destroy();
          server.close();
        },
      });
    });
  });
}

module.exports = { openTunnel };
