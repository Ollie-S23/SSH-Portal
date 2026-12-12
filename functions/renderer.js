// renderer.js: the code behind the app screen (index.html).
// Handles the connect form, Saved/Recent lists, web page rows, theme dropdown and tab bar.
// It talks to main.js through window.portal (see preload.js).

const $ = (id) => document.getElementById(id);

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
let tabs = [];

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
      tunnel: get('tunnel').checked,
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

function fillForm(c = {}) {
  $('name').value = c.name || '';
  $('host').value = c.host || '';
  $('port').value = c.port || 22;
  $('username').value = c.username || '';
  $('auth-type').value = c.authType || 'password';
  $('key-path').value = c.keyPath || '';
  $('password').value = '';
  $('passphrase').value = '';
  $('save').checked = Boolean(c.saved);
  $('auto-detect').checked = Boolean(c.autoDetect);
  setPages(c.pages || []);
  updateAuthFields();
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

// ---- Connected view ------------------------------------------------------

function renderTabs(activeId) {
  $('tabs').replaceChildren(
    ...tabs.map((t) => {
      const btn = Object.assign(document.createElement('button'), {
        type: 'button',
        textContent: t.name,
        className: t.id === activeId ? 'tab active' : 'tab',
      });
      btn.addEventListener('click', async () => {
        await window.portal.selectTab(t.id);
        renderTabs(t.id);
      });
      return btn;
    }),
  );
}

function showConnected(result) {
  tabs = result.pages;
  $('connect-screen').hidden = true;
  $('bar').hidden = false;
  $('host-label').textContent = result.label;
  $('empty-note').hidden = tabs.length > 0;
  renderTabs(tabs[0]?.id);
  if (tabs.length) window.portal.selectTab(tabs[0].id);
}

function showConnectScreen(message = '', kind = '') {
  $('bar').hidden = true;
  $('empty-note').hidden = true;
  $('connect-screen').hidden = false;
  setStatus(message, kind);
}

// ---- Events --------------------------------------------------------------

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  $('theme').value = theme;
  try {
    localStorage.setItem('theme', theme);
  } catch {
    /* not critical */
  }
  window.portal.setTheme(theme); // lets the main process match error pages and window colour
}

$('theme').addEventListener('change', () => applyTheme($('theme').value));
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
  renderLists();
  showConnected(result);
});

$('reload-btn').addEventListener('click', () => window.portal.reload());
$('disconnect-btn').addEventListener('click', async () => {
  await window.portal.disconnect();
  showConnectScreen();
});
window.portal.onLost((message) => showConnectScreen(`Failed: ${message}`, 'error'));

// ---- Start ---------------------------------------------------------------

(async () => {
  applyTheme(document.documentElement.dataset.theme); // set by theme-init.js
  $('preset').add(new Option('+ Add preset…', ''));
  PRESETS.forEach((p, i) => $('preset').add(new Option(`${p.name} (${p.scheme} ${p.port})`, String(i))));
  connections = (await window.portal.getState()).connections;
  renderLists();
  const last = [...connections].sort((a, b) => b.lastUsed - a.lastUsed)[0];
  fillForm(last);
})();
