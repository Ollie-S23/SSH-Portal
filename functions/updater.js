/**
 * @file updater.js: a stand-in so that copies of SSH Portal installed before the files were sorted into
 * folders can still update themselves.
 *
 * Electron type: none (never loaded by the app).
 *   Why: The "Check for updates" button in those older copies checks that functions/updater.js exists in the
 *   downloaded code before building it. The real updater is now functions/main-process/updater.js. Once every
 *   installed copy has updated to a version with the folders, this file can be deleted.
 */
module.exports = require('./main-process/updater');
