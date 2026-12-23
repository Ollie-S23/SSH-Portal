/**
 * @file renderer-connect-form.js: the connect form: web page rows, filling the form, the Saved / Recent lists.
 *
 * Electron type: RENDERER PROCESS (app screen script, a part of renderer.js).
 *   Why: It draws and drives part of the interface, which is the renderer's job. Like renderer.js it is
 *   sandboxed and asks the main process for everything through window.portal. index.html loads it with a
 *   <script> tag before renderer.js; classic scripts on one page share one global scope, so its top-level
 *   names (functions, state) are visible to the other renderer-*.js files and renderer.js.
 *
 * Moved out of renderer.js: "CONNECT FORM: WEB PAGE ROWS", "CONNECT FORM: FILLING THE FORM AND THE SAVED /
 * RECENT LISTS" and "PASSWORD SHOW / HIDE". renderer.js calls initConnectForm() once at start-up.
 */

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
 * Read the web page rows from the form. main-connection.js checks them properly (see cleanPages in store.js).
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

// Hide whatever config.yaml turns off. (the main process refuses these actions as well.)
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
// INIT: CONNECT THIS PART TO THE PAGE
//   renderer.js calls initConnectForm() once at start-up. It adds this part's event listeners (clicks,
//   typing) and its window.portal.on...() listeners for messages from the main process.
// =================================================================================================
/** Add this part's event listeners. Called once by renderer.js. */
function initConnectForm() {
  // ===============================================================================================
  // PASSWORD SHOW / HIDE
  // ===============================================================================================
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
}
