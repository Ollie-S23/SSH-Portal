// tunnel.js: forwards a local port through the SSH connection to a port on the server,
// so web pages that only listen on the server's localhost can be opened in a tab.

const net = require('net');

/**
 * Listen on a random local port and forward every connection through the SSH
 * connection to 127.0.0.1:<remotePort> on the server.
 * @param {import('ssh2').Client} conn - an open SSH connection
 * @param {number} remotePort - port on the server (as seen from the server itself)
 * @returns {Promise<{port: number, close: () => void}>}
 */
function openTunnel(conn, remotePort) {
  return new Promise((resolve, reject) => {
    const sockets = new Set();
    const server = net.createServer((sock) => {
      sockets.add(sock);
      sock.on('close', () => sockets.delete(sock));
      sock.on('error', () => sock.destroy());
      conn.forwardOut('127.0.0.1', sock.remotePort || 0, '127.0.0.1', remotePort, (err, stream) => {
        if (err) return sock.destroy();
        if (sock.destroyed) return stream.destroy();
        stream.on('error', () => sock.destroy());
        stream.on('close', () => sock.destroy());
        sock.on('close', () => stream.destroy());
        sock.pipe(stream).pipe(sock);
      });
    });
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve({
        port: server.address().port,
        close() {
          for (const s of sockets) s.destroy();
          server.close();
        },
      });
    });
  });
}

module.exports = { openTunnel };
