/**
 * @file theme-init.js: applies the saved theme as the page loads.
 *
 * Electron type: RENDERER PROCESS (app screen script, loaded in index.html's <head>).
 *   Why: It must run in the page before anything is drawn, so the saved theme applies to the very first frame. It
 *   only uses localStorage and the <html> element, so it needs no bridge.
 *
 * Runs before the page is drawn, so there is no flash of the wrong colours.
 * Imported themes are not known yet at this point, so any well-formed theme id is accepted here.
 * renderer-themes.js then checks the theme still exists and falls back to the default if it does not.
 */
(() => {
  const DEFAULT_THEME = 'black'; /* default theme: the file for this theme carries the ":root," fallback */
  let theme = DEFAULT_THEME;
  try {
    // Only accept a short lower-case id, so a corrupted value can't inject anything odd.
    const saved = localStorage.getItem('theme');
    if (typeof saved === 'string' && /^[a-z0-9-]{1,24}$/.test(saved)) theme = saved;
  } catch {
    /* storage unavailable: use the default */
  }
  // CSS selects colours with [data-theme="..."] on the <html> element.
  document.documentElement.dataset.defaultTheme = DEFAULT_THEME;
  document.documentElement.dataset.theme = theme;
})();
