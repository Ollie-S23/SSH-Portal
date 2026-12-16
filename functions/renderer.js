// renderer.js: the code behind the app screen (index.html).
// Handles the connect form, Saved/Recent lists, web page rows, theme dropdown and manager, and tab bar.
// It talks to main.js through window.portal (see preload.js).

const $ = (id) => document.getElementById(id);

// Feature switches from config.yaml (filled in at start; every feature on until then).
let features = null;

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

let connections = [];
let editingId = null; // id of the entry loaded into the form, so Save updates it
let loadedSnap = null; // the form as it was loaded, to tell when a field has been changed
let activeTabId = null;
let tabs = []; // Terminal and Files first, then the web pages: { id, name, tool? }

const label = (c) => c.name || `${c.username}@${c.host}`;
const detail = (c) => `${c.username}@${c.host}:${c.port}`;

function setStatus(text, kind = '') {
  const el = $('status');
  el.textContent = text;
  el.className = kind;
}

// ---- Web page rows -------------------------------------------------------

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

function setPages(pages) {
  $('pages').replaceChildren();
  for (const p of pages) addPageRow(p);
}

// ---- Form and lists ------------------------------------------------------

function updateAuthFields() {
  const key = $('auth-type').value === 'key';
  $('auth-key').hidden = !key;
  $('auth-password').hidden = key;
}

function updateSaveBtn() {
  const cur = connections.find((x) => x.id === editingId);
  $('save-btn').textContent = cur && cur.saved ? 'Save changes' : 'Save';
}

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

function updateCopyBtn() {
  const cur = connections.find((x) => x.id === editingId);
  const on = Boolean(features && features.saved.saved_list && cur && cur.saved && loadedSnap !== null && snapshot() !== loadedSnap);
  $('copy-btn').hidden = !on;
}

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
  loadedSnap = snapshot();
  updateSaveBtn();
  updateCopyBtn();
  setStatus('');
  $(c.host ? (c.authType === 'key' ? 'passphrase' : 'password') : 'host').focus();
}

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
    if (c.id === editingId) editingId = null;
    updateSaveBtn();
    updateCopyBtn();
    renderLists();
  });

  li.append(open, del);
  return li;
}

function renderLists() {
  const saved = connections.filter((c) => c.saved).sort((a, b) => label(a).localeCompare(label(b)));
  const recent = [...connections].sort((a, b) => b.lastUsed - a.lastUsed).slice(0, 10);
  $('saved-list').replaceChildren(...saved.map(listItem));
  $('recent-list').replaceChildren(...recent.map(listItem));
}

// Hide whatever config.yaml turns off. (main.js refuses these actions as well.)
function applyConfig() {
  const { connection, saved, tabs: tabCfg, themes: themeCfg } = features;
  if (!connection.password_login) $('auth-type').querySelector('option[value="password"]').remove();
  if (!connection.key_file_login) $('auth-type').querySelector('option[value="key"]').remove();
  $('auth-type-label').hidden = $('auth-type').options.length < 2;
  $('auto-detect-label').hidden = !connection.auto_detect;
  $('page-tools').hidden = !connection.custom_pages;
  $('pages').hidden = !connection.custom_pages;
  $('tunnel-hint').hidden = !connection.custom_pages || !connection.ssh_tunnels;
  $('pages-box').hidden = !connection.custom_pages && !connection.auto_detect;
  $('saved-section').hidden = !saved.saved_list;
  $('save-label').hidden = !saved.saved_list;
  $('save-btn').hidden = !saved.saved_list;
  $('recent-section').hidden = !saved.recent_list;
  $('reload-btn').hidden = !tabCfg.reload_button;
  $('disconnect-btn').hidden = !tabCfg.disconnect_button;
  $('cog-theme-label').hidden = !themeCfg.theme_picker;
  $('fullscreen-btn').hidden = !tabCfg.fullscreen_button;
  $('cog-wrap').hidden = !(tabCfg.reload_button || tabCfg.disconnect_button || tabCfg.fullscreen_button || themeCfg.theme_picker);
  $('theme-box').hidden = !themeCfg.theme_picker;
  $('update-box').hidden = !features.updates.update_button;
  $('theme-import').hidden = !themeCfg.import;
  $('theme-export').hidden = !themeCfg.export;
  $('theme-template').hidden = !themeCfg.template;
  $('theme-delete').hidden = !themeCfg.delete;
  $('theme-actions').hidden = !(themeCfg.import || themeCfg.export || themeCfg.template || themeCfg.delete);
}

// ---- Connected view ------------------------------------------------------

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
          e.stopPropagation();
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
    ...(features.tabs.new_tab_button
      ? [Object.assign(document.createElement('button'), { type: 'button', className: 'tab tab-new', textContent: '+', title: 'Open an address in a new tab', onclick: addAddressTab })]
      : []),
  );
  const current = tabs.find((t) => t.id === activeId);
  $('local-url').hidden = !current?.local;
  if (current?.local) $('local-url').value = current.url;
}

// ---- Address tabs: open any web address on this computer (not through the server) ----

// Web pages are native views drawn over the window, so hide them while a dialog is open.
const restoreView = () => (activeTabId ? window.portal.selectTab(activeTabId) : null);

async function addAddressTab() {
  await window.portal.selectTab('tool:menu');
  const answer = await Tools.askCheck(
    'Open an address',
    'Type a web address, e.g. 192.168.0.154:9090 or example.com. It opens in a tab on this computer, not through the server.',
    '',
    'Open',
    'Remember site data (stay signed in next time)',
    features.tabs.remember_site_data,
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

async function closeLocalTab(t) {
  await window.portal.closeLocalTab(t.id);
  tabs = tabs.filter((x) => x !== t);
  if (activeTabId !== t.id) return renderTabs(activeTabId);
  const next = tabs.find((x) => !x.tool && !x.local) || tabs[0];
  if (next) await window.portal.selectTab(next.id);
  if (next?.tool) Tools.show(next.tool);
  else Tools.hide();
  renderTabs(next?.id ?? null);
}

$('local-url').addEventListener('keydown', async (e) => {
  if (e.key !== 'Enter') return;
  const r = await window.portal.localNavigate(activeTabId, $('local-url').value);
  $('local-url').classList.toggle('bad', Boolean(r.error));
  $('local-url').title = r.error || '';
  if (r.url) {
    const t = tabs.find((x) => x.id === activeTabId);
    if (t) t.url = r.url;
    $('local-url').value = r.url;
    $('local-url').blur();
  }
});
window.portal.onLocalUrl((id, url) => {
  const t = tabs.find((x) => x.id === id);
  if (!t) return;
  t.url = url;
  if (id === activeTabId && document.activeElement !== $('local-url')) $('local-url').value = url;
});

function showConnected(result) {
  const tools = [
    features.tools.terminal && result.tools?.terminal && { id: 'tool:term', name: 'Terminal', tool: 'terminal' },
    features.tools.file_browser && result.tools?.files && { id: 'tool:files', name: 'Files', tool: 'files' },
  ].filter(Boolean);
  tabs = [...tools, ...result.pages]; // Terminal and Files first, then a | and the web pages
  Tools.reset({ localTerminal: Boolean(features.tools.local_terminal && result.tools?.localTerminal) });
  $('connect-screen').hidden = true;
  $('bar').hidden = false;
  $('host-label').textContent = result.label;
  $('empty-note').hidden = tabs.length > 0;
  const first = result.pages[0] || tabs[0]; // still opens on the first web page
  renderTabs(first?.id);
  if (first) {
    window.portal.selectTab(first.id);
    if (first.tool) Tools.show(first.tool);
  }
}

function showConnectScreen(message = '', kind = '') {
  Tools.reset();
  $('bar').hidden = true;
  $('empty-note').hidden = true;
  $('connect-screen').hidden = false;
  setStatus(message, kind);
}

// ---- Events --------------------------------------------------------------

// ---- Themes --------------------------------------------------------------
// Built-in themes are loaded by style/style.css. Imported themes arrive from main.js as CSS text.

let themes = []; // [{id, name, builtin, css?}]
const DEFAULT_THEME = document.documentElement.dataset.defaultTheme || 'black'; // set by theme-init.js

function themeMessage(lines, isError = false) {
  const el = $('theme-msg');
  el.textContent = Array.isArray(lines) ? lines.join('\n') : lines;
  el.className = isError ? 'error' : '';
}

// Constructable stylesheets are not blocked by the page's Content-Security-Policy.
function adoptImportedThemes() {
  document.adoptedStyleSheets = themes
    .filter((t) => !t.builtin)
    .map((t) => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(t.css);
      return sheet;
    });
}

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
  $('cog-theme').replaceChildren(...[...select.children].map((g) => g.cloneNode(true)));
}

// The four colours main.js needs for the window background and page-load error screens,
// read from whichever theme is active so they always match.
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

function applyTheme(id) {
  if (!themes.some((t) => t.id === id)) id = DEFAULT_THEME;
  document.documentElement.dataset.theme = id;
  $('theme').value = id;
  $('cog-theme').value = id;
  $('theme-delete').disabled = themes.find((t) => t.id === id)?.builtin !== false; // only imported themes
  try {
    localStorage.setItem('theme', id);
  } catch {
    /* not critical */
  }
  window.portal.setTheme(currentPalette());
}

// Reload the theme list, then make sure the chosen theme still exists.
// If it has been removed (even by deleting its file by hand) the default theme is used.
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
  const notes = [];
  if (!exists && picker) notes.push(`The theme "${wanted}" is no longer available, so the app went back to the default theme.`);
  for (const p of result.problems) notes.push(`Skipped ${p.fileName}: ${p.errors[0]}`);
  if (notes.length) themeMessage(notes, true);
}

$('theme').addEventListener('change', () => {
  themeMessage('');
  applyTheme($('theme').value);
});

$('theme-import').addEventListener('click', async () => {
  const result = await window.portal.importThemes();
  if (result.canceled) return;
  const lines = result.imported.map((t) => `${t.replaced ? 'Replaced' : 'Imported'} "${t.name}".`);
  for (const f of result.errors) lines.push(`${f.fileName} was not added:`, ...f.errors.map((e) => `  - ${e}`));
  await refreshThemes(result.imported[0]?.id); // switch to the first imported theme so you can see it
  themeMessage(lines, result.errors.length > 0);
});

async function saveThemeFile(request) {
  const result = await request;
  if (result.path) themeMessage(`Saved to ${result.path}`);
  else if (result.error) themeMessage(result.error, true);
}
$('theme-export').addEventListener('click', () => saveThemeFile(window.portal.exportTheme($('theme').value)));
$('theme-template').addEventListener('click', () => saveThemeFile(window.portal.exportTemplate()));

$('theme-delete').addEventListener('click', async () => {
  const id = $('theme').value;
  const name = themes.find((t) => t.id === id)?.name ?? id;
  const result = await window.portal.deleteTheme(id);
  if (result.canceled) return;
  if (result.error) return themeMessage(result.error, true);
  await refreshThemes(DEFAULT_THEME);
  themeMessage(`Removed "${name}". Switched back to the default theme.`);
});

// ---- Updates -------------------------------------------------------------

function updateMessage(text, isError = false) {
  $('update-msg').textContent = text;
  $('update-msg').className = isError ? 'error' : '';
}
window.portal.onUpdateStatus((text) => updateMessage(text));
$('update-btn').addEventListener('click', async () => {
  $('update-btn').disabled = true;
  updateMessage('Checking GitHub…');
  const result = await window.portal.updateApp();
  updateMessage(result.error || result.message, Boolean(result.error));
  $('update-btn').disabled = false;
});

$('auth-type').addEventListener('change', updateAuthFields);
$('new-btn').addEventListener('click', () => fillForm());
$('add-page').addEventListener('click', () => addPageRow());
$('clear-recents').addEventListener('click', async () => {
  connections = await window.portal.clearRecents();
  renderLists();
});
$('browse-btn').addEventListener('click', async () => {
  const picked = await window.portal.pickKey();
  if (picked) $('key-path').value = picked;
});
$('preset').addEventListener('change', () => {
  const p = PRESETS[Number($('preset').value)];
  if (p) addPageRow(p);
  $('preset').selectedIndex = 0;
});

$('connect-form').addEventListener('submit', async (event) => {
  event.preventDefault();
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

  $('password').value = '';
  $('passphrase').value = '';
  btn.disabled = false;

  if (!result.ok) {
    setStatus(`Failed: ${result.error}`, 'error');
    return;
  }
  setStatus('');
  connections = (await window.portal.getState()).connections;
  updateSaveBtn();
  updateCopyBtn();
  renderLists();
  showConnected(result);
});

// Save / Save as copy: keep the details in the Saved list without connecting (never the password).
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
  editingId = result.id;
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
$('connect-form').addEventListener('input', () => setTimeout(updateCopyBtn, 0));
$('connect-form').addEventListener('change', () => setTimeout(updateCopyBtn, 0));
$('connect-form').addEventListener('click', () => setTimeout(updateCopyBtn, 0)); // add / remove page rows

// Show / hide for password fields
document.querySelectorAll('.pw-toggle').forEach((btn) =>
  btn.addEventListener('click', () => {
    const input = $(btn.dataset.for);
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.textContent = show ? 'Hide' : 'Show';
    btn.setAttribute('aria-pressed', String(show));
  }),
);

// Settings cog. Web pages are native views drawn over the window, so they are hidden while the menu
// is open (otherwise they would cover it) and brought back when it closes.
function setCog(open) {
  if (open === !$('cog-menu').hidden) return;
  $('cog-menu').hidden = !open;
  $('cog-btn').setAttribute('aria-expanded', String(open));
  if (open) window.portal.selectTab('tool:menu');
  else if (activeTabId) window.portal.selectTab(activeTabId);
}
$('cog-btn').addEventListener('click', (e) => {
  e.stopPropagation();
  setCog($('cog-menu').hidden);
});
document.addEventListener('click', (e) => {
  if (!$('cog-menu').hidden && !$('cog-menu').contains(e.target)) setCog(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') setCog(false);
});
$('cog-theme').addEventListener('change', () => applyTheme($('cog-theme').value));

// Full screen: main.js hides the tab bar and tells us when it starts and ends.
window.portal.onFullscreen((on) => {
  document.body.classList.toggle('fs', on);
  $('fs-strip').hidden = !on;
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
window.portal.onLost((message) => showConnectScreen(`Failed: ${message}`, 'error'));

// ---- Start ---------------------------------------------------------------

(async () => {
  const config = await window.portal.getConfig();
  features = config.features;
  applyConfig();
  await refreshThemes();
  $('preset').add(new Option('+ Add preset…', ''));
  PRESETS.forEach((p, i) => $('preset').add(new Option(`${p.name} (${p.scheme} ${p.port})`, String(i))));
  connections = (await window.portal.getState()).connections;
  renderLists();
  const last = [...connections].sort((a, b) => b.lastUsed - a.lastUsed)[0];
  fillForm(last);
  if (config.warnings.length) setStatus(config.warnings.join('\n'), 'error');
})();
