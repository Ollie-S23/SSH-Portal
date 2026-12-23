/**
 * @file sftp.js: the server's files over the SSH login (SFTP, through ssh2). Used by the Files tab.
 *
 * Electron type: MAIN PROCESS (helper module, loaded by main-files.js and main-tool-helpers.js with require; uses no Electron APIs).
 *   Why: It reads and writes files on this computer (fs) and on the server (ssh2 SFTP); the sandboxed screen has no
 *   file or network access. Free of Electron, so it can be tested with plain Node.
 *
 * Browse, make folders, rename, delete, and copy files or whole folders to and from this computer.
 * Electron-free so it can be tested on its own. Reference: https://github.com/mscdex/ssh2#sftp-methods
 */

const fs = require('fs');
const { pipeline } = require('stream/promises');
const path = require('path');
const posix = path.posix; // server paths always use forward slashes, even on Windows

// =================================================================================================
// HELPERS: FILE TYPES AND ERROR MESSAGES
// =================================================================================================
// File-type bits of a Unix mode (see `man 7 inode`).
const S_IFMT = 0o170000; // mask for the file-type bits
const S_IFDIR = 0o040000; // directory
const S_IFLNK = 0o120000; // symbolic link

/**
 * Make an error with a plain prefix, e.g. "Can't open /etc: Permission denied".
 * @param {string} what - what was being done
 * @param {Error|string} err - the underlying error
 * @returns {Error}
 */
const fail = (what, err) => new Error(`${what}: ${err && err.message ? err.message : err}`);
/**
 * Turn a callback-style SFTP call into a promise, prefixing any error with `what`.
 * @template T
 * @param {string} what - message prefix for errors
 * @param {(cb: (err: Error|null, value?: T) => void) => void} fn - starts the call and passes it the callback
 * @returns {Promise<T>}
 */
const call = (what, fn) => new Promise((resolve, reject) => fn((err, value) => (err ? reject(fail(what, err)) : resolve(value))));

/**
 * One SFTP session on the server, with promise-based helpers.
 * Also holds static helpers for copying between folders on this computer.
 */
class Remote {
  /**
   * @param {import('ssh2').SFTPWrapper} sftp - an open ssh2 SFTP session
   */
  constructor(sftp) {
    this.sftp = sftp;
  }

  // ===============================================================================================
  // BROWSING AND CHANGING SERVER FILES
  // ===============================================================================================
  /**
   * Open SFTP on an existing SSH login.
   * @param {import('ssh2').Client} conn - an open SSH connection
   * @returns {Promise<Remote>}
   */
  static open(conn) {
    return new Promise((resolve, reject) => conn.sftp((err, sftp) => (err ? reject(new Error(`The server does not allow SFTP: ${err.message}`)) : resolve(new Remote(sftp)))));
  }

  /** End the SFTP session (the SSH connection itself stays open). */
  close() {
    this.sftp.end();
  }

  /**
   * The absolute, resolved form of a server path (e.g. "." becomes the home folder).
   * @param {string} p
   * @returns {Promise<string>}
   */
  realpath(p) {
    return call(`Can't find ${p}`, (cb) => this.sftp.realpath(p, cb));
  }

  /**
   * Entries of a folder. A link to a folder counts as a folder.
   * @param {string} dir - server folder path
   * @returns {Promise<{name: string, isDir: boolean, isLink: boolean, size: number, mtimeMs: number, mode: number}[]>}
   */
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
        // readdir describes the link itself; stat follows it to see what it points to.
        try {
          const t = await call('stat', (cb) => this.sftp.stat(posix.join(dir, it.filename), cb));
          isDir = (t.mode & S_IFMT) === S_IFDIR;
          ({ size, mtime, mode } = t);
        } catch {
          /* a broken link stays a file */
        }
      }
      // SFTP gives mtime in seconds; JavaScript uses milliseconds. Keep only the permission bits of mode.
      out.push({ name: it.filename, isDir, isLink, size, mtimeMs: mtime * 1000, mode: mode & 0o7777 });
    }
    return out;
  }

  /**
   * Details of a server path, or null if it doesn't exist (or can't be read).
   * @param {string} p
   * @returns {Promise<import('ssh2').Stats|null>}
   */
  async statOrNull(p) {
    try {
      return await call('stat', (cb) => this.sftp.stat(p, cb));
    } catch {
      return null;
    }
  }

  /**
   * Create one folder (its parent must already exist).
   * @param {string} p
   * @returns {Promise<void>}
   */
  mkdir(p) {
    return call(`Can't create folder ${p}`, (cb) => this.sftp.mkdir(p, cb));
  }

  /**
   * Create a new empty file. Fails if something with that name already exists.
   * @param {string} p - server path of the new file
   * @returns {Promise<void>}
   */
  async createFile(p) {
    // 'wx' = open for writing, fail if it exists.
    const handle = await call(`Can't create file ${posix.basename(p)}`, (cb) => this.sftp.open(p, 'wx', cb));
    await call(`Can't create file ${posix.basename(p)}`, (cb) => this.sftp.close(handle, cb));
  }

  /**
   * Create a folder and any missing parent folders (like `mkdir -p`).
   * @param {string} p
   * @returns {Promise<void>}
   */
  async mkdirp(p) {
    if (await this.statOrNull(p)) return; // already there (also stops at "/")
    await this.mkdirp(posix.dirname(p));
    await this.mkdir(p);
  }

  /**
   * Rename or move a file or folder on the server.
   * @param {string} from
   * @param {string} to
   * @returns {Promise<void>}
   */
  rename(from, to) {
    return call(`Can't rename ${posix.basename(from)}`, (cb) => this.sftp.rename(from, to, cb));
  }

  /**
   * Delete a file, a link, or a folder with everything in it.
   * @param {string} p
   * @returns {Promise<void>}
   */
  async remove(p) {
    // lstat (not stat) so a link to a folder is deleted as a link, not followed.
    const st = await call(`Can't find ${p}`, (cb) => this.sftp.lstat(p, cb));
    if ((st.mode & S_IFMT) !== S_IFDIR) return call(`Can't delete ${posix.basename(p)}`, (cb) => this.sftp.unlink(p, cb));
    // A folder must be emptied (recursively) before it can be removed.
    for (const e of await call(`Can't open ${p}`, (cb) => this.sftp.readdir(p, cb))) {
      if (e.filename !== '.' && e.filename !== '..') await this.remove(posix.join(p, e.filename));
    }
    return call(`Can't delete folder ${posix.basename(p)}`, (cb) => this.sftp.rmdir(p, cb));
  }

  // ===============================================================================================
  // COPYING: SIZES, LOCAL COPIES, UPLOADS AND DOWNLOADS
  //   Half-finished files are written as <name>.part-<pid> and renamed when complete, or removed.
  // ===============================================================================================
  /**
   * Total bytes in a file or folder on the server.
   * @param {string} p
   * @returns {Promise<number>}
   */
  async size(p) {
    const st = await call(`Can't find ${p}`, (cb) => this.sftp.stat(p, cb));
    if ((st.mode & S_IFMT) !== S_IFDIR) return st.size;
    let n = 0;
    // Add up every file inside, recursing into sub-folders.
    for (const e of await this.list(p)) n += e.isDir ? await this.size(posix.join(p, e.name)) : e.size;
    return n;
  }

  /**
   * Total bytes in a file or folder on this computer.
   * @param {string} p
   * @returns {number}
   */
  static localSize(p) {
    const st = fs.statSync(p);
    if (!st.isDirectory()) return st.size;
    return fs.readdirSync(p).reduce((n, name) => n + Remote.localSize(path.join(p, name)), 0);
  }

  /**
   * Copy one local file or folder into another local folder. A half-copied file is removed.
   * @param {string} from - file or folder to copy
   * @param {string} localDir - folder to copy it into
   * @param {{signal?: AbortSignal, onBytes?: (n: number) => void, onFile?: (name: string) => void}} [o]
   *   signal: cancels the copy; onBytes: called as bytes are copied; onFile: called as each file starts
   * @returns {Promise<void>}
   */
  static async copyLocal(from, localDir, { signal, onBytes, onFile } = {}) {
    const name = path.basename(from);
    const target = path.join(localDir, name);
    if (fs.statSync(from).isDirectory()) {
      // Refuse to copy a folder into itself or one of its sub-folders (it would never end).
      // realpath resolves links so this can't be tricked by a shortcut.
      const inside = path.relative(fs.realpathSync.native(from), fs.realpathSync.native(localDir));
      if (inside === '' || (inside.split(path.sep)[0] !== '..' && !path.isAbsolute(inside))) throw new Error(`Can't copy the folder ${name} into itself.`);
      fs.mkdirSync(target, { recursive: true });
      for (const child of fs.readdirSync(from)) await Remote.copyLocal(path.join(from, child), target, { signal, onBytes, onFile });
      return;
    }
    if (signal?.aborted) throw new Error('Cancelled');
    onFile?.(name);
    // Write to a temporary name first, so a cancelled copy never leaves a half file under the real name.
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

  /**
   * Copy one local file or folder into a server folder.
   * @param {string} localPath - file or folder on this computer
   * @param {string} remoteDir - server folder to copy it into
   * @param {{signal?: AbortSignal, onBytes?: (n: number) => void, onFile?: (name: string) => void}} [o] - see copyLocal
   * @returns {Promise<void>}
   */
  async upload(localPath, remoteDir, { signal, onBytes, onFile } = {}) {
    const name = path.basename(localPath);
    const target = posix.join(remoteDir, name);
    if (fs.statSync(localPath).isDirectory()) {
      // Make the folder on the server (unless it already exists), then upload its contents into it.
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

  /**
   * Stream one local file to a server path.
   * @param {string} localPath - file on this computer
   * @param {string} target - full server path to write
   * @param {string} name - file name, for error messages
   * @param {AbortSignal} [signal] - cancels the copy
   * @param {(n: number) => void} [onBytes] - called as bytes are sent
   * @returns {Promise<void>} resolves when the server file is closed
   */
  copyUp(localPath, target, name, signal, onBytes) {
    return new Promise((resolve, reject) => {
      const input = fs.createReadStream(localPath);
      const output = this.sftp.createWriteStream(target);
      /** Cancel: stop both streams and reject. */
      const stop = () => {
        input.destroy();
        output.destroy();
        reject(new Error('Cancelled'));
      };
      signal?.addEventListener('abort', stop, { once: true });
      input.on('data', (c) => onBytes?.(c.length));
      input.on('error', (e) => reject(fail(`Can't read ${name}`, e)));
      output.on('error', (e) => reject(fail(`Can't write ${name}`, e)));
      // 'close' on the SFTP stream means the remote file handle is closed, i.e. all data is written.
      output.on('close', () => {
        signal?.removeEventListener('abort', stop);
        resolve();
      });
      input.pipe(output);
    });
  }

  /**
   * Copy one server file or folder into a local folder. A half-copied file is removed.
   * @param {string} remotePath - file or folder on the server
   * @param {string} localDir - folder on this computer to copy it into
   * @param {{signal?: AbortSignal, onBytes?: (n: number) => void, onFile?: (name: string) => void}} [o] - see copyLocal
   * @returns {Promise<void>}
   */
  async download(remotePath, localDir, { signal, onBytes, onFile } = {}) {
    const name = posix.basename(remotePath);
    const target = path.join(localDir, name);
    const st = await call(`Can't find ${remotePath}`, (cb) => this.sftp.stat(remotePath, cb));
    if ((st.mode & S_IFMT) === S_IFDIR) {
      // Make the local folder, then download its contents into it.
      fs.mkdirSync(target, { recursive: true });
      for (const e of await this.list(remotePath)) await this.download(posix.join(remotePath, e.name), target, { signal, onBytes, onFile });
      return;
    }
    if (signal?.aborted) throw new Error('Cancelled');
    onFile?.(name);
    // Download to a temporary name, then rename once complete.
    const temp = `${target}.part-${process.pid}`;
    try {
      await new Promise((resolve, reject) => {
        const input = this.sftp.createReadStream(remotePath);
        const output = fs.createWriteStream(temp);
        /** Cancel: stop both streams and reject. */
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
