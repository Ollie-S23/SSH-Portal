// updater.js: the "Check for updates" button on the launch screen (Windows only).
// It compares this copy with the main branch on GitHub. If you agree to update, it downloads that exact commit to a
// temporary folder, builds the installer there (npm ci, then electron-builder) and hands the installer back to main.js.
// Building needs Node.js on this computer. Your project folder is never changed. Electron-free so it can be tested.

const fs = require('fs');
const path = require('path');
const { spawn, execFile, execFileSync } = require('child_process');

const REPO = 'Ollie-S23/SSH-Portal';
const BRANCH = 'main';
const API = `https://api.github.com/repos/${REPO}`;
const ROOT = path.join(__dirname, '..');
const INFO_FILE = path.join(__dirname, 'build-info.json'); // written when building (see stamp.js), not kept in git
const SHA_RE = /^[0-9a-f]{40}$/;

let child = null; // the build step that is running now

const run = (file, args, cwd) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { cwd, windowsHide: true }, (err, out) => (err ? reject(err) : resolve(out.trim())));
  });

/** The commit in the project folder, and whether it has edits that aren't committed. */
async function gitInfo() {
  const commit = await run('git', ['rev-parse', 'HEAD'], ROOT);
  const dirty = (await run('git', ['status', '--porcelain'], ROOT)) !== '';
  return { commit, dirty };
}

/** Which commit this copy of the app came from. commit is null if unknown. */
async function currentBuild(packaged) {
  try {
    const info = packaged ? JSON.parse(fs.readFileSync(INFO_FILE, 'utf8')) : await gitInfo();
    if (SHA_RE.test(info.commit)) return { commit: info.commit, dirty: Boolean(info.dirty) };
  } catch {
    /* unknown */
  }
  return { commit: null, dirty: false };
}

async function api(url) {
  let res;
  try {
    res = await fetch(url, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'ssh-portal' },
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new Error("Couldn't reach GitHub. Check your internet connection.");
  }
  if (res.status === 404) return null;
  if (res.status === 403 || res.status === 429) throw new Error('GitHub is limiting requests. Try again in an hour.');
  if (!res.ok) throw new Error(`GitHub answered with an error (${res.status}).`);
  return res.json();
}

/**
 * Compare this copy with GitHub.
 * state: "current" (nothing newer), "behind" (an update is available) or "unknown" (can't compare them).
 */
async function check(packaged) {
  const build = await currentBuild(packaged);
  const latest = await api(`${API}/commits/${BRANCH}`);
  if (!latest || !SHA_RE.test(latest.sha)) throw new Error("Couldn't find the main branch on GitHub.");
  const result = { ...build, latest: latest.sha, state: 'unknown', changes: [latest.commit.message.split('\n')[0]] };
  if (build.commit === latest.sha) return { ...result, state: 'current', changes: [] };
  const diff = build.commit && (await api(`${API}/compare/${build.commit}...${latest.sha}`));
  if (!diff) return result; // this copy's commit was never pushed, or history was rewritten
  if (diff.status === 'behind') return { ...result, state: 'current', changes: [] }; // this copy is newer than GitHub
  if (diff.status === 'ahead') {
    return { ...result, state: 'behind', changes: diff.commits.map((c) => c.commit.message.split('\n')[0]).reverse() };
  }
  return result;
}

/** Run one build command (fixed text only, never user input), writing its output to the log. */
function step(command, cwd, log) {
  return new Promise((resolve, reject) => {
    // Leave out settings inherited from "npm start" or Electron, which would confuse the build.
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(npm_|ELECTRON_RUN_AS_NODE$|NODE_OPTIONS$|NODE_ENV$)/i.test(k)));
    fs.appendFileSync(log, `\n> ${command}\n`);
    const out = (chunk) => fs.appendFileSync(log, chunk);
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
 * @returns {Promise<string>} path of the finished installer
 */
async function build({ sha, tempDir, log, onStatus }) {
  if (!SHA_RE.test(sha)) throw new Error('Bad commit id.');
  fs.writeFileSync(log, `Updating to ${sha}\n`);
  try {
    await run('cmd.exe', ['/d', '/c', 'npm --version'], tempDir);
  } catch {
    throw new Error('Node.js is needed to build the update. Install it from nodejs.org, then reopen SSH Portal.');
  }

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
    await run(tar, ['-xzf', archive, '-C', src, '--strip-components=1'], work);
    if (!fs.existsSync(path.join(src, 'functions', 'updater.js'))) {
      throw new Error('The version on GitHub has no updater yet. Push your latest code to main first.');
    }
    fs.writeFileSync(path.join(src, 'functions', 'build-info.json'), JSON.stringify({ commit: sha, dirty: false }));

    onStatus('Installing build tools (this can take a few minutes)…');
    await step('npm ci --no-audit --no-fund', src, log);
    onStatus('Building the app…');
    await step('npm run dist:installer', src, log);

    const dist = path.join(src, 'dist');
    const name = fs.readdirSync(dist).find((f) => /setup.*\.exe$/i.test(f));
    if (!name) throw new Error(`The build made no installer. Details are in ${log}`);
    const installer = path.join(tempDir, 'SSH Portal Update.exe');
    fs.copyFileSync(path.join(dist, name), installer);
    return installer;
  } finally {
    try {
      fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    } catch {
      /* Windows clears the temp folder itself */
    }
  }
}

/** Stop a build that is still running (used when the app closes). */
function cancel() {
  if (!child) return;
  try {
    execFileSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true });
  } catch {
    /* already finished */
  }
}

module.exports = { INFO_FILE, gitInfo, check, build, cancel };
