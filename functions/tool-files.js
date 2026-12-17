// tool-files.js: the "Files" tab. Two folders side by side: this computer on the left, the server on the right.
// Browse, sort, filter, search, make files and folders, rename, delete, move items into a folder (drag onto it), and copy files or whole folders between the two sides (buttons, F5, or drag and drop).
// Talks to main.js through window.portal.

(() => {
  const { el, fmtSize, fmtTime, fmtMode, ask, confirm } = Tools;
  let dragFrom = null; // 'local' or 'remote' while something is being dragged
  const panes = {};

  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }); // file2 comes before file10
  const extension = (name) => (name.lastIndexOf('.') > 0 ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '');

  /** The text in the Type column: "Folder", "PNG file", or just "File" if there is no extension. */
  const typeName = (e) => {
    if (e.isDir) return 'Folder';
    const ext = extension(e.name);
    return ext ? `${ext.toUpperCase()} file` : 'File';
  };

  // Icons are drawn in the theme's own colours (see .fm-icon in style.css).
  const ICONS = {
    folder: 'M1.5 3.5h4.2l1.5 1.8h7.3v7.2h-13z',
    file: 'M3.5 1.5h5.6l3.4 3.4v9.6h-9zM9 1.5v3.5h3.5',
  };
  function icon(kind) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('class', `fm-icon ${kind}`);
    svg.setAttribute('aria-hidden', 'true');
    shape.setAttribute('d', ICONS[kind]);
    svg.append(shape);
    return svg;
  }

  // Columns you can sort by. "first" is the direction used on the first click (1 = ascending, -1 = descending).
  const COLUMNS = [
    { key: 'name', label: 'Name', first: 1, compare: (a, b) => collator.compare(a.name, b.name) },
    { key: 'type', label: 'Type', first: 1, compare: (a, b) => (a.isDir ? 0 : collator.compare(typeName(a), typeName(b))) },
    { key: 'size', label: 'Size', first: -1, compare: (a, b) => (a.isDir ? 0 : a.size - b.size) },
    { key: 'time', label: 'Modified', first: -1, compare: (a, b) => (a.mtimeMs || 0) - (b.mtimeMs || 0) },
    { key: 'mode', label: 'Permissions', first: 1, compare: (a, b) => (a.mode || 0) - (b.mode || 0) },
  ];

  // The "Show" drop-down. Add a group or an extension here.
  const ofType = (list) => {
    const set = new Set(list.split(' '));
    return (e) => !e.isDir && set.has(extension(e.name));
  };
  const FILTERS = {
    all: { label: 'Everything', test: () => true },
    folders: { label: 'Folders', test: (e) => e.isDir },
    files: { label: 'Files', test: (e) => !e.isDir },
    images: { label: 'Images', test: ofType('png jpg jpeg gif webp svg bmp ico tif tiff heic avif') },
    media: { label: 'Video and audio', test: ofType('mp4 mkv avi mov webm m4v mp3 flac wav ogg m4a aac opus srt') },
    documents: { label: 'Documents', test: ofType('pdf doc docx odt rtf txt md xls xlsx ods csv ppt pptx odp epub') },
    code: { label: 'Code and config', test: ofType('js mjs cjs ts jsx tsx json html htm css py sh bash ps1 bat cmd c h cpp cs java go rs rb php sql xml yaml yml toml ini conf cfg env service') },
    archives: { label: 'Archives', test: ofType('zip tar gz tgz bz2 xz 7z rar zst iso deb rpm') },
  };

  // The sort order of each side is remembered on this computer.
  function loadSort(side) {
    try {
      const saved = JSON.parse(localStorage.getItem(`files-sort-${side}`));
      if (COLUMNS.some((c) => c.key === saved?.key) && (saved.dir === 1 || saved.dir === -1)) return { key: saved.key, dir: saved.dir };
    } catch {
      /* use the default */
    }
    return { key: 'name', dir: 1 };
  }

  /** One side of the file manager. */
  function makePane(side, title) {
    const isRemote = side === 'remote';
    const state = { path: '', parent: '', entries: [], selected: new Set(), anchor: -1, loaded: false, sep: '/', query: '', filter: 'all', sort: loadSort(side), byMatch: false };
    const pathInput = el('input', { class: 'fm-path', spellcheck: false, attrs: { 'aria-label': `${title} folder` } });
    const list = el('div', { class: 'fm-list', tabIndex: 0 });
    const msg = el('p', { class: 'fm-msg', attrs: { role: 'status' } });
    const status = el('div', { class: 'fm-status' });
    const drives = el('select', { class: 'fm-drives', hidden: true, attrs: { 'aria-label': 'Drive' } });

    const join = (name) => (state.path.endsWith(state.sep) ? state.path + name : state.path + state.sep + name);
    const search = el('input', { type: 'search', class: 'fm-search', spellcheck: false, placeholder: 'Search this folder', attrs: { 'aria-label': `Search ${title}` } });
    const filter = el('select', { class: 'fm-filter', title: 'Choose what to show', attrs: { 'aria-label': `Show in ${title}` } }, ...Object.entries(FILTERS).map(([value, f]) => el('option', { value, text: f.label })));

    const byColumn = (a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1; // folders always come first
      return COLUMNS.find((c) => c.key === state.sort.key).compare(a, b) * state.sort.dir || collator.compare(a.name, b.name);
    };
    /** What is on screen: filtered, searched, then sorted. */
    function visible() {
      const rows = state.entries.filter(FILTERS[state.filter].test);
      if (!state.query) return rows.sort(byColumn);
      const scores = new Map(rows.map((e) => [e, Fuzzy.score(state.query, e.name)]));
      return rows.filter((e) => scores.get(e) > 0).sort((a, b) => (state.byMatch && scores.get(b) - scores.get(a)) || byColumn(a, b));
    }
    const selectedEntries = () => visible().filter((e) => state.selected.has(e.name));
    const say = (text, error = false) => {
      msg.textContent = text;
      msg.className = error ? 'fm-msg error' : 'fm-msg';
    };

    /** The search, filter or sort changed. Items no longer shown are unselected, so Delete and Copy never touch something hidden. */
    function viewChanged() {
      const shown = new Set(visible().map((e) => e.name));
      for (const name of state.selected) if (!shown.has(name)) state.selected.delete(name);
      state.anchor = -1;
      render();
      list.scrollTop = 0;
    }
    function setSearch(text) {
      state.query = text.trim();
      state.byMatch = state.query !== ''; // best match first, until a column is clicked
      viewChanged();
    }
    function clearView() {
      search.value = '';
      filter.value = 'all';
      Object.assign(state, { query: '', filter: 'all', byMatch: false });
    }
    function sortBy(column) {
      const same = state.sort.key === column.key && !state.byMatch;
      state.sort = { key: column.key, dir: same ? -state.sort.dir : column.first };
      state.byMatch = false;
      try {
        localStorage.setItem(`files-sort-${side}`, JSON.stringify(state.sort));
      } catch {
        /* not critical */
      }
      viewChanged();
    }
    const header = el(
      'div',
      { class: 'fm-row fm-header' },
      ...COLUMNS.filter((c) => isRemote || c.key !== 'mode').map((c) => el('button', { type: 'button', class: `fm-sort${c.key === 'size' ? ' num' : ''}`, title: `Sort by ${c.label.toLowerCase()}`, on: { click: () => sortBy(c) } })),
    );
    function renderHeader() {
      COLUMNS.forEach((c, i) => {
        const button = header.children[i];
        if (!button) return;
        const on = state.sort.key === c.key && !state.byMatch;
        button.textContent = c.label + (on ? (state.sort.dir === 1 ? ' ▲' : ' ▼') : '');
        button.classList.toggle('on', on);
      });
    }

    async function navigate(target) {
      const result = await (isRemote ? window.portal.remoteList(target) : window.portal.localList(target));
      if (result.error) {
        say(result.error, true);
        pathInput.value = state.path;
        return false;
      }
      if (result.path !== state.path) clearView(); // a new folder starts with everything shown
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
      const rows = visible();
      const cols = (kind, name, type, size, time, mode) => {
        const first = el('span', name);
        first.prepend(icon(kind));
        return [first, el('span', { text: type, title: type }), el('span', { class: 'num', text: size }), el('span', { text: time }), isRemote ? el('span', { text: mode }) : null];
      };
      renderHeader();
      const up = el('div', { class: 'fm-row' }, ...cols('folder', { class: 'dir', text: '..' }, '', '', '', ''));
      up.addEventListener('dblclick', () => navigate(state.parent));
      dropTarget(up, () => state.parent, 'the parent folder', () => !state.path || state.parent === state.path);
      const items = rows.map((e, index) => {
        const row = el(
          'div',
          { class: `fm-row${state.selected.has(e.name) ? ' selected' : ''}`, draggable: true },
          ...cols(e.isDir ? 'folder' : 'file', { class: e.isDir ? 'dir' : 'file', text: e.isDir ? `${e.name}/` : e.name, title: e.name }, typeName(e), e.isDir ? '' : fmtSize(e.size), fmtTime(e.mtimeMs), fmtMode(e.mode)),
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
        if (e.isDir) dropTarget(row, () => join(e.name), `${e.name}/`, () => state.selected.has(e.name) && state.selected.size === 1);
        row.addEventListener('dragstart', (ev) => {
          if (!state.selected.has(e.name)) {
            state.selected = new Set([e.name]);
            state.anchor = index;
          }
          dragFrom = side;
          ev.dataTransfer.setData('text/plain', `sshportal-${side}`);
          ev.dataTransfer.effectAllowed = 'copyMove';
        });
        row.addEventListener('dragend', () => {
          dragFrom = null;
        });
        return row;
      });
      const scroll = list.scrollTop;
      const focused = header.contains(document.activeElement) ? document.activeElement : null;
      const none = state.loaded && !rows.length && state.entries.length ? el('div', { class: 'fm-none', text: 'Nothing here matches. Press Esc to show everything.' }) : null;
      list.replaceChildren(header, up, ...items, ...(none ? [none] : []));
      focused?.focus({ preventScroll: true });
      list.scrollTop = scroll;
      const picked = selectedEntries();
      status.textContent = state.loaded ? `${picked.length} of ${rows.length} selected${picked.length ? `, ${fmtSize(picked.filter((e) => !e.isDir).reduce((n, e) => n + e.size, 0))}` : ''}${rows.length < state.entries.length ? ` (${state.entries.length - rows.length} hidden)` : ''}` : '';
    }

    /** Move the selected items into a folder on this same side (they are dragged onto it). */
    async function moveInto(destPath, destName) {
      const paths = selectedEntries().map((e) => join(e.name)).filter((p) => p !== destPath);
      if (!paths.length) return;
      const r = await (isRemote ? window.portal.remoteMove(paths, destPath) : window.portal.localMove(paths, destPath));
      if (r.error) return say(r.error, true);
      await refresh();
      if (r.skipped.length) say(`${r.moved ? `Moved ${r.moved}. ` : ''}Not moved: ${r.skipped.join('; ')}`, true);
      else if (r.moved) say(`Moved ${r.moved} item${r.moved === 1 ? '' : 's'} into ${destName}.`);
    }
    /** Make a row a drop target for items dragged from this same side. */
    function dropTarget(row, destPath, destName, blocked) {
      row.addEventListener('dragover', (ev) => {
        if (dragFrom !== side || blocked()) return;
        ev.preventDefault();
        ev.dataTransfer.dropEffect = 'move';
        row.classList.add('drop-target');
      });
      row.addEventListener('dragleave', () => row.classList.remove('drop-target'));
      row.addEventListener('drop', (ev) => {
        row.classList.remove('drop-target');
        if (dragFrom !== side || blocked()) return;
        ev.preventDefault();
        ev.stopPropagation();
        moveInto(destPath(), destName);
      });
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
    search.addEventListener('input', () => setSearch(search.value));
    search.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        clearView();
        viewChanged();
        list.focus();
      } else if (ev.key === 'Enter' || ev.key === 'ArrowDown') {
        // go to the list with the first result selected
        const [first] = visible();
        if (!first) return;
        state.selected = new Set([first.name]);
        state.anchor = 0;
        render();
        list.focus();
      } else return;
      ev.preventDefault();
    });
    filter.addEventListener('change', () => {
      state.filter = filter.value;
      viewChanged();
    });
    for (const control of [search, filter]) control.addEventListener('focus', () => panel.setActive(side));
    list.addEventListener('keydown', (ev) => {
      if (ev.target !== list) return; // a column heading has the focus
      if (ev.key === 'Escape') {
        clearView();
        viewChanged();
      } else if (ev.key === 'Delete') actions.remove();
      else if (ev.key === 'F2') actions.rename();
      else if (ev.key === 'F5') panel.transfer(side);
      else if (ev.key === 'F4' && ev.shiftKey) actions.newFile();
      else if (ev.key === 'F7') actions.newFolder();
      else if (ev.key === 'Backspace') navigate(state.parent);
      else if (ev.key === 'Enter') {
        const [one] = selectedEntries();
        if (one?.isDir && state.selected.size === 1) navigate(join(one.name));
      } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'a') {
        state.selected = new Set(visible().map((e) => e.name));
        render();
      } else return;
      ev.preventDefault();
    });
    list.addEventListener('focus', () => panel.setActive(side));
    list.addEventListener('mousedown', () => panel.setActive(side));

    const btn = (text, fn) => el('button', { type: 'button', text, on: { click: fn } });
    const toolbar = el('div', { class: 'fm-bar' }, drives, pathInput, btn('Up', () => navigate(state.parent)), btn('Refresh', refresh));
    const edit = el('div', { class: 'fm-toolbar' }, btn('New file', actions.newFile), btn('New folder', actions.newFolder), btn('Rename', actions.rename), btn('Delete', actions.remove));
    const box = el('div', { class: 'fm-side' }, el('div', { class: 'fm-title', text: title }), toolbar, edit, el('div', { class: 'fm-bar' }, search, filter), list, status, msg);

    // Drop here from the other side, or from any other app (File Explorer, the desktop, an email...).
    const fromOutside = (ev) => !dragFrom && ev.dataTransfer.types.includes('Files');
    box.addEventListener('dragover', (ev) => {
      if (!fromOutside(ev) && (!dragFrom || dragFrom === side)) return;
      ev.preventDefault();
      ev.dataTransfer.dropEffect = 'copy';
      box.classList.add('drop');
    });
    box.addEventListener('dragleave', (ev) => {
      if (!box.contains(ev.relatedTarget)) box.classList.remove('drop');
    });
    box.addEventListener('drop', (ev) => {
      box.classList.remove('drop');
      if (fromOutside(ev)) {
        ev.preventDefault();
        // read the paths now: the list of files is emptied once this event ends
        panel.dropFiles(side, [...ev.dataTransfer.files].map((f) => window.portal.pathForFile(f)));
      } else if (dragFrom && dragFrom !== side) {
        ev.preventDefault();
        panel.transfer(dragFrom);
      }
    });

    if (!isRemote) {
      window.portal.localDrives().then((d) => {
        if (d.length < 2) return;
        drives.replaceChildren(...d.map((x) => el('option', { value: x, text: x })));
        drives.hidden = false;
        drives.addEventListener('change', () => navigate(drives.value));
      });
    }
    return { side, box, state, navigate, refresh, selectedEntries, join, say, list, clearView, search };
  }

  const panel = {
    active: 'local',
    queue: [], // copies waiting for the one running now
    current: null, // the copy running now
    running: false,
    menuOpen: false, // the "..." list of copies is showing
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
      await this.copy(from === 'local' ? 'up' : 'down', picked.map((e) => src.join(e.name)), picked.map((e) => e.name), src, dst);
    },
    /** Copy files dropped from another app into the folder open on `side`. */
    async dropFiles(side, dropped) {
      const dst = panes[side];
      const paths = dropped.filter(Boolean);
      this.setActive(side);
      if (!paths.length) return dst.say("That app didn't provide a file that can be copied. Save it to a folder first, then drag it from there.", true);
      const split = paths.map((p) => p.match(/^(.*?)[\\/]*([^\\/]+)[\\/]*$/));
      if (split.some((m) => !m || m[2].endsWith(':'))) return dst.say("A whole drive can't be copied. Open it and drag the files you want.", true);
      const here = dst.state.path.replace(/[\\/]+$/, '').toLowerCase();
      if (side === 'local' && split.every((m) => m[1].toLowerCase() === here)) return dst.say('Already in this folder.');
      await this.copy(side === 'remote' ? 'up' : 'local', paths, split.map((m) => m[2]), dst, dst);
      if (paths.length < dropped.length) dst.say(`${dropped.length - paths.length} of the dropped items had no file to copy.`, true);
    },
    /** Ask before replacing, copy, then show the result. Messages appear on the `src` side. */
    async copy(direction, paths, names, src, dst) {
      if (!dst.state.path) return dst.say('That side has no folder open yet.', true);
      const c = await window.portal.transferConflicts(direction, dst.state.path, names);
      if (c.error) return src.say(c.error, true);
      if (c.conflicts.length) {
        const list = c.conflicts.slice(0, 6).join(', ') + (c.conflicts.length > 6 ? ', ...' : '');
        if (!(await confirm('Replace?', `These already exist in ${dst.state.path}:\n${list}\nReplace them?`, 'Replace'))) return;
      }
      // Copies run one at a time, in the order they were asked for. The folder is fixed now, so moving to another
      // folder while a copy waits does not change where it goes.
      this.queue.push({ direction, paths, names, src, dst, destDir: dst.state.path });
      if (this.running) {
        this.showQueue();
        return src.say(`Added ${names.length === 1 ? names[0] : `${names.length} items`} to the queue (${this.queue.length} waiting).`);
      }
      await this.runQueue();
    },
    /** Run the waiting copies one after another until the queue is empty. */
    async runQueue() {
      this.running = true;
      try {
        while (this.queue.length) {
          const job = this.queue.shift();
          this.current = job;
          this.busy(true);
          this.showQueue();
          let r;
          try {
            r = await window.portal.transfer(job.direction, job.paths, job.destDir);
          } catch (err) {
            r = { error: err.message };
          }
          if (job.dst.state.path === job.destDir) await job.dst.refresh(); // first, because it clears the message
          const left = this.queue.length ? ` ${this.queue.length} more waiting.` : '';
          if (r.error) job.src.say(r.error + left, !/^Cancelled/.test(r.error));
          else job.src.say(`Copied ${job.names.length === 1 ? job.names[0] : `${job.names.length} items`} (${fmtSize(r.bytes)}).${left}`);
        }
      } finally {
        this.running = false;
        this.current = null;
        this.menuOpen = false;
        this.busy(false);
        this.showQueue();
      }
    },
    /** Take one waiting copy out of the queue. */
    removeJob(job) {
      const i = this.queue.indexOf(job);
      if (i >= 0) this.queue.splice(i, 1);
      this.showQueue();
    },
    /** Short description of a copy for the queue list. */
    jobLabel(job) {
      const what = job.names.length === 1 ? job.names[0] : `${job.names.length} items`;
      const arrow = job.direction === 'up' ? '↑' : job.direction === 'down' ? '↓' : '→';
      return `${arrow} ${what} to ${job.destDir}`;
    },
    toggleMenu() {
      this.menuOpen = !this.menuOpen;
      this.showQueue();
    },
    /** Forget the copies that are waiting. The one running now carries on (use Cancel to stop it). */
    clearQueue() {
      this.queue.length = 0;
      this.showQueue();
    },
    showQueue() {
      const n = this.queue.length;
      this.queueText.textContent = n ? `${n} waiting` : '';
      const open = this.menuOpen && this.running;
      this.menuBtn.setAttribute('aria-expanded', String(open));
      this.menuList.hidden = !open;
      if (!open) return;
      const row = (job, running) => el('div', { class: 'fm-queue-row' },
        el('span', { class: 'fm-queue-state', text: running ? 'Copying' : 'Waiting' }),
        el('span', { class: 'fm-queue-name', text: this.jobLabel(job), title: job.paths.join('\n') }),
        el('button', { type: 'button', text: running ? 'Cancel' : 'Remove', on: { click: () => (running ? window.portal.cancelTransfer() : this.removeJob(job)) } }));
      this.menuList.replaceChildren(
        el('div', { class: 'fm-queue-head' },
          el('button', { type: 'button', text: 'Cancel current copy', on: { click: () => window.portal.cancelTransfer() } }),
          el('button', { type: 'button', text: 'Clear queue', disabled: !n, on: { click: () => this.clearQueue() } })),
        ...(this.current ? [row(this.current, true)] : []),
        ...this.queue.map((job) => row(job, false)),
        el('div', { class: 'fm-queue-note', text: 'Cancel stops the copy that is running; the next one then starts. Clear queue and Remove only affect waiting copies.' }),
      );
    },
    busy(on) {
      this.progress.hidden = !on;
      this.progressBar.value = 0;
      this.progressText.textContent = '';
    },
  };

  const filesTool = {
    title: 'Files',
    build(pane) {
      pane.addEventListener('keydown', (ev) => {
        if (!(ev.ctrlKey || ev.metaKey) || ev.key.toLowerCase() !== 'f') return;
        ev.preventDefault();
        panes[panel.active].search.select();
        panes[panel.active].search.focus();
      });
      panes.local = makePane('local', 'This computer');
      panes.remote = makePane('remote', 'Server');
      const up = el('button', { type: 'button', text: 'Upload →', on: { click: () => panel.transfer('local') } });
      const down = el('button', { type: 'button', text: '← Download', on: { click: () => panel.transfer('remote') } });
      panel.progressBar = el('progress', { max: 1, value: 0 });
      panel.progressText = el('span', { class: 'fm-progress-text' });
      panel.queueText = el('span', { class: 'fm-queue-text' });
      panel.menuBtn = el('button', { type: 'button', text: '…', title: 'Queue and cancel', attrs: { 'aria-expanded': 'false', 'aria-label': 'Queue and cancel' }, on: { click: () => panel.toggleMenu() } });
      panel.menuList = el('div', { class: 'fm-queue-list', hidden: true });
      panel.progress = el('div', { class: 'fm-progress', hidden: true }, panel.progressBar, panel.progressText, panel.queueText, panel.menuBtn);
      panel.progressWrap = el('div', { class: 'fm-progress-wrap' }, panel.menuList, panel.progress); // the list pops up above the bar
      const actions = el('div', { class: 'fm-toolbar' }, up, down, el('span', { class: 'fm-acting', text: 'Select items, then Upload or Download (or press F5, or drag across). You can also drag files in from other apps.' }));
      pane.append(actions, el('div', { class: 'fm' }, panes.local.box, panes.remote.box), panel.progressWrap);
      // click anywhere else, or press Escape, to close the menu
      document.addEventListener('click', (ev) => {
        if (panel.menuOpen && !ev.composedPath().includes(panel.progressWrap)) {
          panel.menuOpen = false;
          panel.showQueue();
        }
      });
      document.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape' && panel.menuOpen) {
          panel.menuOpen = false;
          panel.showQueue();
        }
      });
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
      panel.queue.length = 0;
      panel.menuOpen = false;
      if (panel.menuList) panel.showQueue(); // not built yet before the Files tab is first opened
      for (const p of Object.values(panes)) {
        p.state.loaded = false;
        p.state.entries = [];
        p.state.path = '';
        p.state.selected.clear();
        p.clearView();
        p.say('');
        p.list.replaceChildren();
      }
    },
  };
  Tools.register('files', filesTool);
})();
