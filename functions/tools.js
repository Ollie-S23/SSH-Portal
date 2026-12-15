// tools.js: shared helpers for the built-in tools (Files and Terminal): building page elements,
// formatting sizes and dates, small question/confirm dialogs, and showing one tool at a time in the panel.
// Loaded before tool-files.js, tool-terminal.js and renderer.js.
// 

const Tools = (() => {
  const registry = new Map(); // name -> { title, build(container), onShow(), reset(context) }
  const built = new Set();
  const progressHandlers = [];
  let active = null;
  let context = { home: '' };

  /** Make an element. props: class, text, attrs, on (events); anything else is set as a property. */
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key === 'attrs') for (const [a, v] of Object.entries(value)) node.setAttribute(a, v);
      else if (key === 'on') for (const [ev, fn] of Object.entries(value)) node.addEventListener(ev, fn);
      else node[key] = value;
    }
    for (const child of children.flat()) if (child) node.append(child);
    return node;
  }

  /** 1536 -> "1.5 KB" */
  function fmtSize(bytes) {
    if (!Number.isFinite(bytes)) return '';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let n = bytes;
    let i = 0;
    while (n >= 1024 && i < units.length - 1) {
      n /= 1024;
      i++;
    }
    return `${i === 0 ? n : n.toFixed(n < 10 ? 1 : 0)} ${units[i]}`;
  }

  function fmtTime(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  /** "rwxr-xr-x" for a permission number. */
  function fmtMode(mode) {
    if (!Number.isInteger(mode)) return '';
    return [6, 3, 0].map((shift) => `${mode & (4 << shift) ? 'r' : '-'}${mode & (2 << shift) ? 'w' : '-'}${mode & (1 << shift) ? 'x' : '-'}`).join('');
  }

  // ---- Dialog (the <dialog id="dialog"> in index.html) ----

  function openDialog({ title, text, input, value, ok, danger, check }) {
    const dlg = document.getElementById('dialog');
    document.getElementById('dlg-title').textContent = title;
    document.getElementById('dlg-text').textContent = text || '';
    document.getElementById('dlg-text').hidden = !text;
    const field = document.getElementById('dlg-input');
    field.hidden = !input;
    field.value = value || '';
    const checkRow = document.getElementById('dlg-check-row');
    const checkBox = document.getElementById('dlg-check');
    checkRow.hidden = !check;
    const note = document.getElementById('dlg-note');
    note.hidden = true;
    note.textContent = '';
    let timer = null;
    field.oninput = check?.note
      ? () => {
          clearTimeout(timer);
          timer = setTimeout(async () => {
            note.textContent = (await check.note(field.value)) || '';
            note.hidden = !note.textContent;
          }, 250);
        }
      : null;
    if (check) {
      document.getElementById('dlg-check-text').textContent = check.text;
      checkBox.checked = Boolean(check.value);
    }
    const okBtn = document.getElementById('dlg-ok');
    okBtn.textContent = ok || 'OK';
    okBtn.classList.toggle('danger', Boolean(danger));
    return new Promise((resolve) => {
      dlg.addEventListener(
        'close',
        () => {
          clearTimeout(timer);
          field.oninput = null;
          const accepted = dlg.returnValue === 'ok';
          if (check && input) resolve(accepted ? { value: field.value, checked: checkBox.checked } : null);
          else resolve(accepted ? (input ? field.value : true) : input ? null : false);
        },
        { once: true },
      );
      dlg.returnValue = 'cancel';
      dlg.showModal();
      if (input) {
        field.focus();
        field.select();
      } else {
        document.getElementById('dlg-cancel').focus();
      }
    });
  }

  /** Ask for a line of text. Resolves to the text, or null if cancelled. */
  const ask = (title, text, value = '', ok = 'OK') => openDialog({ title, text, input: true, value, ok });
  /** Ask for a line of text plus a tick box. Resolves to { value, checked }, or null if cancelled. */
  const askCheck = (title, text, value, ok, checkText, checkValue, note) =>
    openDialog({ title, text, input: true, value, ok, check: { text: checkText, value: checkValue, note } });
  /** Ask yes/no. Resolves to true or false. */
  const confirm = (title, text, ok = 'OK', danger = false) => openDialog({ title, text, ok, danger });

  // ---- Panel ----

  function register(name, tool) {
    registry.set(name, tool);
  }

  function show(name) {
    const tool = registry.get(name);
    if (!tool) return;
    const panel = document.getElementById('tool-panel');
    panel.hidden = false;
    for (const [n, t] of registry) if (t.pane) t.pane.hidden = n !== name;
    if (!built.has(name)) {
      tool.pane = el('div', { class: 'pane' });
      panel.append(tool.pane);
      tool.build(tool.pane);
      built.add(name);
    }
    tool.pane.hidden = false;
    active = name;
    tool.onShow?.(context);
  }

  function hide() {
    document.getElementById('tool-panel').hidden = true;
    active = null;
  }

  /** Called after connecting (context.home is this computer's home folder) and after disconnecting. */
  function reset(newContext = { home: '' }) {
    context = newContext;
    hide();
    for (const tool of registry.values()) tool.reset?.(context);
  }

  // A file dropped outside the Files panes would make the window open that file instead of the app, so ignore it.
  for (const type of ['dragover', 'drop']) {
    window.addEventListener(type, (ev) => {
      if (ev.defaultPrevented || !ev.dataTransfer?.types.includes('Files')) return;
      ev.preventDefault();
      ev.dataTransfer.dropEffect = 'none';
    });
  }

  const onProgress = (fn) => progressHandlers.push(fn);
  window.portal?.onProgress((info) => progressHandlers.forEach((fn) => fn(info)));

  return { el, fmtSize, fmtTime, fmtMode, ask, askCheck, confirm, register, show, hide, reset, onProgress, active: () => active };
})();
