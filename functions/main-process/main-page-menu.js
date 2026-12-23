/**
 * @file main-page-menu.js: the right-click menu on web pages.
 *
 * Electron type: MAIN PROCESS (a part of main.js).
 *   Why: Electron menus (Menu) and the clipboard are main-process APIs, and the menu belongs to the web views,
 *   which live here.
 *
 * Moved out of main.js: "RIGHT-CLICK MENU ON WEB PAGES". Used by main-web-views.js (ensureView).
 */

const { shell, clipboard, Menu } = require('electron');
const { state } = require('./main-state');
const { openLink } = require('./main-links');
const { saveAs } = require('./main-downloads');

// =================================================================================================
// RIGHT-CLICK MENU ON WEB PAGES
//   Electron has no built-in right-click menu, so this builds one from what was clicked (the
//   'context-menu' event's params): an image, a link, a text box, selected text, or the page itself.
//   "Save image" / "Save link" use downloadURL(), so the file goes through the download list.
// =================================================================================================
/**
 * Build and show the right-click menu for a web page.
 * @param {Electron.WebContents} wc the page that was right-clicked
 * @param {{local?: boolean}} page the tab
 * @param {Electron.ContextMenuParams} params what was under the mouse
 */
function showPageMenu(wc, page, params) {
  const items = [];
  const sep = () => items.length && items[items.length - 1].type !== 'separator' && items.push({ type: 'separator' });
  const web = (url) => /^(https?|data|blob):/i.test(url || '');

  if (params.linkURL && web(params.linkURL)) {
    items.push(
      { label: 'Open link', click: () => openLink(wc, page, params.linkURL) },
      { label: 'Open link in your browser', visible: /^https?:/i.test(params.linkURL), click: () => shell.openExternal(params.linkURL) },
      { label: 'Save link as…', click: () => saveAs(wc, params.linkURL) },
      { label: 'Copy link address', click: () => clipboard.writeText(params.linkURL) },
    );
  }
  if (params.mediaType === 'image' && web(params.srcURL)) {
    sep();
    items.push(
      { label: 'Save image as…', click: () => saveAs(wc, params.srcURL) },
      { label: 'Copy image', click: () => wc.copyImageAt(params.x, params.y) },
      { label: 'Copy image address', visible: !/^data:/i.test(params.srcURL), click: () => clipboard.writeText(params.srcURL) },
    );
  }
  if (params.isEditable) {
    sep();
    const f = params.editFlags;
    items.push(
      { label: 'Undo', enabled: f.canUndo, click: () => wc.undo() },
      { label: 'Redo', enabled: f.canRedo, click: () => wc.redo() },
      { type: 'separator' },
      { label: 'Cut', enabled: f.canCut, click: () => wc.cut() },
      { label: 'Copy', enabled: f.canCopy, click: () => wc.copy() },
      { label: 'Paste', enabled: f.canPaste, click: () => wc.paste() },
      { label: 'Select all', enabled: f.canSelectAll, click: () => wc.selectAll() },
    );
  } else if (params.selectionText.trim()) {
    sep();
    items.push({ label: 'Copy', click: () => wc.copy() });
  }
  if (!items.length) {
    // right-click on the page itself
    const nav = wc.navigationHistory;
    items.push(
      { label: 'Back', enabled: nav.canGoBack(), click: () => nav.goBack() },
      { label: 'Forward', enabled: nav.canGoForward(), click: () => nav.goForward() },
      { label: 'Reload', click: () => wc.reload() },
      { type: 'separator' },
      { label: 'Select all', click: () => wc.selectAll() },
    );
  }
  Menu.buildFromTemplate(items).popup({ window: state.win });
}

module.exports = { showPageMenu };
