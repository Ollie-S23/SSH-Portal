// tool-files.js: the "Files" tab. Two folders side by side: this computer on the left, the server on the right.
// Browse, make folders, rename, delete, and copy files or whole folders between them (buttons, F5, or drag and drop).
// Talks to main.js through window.portal.

(() => {
  const { el, fmtSize, fmtTime, fmtMode, ask, confirm } = Tools;
  let dragFrom = null; // 'local' or 'remote' while something is being dragged
  const panes = {};

  /** One side of the file manager. */
  function makePane(side, title) {
    const isRemote = side === 'remote';
    const state = { path: '', parent: '', entries: [], selected: new Set(), anchor: -1, loaded: false, sep: '/' };
    const pathInput = el('input', { class: 'fm-path', spellcheck: false, attrs: { 'aria-label': `${title} folder` } });
    const list = el('div', { class: 'fm-list', tabIndex: 0 });
    const msg = el('p', { class: 'fm-msg', attrs: { role: 'status' } });
    const status = el('div', { class: 'fm-status' });
    const drives = el('select', { class: 'fm-drives', hidden: true, attrs: { 'aria-label': 'Drive' } });

    const join = (name) => (state.path.endsWith(state.sep) ? state.path + name : state.path + state.sep + name);
    const sorted = () => [...state.entries].sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) : a.isDir ? -1 : 1));
    const selectedEntries = () => sorted().filter((e) => state.selected.has(e.name));
    const say = (text, error = false) => {
      msg.textContent = text;
      msg.className = error ? 'fm-msg error' : 'fm-msg';
    };

    async function navigate(target) {
      const result = await (isRemote ? window.portal.remoteList(target) : window.portal.localList(target));
      if (result.error) {
        say(result.error, true);
        pathInput.value = state.path;
        return false;
      }
      state.path = result.path;
      state.parent = isRemote ? result.path.replace(/\/[^/]*\/?$/, '') || '/' : result.parent;
      state.sep = !isRemote && result.path.includes('\\') ? '\\' : '/';
      state.entries = result.entries;
      state.selected.clear();
      state.anchor = -1;
      state.loaded = true;
      pathInput.value = state.path;
      say('');
      render();
      return true;
    }
    const refresh = () => navigate(state.path || undefined);

    function render() {
      const rows = sorted();
      const cols = (a, b, c, d) => [el('span', a), el('span', b), el('span', c), isRemote ? el('span', d) : null];
      const header = el('div', { class: 'fm-row fm-header' }, ...cols({ text: 'Name' }, { class: 'num', text: 'Size' }, { text: 'Modified' }, { text: 'Permissions' }));
      const up = el('div', { class: 'fm-row' }, ...cols({ class: 'dir', text: '..' }, {}, {}, {}));
      up.addEventListener('dblclick', () => navigate(state.parent));
      const items = rows.map((e, index) => {
        const row = el(
          'div',
          { class: `fm-row${state.selected.has(e.name) ? ' selected' : ''}`, draggable: true },
          ...cols({ class: e.isDir ? 'dir' : 'file', text: e.isDir ? `${e.name}/` : e.name, title: e.name }, { class: 'num', text: e.isDir ? '' : fmtSize(e.size) }, { text: fmtTime(e.mtimeMs) }, { text: fmtMode(e.mode) }),
        );
        row.addEventListener('click', (ev) => {
          if (ev.shiftKey && state.anchor >= 0) {
            const [a, b] = [Math.min(state.anchor, index), Math.max(state.anchor, index)];
            if (!ev.ctrlKey) state.selected.clear();
            rows.slice(a, b + 1).forEach((r) => state.selected.add(r.name));
          } else if (ev.ctrlKey || ev.metaKey) {
            if (!state.selected.delete(e.name)) state.selected.add(e.name);
            state.anchor = index;
          } else {
            state.selected = new Set([e.name]);
            state.anchor = index;
          }
          render();
        });
        row.addEventListener('dblclick', () => e.isDir && navigate(join(e.name)));
        row.addEventListener('dragstart', (ev) => {
          if (!state.selected.has(e.name)) {
            state.selected = new Set([e.name]);
            state.anchor = index;
          }
          dragFrom = side;
          ev.dataTransfer.setData('text/plain', `sshportal-${side}`);
          ev.dataTransfer.effectAllowed = 'copy';
        });
        row.addEventListener('dragend', () => {
          dragFrom = null;
        });
        return row;
      });
      const scroll = list.scrollTop;
      list.replaceChildren(header, up, ...items);
      list.scrollTop = scroll;
      const picked = selectedEntries();
      status.textContent = state.loaded ? `${picked.length} of ${rows.length} selected${picked.length ? `, ${fmtSize(picked.filter((e) => !e.isDir).reduce((n, e) => n + e.size, 0))}` : ''}` : '';
    }

    const actions = {
      async newFolder() {
        const name = await ask('New folder', `Create a folder in ${state.path}`, '', 'Create');
        if (!name) return;
        const r = await (isRemote ? window.portal.remoteMkdir(state.path, name) : window.portal.localMkdir(state.path, name));
        if (r.error) say(r.error, true);
        else refresh();
      },
      async newFile() {
        const name = await ask('New file', `Create an empty file in ${state.path}`, '', 'Create');
        if (!name) return;
        const r = await (isRemote ? window.portal.remoteMkfile(state.path, name) : window.portal.localMkfile(state.path, name));
        if (r.error) say(r.error, true);
        else refresh();
      },
      async rename() {
        const [one] = selectedEntries();
        if (!one || state.selected.size !== 1) return say('Select one item to rename.', true);
        const name = await ask('Rename', `New name for ${one.name}`, one.name, 'Rename');
        if (!name || name === one.name) return;
        const r = await (isRemote ? window.portal.remoteRename(join(one.name), name) : window.portal.localRename(join(one.name), name));
        if (r.error) say(r.error, true);
        else refresh();
      },
      async remove() {
        const picked = selectedEntries();
        if (!picked.length) return say('Select something to delete.', true);
        const what = picked.length === 1 ? picked[0].name : `${picked.length} items`;
        const warn = isRemote ? 'This deletes them from the server for good (folders with everything inside).' : 'They go to the Recycle Bin / Trash.';
        if (!(await confirm('Delete', `Delete ${what}?\n${warn}`, 'Delete', true))) return;
        const paths = picked.map((e) => join(e.name));
        const r = await (isRemote ? window.portal.remoteDelete(paths) : window.portal.localDelete(paths));
        if (r.error) say(r.error, true);
        else refresh();
      },
    };

    pathInput.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') navigate(pathInput.value.trim() || undefined);
    });
    list.addEventListener('keydown', (ev) => {
      if (ev.key === 'Delete') actions.remove();
      else if (ev.key === 'F2') actions.rename();
      else if (ev.key === 'F5') panel.transfer(side);
      else if (ev.key === 'F4' && ev.shiftKey) actions.newFile();
      else if (ev.key === 'F7') actions.newFolder();
      else if (ev.key === 'Backspace') navigate(state.parent);
      else if (ev.key === 'Enter') {
        const [one] = selectedEntries();
        if (one?.isDir && state.selected.size === 1) navigate(join(one.name));
      } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'a') {
        state.selected = new Set(sorted().map((e) => e.name));
        render();
      } else return;
      ev.preventDefault();
    });
    list.addEventListener('dragover', (ev) => {
      if (dragFrom && dragFrom !== side) ev.preventDefault();
    });
    list.addEventListener('drop', (ev) => {
      if (!dragFrom || dragFrom === side) return;
      ev.preventDefault();
      panel.transfer(dragFrom);
    });
    list.addEventListener('focus', () => panel.setActive(side));
    list.addEventListener('mousedown', () => panel.setActive(side));

    const btn = (text, fn) => el('button', { type: 'button', text, on: { click: fn } });
    const toolbar = el('div', { class: 'fm-bar' }, drives, pathInput, btn('Up', () => navigate(state.parent)), btn('Refresh', refresh));
    const edit = el('div', { class: 'fm-toolbar' }, btn('New file', actions.newFile), btn('New folder', actions.newFolder), btn('Rename', actions.rename), btn('Delete', actions.remove));
    const box = el('div', { class: 'fm-side' }, el('div', { class: 'fm-title', text: title }), toolbar, edit, list, status, msg);

    if (!isRemote) {
      window.portal.localDrives().then((d) => {
        if (d.length < 2) return;
        drives.replaceChildren(...d.map((x) => el('option', { value: x, text: x })));
        drives.hidden = false;
        drives.addEventListener('change', () => navigate(drives.value));
      });
    }
    return { side, box, state, navigate, refresh, selectedEntries, join, say, list };
  }

  const panel = {
    active: 'local',
    setActive(side) {
      this.active = side;
      for (const p of Object.values(panes)) p.box.classList.toggle('active', p.side === side);
    },
    /** Copy the selection from `from` ('local' or 'remote') to the other side. */
    async transfer(from) {
      const src = panes[from];
      const dst = panes[from === 'local' ? 'remote' : 'local'];
      const picked = src.selectedEntries();
      if (!picked.length) return src.say('Select what to copy first.', true);
      if (!dst.state.path) return dst.say('That side has no folder open yet.', true);
      const direction = from === 'local' ? 'up' : 'down';
      const names = picked.map((e) => e.name);
      const c = await window.portal.transferConflicts(direction, dst.state.path, names);
      if (c.error) return src.say(c.error, true);
      if (c.conflicts.length) {
        const list = c.conflicts.slice(0, 6).join(', ') + (c.conflicts.length > 6 ? ', ...' : '');
        if (!(await confirm('Replace?', `These already exist in ${dst.state.path}:\n${list}\nReplace them?`, 'Replace'))) return;
      }
      this.busy(true);
      const r = await window.portal.transfer(direction, picked.map((e) => src.join(e.name)), dst.state.path);
      this.busy(false);
      if (r.error) src.say(r.error, !/^Cancelled/.test(r.error));
      else src.say(`Copied ${picked.length === 1 ? picked[0].name : `${picked.length} items`} (${fmtSize(r.bytes)}).`);
      dst.refresh();
    },
    busy(on) {
      this.progress.hidden = !on;
      this.progressBar.value = 0;
      this.progressText.textContent = '';
      for (const b of this.buttons) b.disabled = on;
    },
  };

  const filesTool = {
    title: 'Files',
    build(pane) {
      panes.local = makePane('local', 'This computer');
      panes.remote = makePane('remote', 'Server');
      const up = el('button', { type: 'button', text: 'Upload →', on: { click: () => panel.transfer('local') } });
      const down = el('button', { type: 'button', text: '← Download', on: { click: () => panel.transfer('remote') } });
      const cancel = el('button', { type: 'button', text: 'Cancel', on: { click: () => window.portal.cancelTransfer() } });
      panel.buttons = [up, down];
      panel.progressBar = el('progress', { max: 1, value: 0 });
      panel.progressText = el('span', { class: 'fm-progress-text' });
      panel.progress = el('div', { class: 'fm-progress', hidden: true }, panel.progressBar, panel.progressText, cancel);
      const actions = el('div', { class: 'fm-toolbar' }, up, down, el('span', { class: 'fm-acting', text: 'Select items, then Upload or Download (or press F5, or drag across).' }));
      pane.append(actions, el('div', { class: 'fm' }, panes.local.box, panes.remote.box), panel.progress);
      Tools.onProgress((info) => {
        panel.progressBar.max = info.total || 1;
        panel.progressBar.value = info.done;
        panel.progressText.textContent = `${info.file || ''}  ${fmtSize(info.done)} of ${fmtSize(info.total)}`;
      });
      panel.setActive('local');
    },
    onShow(context) {
      if (!panes.local.state.loaded) panes.local.navigate(context.home || undefined);
      if (!panes.remote.state.loaded) panes.remote.navigate(undefined);
    },
    reset() {
      for (const p of Object.values(panes)) {
        p.state.loaded = false;
        p.state.entries = [];
        p.state.path = '';
        p.state.selected.clear();
        p.say('');
        p.list.replaceChildren();
      }
    },
  };
  Tools.register('files', filesTool);
})();
