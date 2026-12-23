/**
 * @file tools.js: shared helpers for the built-in tools (Files and Terminal): building page elements,
 * formatting sizes and dates, small question/confirm dialogs, and showing one tool at a time in the panel.
 * Loaded before tool-files.js, tool-terminal.js and the renderer-*.js files.
 *
 * Electron type: RENDERER PROCESS (app screen script, loaded by a <script> tag in index.html before the tools).
 *   Why: It builds page elements and dialogs and switches the tool panel, which is screen work. Sandboxed: it
 *   reaches the main process only through window.portal.
 */

/**
 * A tool shown in the side panel.
 * @typedef {Object} Tool
 * @property {string} [title] - name shown for the tool
 * @property {(container: HTMLElement) => void} build - fills the tool's pane the first time it is shown
 * @property {(context: {home: string}) => void} [onShow] - called every time the tool is shown
 * @property {(context: {home: string}) => void} [reset] - called after connecting or disconnecting
 * @property {HTMLElement} [pane] - set by Tools.show once the tool has been built
 */

/**
 * Shared helpers for the tool panel.
 * @namespace Tools
 */
const Tools = (() => {
  const registry = new Map(); // name -> { title, build(container), onShow(), reset(context) }
  const built = new Set(); // names of tools whose pane has already been built
  const progressHandlers = []; // callbacks for transfer progress messages from main-files.js
  let active = null; // name of the tool on screen, or null
  let context = { home: '' }; // shared info for tools; home is this computer's home folder

  // ===============================================================================================
  // BUILDING PAGE ELEMENTS
  //   el() makes an element with text, attributes and events. Text always goes in as textContent, never HTML.
  // ===============================================================================================
  /**
   * Make an element. props: class, text, attrs, on (events); anything else is set as a property.
   * @memberof Tools
   * @param {string} tag - element name, e.g. 'div'
   * @param {Object} [props] - settings for the element; null/undefined values are skipped
   * @param {...(Node|string|Array|null|false)} children - child nodes or text; falsy ones are skipped, arrays are flattened
   * @returns {HTMLElement}
   * @example el('button', { class: 'primary', text: 'OK', on: { click: save } })
   */
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value; // textContent, so it is never parsed as HTML
      else if (key === 'attrs') for (const [a, v] of Object.entries(value)) node.setAttribute(a, v);
      else if (key === 'on') for (const [ev, fn] of Object.entries(value)) node.addEventListener(ev, fn);
      else node[key] = value;
    }
    for (const child of children.flat()) if (child) node.append(child);
    return node;
  }

  // ===============================================================================================
  // FORMATTING SIZES, DATES AND PERMISSIONS
  // ===============================================================================================
  /**
   * 1536 -> "1.5 KB"
   * @memberof Tools
   * @param {number} bytes
   * @returns {string} '' when bytes isn't a number
   */
  function fmtSize(bytes) {
    if (!Number.isFinite(bytes)) return '';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let n = bytes;
    let i = 0;
    // Divide by 1024 until the number is small enough for its unit.
    while (n >= 1024 && i < units.length - 1) {
      n /= 1024;
      i++;
    }
    // Whole bytes as-is; otherwise one decimal below 10 ("1.5 KB") and none above ("15 KB").
    return `${i === 0 ? n : n.toFixed(n < 10 ? 1 : 0)} ${units[i]}`;
  }

  /**
   * A timestamp as "YYYY-MM-DD HH:MM" in local time.
   * @memberof Tools
   * @param {number} ms - milliseconds since 1970
   * @returns {string} '' when ms is 0 or missing
   */
  function fmtTime(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, '0'); // two digits, e.g. 7 -> "07"
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  /**
   * "rwxr-xr-x" for a permission number.
   * @memberof Tools
   * @param {number} mode - Unix permission bits, e.g. 0o755
   * @returns {string} '' when mode isn't an integer
   */
  function fmtMode(mode) {
    if (!Number.isInteger(mode)) return '';
    // Owner, group, others: each is 3 bits (read=4, write=2, execute=1), at shifts 6, 3 and 0.
    return [6, 3, 0].map((shift) => `${mode & (4 << shift) ? 'r' : '-'}${mode & (2 << shift) ? 'w' : '-'}${mode & (1 << shift) ? 'x' : '-'}`).join('');
  }

  // ===============================================================================================
  // DIALOGS: ASK, ASK WITH A TICK BOX, CONFIRM
  //   One shared <dialog id="dialog"> in index.html, filled in and shown for each question.
  // ===============================================================================================

  /**
   * Show the shared modal dialog and wait for the user to close it.
   * @param {Object} o
   * @param {string} o.title - heading
   * @param {string} [o.text] - explanation under the heading
   * @param {boolean} [o.input] - show a text field
   * @param {string} [o.value] - starting text for the field
   * @param {string} [o.ok] - label of the OK button
   * @param {boolean} [o.danger] - style the OK button as destructive
   * @param {{text: string, value?: boolean, note?: (value: string) => Promise<string>|string}} [o.check]
   *   - show a tick box; `note` is called as the user types to show a hint under the field
   * @returns {Promise<boolean|string|{value: string, checked: boolean}|null>} depends on the options:
   *   with input and check: {value, checked} or null; with input: the text or null; otherwise true/false
   */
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
    // If a note function was given, refresh the note 250 ms after the user stops typing.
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
          // Clean up so the next dialog starts fresh.
          clearTimeout(timer);
          field.oninput = null;
          // The OK button submits with value "ok"; Escape or Cancel leave 'cancel' (set below).
          const accepted = dlg.returnValue === 'ok';
          if (check) resolve(accepted ? { value: input ? field.value : '', checked: checkBox.checked } : null);
          else resolve(accepted ? (input ? field.value : true) : input ? null : false);
        },
        { once: true },
      );
      dlg.returnValue = 'cancel';
      dlg.showModal();
      // Focus the text field (selected, so typing replaces it), or Cancel for a yes/no question
      // so that pressing Enter by accident doesn't confirm something destructive.
      if (input) {
        field.focus();
        field.select();
      } else {
        document.getElementById('dlg-cancel').focus();
      }
    });
  }

  /**
   * Ask for a line of text. Resolves to the text, or null if cancelled.
   * @memberof Tools
   * @param {string} title
   * @param {string} text
   * @param {string} [value] - starting text
   * @param {string} [ok] - OK button label
   * @returns {Promise<string|null>}
   */
  const ask = (title, text, value = '', ok = 'OK') => openDialog({ title, text, input: true, value, ok });
  /**
   * Ask for a line of text plus a tick box. Resolves to { value, checked }, or null if cancelled.
   * @memberof Tools
   * @param {string} title
   * @param {string} text
   * @param {string} value - starting text
   * @param {string} ok - OK button label
   * @param {string} checkText - label next to the tick box
   * @param {boolean} checkValue - whether the box starts ticked
   * @param {(value: string) => Promise<string>|string} [note] - returns a hint to show while typing
   * @returns {Promise<{value: string, checked: boolean}|null>}
   */
  const askCheck = (title, text, value, ok, checkText, checkValue, note) =>
    openDialog({ title, text, input: true, value, ok, check: { text: checkText, value: checkValue, note } });
  /**
   * Ask yes/no. Resolves to true or false.
   * @memberof Tools
   * @param {string} title
   * @param {string} text
   * @param {string} [ok] - OK button label
   * @param {boolean} [danger] - style the OK button as destructive
   * @returns {Promise<boolean>}
   */
  const confirm = (title, text, ok = 'OK', danger = false) => openDialog({ title, text, ok, danger });
  /**
   * Ask yes/no with a tick box. Resolves to { checked }, or null if cancelled.
   * @memberof Tools
   * @param {string} title
   * @param {string} text
   * @param {string} ok - OK button label
   * @param {string} checkText - label next to the tick box
   * @param {boolean} checkValue - whether the box starts ticked
   * @returns {Promise<{checked: boolean}|null>}
   */
  const confirmCheck = (title, text, ok, checkText, checkValue) => openDialog({ title, text, ok, check: { text: checkText, value: checkValue } });

  // ===============================================================================================
  // TOOL PANEL: REGISTER, SHOW AND HIDE THE TOOLS
  //   Files and Terminal register here. Each tool's pane is built inside #tool-panel the first time it is shown.
  // ===============================================================================================

  /**
   * Add a tool so it can be shown in the panel.
   * @memberof Tools
   * @param {string} name - unique name used with show()
   * @param {Tool} tool
   */
  function register(name, tool) {
    registry.set(name, tool);
  }

  /**
   * Show one tool in the panel and hide the others. The tool's pane is built the first time.
   * @memberof Tools
   * @param {string} name - a registered tool name; unknown names are ignored
   */
  function show(name) {
    const tool = registry.get(name);
    if (!tool) return;
    const panel = document.getElementById('tool-panel');
    panel.hidden = false;
    // Hide every other tool's pane (panes that haven't been built yet have none).
    for (const [n, t] of registry) if (t.pane) t.pane.hidden = n !== name;
    // Build lazily, so tools the user never opens cost nothing.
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

  /**
   * Hide the tool panel.
   * @memberof Tools
   */
  function hide() {
    document.getElementById('tool-panel').hidden = true;
    active = null;
  }

  /**
   * Called after connecting (context.home is this computer's home folder) and after disconnecting.
   * @memberof Tools
   * @param {{home: string}} [newContext]
   */
  function reset(newContext = { home: '' }) {
    context = newContext;
    hide();
    for (const tool of registry.values()) tool.reset?.(context);
  }

  // ===============================================================================================
  // FILES DROPPED OUTSIDE THE FILES PANES
  // ===============================================================================================
  // A file dropped outside the Files panes would make the window open that file instead of the app, so ignore it.
  for (const type of ['dragover', 'drop']) {
    window.addEventListener(type, (ev) => {
      // Panes that handle drops call preventDefault themselves; leave those (and non-file drags) alone.
      if (ev.defaultPrevented || !ev.dataTransfer?.types.includes('Files')) return;
      ev.preventDefault();
      ev.dataTransfer.dropEffect = 'none'; // show the "not allowed" cursor
    });
  }

  // ===============================================================================================
  // COPY PROGRESS MESSAGES FROM main-files.js
  // ===============================================================================================
  /**
   * Listen for transfer progress messages from main-files.js.
   * @memberof Tools
   * @param {(info: object) => void} fn
   */
  const onProgress = (fn) => progressHandlers.push(fn);
  // One IPC listener that fans out to every registered handler.
  window.portal?.onProgress((info) => progressHandlers.forEach((fn) => fn(info)));

  return { el, fmtSize, fmtTime, fmtMode, ask, askCheck, confirm, confirmCheck, register, show, hide, reset, onProgress, active: () => active };
})();
