/**
 * @file updater.js: the "Check for updates" button on the launch screen (Windows, macOS and Linux).
 *
 * Electron type: MAIN PROCESS (helper module, loaded by main-updates.js with require; uses no Electron APIs).
 *   Why: It calls the GitHub API and runs npm, tar and taskkill / kill with child_process, which only the main process
 *   may do. Free of Electron, so it can be tested with plain Node.
 *
 * It compares this copy with the main branch on GitHub. If you agree to update, it downloads that exact commit to a
 * temporary folder, builds it there (npm ci, then electron-builder) for this computer's system, and hands the result
 * back to main-updates.js, which installs it. What is built depends on the target (see TARGETS): the Windows installer,
 * a macOS .app, a Linux AppImage or a Linux .deb. Building needs Node.js on this computer. Your project folder is
 * never changed.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile, execFileSync } = require('child_process');

// =================================================================================================
// SETTINGS
// =================================================================================================
/** GitHub "owner/name" of the project. */
const REPO = 'Ollie-S23/SSH-Portal';
/** Branch that updates come from. */
const BRANCH = 'main';
/** Base URL of the GitHub REST API for the repository. */
const API = `https://api.github.com/repos/${REPO}`;
/** The project folder (two levels above functions/main-process/). */
const ROOT = path.join(__dirname, '..', '..');
// Written when building (see build-scripts/stamp.js), not kept in git. It stays in functions/ (not
// functions/main-process/) because older installed versions write it there when they build an update.
const INFO_FILE = path.join(__dirname, '..', 'build-info.json');
/** A full 40-character git commit id. */
const SHA_RE = /^[0-9a-f]{40}$/;

let child = null; // the build step that is running now

/**
 * What each kind of update builds: the npm script to run (in package.json) and how to find its result in dist/.
 * win-installer: "SSH Portal Setup 1.0.0.exe"; mac-app: "dist/mac-arm64/SSH Portal.app" (a folder);
 * linux-appimage: "SSH Portal-1.0.0.AppImage"; linux-deb: "ssh-portal_1.0.0_amd64.deb".
 * dist:installer keeps its name because copies installed before macOS and Linux support run it too.
 */
const TARGETS = {
  'win-installer': { script: 'dist:installer', match: /setup.*\.exe$/i, out: 'SSH Portal Update.exe' },
  'mac-app': { script: 'dist:update:mac', match: /\.app$/i, out: 'SSH Portal Update.app' },
  'linux-appimage': { script: 'dist:update:appimage', match: /\.AppImage$/, out: 'SSH Portal Update.AppImage' },
  'linux-deb': { script: 'dist:update:deb', match: /\.deb$/, out: 'ssh-portal-update.deb' },
};

// =================================================================================================
// FINDING NODE.JS ON MACOS AND LINUX
//   An app opened from the Dock, Finder or a desktop menu doesn't get the PATH your terminal has, so it
//   may not find npm (Homebrew, nvm and Volta add their folders in your shell's start-up files). Ask the
//   login shell once for its PATH, and add the usual install folders as a fallback.
// =================================================================================================
let shellPath = null; // cached PATH from the login shell

/**
 * The environment for build commands: this app's environment without the settings inherited from
 * "npm start" or Electron (they would confuse the build), and on macOS / Linux the login shell's PATH.
 * @returns {NodeJS.ProcessEnv}
 */
function toolEnv() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(npm_|ELECTRON_RUN_AS_NODE$|NODE_OPTIONS$|NODE_ENV$)/i.test(k)));
  if (process.platform === 'win32') return env;
  if (shellPath === null) {
    shellPath = '';
    try {
      // -i and -l load the same start-up files a terminal does; the markers skip anything they print.
      const out = execFileSync(process.env.SHELL || '/bin/bash', ['-ilc', 'printf "__PATH__%s__PATH__" "$PATH"'], { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'] });
      shellPath = (out.match(/__PATH__(.*)__PATH__/) || [])[1] || '';
    } catch {
      /* no usable login shell: the fallback folders below still apply */
    }
  }
  const extra = ['/opt/homebrew/bin', '/usr/local/bin', path.join(os.homedir(), '.volta', 'bin'), '/usr/bin', '/bin'];
  env.PATH = [...new Set([shellPath, env.PATH, ...extra].join(path.delimiter).split(path.delimiter).filter(Boolean))].join(path.delimiter);
  return env;
}

// =================================================================================================
// WHICH VERSION IS THIS COPY?
// =================================================================================================
/**
 * Run a program (without a shell) and return its trimmed standard output.
 * @param {string} file - program to run
 * @param {string[]} args - its arguments
 * @param {string} cwd - folder to run it in
 * @returns {Promise<string>}
 */
const run = (file, args, cwd) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { cwd, env: toolEnv(), windowsHide: true }, (err, out) => (err ? reject(err) : resolve(out.trim())));
  });

/**
 * The commit in the project folder, and whether it has edits that aren't committed.
 * @returns {Promise<{commit: string, dirty: boolean}>}
 * @throws when the folder isn't a git repository or git isn't installed
 */
async function gitInfo() {
  const commit = await run('git', ['rev-parse', 'HEAD'], ROOT);
  // `git status --porcelain` prints nothing when the working tree is clean.
  const dirty = (await run('git', ['status', '--porcelain'], ROOT)) !== '';
  return { commit, dirty };
}

/**
 * Which commit this copy of the app came from. commit is null if unknown.
 * @param {boolean} packaged - true for an installed app (reads build-info.json), false when run from source (asks git)
 * @returns {Promise<{commit: string|null, dirty: boolean}>}
 */
async function currentBuild(packaged) {
  try {
    const info = packaged ? JSON.parse(fs.readFileSync(INFO_FILE, 'utf8')) : await gitInfo();
    if (SHA_RE.test(info.commit)) return { commit: info.commit, dirty: Boolean(info.dirty) };
  } catch {
    /* unknown */
  }
  return { commit: null, dirty: false };
}

// =================================================================================================
// ASKING GITHUB FOR THE LATEST VERSION
// =================================================================================================
/**
 * GET a GitHub API URL and return the parsed JSON.
 * @param {string} url
 * @returns {Promise<any|null>} the response body, or null for 404 (not found)
 * @throws {Error} with a plain message for network errors, rate limits and other failures
 */
async function api(url) {
  let res;
  try {
    res = await fetch(url, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'ssh-portal' },
      signal: AbortSignal.timeout(20000), // give up after 20 s
    });
  } catch {
    throw new Error("Couldn't reach GitHub. Check your internet connection.");
  }
  if (res.status === 404) return null;
  // Unauthenticated requests are limited to 60 an hour.
  if (res.status === 403 || res.status === 429) throw new Error('GitHub is limiting requests. Try again in an hour.');
  if (!res.ok) throw new Error(`GitHub answered with an error (${res.status}).`);
  return res.json();
}

/**
 * Compare this copy with GitHub.
 * state: "current" (nothing newer), "behind" (an update is available) or "unknown" (can't compare them).
 * @param {boolean} packaged - whether this is an installed app (see currentBuild)
 * @returns {Promise<{commit: string|null, dirty: boolean, latest: string, state: 'current'|'behind'|'unknown', changes: string[]}>}
 *   changes holds the first line of each newer commit's message, oldest first
 */
async function check(packaged) {
  const build = await currentBuild(packaged);
  const latest = await api(`${API}/commits/${BRANCH}`);
  if (!latest || !SHA_RE.test(latest.sha)) throw new Error("Couldn't find the main branch on GitHub.");
  // Default answer: we know the latest commit but can't tell how it relates to ours.
  const result = { ...build, latest: latest.sha, state: 'unknown', changes: [latest.commit.message.split('\n')[0]] };
  if (build.commit === latest.sha) return { ...result, state: 'current', changes: [] };
  // Ask GitHub how our commit relates to the latest one.
  const diff = build.commit && (await api(`${API}/compare/${build.commit}...${latest.sha}`));
  if (!diff) return result; // this copy's commit was never pushed, or history was rewritten
  if (diff.status === 'behind') return { ...result, state: 'current', changes: [] }; // this copy is newer than GitHub
  if (diff.status === 'ahead') {
    // GitHub lists newest first; reverse so the changes read in order.
    return { ...result, state: 'behind', changes: diff.commits.map((c) => c.commit.message.split('\n')[0]).reverse() };
  }
  return result; // "diverged": both sides have commits the other lacks
}

// =================================================================================================
// DOWNLOADING AND BUILDING THE UPDATE
// =================================================================================================
/**
 * Run one build command (fixed text only, never user input), writing its output to the log.
 * @param {string} command - shell command line to run
 * @param {string} cwd - folder to run it in
 * @param {string} log - path of the log file to append output to
 * @returns {Promise<void>} resolves when the command exits with code 0
 */
function step(command, cwd, log) {
  return new Promise((resolve, reject) => {
    fs.appendFileSync(log, `\n> ${command}\n`);
    const out = (chunk) => fs.appendFileSync(log, chunk);
    // shell: true is needed on Windows to run npm (a .cmd file). On macOS / Linux, detached puts the
    // command and everything it starts in its own process group, so cancel() can stop them all.
    child = spawn(command, { cwd, env: toolEnv(), shell: true, windowsHide: true, detached: process.platform !== 'win32' });
    child.stdout.on('data', out);
    child.stderr.on('data', out);
    child.on('error', reject);
    child.on('close', (code) => {
      child = null;
      if (code === 0) resolve();
      else reject(new Error(`"${command}" failed. Details are in ${log}`));
    });
  });
}

/**
 * Find what a build made in dist/: a file, or for macOS the .app folder inside dist/mac* (mac, mac-arm64 …).
 * @param {string} dist - the dist folder
 * @param {RegExp} match - pattern for the file or folder name
 * @returns {string|null} its full path
 */
function findArtifact(dist, match) {
  if (!fs.existsSync(dist)) return null;
  for (const name of fs.readdirSync(dist)) {
    const full = path.join(dist, name);
    if (match.test(name)) return full;
    // electron-builder puts the macOS app one level down, e.g. dist/mac-arm64/SSH Portal.app
    if (/^mac/.test(name) && fs.statSync(full).isDirectory()) {
      const inner = fs.readdirSync(full).find((f) => match.test(f));
      if (inner) return path.join(full, inner);
    }
  }
  return null;
}

/**
 * Download and build one commit.
 * @param {{sha: string, tempDir: string, log: string, onStatus: (text: string) => void, target?: string}} o
 *   sha: commit to build; tempDir: where to work and put the result; log: log file path;
 *   onStatus: called with a short progress message for the screen; target: a key of TARGETS (default win-installer)
 * @returns {Promise<string>} path of the finished installer, .app, AppImage or .deb, copied into tempDir
 */
async function build({ sha, tempDir, log, onStatus, target = 'win-installer' }) {
  // The sha is used in a URL, so make sure it really is a commit id.
  if (!SHA_RE.test(sha)) throw new Error('Bad commit id.');
  const kind = TARGETS[target];
  if (!kind) throw new Error('Updates are not available for this system.');
  fs.writeFileSync(log, `Updating to ${sha} (${target})\n`);
  // Check npm is available before downloading anything.
  try {
    if (process.platform === 'win32') await run('cmd.exe', ['/d', '/c', 'npm --version'], tempDir);
    else await run('npm', ['--version'], tempDir);
  } catch {
    throw new Error('Node.js is needed to build the update. Install it from nodejs.org, then reopen SSH Portal.');
  }

  // A fresh, uniquely named work folder for this build.
  const work = fs.mkdtempSync(path.join(tempDir, 'ssh-portal-update-'));
  try {
    onStatus('Downloading the update…');
    const archive = path.join(work, 'source.tar.gz');
    const res = await fetch(`https://codeload.github.com/${REPO}/tar.gz/${sha}`, { signal: AbortSignal.timeout(120000) });
    if (!res.ok) throw new Error(`The download failed (${res.status}).`);
    fs.writeFileSync(archive, Buffer.from(await res.arrayBuffer()));
    const src = path.join(work, 'src');
    fs.mkdirSync(src);
    // On Windows, its own tar by full path: Git's tar reads "C:" as the name of another computer.
    // macOS and Linux always have tar.
    const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
    // --strip-components=1 drops GitHub's top-level "<repo>-<sha>/" folder.
    await run(tar, ['-xzf', archive, '-C', src, '--strip-components=1'], work);
    // functions/main-process/updater.js since the files were sorted into folders; functions/updater.js before
    if (!['main-process/updater.js', 'updater.js'].some((f) => fs.existsSync(path.join(src, 'functions', f)))) {
      throw new Error('The version on GitHub has no updater yet. Push your latest code to main first.');
    }
    // Stamp the new build so it knows its own commit (stamp.js can't use git here: there's no .git folder).
    fs.writeFileSync(path.join(src, 'functions', 'build-info.json'), JSON.stringify({ commit: sha, dirty: false }));

    onStatus('Installing build tools (this can take a few minutes)…');
    await step('npm ci --no-audit --no-fund', src, log);
    // The version on GitHub must know how to build for this system (older versions only build for Windows).
    const scripts = JSON.parse(fs.readFileSync(path.join(src, 'package.json'), 'utf8')).scripts || {};
    if (!scripts[kind.script]) throw new Error('The version on GitHub cannot build updates for this system yet. Push your latest code to main first.');
    onStatus('Building the app…');
    await step(`npm run ${kind.script}`, src, log);

    const made = findArtifact(path.join(src, 'dist'), kind.match);
    if (!made) throw new Error(`The build made nothing to install. Details are in ${log}`);
    // Copy it out before the work folder is deleted.
    const result = path.join(tempDir, kind.out);
    fs.rmSync(result, { recursive: true, force: true });
    if (target === 'mac-app') await run('ditto', [made, result], tempDir); // ditto keeps the app's links and signature
    else fs.copyFileSync(made, result);
    return result;
  } finally {
    // Always clean up the work folder, whether the build succeeded or not.
    try {
      fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    } catch {
      /* Windows clears the temp folder itself */
    }
  }
}

// =================================================================================================
// STOPPING A BUILD
// =================================================================================================
/**
 * Stop a build that is still running (used when the app closes).
 * Kills the whole process tree, since npm starts child processes of its own.
 */
function cancel() {
  if (!child) return;
  try {
    // Windows: /t kills child processes too, /f forces it. macOS / Linux: a negative pid means the whole
    // process group, which step() started the command in.
    if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true });
    else process.kill(-child.pid, 'SIGTERM');
  } catch {
    /* already finished */
  }
}

module.exports = { INFO_FILE, TARGETS, gitInfo, check, build, cancel, findArtifact };
