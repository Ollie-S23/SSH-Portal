/**
 * @file main-themes.js: listing, importing, exporting and deleting themes.
 *
 * Electron type: MAIN PROCESS (a part of main.js).
 *   Why: Theme files are read and written with fs and chosen with native file dialogs, both main-process only.
 *   The checking itself is in themes.js.
 *
 * Moved out of main.js: "THEMES".
 */

const { app, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const themesLib = require('./themes');
const { state, F, OFF } = require('./main-state');

// =================================================================================================
// THEMES: LIST, IMPORT, EXPORT, TEMPLATE AND DELETE
//   Built-in themes live in style/themes, imported ones in the app's data folder (userData/themes).
//   The checking and file work is in themes.js; these handlers add the file pickers and questions.
// =================================================================================================
const BUILTIN_THEMES_DIR = path.join(__dirname, '..', '..', 'style', 'themes');
/** Folder for imported themes (only known once the app is ready, so it's a function). */
const importedThemesDir = () => path.join(app.getPath('userData'), 'themes');

/**
 * Read the built-in and imported themes. Imported themes may not reuse a built-in id or name.
 * @returns {{builtin: object[], imported: object[], problems: {fileName: string, errors: string[]}[]}}
 */
function loadThemes() {
  const builtin = themesLib.readThemeDir(BUILTIN_THEMES_DIR, { builtin: true });
  const imported = themesLib.readThemeDir(importedThemesDir(), {
    existingIds: builtin.themes.map((t) => t.id),
    existingNames: builtin.themes.map((t) => t.name),
  });
  return { builtin: builtin.themes, imported: imported.themes, problems: [...builtin.problems, ...imported.problems] };
}

/**
 * Ask where to save a theme file, then write it.
 * @param {string} defaultName - suggested file name
 * @param {string} text - file contents
 * @returns {Promise<{path: string} | {canceled: true} | {error: string}>}
 */
async function saveThemeFile(defaultName, text) {
  const result = await dialog.showSaveDialog(state.win, {
    title: 'Save theme file',
    defaultPath: path.join(app.getPath('documents'), defaultName),
    filters: [{ name: 'Theme CSS', extensions: ['css'] }],
  });
  if (result.canceled || !result.filePath) return { canceled: true };
  try {
    fs.writeFileSync(result.filePath, text);
    return { path: result.filePath };
  } catch (err) {
    return { error: `Couldn't save the file: ${err.message}` };
  }
}

// =================================================================================================
// REGISTER: CONNECT THIS PART TO THE APP SCREEN
//   main.js calls register() once at start-up. It adds the ipcMain handlers that answer window.portal
//   (see preload.js) and any app events this part needs.
// =================================================================================================
/** Add this part's ipcMain handlers and app events. Called once by main.js. */
function register() {
  // ---- THEMES: LIST, IMPORT, EXPORT, TEMPLATE AND DELETE ----
  // Built-in CSS is already loaded by style.css, so only imported themes send their CSS text.
  ipcMain.handle('list-themes', () => {
    const { builtin, imported, problems } = loadThemes();
    return {
      themes: [
        ...builtin.map(({ id, name }) => ({ id, name, builtin: true })),
        ...imported.map(({ id, name, css }) => ({ id, name, builtin: false, css })),
      ],
      problems,
    };
  });

  // Let the user pick one or more .css files, check each, and copy the good ones into the themes folder.
  ipcMain.handle('import-themes', async () => {
    if (!F.themes.import) return { canceled: true };
    const pick = await dialog.showOpenDialog(state.win, {
      title: 'Import theme',
      filters: [{ name: 'Theme CSS', extensions: ['css'] }],
      properties: ['openFile', 'multiSelections'],
    });
    if (pick.canceled) return { canceled: true };
    const { builtin, imported: already } = loadThemes();
    // Ids and names already taken; updated after each file so two files in one import can't clash.
    const ids = new Set([...builtin, ...already].map((t) => t.id));
    const names = new Set([...builtin, ...already].map((t) => t.name));
    // Imported themes can be replaced by importing a file with the same id. Built-in ones cannot.
    const replace = already.map(({ id, name, fileName }) => ({ id, name, fileName }));
    const imported = [];
    const errors = [];
    for (const file of pick.filePaths) {
      const result = themesLib.importThemeFile(file, { userDir: importedThemesDir(), existingIds: ids, existingNames: names, replace });
      if (result.ok) {
        const at = replace.findIndex((r) => r.id === result.theme.id);
        if (at !== -1) {
          names.delete(replace[at].name); // the old name is free again
          replace.splice(at, 1); // a second file with the same id in this import is refused, not applied on top
        }
        ids.add(result.theme.id);
        names.add(result.theme.name);
        imported.push({ id: result.theme.id, name: result.theme.name, replaced: result.replaced });
      } else {
        errors.push({ fileName: path.basename(file), errors: result.errors });
      }
    }
    return { canceled: false, imported, errors };
  });

  // Save a copy of any theme (built-in or imported) as a starting point for a new one.
  ipcMain.handle('export-theme', (_e, id) => {
    if (!F.themes.export) return { error: OFF };
    const { builtin, imported } = loadThemes();
    const theme = typeof id === 'string' ? [...builtin, ...imported].find((t) => t.id === id) : null;
    if (!theme) return { error: 'That theme no longer exists.' };
    return saveThemeFile(theme.fileName, themesLib.forExport(theme.css));
  });

  // Save the documented template that lists every theme setting.
  ipcMain.handle('export-template', () => {
    if (!F.themes.template) return { error: OFF };
    let text;
    try {
      text = fs.readFileSync(path.join(BUILTIN_THEMES_DIR, 'Theme_TEMPLATE.css'), 'utf8');
    } catch {
      return { error: "Couldn't find Theme_TEMPLATE.css in style/themes." };
    }
    return saveThemeFile('Theme_TEMPLATE.css', text);
  });

  // Delete an imported theme after asking. Built-in themes can't be deleted.
  ipcMain.handle('delete-theme', async (_e, id) => {
    if (!F.themes.delete) return { error: OFF };
    const { imported } = loadThemes();
    const theme = typeof id === 'string' ? imported.find((t) => t.id === id) : null;
    if (!theme) return { error: 'Only imported themes can be deleted.' };
    const answer = await dialog.showMessageBox(state.win, {
      type: 'question',
      buttons: ['Delete', 'Cancel'],
      defaultId: 1, // Cancel is the default, so Enter doesn't delete by accident
      cancelId: 1,
      message: `Delete the theme "${theme.name}"?`,
      detail: 'The app will go back to the default theme.',
    });
    if (answer.response !== 0) return { canceled: true };
    return themesLib.removeThemeFile(importedThemesDir(), theme.fileName) ? { ok: true } : { error: "Couldn't delete the theme file." };
  });
}

module.exports = { register };
