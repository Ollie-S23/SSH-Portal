/**
 * @file renderer-themes.js: the theme dropdown and theme manager (choose, import, export, delete).
 *
 * Electron type: RENDERER PROCESS (app screen script, a part of renderer.js).
 *   Why: It draws and drives part of the interface, which is the renderer's job. Like renderer.js it is
 *   sandboxed and asks the main process for everything through window.portal. index.html loads it with a
 *   <script> tag before renderer.js; classic scripts on one page share one global scope, so its top-level
 *   names (functions, state) are visible to the other renderer-*.js files and renderer.js.
 *
 * Moved out of renderer.js: "THEMES". renderer.js calls initThemes() once at start-up.
 */

// =================================================================================================
// THEMES: CHOOSING, IMPORTING, EXPORTING AND DELETING
//   Built-in themes are loaded by style/style.css; imported ones arrive from main-themes.js as CSS text and are
//   added as constructed style sheets. A theme is switched by setting <html data-theme="id">.
// =================================================================================================
// Built-in themes are loaded by style/style.css. Imported themes arrive from main-themes.js as CSS text.
let themes = []; // [{id, name, builtin, css?}]
const DEFAULT_THEME = document.documentElement.dataset.defaultTheme || 'black'; // set by theme-init.js

/**
 * Show a message in the theme box.
 * @param {string|string[]} lines - one message, or several shown on separate lines
 * @param {boolean} [isError]
 */
function themeMessage(lines, isError = false) {
  const el = $('theme-msg');
  el.textContent = Array.isArray(lines) ? lines.join('\n') : lines;
  el.className = isError ? 'error' : '';
}

// Constructable stylesheets are not blocked by the page's Content-Security-Policy.
/** Load every imported theme's CSS into the page as its own stylesheet. */
function adoptImportedThemes() {
  document.adoptedStyleSheets = themes
    .filter((t) => !t.builtin)
    .map((t) => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(t.css);
      return sheet;
    });
}

/** Fill the theme drop-downs (launch screen and cog menu) with "Built-in" and "Imported" groups. */
function renderThemeOptions() {
  const select = $('theme');
  select.replaceChildren();
  for (const [label, list] of [
    ['Built-in', themes.filter((t) => t.builtin)],
    ['Imported', themes.filter((t) => !t.builtin)],
  ]) {
    if (!list.length) continue;
    const group = document.createElement('optgroup');
    group.label = label;
    for (const t of list) group.appendChild(new Option(t.name, t.id));
    select.appendChild(group);
  }
  // The cog menu's drop-down gets a copy of the same options.
  $('cog-theme').replaceChildren(...[...select.children].map((g) => g.cloneNode(true)));
}

// The four colours the main process needs for the window background and page-load error screens,
// read from whichever theme is active so they always match.
/**
 * Read the active theme's main colours by giving a hidden element each CSS variable as its colour.
 * @returns {{bg: string, text: string, accent: string, danger: string}} colours as computed rgb() strings
 */
function currentPalette() {
  const probe = document.createElement('div');
  document.body.appendChild(probe);
  const read = (name) => {
    probe.style.color = `var(--${name})`;
    return getComputedStyle(probe).color;
  };
  const palette = { bg: read('bg'), text: read('text'), accent: read('accent'), danger: read('danger') };
  probe.remove();
  return palette;
}

/**
 * Switch to a theme (or the default, if that theme doesn't exist), remember it, and tell main-web-views.js its colours.
 * @param {string} id - theme id
 */
function applyTheme(id) {
  if (!themes.some((t) => t.id === id)) id = DEFAULT_THEME;
  document.documentElement.dataset.theme = id; // CSS picks the colours from [data-theme]
  $('theme').value = id;
  $('cog-theme').value = id;
  $('theme-delete').disabled = themes.find((t) => t.id === id)?.builtin !== false; // only imported themes
  try {
    localStorage.setItem('theme', id); // read by theme-init.js next time the app opens
  } catch {
    /* not critical */
  }
  window.portal.setTheme(currentPalette());
}

// Reload the theme list, then make sure the chosen theme still exists.
// If it has been removed (even by deleting its file by hand) the default theme is used.
/**
 * @param {string} [preferId] - theme to switch to afterwards (defaults to the current one)
 * @returns {Promise<void>}
 */
async function refreshThemes(preferId) {
  const result = await window.portal.listThemes();
  themes = result.themes;
  adoptImportedThemes();
  renderThemeOptions();
  // With the theme picker turned off in config.yaml, the default theme is always used.
  const picker = features.themes.theme_picker;
  const wanted = picker ? preferId || document.documentElement.dataset.theme : DEFAULT_THEME;
  const exists = themes.some((t) => t.id === wanted);
  applyTheme(exists ? wanted : DEFAULT_THEME);
  // Report a missing theme and any theme files that were skipped as invalid.
  const notes = [];
  if (!exists && picker) notes.push(`The theme "${wanted}" is no longer available, so the app went back to the default theme.`);
  for (const p of result.problems) notes.push(`Skipped ${p.fileName}: ${p.errors[0]}`);
  if (notes.length) themeMessage(notes, true);
}

/**
 * Wait for an export (theme or template) and say where it was saved.
 * @param {Promise<{path?: string, error?: string}>} request
 */
async function saveThemeFile(request) {
  const result = await request;
  if (result.path) themeMessage(`Saved to ${result.path}`);
  else if (result.error) themeMessage(result.error, true);
}

// =================================================================================================
// INIT: CONNECT THIS PART TO THE PAGE
//   renderer.js calls initThemes() once at start-up. It adds this part's event listeners (clicks,
//   typing) and its window.portal.on...() listeners for messages from the main process.
// =================================================================================================
/** Add this part's event listeners. Called once by renderer.js. */
function initThemes() {
  // ---- THEMES: CHOOSING, IMPORTING, EXPORTING AND DELETING ----
  // Picking a theme in the launch-screen drop-down.
  $('theme').addEventListener('change', () => {
    themeMessage('');
    applyTheme($('theme').value);
  });

  // Import: main-themes.js shows a file picker, checks each file and copies the good ones in.
  $('theme-import').addEventListener('click', async () => {
    const result = await window.portal.importThemes();
    if (result.canceled) return;
    const lines = result.imported.map((t) => `${t.replaced ? 'Replaced' : 'Imported'} "${t.name}".`);
    for (const f of result.errors) lines.push(`${f.fileName} was not added:`, ...f.errors.map((e) => `  - ${e}`));
    await refreshThemes(result.imported[0]?.id); // switch to the first imported theme so you can see it
    themeMessage(lines, result.errors.length > 0);
  });
  $('theme-export').addEventListener('click', () => saveThemeFile(window.portal.exportTheme($('theme').value)));
  $('theme-template').addEventListener('click', () => saveThemeFile(window.portal.exportTemplate()));

  // Delete the selected imported theme (main-themes.js asks for confirmation), then go back to the default.
  $('theme-delete').addEventListener('click', async () => {
    const id = $('theme').value;
    const name = themes.find((t) => t.id === id)?.name ?? id;
    const result = await window.portal.deleteTheme(id);
    if (result.canceled) return;
    if (result.error) return themeMessage(result.error, true);
    await refreshThemes(DEFAULT_THEME);
    themeMessage(`Removed "${name}". Switched back to the default theme.`);
  });
}
