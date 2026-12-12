// theme-init.js: applies the saved theme (blue, red, green, white or black) as the page loads.
// Runs before the page is drawn, so there is no flash of the wrong colours.
(() => {
  const THEMES = ['blue', 'red', 'green', 'white', 'black'];
  let theme = 'blue';
  try {
    const saved = localStorage.getItem('theme');
    if (THEMES.includes(saved)) theme = saved;
  } catch {
    /* storage unavailable: use the default */
  }
  document.documentElement.dataset.theme = theme;
})();
