// sftp.js: the server's files over the SSH login (SFTP, through ssh2). Used by the Files tab.
// Browse, make folders, rename, delete, and copy files or whole folders to and from this computer.
// Electron-free so it can be tested on its own. Reference: https://github.com/mscdex/ssh2#sftp-methods

const fs = require('fs');
const { pipeline } = require('stream/promises');
const path = require('path');
const posix = path.posix;

const S_IFMT = 0o170000;
const S_IFDIR = 0o040000;
const S_IFLNK = 0o120000;

const fail = (what, err) => new Error(`${what}: ${err && err.message ? err.message : err}`);
const call = (what, fn) => new Promise((resolve, reject) => fn((err, value) => (err ? reject(fail(what, err)) : resolve(value))));

class Remote {
  constructor(sftp) {
    this.sftp = sftp;
  }

  /** Open SFTP on an existing SSH login. */
  static open(conn) {
    return new Promise((resolve, reject) => conn.sftp((err, sftp) => (err ? reject(new Error(`The server does not allow SFTP: ${err.message}`)) : resolve(new Remote(sftp)))));
  }

  close() {
    this.sftp.end();
  }

  realpath(p) {
    return call(`Can't find ${p}`, (cb) => this.sftp.realpath(p, cb));
  }

  /** Entries of a folder. A link to a folder counts as a folder. */
  async list(dir) {
    const items = await call(`Can't open ${dir}`, (cb) => this.sftp.readdir(dir, cb));
    const out = [];
    for (const it of items) {
      if (it.filename === '.' || it.filename === '..') continue;
      const a = it.attrs;
      let isDir = (a.mode & S_IFMT) === S_IFDIR;
      let { size, mtime, mode } = a;
      const isLink = (a.mode & S_IFMT) === S_IFLNK;
      if (isLink) {
        try {
          const t = await call('stat', (cb) => this.sftp.stat(posix.join(dir, it.filename), cb));
          isDir = (t.mode & S_IFMT) === S_IFDIR;
          ({ size, mtime, mode } = t);
        } catch {
          /* a broken link stays a file */
        }
      }
      out.push({ name: it.filename, isDir, isLink, size, mtimeMs: mtime * 1000, mode: mode & 0o7777 });
    }
    return out;
  }

  async statOrNull(p) {
    try {
      return await call('stat', (cb) => this.sftp.stat(p, cb));
    } catch {
      return null;
    }
  }

  mkdir(p) {
    return call(`Can't create folder ${p}`, (cb) => this.sftp.mkdir(p, cb));
  }

  /** Create a new empty file. Fails if something with that name already exists. */
  async createFile(p) {
    const handle = await call(`Can't create file ${posix.basename(p)}`, (cb) => this.sftp.open(p, 'wx', cb));
    await call(`Can't create file ${posix.basename(p)}`, (cb) => this.sftp.close(handle, cb));
  }

  async mkdirp(p) {
    if (await this.statOrNull(p)) return;
    await this.mkdirp(posix.dirname(p));
    await this.mkdir(p);
  }

  rename(from, to) {
    return call(`Can't rename ${posix.basename(from)}`, (cb) => this.sftp.rename(from, to, cb));
  }

  /** Delete a file, a link, or a folder with everything in it. */
  async remove(p) {
    const st = await call(`Can't find ${p}`, (cb) => this.sftp.lstat(p, cb));
    if ((st.mode & S_IFMT) !== S_IFDIR) return call(`Can't delete ${posix.basename(p)}`, (cb) => this.sftp.unlink(p, cb));
    for (const e of await call(`Can't open ${p}`, (cb) => this.sftp.readdir(p, cb))) {
      if (e.filename !== '.' && e.filename !== '..') await this.remove(posix.join(p, e.filename));
    }
    return call(`Can't delete folder ${posix.basename(p)}`, (cb) => this.sftp.rmdir(p, cb));
  }

  /** Total bytes in a file or folder on the server. */
  async size(p) {
    const st = await call(`Can't find ${p}`, (cb) => this.sftp.stat(p, cb));
    if ((st.mode & S_IFMT) !== S_IFDIR) return st.size;
    let n = 0;
    for (const e of await this.list(p)) n += e.isDir ? await this.size(posix.join(p, e.name)) : e.size;
    return n;
  }

  static localSize(p) {
    const st = fs.statSync(p);
    if (!st.isDirectory()) return st.size;
    return fs.readdirSync(p).reduce((n, name) => n + Remote.localSize(path.join(p, name)), 0);
  }

  /** Copy one local file or folder into another local folder. A half-copied file is removed. */
  static async copyLocal(from, localDir, { signal, onBytes, onFile } = {}) {
    const name = path.basename(from);
    const target = path.join(localDir, name);
    if (fs.statSync(from).isDirectory()) {
      const inside = path.relative(fs.realpathSync.native(from), fs.realpathSync.native(localDir));
      if (inside === '' || (inside.split(path.sep)[0] !== '..' && !path.isAbsolute(inside))) throw new Error(`Can't copy the folder ${name} into itself.`);
      fs.mkdirSync(target, { recursive: true });
      for (const child of fs.readdirSync(from)) await Remote.copyLocal(path.join(from, child), target, { signal, onBytes, onFile });
      return;
    }
    if (signal?.aborted) throw new Error('Cancelled');
    onFile?.(name);
    const temp = `${target}.part-${process.pid}`;
    try {
      const input = fs.createReadStream(from);
      input.on('data', (c) => onBytes?.(c.length));
      await pipeline(input, fs.createWriteStream(temp), { signal });
      fs.renameSync(temp, target);
    } catch (e) {
      fs.rmSync(temp, { force: true });
      throw signal?.aborted ? new Error('Cancelled') : fail(`Can't copy ${name}`, e);
    }
  }

  /** Copy one local file or folder into a server folder. */
  async upload(localPath, remoteDir, { signal, onBytes, onFile } = {}) {
    const name = path.basename(localPath);
    const target = posix.join(remoteDir, name);
    if (fs.statSync(localPath).isDirectory()) {
      if (!(await this.statOrNull(target))) await this.mkdir(target);
      for (const child of fs.readdirSync(localPath)) await this.upload(path.join(localPath, child), target, { signal, onBytes, onFile });
      return;
    }
    if (signal?.aborted) throw new Error('Cancelled');
    onFile?.(name);
    try {
      await this.copyUp(localPath, target, name, signal, onBytes);
    } catch (e) {
      this.sftp.unlink(target, () => {}); // don't leave half a file on the server
      throw e;
    }
  }

  copyUp(localPath, target, name, signal, onBytes) {
    return new Promise((resolve, reject) => {
      const input = fs.createReadStream(localPath);
      const output = this.sftp.createWriteStream(target);
      const stop = () => {
        input.destroy();
        output.destroy();
        reject(new Error('Cancelled'));
      };
      signal?.addEventListener('abort', stop, { once: true });
      input.on('data', (c) => onBytes?.(c.length));
      input.on('error', (e) => reject(fail(`Can't read ${name}`, e)));
      output.on('error', (e) => reject(fail(`Can't write ${name}`, e)));
      output.on('close', () => {
        signal?.removeEventListener('abort', stop);
        resolve();
      });
      input.pipe(output);
    });
  }

  /** Copy one server file or folder into a local folder. A half-copied file is removed. */
  async download(remotePath, localDir, { signal, onBytes, onFile } = {}) {
    const name = posix.basename(remotePath);
    const target = path.join(localDir, name);
    const st = await call(`Can't find ${remotePath}`, (cb) => this.sftp.stat(remotePath, cb));
    if ((st.mode & S_IFMT) === S_IFDIR) {
      fs.mkdirSync(target, { recursive: true });
      for (const e of await this.list(remotePath)) await this.download(posix.join(remotePath, e.name), target, { signal, onBytes, onFile });
      return;
    }
    if (signal?.aborted) throw new Error('Cancelled');
    onFile?.(name);
    const temp = `${target}.part-${process.pid}`;
    try {
      await new Promise((resolve, reject) => {
        const input = this.sftp.createReadStream(remotePath);
        const output = fs.createWriteStream(temp);
        const stop = () => {
          input.destroy();
          output.destroy();
          reject(new Error('Cancelled'));
        };
        signal?.addEventListener('abort', stop, { once: true });
        input.on('data', (c) => onBytes?.(c.length));
        input.on('error', (e) => reject(fail(`Can't read ${name}`, e)));
        output.on('error', (e) => reject(fail(`Can't write ${name}`, e)));
        output.on('close', () => {
          signal?.removeEventListener('abort', stop);
          resolve();
        });
        input.pipe(output);
      });
      fs.renameSync(temp, target);
    } catch (e) {
      fs.rmSync(temp, { force: true });
      throw e;
    }
  }
}

module.exports = { Remote };
