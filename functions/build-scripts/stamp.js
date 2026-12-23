/**
 * @file stamp.js: runs before "npm run dist". Notes which commit is being built, so that the finished
 * app's "Check for updates" button can tell whether GitHub has something newer.
 *
 * Electron type: BUILD SCRIPT (plain Node; not part of the running app).
 *   Why: npm runs it before "npm run dist" (the "predist" script) to write build-info.json. It never runs inside
 *   Electron.
 */

const fs = require('fs');
const { INFO_FILE, gitInfo } = require('../main-process/updater');

// Ask git for the current commit, then write it to the build-info file that gets packaged with the app.
gitInfo()
  .catch(() => ({ commit: null, dirty: false })) // not a git folder: the button will say it can't compare
  .then((info) => fs.writeFileSync(INFO_FILE, JSON.stringify(info)));
