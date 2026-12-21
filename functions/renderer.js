/**
 * @file renderer.js: the code behind the app screen (index.html).
 *
 * Electron type: RENDERER PROCESS (app screen script, loaded by a <script> tag at the end of index.html).
 *   Why: It draws and drives the interface (DOM, forms, tabs), which is the renderer's job. The page is sandboxed,
 *   so it has no Node access and asks main.js for everything through window.portal.
 *
 * Handles the connect form, Saved/Recent lists, web page rows, theme dropdown and manager, and tab bar.
 * It talks to main.js through window.portal (see preload.js).
 */

// =================================================================================================
// SET-UP: SHORTHAND, PRESETS AND WHAT THE SCREEN IS SHOWING
//   Settings from config.yaml, the saved connections, the entry being edited and the open tabs.
// =================================================================================================
/**
 * Shorthand for document.getElementById.
 * @param {string} id
 * @returns {HTMLElement}
 */
const $ = (id) => document.getElementById(id);

// Feature switches from config.yaml (filled in at start; every feature on until then).
let features = null;

/** Common self-hosted web apps offered in the "+ Add preset…" drop-down, with their usual ports. */
const PRESETS = [
  { name: 'Cockpit', scheme: 'https', port: 9090, path: '/' },
  { name: 'Homepage', scheme: 'http', port: 3000, path: '/' },
  { name: 'Jellyfin', scheme: 'http', port: 8096, path: '/' },
  { name: 'Adminer', scheme: 'http', port: 8080, path: '/' },
  { name: 'Portainer', scheme: 'https', port: 9443, path: '/' },
  { name: 'Proxmox', scheme: 'https', port: 8006, path: '/' },
  { name: 'Pi-hole', scheme: 'http', port: 80, path: '/admin' },
  { name: 'Grafana', scheme: 'http', port: 3000, path: '/' },
];

let connections = []; // saved and recent connections, as kept by main.js
let editingId = null; // id of the entry loaded into the form, so Save updates it
let loadedSnap = null; // the form as it was loaded, to tell when a field has been changed
let activeTabId = null; // id of the tab on screen
let tabs = []; // Terminal and Files first, then the web pages: { id, name, tool? }

/**
 * How a connection is named in the lists: its name, or user@host if it has none.
 * @param {object} c - a connection
 * @returns {string}
 */
const label = (c) => c.name || `${c.username}@${c.host}`;
/**
 * The second line in the lists: user@host:port.
 * @param {object} c - a connection
 * @returns {string}
 */
const detail = (c) => `${c.username}@${c.host}:${c.port}`;

/**
 * Show a message under the connect form.
 * @param {string} text
 * @param {''|'error'} [kind] - CSS class for the message
 */
function setStatus(text, kind = '') {
  const el = $('status');
  el.textContent = text;
  el.className = kind;
}

// =================================================================================================
// CONNECT FORM: WEB PAGE ROWS
//   The editable list under "Web pages to open after connecting" (name, http/https, port, path, tunnel).
// =================================================================================================

/**
 * Add one editable web page row (name, scheme, port, path, tunnel, remove) to the form.
 * Each field is tagged with data-f so collectPages can find it.
 * @param {{name?: string, scheme?: string, port?: number, path?: string, tunnel?: boolean}} [page] - starting values
 */
function addPageRow(page = {}) {
  const row = document.createElement('div');
  row.className = 'page-row';

  const name = Object.assign(document.createElement('input'), {
    placeholder: 'Name',
    value: page.name || '',
    maxLength: 30,
  });
  name.dataset.f = 'name';

  const scheme = document.createElement('select');
  for (const s of ['http', 'https']) scheme.add(new Option(s, s));
  scheme.value = page.scheme || 'http';
  scheme.dataset.f = 'scheme';

  const port = Object.assign(document.createElement('input'), {
    type: 'number',
    min: 1,
    max: 65535,
    placeholder: 'Port',
    value: page.port || '',
  });
  port.dataset.f = 'port';

  const path = Object.assign(document.createElement('input'), {
    placeholder: '/',
    value: page.path || '/',
  });
  path.dataset.f = 'path';

  // "SSH tunnel" tick box: hidden when tunnels are turned off in config.yaml.
  const tunnelLabel = document.createElement('label');
  tunnelLabel.className = 'check small';
  const tunnel = Object.assign(document.createElement('input'), { type: 'checkbox', checked: Boolean(page.tunnel) });
  tunnel.dataset.f = 'tunnel';
  tunnelLabel.append(tunnel, ' SSH tunnel');
  tunnelLabel.hidden = !features.connection.ssh_tunnels;

  const remove = Object.assign(document.createElement('button'), { type: 'button', textContent: '×', title: 'Remove' });
  remove.addEventListener('click', () => row.remove());

  row.append(name, scheme, port, path, tunnelLabel, remove);
  $('pages').appendChild(row);
}

/**
 * Read the web page rows from the form. main.js checks them properly (see cleanPages in store.js).
 * @returns {{name: string, scheme: string, port: string, path: string, tunnel: boolean}[]}
 */
function collectPages() {
  const pages = [];
  for (const row of $('pages').children) {
    const get = (f) => row.querySelector(`[data-f="${f}"]`);
    const page = {
      name: get('name').value,
      scheme: get('scheme').value,
      port: get('port').value,
      path: get('path').value,
      tunnel: get('tunnel').checked && features.connection.ssh_tunnels,
    };
    if (page.name.trim() || page.port) pages.push(page); // ignore fully empty rows
  }
  return pages;
}

/**
 * Replace every web page row with the given pages.
 * @param {object[]} pages
 */
function setPages(pages) {
  $('pages').replaceChildren();
  for (const p of pages) addPageRow(p);
}

// =================================================================================================
// CONNECT FORM: FILLING THE FORM AND THE SAVED / RECENT LISTS
//   Loading an entry into the form, telling when it was edited (for Save as copy), drawing the sidebar
//   lists, and applyConfig(), which hides whatever config.yaml switches off.
// =================================================================================================

/** Show the password field or the key-file fields, to match the chosen sign-in method. */
function updateAuthFields() {
  const key = $('auth-type').value === 'key';
  $('auth-key').hidden = !key;
  $('auth-password').hidden = key;
}

/** Label the Save button "Save changes" when a saved entry is loaded, otherwise "Save". */
function updateSaveBtn() {
  const cur = connections.find((x) => x.id === editingId);
  $('save-btn').textContent = cur && cur.saved ? 'Save changes' : 'Save';
}

/**
 * The saveable parts of the form as one string, so two states can be compared.
 * Passwords and the Save tick box are left out on purpose.
 * @returns {string}
 */
function snapshot() {
  return JSON.stringify([
    $('name').value.trim(),
    $('host').value.trim().toLowerCase(),
    String($('port').value).trim(),
    $('username').value.trim(),
    $('auth-type').value,
    $('key-path').value,
    $('auto-detect').checked,
    collectPages(),
  ]);
}

/** Show "Save as copy" only while a saved entry is loaded and the form has been changed. */
function updateCopyBtn() {
  const cur = connections.find((x) => x.id === editingId);
  const on = Boolean(features && features.saved.saved_list && cur && cur.saved && loadedSnap !== null && snapshot() !== loadedSnap);
  $('copy-btn').hidden = !on;
}

/**
 * Load a connection into the form (or clear the form when called with nothing).
 * Password fields are always emptied; the cursor goes to the first field still to fill in.
 * @param {object} [c] - a connection
 */
function fillForm(c = {}) {
  editingId = c.id || null;
  $('name').value = c.name || '';
  $('host').value = c.host || '';
  $('port').value = c.port || 22;
  $('username').value = c.username || '';
  $('auth-type').value = c.authType || 'password';
  if (!$('auth-type').value) $('auth-type').selectedIndex = 0; // that sign-in method is turned off
  $('key-path').value = c.keyPath || '';
  $('password').value = '';
  $('passphrase').value = '';
  $('save').checked = Boolean(c.saved);
  $('auto-detect').checked = Boolean(c.autoDetect);
  setPages(c.pages || []);
  updateAuthFields();
  loadedSnap = snapshot(); // remember the loaded state, for "Save as copy"
  updateSaveBtn();
  updateCopyBtn();
  setStatus('');
  // Focus the password/passphrase for a known server, or the host field for a new one.
  $(c.host ? (c.authType === 'key' ? 'passphrase' : 'password') : 'host').focus();
}

/**
 * One entry in the Saved or Recent list: click it to load it, × to delete it.
 * @param {object} c - a connection
 * @returns {HTMLLIElement}
 */
function listItem(c) {
  const li = document.createElement('li');
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'item';
  const title = document.createElement('span');
  title.textContent = label(c);
  const sub = document.createElement('small');
  sub.textContent = detail(c);
  open.append(title, sub);
  open.addEventListener('click', () => fillForm(c));

  const del = Object.assign(document.createElement('button'), {
    type: 'button',
    className: 'del',
    textContent: '×',
    title: 'Delete',
  });
  del.addEventListener('click', async () => {
    connections = await window.portal.deleteConnection(c.id);
    if (c.id === editingId) editingId = null; // the form no longer edits a stored entry
    updateSaveBtn();
    updateCopyBtn();
    renderLists();
  });

  li.append(open, del);
  return li;
}

/** Redraw the Saved list (alphabetical) and the Recent list (10 most recently used). */
function renderLists() {
  const saved = connections.filter((c) => c.saved).sort((a, b) => label(a).localeCompare(label(b)));
  const recent = [...connections].sort((a, b) => b.lastUsed - a.lastUsed).slice(0, 10);
  $('saved-list').replaceChildren(...saved.map(listItem));
  $('recent-list').replaceChildren(...recent.map(listItem));
}

// Hide whatever config.yaml turns off. (main.js refuses these actions as well.)
/** Show or hide parts of the screen to match the feature switches in config.yaml. */
function applyConfig() {
  const { connection, saved, tabs: tabCfg, themes: themeCfg } = features;
  // Sign-in methods: remove options that are off, and hide the drop-down when only one is left.
  if (!connection.password_login) $('auth-type').querySelector('option[value="password"]').remove();
  if (!connection.key_file_login) $('auth-type').querySelector('option[value="key"]').remove();
  $('auth-type-label').hidden = $('auth-type').options.length < 2;
  // Web pages box.
  $('auto-detect-label').hidden = !connection.auto_detect;
  $('page-tools').hidden = !connection.custom_pages;
  $('pages').hidden = !connection.custom_pages;
  $('tunnel-hint').hidden = !connection.custom_pages || !connection.ssh_tunnels;
  $('pages-box').hidden = !connection.custom_pages && !connection.auto_detect;
  // Saved and Recent lists.
  $('saved-section').hidden = !saved.saved_list;
  $('save-label').hidden = !saved.saved_list;
  $('save-btn').hidden = !saved.saved_list;
  $('recent-section').hidden = !saved.recent_list;
  // Settings cog menu (hidden altogether when it would be empty).
  $('reload-btn').hidden = !tabCfg.reload_button;
  $('disconnect-btn').hidden = !tabCfg.disconnect_button;
  $('cog-theme-label').hidden = !themeCfg.theme_picker;
  $('fullscreen-btn').hidden = !tabCfg.fullscreen_button;
  $('cog-wrap').hidden = !(tabCfg.reload_button || tabCfg.disconnect_button || tabCfg.fullscreen_button || themeCfg.theme_picker);
  // Theme manager and updates on the launch screen.
  $('theme-box').hidden = !themeCfg.theme_picker;
  $('update-box').hidden = !features.updates.update_button;
  $('theme-import').hidden = !themeCfg.import;
  $('theme-export').hidden = !themeCfg.export;
  $('theme-template').hidden = !themeCfg.template;
  $('theme-delete').hidden = !themeCfg.delete;
  $('theme-actions').hidden = !(themeCfg.import || themeCfg.export || themeCfg.template || themeCfg.delete);
}

// =================================================================================================
// AFTER CONNECTING: THE TAB BAR
//   Draws the tabs (Terminal, Files, then the web pages). Clicking one asks main.js to show that web page,
//   or shows a tool in the tool panel (tools.js).
// =================================================================================================

/**
 * Redraw the tab bar with one tab highlighted.
 * @param {string|null} activeId - the tab to mark as active
 */
function renderTabs(activeId) {
  activeTabId = activeId;
  $('tabs').replaceChildren(
    ...tabs.flatMap((t, i) => {
      const btn = Object.assign(document.createElement('button'), {
        type: 'button',
        textContent: t.name,
        className: t.id === activeId ? 'tab active' : 'tab',
      });
      btn.addEventListener('click', async () => {
        await window.portal.selectTab(t.id); // for a tool this hides the web pages behind it
        if (t.tool) Tools.show(t.tool);
        else Tools.hide();
        renderTabs(t.id);
      });
      if (t.local) {
        // tabs opened from the "+" button get a close mark
        const x = Object.assign(document.createElement('span'), { className: 'tab-x', textContent: '\u00d7', title: 'Close tab' });
        x.addEventListener('click', (e) => {
          e.stopPropagation(); // don't also select the tab
          closeLocalTab(t);
        });
        btn.append(' ', x);
      }
      // a | divider between the tools and the web pages
      if (i > 0 && tabs[i - 1].tool && !t.tool) {
        const sep = Object.assign(document.createElement('span'), { className: 'tab-sep', textContent: '|' });
        return [sep, btn];
      }
      return [btn];
    }),
    // The "+" button at the end, when allowed by config.yaml.
    ...(features.tabs.new_tab_button
      ? [Object.assign(document.createElement('button'), { type: 'button', className: 'tab tab-new', textContent: '+', title: 'Open an address in a new tab', onclick: addAddressTab })]
      : []),
  );
  // The address box is only shown for tabs opened with "+".
  const current = tabs.find((t) => t.id === activeId);
  $('local-url').hidden = !current?.local;
  if (current?.local) $('local-url').value = current.url;
}

// =================================================================================================
// ADDRESS TABS: THE "+" BUTTON AND THE ADDRESS BOX
//   Any web address, opened in a tab on this computer (not through the server).
// =================================================================================================

// Web pages are native views drawn over the window, so hide them while a dialog is open.
/** Bring back the web page that was showing before a dialog or menu hid it. */
const restoreView = () => (activeTabId ? window.portal.selectTab(activeTabId) : null);

/** The "+" button: ask for an address and open it in a new tab. */
async function addAddressTab() {
  await window.portal.selectTab('tool:menu'); // hide web pages so the dialog is visible
  const answer = await Tools.askCheck(
    'Open an address',
    'Type a web address, e.g. 192.168.0.154:9090 or example.com. It opens in a tab on this computer, not through the server.',
    '',
    'Open',
    'Remember site data (stay signed in next time)',
    features.tabs.remember_site_data,
    // While typing, say whether this site already has remembered data.
    async (address) => ((await window.portal.siteDataKnown(address)) ? 'This page has been previously remembered. If it is unticked it will forget.' : ''),
  );
  if (!answer || !answer.value.trim()) return restoreView();
  const r = await window.portal.newLocalTab(answer.value, answer.checked);
  if (r.error) {
    await Tools.confirm("Can't open that", r.error, 'OK');
    return restoreView();
  }
  tabs.push({ id: r.page.id, name: r.page.name, url: r.page.url, local: true });
  await window.portal.selectTab(r.page.id);
  Tools.hide();
  renderTabs(r.page.id);
}

/**
 * Close a tab opened with "+", and if it was showing, swap to another tab.
 * @param {object} t - the tab
 */
async function closeLocalTab(t) {
  await window.portal.closeLocalTab(t.id);
  tabs = tabs.filter((x) => x !== t);
  if (activeTabId !== t.id) return renderTabs(activeTabId);
  // Prefer the first server web page, otherwise the first tab of any kind.
  const next = tabs.find((x) => !x.tool && !x.local) || tabs[0];
  if (next) await window.portal.selectTab(next.id);
  if (next?.tool) Tools.show(next.tool);
  else Tools.hide();
  renderTabs(next?.id ?? null);
}

// Typing a new address in the address box and pressing Enter loads it in the current tab.
$('local-url').addEventListener('keydown', async (e) => {
  if (e.key !== 'Enter') return;
  const r = await window.portal.localNavigate(activeTabId, $('local-url').value);
  // Mark the box red with the error as a tooltip if the address was refused.
  $('local-url').classList.toggle('bad', Boolean(r.error));
  $('local-url').title = r.error || '';
  if (r.url) {
    const t = tabs.find((x) => x.id === activeTabId);
    if (t) t.url = r.url;
    $('local-url').value = r.url;
    $('local-url').blur();
  }
});
// The page moved to a new address by itself (a link or redirect): keep the address box up to date.
window.portal.onLocalUrl((id, url) => {
  const t = tabs.find((x) => x.id === id);
  if (!t) return;
  t.url = url;
  // Don't overwrite what the user is typing.
  if (id === activeTabId && document.activeElement !== $('local-url')) $('local-url').value = url;
});

// =================================================================================================
// SWITCHING SCREENS: CONNECT SCREEN <-> TAB BAR
//   showConnected() hides the connect form and shows the tab bar after a login; showConnectScreen()
//   goes back after Disconnect or a lost connection.
// =================================================================================================
/**
 * Switch from the connect form to the tab bar after a successful login.
 * @param {{label: string, pages: object[], tools?: {terminal?: boolean, files?: boolean, localTerminal?: boolean}}} result
 *   what main.js returned from connect
 */
function showConnected(result) {
  // Tool tabs that are both switched on in config.yaml and available on this server.
  const tools = [
    features.tools.terminal && result.tools?.terminal && { id: 'tool:term', name: 'Terminal', tool: 'terminal' },
    features.tools.file_browser && result.tools?.files && { id: 'tool:files', name: 'Files', tool: 'files' },
  ].filter(Boolean);
  tabs = [...tools, ...result.pages]; // Terminal and Files first, then a | and the web pages
  Tools.reset({ localTerminal: Boolean(features.tools.local_terminal && result.tools?.localTerminal) });
  $('connect-screen').hidden = true;
  $('bar').hidden = false;
  $('host-label').textContent = result.label;
  $('empty-note').hidden = tabs.length > 0; // "nothing to show" note
  const first = result.pages[0] || tabs[0]; // still opens on the first web page
  renderTabs(first?.id);
  if (first) {
    window.portal.selectTab(first.id);
    if (first.tool) Tools.show(first.tool);
  }
}

/**
 * Go back to the connect form (after disconnecting or losing the connection).
 * @param {string} [message] - text to show under the form
 * @param {''|'error'} [kind]
 */
function showConnectScreen(message = '', kind = '') {
  Tools.reset();
  $('bar').hidden = true;
  $('empty-note').hidden = true;
  $('connect-screen').hidden = false;
  setStatus(message, kind);
}

// =================================================================================================
// THEMES: CHOOSING, IMPORTING, EXPORTING AND DELETING
//   Built-in themes are loaded by style/style.css; imported ones arrive from main.js as CSS text and are
//   added as constructed style sheets. A theme is switched by setting <html data-theme="id">.
// =================================================================================================
// Built-in themes are loaded by style/style.css. Imported themes arrive from main.js as CSS text.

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

// The four colours main.js needs for the window background and page-load error screens,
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
 * Switch to a theme (or the default, if that theme doesn't exist), remember it, and tell main.js its colours.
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

// Picking a theme in the launch-screen drop-down.
$('theme').addEventListener('change', () => {
  themeMessage('');
  applyTheme($('theme').value);
});

// Import: main.js shows a file picker, checks each file and copies the good ones in.
$('theme-import').addEventListener('click', async () => {
  const result = await window.portal.importThemes();
  if (result.canceled) return;
  const lines = result.imported.map((t) => `${t.replaced ? 'Replaced' : 'Imported'} "${t.name}".`);
  for (const f of result.errors) lines.push(`${f.fileName} was not added:`, ...f.errors.map((e) => `  - ${e}`));
  await refreshThemes(result.imported[0]?.id); // switch to the first imported theme so you can see it
  themeMessage(lines, result.errors.length > 0);
});

/**
 * Wait for an export (theme or template) and say where it was saved.
 * @param {Promise<{path?: string, error?: string}>} request
 */
async function saveThemeFile(request) {
  const result = await request;
  if (result.path) themeMessage(`Saved to ${result.path}`);
  else if (result.error) themeMessage(result.error, true);
}
$('theme-export').addEventListener('click', () => saveThemeFile(window.portal.exportTheme($('theme').value)));
$('theme-template').addEventListener('click', () => saveThemeFile(window.portal.exportTemplate()));

// Delete the selected imported theme (main.js asks for confirmation), then go back to the default.
$('theme-delete').addEventListener('click', async () => {
  const id = $('theme').value;
  const name = themes.find((t) => t.id === id)?.name ?? id;
  const result = await window.portal.deleteTheme(id);
  if (result.canceled) return;
  if (result.error) return themeMessage(result.error, true);
  await refreshThemes(DEFAULT_THEME);
  themeMessage(`Removed "${name}". Switched back to the default theme.`);
});

// =================================================================================================
// UPDATES: THE "CHECK FOR UPDATES" BUTTON
// =================================================================================================

/**
 * Show a message under the "Check for updates" button.
 * @param {string} text
 * @param {boolean} [isError]
 */
function updateMessage(text, isError = false) {
  $('update-msg').textContent = text;
  $('update-msg').className = isError ? 'error' : '';
}
// Progress messages while an update is downloading/building.
window.portal.onUpdateStatus((text) => updateMessage(text));
$('update-btn').addEventListener('click', async () => {
  $('update-btn').disabled = true; // prevent a second check while one is running
  updateMessage('Checking GitHub…');
  const result = await window.portal.updateApp();
  updateMessage(result.error || result.message, Boolean(result.error));
  $('update-btn').disabled = false;
});

// =================================================================================================
// CONNECT FORM: BUTTONS AND CONNECTING
//   New connection, Add page, presets, Browse for a key file, and Connect (sends the form to main.js).
// =================================================================================================
$('auth-type').addEventListener('change', updateAuthFields);
$('new-btn').addEventListener('click', () => fillForm());
$('add-page').addEventListener('click', () => addPageRow());
$('clear-recents').addEventListener('click', async () => {
  connections = await window.portal.clearRecents();
  renderLists();
});
$('browse-btn').addEventListener('click', async () => {
  const picked = await window.portal.pickKey(); // main.js shows a file picker
  if (picked) $('key-path').value = picked;
});
// Picking a preset adds a page row for it, then resets the drop-down to its "+ Add preset…" label.
$('preset').addEventListener('change', () => {
  const p = PRESETS[Number($('preset').value)];
  if (p) addPageRow(p);
  $('preset').selectedIndex = 0;
});

// Connect: send the form to main.js, which logs in and opens the tabs.
$('connect-form').addEventListener('submit', async (event) => {
  event.preventDefault(); // stop the browser's own form submission
  const btn = $('connect-btn');
  btn.disabled = true;
  setStatus('Connecting…');

  const result = await window.portal.connect({
    name: $('name').value,
    host: $('host').value,
    port: $('port').value,
    username: $('username').value,
    authType: $('auth-type').value,
    password: $('password').value,
    keyPath: $('key-path').value,
    passphrase: $('passphrase').value,
    pages: collectPages(),
    autoDetect: $('auto-detect').checked,
    save: $('save').checked,
    entryId: editingId,
  });

  // Clear secrets from the form straight away, whatever the result.
  $('password').value = '';
  $('passphrase').value = '';
  btn.disabled = false;

  if (!result.ok) {
    setStatus(`Failed: ${result.error}`, 'error');
    return;
  }
  setStatus('');
  // Connecting updates the Recent list, so reload it.
  connections = (await window.portal.getState()).connections;
  updateSaveBtn();
  updateCopyBtn();
  renderLists();
  showConnected(result);
});

// =================================================================================================
// CONNECT FORM: SAVE, SAVE CHANGES AND SAVE AS COPY
// =================================================================================================
// Save / Save as copy: keep the details in the Saved list without connecting (never the password).
/**
 * The form's saveable details (no password or passphrase).
 * @returns {object}
 */
function formDetails() {
  return {
    name: $('name').value,
    host: $('host').value,
    port: $('port').value,
    username: $('username').value,
    authType: $('auth-type').value,
    keyPath: $('key-path').value,
    pages: collectPages(),
    autoDetect: $('auto-detect').checked,
    replaceId: editingId,
  };
}

/**
 * Save the form as a connection and update the lists.
 * @param {{asCopy?: boolean}} extra - extra options sent to main.js (asCopy saves a new entry)
 * @param {string} doneText - start of the success message, e.g. "Saved"
 */
async function saveEntry(extra, doneText) {
  const btns = [$('save-btn'), $('copy-btn')];
  btns.forEach((b) => (b.disabled = true));
  const result = await window.portal.saveConnection({ ...formDetails(), ...extra });
  btns.forEach((b) => (b.disabled = false));
  if (!result.ok) {
    setStatus(`Not saved: ${result.error}`, 'error');
    return;
  }
  connections = result.connections;
  editingId = result.id; // the form now edits the saved (or newly copied) entry
  const entry = connections.find((x) => x.id === result.id);
  $('name').value = entry.name || ''; // a copy shows its new name
  $('save').checked = true; // so Connect keeps it saved too
  loadedSnap = snapshot();
  updateSaveBtn();
  updateCopyBtn();
  renderLists();
  setStatus(`${doneText} "${label(entry)}". Passwords are never saved.`);
}

$('save-btn').addEventListener('click', () => saveEntry({}, 'Saved'));
$('copy-btn').addEventListener('click', () => saveEntry({ asCopy: true }, 'Saved copy'));

// "Save as copy" only shows while a saved entry is loaded and a field differs from it.
// setTimeout lets the change (e.g. a removed page row) happen before checking.
$('connect-form').addEventListener('input', () => setTimeout(updateCopyBtn, 0));
$('connect-form').addEventListener('change', () => setTimeout(updateCopyBtn, 0));
$('connect-form').addEventListener('click', () => setTimeout(updateCopyBtn, 0)); // add / remove page rows

// =================================================================================================
// PASSWORD SHOW / HIDE
// =================================================================================================
// Show / hide for password fields
document.querySelectorAll('.pw-toggle').forEach((btn) =>
  btn.addEventListener('click', () => {
    const input = $(btn.dataset.for); // data-for names the field this button controls
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.textContent = show ? 'Hide' : 'Show';
    btn.setAttribute('aria-pressed', String(show));
  }),
);

// =================================================================================================
// DOWNLOADS: THE DOWNLOAD BUTTON AND ITS "RECENT DOWNLOADS" LIST
//   main.js saves files that web pages download to the Downloads folder and sends 'download' messages.
//   The button appears after the first download, shows a progress ring while files download, and opens a
//   list with each file's size, state and folder, like a browser's download bubble.
// =================================================================================================
const downloads = new Map(); // id -> latest info from main.js
const RING = 2 * Math.PI * 13; // length of the progress ring (r = 13 in index.html)

/**
 * A small file icon for a list row. SVG elements need the SVG namespace.
 * @returns {SVGSVGElement}
 */
function fileIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('class', 'dl-file');
  svg.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS(ns, 'path');
  shape.setAttribute('d', 'M3.5 1.5h5.6l3.4 3.4v9.6h-9zM9 1.5v3.5h3.5');
  svg.append(shape);
  return svg;
}

/**
 * The status line of a download: "45.0 KB · Done", "1.2 MB of 5.0 MB", "Cancelled" ...
 * @param {object} d - download info from main.js
 * @returns {string}
 */
function downloadStatus(d) {
  const { fmtSize } = Tools;
  if (d.state === 'progressing') {
    const got = d.total ? `${fmtSize(d.received)} of ${fmtSize(d.total)}` : fmtSize(d.received);
    return d.paused ? `Paused · ${got}` : got;
  }
  if (d.state === 'completed') return `${fmtSize(d.received)} · Done`;
  return d.state === 'cancelled' ? 'Cancelled' : 'Failed';
}

/** Redraw the download button (with its progress ring) and, when it is open, the list. */
function renderDownloads() {
  const list = [...downloads.values()].reverse(); // newest first
  const running = list.filter((d) => d.state === 'progressing');
  $('dl-wrap').hidden = !features?.tabs.downloads_button || list.length === 0;
  // Nothing left to show (e.g. after Clear list): close the list properly so the web page comes back.
  if ($('dl-wrap').hidden && !$('dl-menu').hidden) {
    setDownloads(false);
    return;
  }
  // Ring: share of bytes done across running downloads (a small arc when the size is unknown).
  const total = running.reduce((n, d) => n + d.total, 0);
  const share = total ? running.reduce((n, d) => n + d.received, 0) / total : running.length ? 0.15 : 0;
  $('dl-btn').classList.toggle('busy', running.length > 0);
  $('dl-btn').querySelector('.dl-ring circle').style.strokeDashoffset = String(RING * (1 - share));
  $('dl-btn').title = running.length ? `Downloading ${running.length} file${running.length === 1 ? '' : 's'}` : 'Downloads';
  if ($('dl-menu').hidden) return;
  const { el } = Tools;
  const rows = list.map((d) =>
    el(
      'div',
      { class: `dl-row ${d.state}` },
      fileIcon(),
      el(
        'div',
        { class: 'dl-text' },
        // Click the name of a finished file to open it.
        el('button', { type: 'button', class: 'dl-name', text: d.name, title: d.state === 'completed' ? `Open ${d.name}` : d.name, disabled: d.state !== 'completed', on: { click: () => openDownload(d) } }),
        d.state === 'progressing' && el('progress', { max: d.total || 1, value: d.total ? d.received : 0 }),
        el('small', { text: downloadStatus(d) }),
        el('small', { class: 'dl-where', text: d.folder, title: d.path }),
      ),
      d.state === 'progressing'
        ? el('button', { type: 'button', class: 'dl-act', text: 'Cancel', on: { click: () => window.portal.downloadCancel(d.id) } })
        : d.state === 'completed' && el('button', { type: 'button', class: 'dl-act', text: 'Show in folder', on: { click: () => window.portal.downloadShow(d.id) } }),
    ),
  );
  $('dl-menu').replaceChildren(
    el('div', { class: 'dl-head' }, el('strong', { text: 'Recent downloads' }), el('button', { type: 'button', class: 'dl-close', attrs: { 'aria-label': 'Close', title: 'Close' }, on: { click: () => setDownloads(false) } })),
    el('div', { class: 'dl-list' }, ...rows),
    el(
      'div',
      { class: 'dl-foot' },
      el('button', { type: 'button', class: 'link', text: 'Open Downloads folder', on: { click: () => window.portal.downloadFolder() } }),
      el('button', { type: 'button', class: 'link', text: 'Clear list', disabled: !list.some((d) => d.state !== 'progressing'), on: { click: clearDownloads } }),
    ),
    el('p', { class: 'dl-msg', attrs: { role: 'status' } }),
  );
}

/**
 * Open a finished download with its usual program, showing any problem in the list.
 * @param {object} d - download info
 */
async function openDownload(d) {
  const r = await window.portal.downloadOpen(d.id);
  const msg = $('dl-menu').querySelector('.dl-msg');
  if (msg) msg.textContent = r?.error || '';
}

/** Forget finished downloads (the files stay in the folder). */
async function clearDownloads() {
  const left = await window.portal.downloadClear();
  downloads.clear();
  for (const d of left) downloads.set(d.id, d);
  renderDownloads();
}

/**
 * Open or close the download list. Web pages are drawn above the HTML, so they are hidden while it is open.
 * @param {boolean} open
 */
function setDownloads(open) {
  if (open === !$('dl-menu').hidden) return; // already in that state
  if (open) setCog(false);
  $('dl-menu').hidden = !open;
  $('dl-btn').setAttribute('aria-expanded', String(open));
  if (open) {
    window.portal.selectTab('tool:menu');
    renderDownloads();
  } else {
    restoreView();
  }
}
$('dl-btn').addEventListener('click', (e) => {
  e.stopPropagation(); // stop the document click handler below closing it again
  setDownloads($('dl-menu').hidden);
});
// Clicking anywhere outside the button and list closes the list.
document.addEventListener('click', (e) => {
  if (!$('dl-menu').hidden && !e.composedPath().includes($('dl-wrap'))) setDownloads(false);
});
// A download started or moved on. A new one opens the list (while connected), like a browser.
window.portal.onDownload((info) => {
  const isNew = !downloads.has(info.id);
  downloads.set(info.id, info);
  if (isNew && !$('bar').hidden) setDownloads(true);
  renderDownloads();
});

// =================================================================================================
// SETTINGS COG: RELOAD, FULL SCREEN, THEME, DISCONNECT
//   Web pages are drawn above the HTML, so they are hidden while the menu is open and shown again after.
// =================================================================================================
// Settings cog. Web pages are native views drawn over the window, so they are hidden while the menu
// is open (otherwise they would cover it) and brought back when it closes.
/**
 * Open or close the settings cog menu.
 * @param {boolean} open
 */
function setCog(open) {
  if (open === !$('cog-menu').hidden) return; // already in that state
  $('cog-menu').hidden = !open;
  $('cog-btn').setAttribute('aria-expanded', String(open));
  if (open) window.portal.selectTab('tool:menu');
  else if (activeTabId && $('dl-menu').hidden) window.portal.selectTab(activeTabId); // keep pages hidden if the download list is open
}
$('cog-btn').addEventListener('click', (e) => {
  e.stopPropagation(); // stop the document click handler below closing it again
  setCog($('cog-menu').hidden);
});
// Clicking outside the menu, or pressing Escape, closes it.
document.addEventListener('click', (e) => {
  if (!$('cog-menu').hidden && !$('cog-menu').contains(e.target)) setCog(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    setCog(false);
    setDownloads(false);
  }
});
$('cog-theme').addEventListener('change', () => applyTheme($('cog-theme').value));

// Full screen: main.js hides the tab bar and tells us when it starts and ends.
window.portal.onFullscreen((on) => {
  document.body.classList.toggle('fs', on);
  $('fs-strip').hidden = !on; // a thin strip at the top to leave full screen
});
$('fullscreen-btn').addEventListener('click', () => {
  $('cog-menu').hidden = true;
  $('cog-btn').setAttribute('aria-expanded', 'false');
  // main.js shows the page again itself; it refuses on Files / Terminal (only web pages go full screen)
  window.portal.selectTab(activeTabId).then(() => window.portal.setFullscreen(true));
});
$('fs-strip').addEventListener('click', () => window.portal.setFullscreen(false));

$('reload-btn').addEventListener('click', () => {
  setCog(false);
  window.portal.reload();
});
$('disconnect-btn').addEventListener('click', async () => {
  $('cog-menu').hidden = true;
  await window.portal.disconnect();
  showConnectScreen();
});
// The SSH connection dropped on its own.
window.portal.onLost((message) => showConnectScreen(`Failed: ${message}`, 'error'));

// =================================================================================================
// START-UP: LOAD SETTINGS, THEMES AND CONNECTIONS
// =================================================================================================

// Load the settings, themes and connections, then fill the form with the most recently used connection.
(async () => {
  const config = await window.portal.getConfig();
  features = config.features;
  applyConfig();
  await refreshThemes();
  // Fill the presets drop-down; option values are indexes into PRESETS.
  $('preset').add(new Option('+ Add preset…', ''));
  PRESETS.forEach((p, i) => $('preset').add(new Option(`${p.name} (${p.scheme} ${p.port})`, String(i))));
  connections = (await window.portal.getState()).connections;
  renderLists();
  const last = [...connections].sort((a, b) => b.lastUsed - a.lastUsed)[0];
  fillForm(last);
  // Problems found in config.yaml are shown under the form.
  if (config.warnings.length) setStatus(config.warnings.join('\n'), 'error');
})();
