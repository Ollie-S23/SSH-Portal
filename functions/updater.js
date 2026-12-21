/**
 * @file updater.js: the "Check for updates" button on the launch screen (Windows only).
 *
 * Electron type: MAIN PROCESS (helper module, loaded by main.js with require; uses no Electron APIs).
 *   Why: It calls the GitHub API and runs npm, tar and taskkill with child_process, which only the main process may
 *   do. Free of Electron, so it can be tested with plain Node.
 *
 * It compares this copy with the main branch on GitHub. If you agree to update, it downloads that exact commit to a
 * temporary folder, builds the installer there (npm ci, then electron-builder) and hands the installer back to main.js.
 * Building needs Node.js on this computer. Your project folder is never changed. Electron-free so it can be tested.
 */

const fs = require('fs');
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
/** The project folder (one level above functions/). */
const ROOT = path.join(__dirname, '..');
const INFO_FILE = path.join(__dirname, 'build-info.json'); // written when building (see stamp.js), not kept in git
/** A full 40-character git commit id. */
const SHA_RE = /^[0-9a-f]{40}$/;

let child = null; // the build step that is running now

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
    execFile(file, args, { cwd, windowsHide: true }, (err, out) => (err ? reject(err) : resolve(out.trim())));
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
    // Leave out settings inherited from "npm start" or Electron, which would confuse the build.
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(npm_|ELECTRON_RUN_AS_NODE$|NODE_OPTIONS$|NODE_ENV$)/i.test(k)));
    fs.appendFileSync(log, `\n> ${command}\n`);
    const out = (chunk) => fs.appendFileSync(log, chunk);
    // shell: true is needed on Windows to run npm (a .cmd file).
    child = spawn(command, { cwd, env, shell: true, windowsHide: true });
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
 * Download and build one commit.
 * @param {{sha: string, tempDir: string, log: string, onStatus: (text: string) => void}} o
 *   sha: commit to build; tempDir: where to work and put the installer; log: log file path;
 *   onStatus: called with a short progress message for the screen
 * @returns {Promise<string>} path of the finished installer
 */
async function build({ sha, tempDir, log, onStatus }) {
  // The sha is used in a URL, so make sure it really is a commit id.
  if (!SHA_RE.test(sha)) throw new Error('Bad commit id.');
  fs.writeFileSync(log, `Updating to ${sha}\n`);
  // Check npm is available before downloading anything.
  try {
    await run('cmd.exe', ['/d', '/c', 'npm --version'], tempDir);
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
    // Windows' own tar, by full path: Git's tar reads "C:" as the name of another computer
    const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    // --strip-components=1 drops GitHub's top-level "<repo>-<sha>/" folder.
    await run(tar, ['-xzf', archive, '-C', src, '--strip-components=1'], work);
    if (!fs.existsSync(path.join(src, 'functions', 'updater.js'))) {
      throw new Error('The version on GitHub has no updater yet. Push your latest code to main first.');
    }
    // Stamp the new build so it knows its own commit (stamp.js can't use git here: there's no .git folder).
    fs.writeFileSync(path.join(src, 'functions', 'build-info.json'), JSON.stringify({ commit: sha, dirty: false }));

    onStatus('Installing build tools (this can take a few minutes)…');
    await step('npm ci --no-audit --no-fund', src, log);
    onStatus('Building the app…');
    await step('npm run dist:installer', src, log);

    // electron-builder puts the installer in dist/ with a name like "SSH Portal Setup 1.0.0.exe".
    const dist = path.join(src, 'dist');
    const name = fs.readdirSync(dist).find((f) => /setup.*\.exe$/i.test(f));
    if (!name) throw new Error(`The build made no installer. Details are in ${log}`);
    // Copy it out before the work folder is deleted.
    const installer = path.join(tempDir, 'SSH Portal Update.exe');
    fs.copyFileSync(path.join(dist, name), installer);
    return installer;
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
    // /t kills child processes too, /f forces it.
    execFileSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true });
  } catch {
    /* already finished */
  }
}

module.exports = { INFO_FILE, gitInfo, check, build, cancel };
