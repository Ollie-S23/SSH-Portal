/**
 * @file tool-terminal.js: the "Terminal" tab. Any number of command-line sessions, each in its own small tab:
 *   "Server N"        a shell on the server over the same SSH login
 *   "This computer N" a shell on your own computer (can be switched off in config.yaml)
 * Use "+ Server" and "+ This computer" to open more, click a tab to swap, and x to close one.
 * Shown with xterm.js (https://xtermjs.org, MIT licence). Every session keeps running while you look at another one.
 * Talks to main-terminal.js through window.portal.
 *
 * Electron type: RENDERER PROCESS (app screen script, loaded by a <script> tag in index.html).
 *   Why: It draws the terminals with xterm.js, a browser library. The shells themselves run in main-terminal.js (ssh2 or
 *   node-pty), because the sandboxed screen can't start processes; output and keys pass through window.portal.
 */

(() => {
  const { el } = Tools;
  const MAX = 12; // keep in sync with MAX_TERMINALS in main-terminal.js

  // ===============================================================================================
  // TERMINAL COLOURS FROM THE THEME
  // ===============================================================================================
  /**
   * Read the terminal colours from the active theme so the terminals always match the rest of the app.
   * CSS variables can't be read as colours directly, so a hidden element is given each variable as its
   * colour and the browser's computed value is read back.
   * @returns {{background: string, foreground: string, cursor: string, selectionBackground: string}} an xterm.js theme
   */
  function themeColours() {
    const probe = document.createElement('div');
    document.body.appendChild(probe);
    const read = (name) => {
      probe.style.color = `var(--${name})`;
      return getComputedStyle(probe).color;
    };
    const colours = { background: read('bg'), foreground: read('text'), cursor: read('accent'), selectionBackground: read('muted') };
    probe.remove();
    return colours;
  }

  // ===============================================================================================
  // SESSIONS AND STATE
  // ===============================================================================================
  /** The two kinds of session: the tab label and the message shown when the shell exits. */
  const KINDS = {
    ssh: { label: 'Server', ended: 'The session on the server has ended.' },
    local: { label: 'This computer', ended: 'The session on this computer has ended.' },
  };
  let sessions = new Map(); // id -> { id, kind, number, title, xterm, fit, host, msg, restart, box, tab, started }
  let counter = 0; // makes ids (t1, t2, ...) and never reuses one
  const numbers = { ssh: 0, local: 0 }; // per-kind counters for the "Server 1", "Server 2" ... labels
  let showing = null; // id of the session on screen
  let localOn = true; // whether "This computer" terminals are allowed (config.yaml)
  // Elements created in build():
  let strip = null; // the row of tabs and buttons
  let tabsBox = null; // holds the session tabs
  let addLocal = null; // the "+ This computer" button
  let stage = null; // holds every session's terminal box
  let hint = null; // short messages next to the buttons
  let available = true;

  // ===============================================================================================
  // SIZING AND STARTING A SHELL
  // ===============================================================================================
  /**
   * Resize the terminal to fill its box. Skipped while the box is hidden (it has no width then).
   * @param {object} s - a session
   */
  function refit(s) {
    if (!s?.fit || !s.host.offsetWidth) return;
    try {
      s.fit.fit();
    } catch {
      /* the panel is hidden or too small right now */
    }
  }

  /**
   * Start (or restart) the shell for a session through main-terminal.js.
   * Shows an error and a "Start a new session" button if it fails.
   * @param {object} s - a session
   * @returns {Promise<void>}
   */
  async function start(s) {
    if (!s.xterm || s.started) return;
    s.restart.hidden = true;
    s.msg.textContent = '';
    s.xterm.reset(); // clear the previous session's output
    refit(s); // get the right size before telling the shell how big it is
    const r = await window.portal.termOpen(s.id, s.kind, s.xterm.cols, s.xterm.rows);
    if (r.error) {
      s.msg.textContent = r.error;
      s.msg.className = 'fm-msg error';
      s.restart.hidden = false;
      return;
    }
    s.started = true;
    s.msg.className = 'fm-msg';
    if (showing === s.id) s.xterm.focus();
  }

  // ===============================================================================================
  // NEW SESSION: AN xterm.js TERMINAL WITH COPY AND PASTE
  // ===============================================================================================
  /**
   * Make a new session (a new tab) and show it.
   * @param {'ssh'|'local'} kind - a shell on the server or on this computer
   * @returns {string|undefined} the new session's id, or nothing if it wasn't created
   */
  function create(kind) {
    if (sessions.size >= MAX) return flash(`At most ${MAX} terminals can be open. Close one first.`);
    if (kind === 'local' && !localOn) return;
    counter += 1;
    numbers[kind] += 1;
    const id = `t${counter}`;
    // Build the session's elements: the terminal host, a status line and a restart button.
    const host = el('div', { class: 'term-host' });
    const msg = el('p', { class: 'fm-msg' });
    const s = { id, kind, number: numbers[kind], title: `${KINDS[kind].label} ${numbers[kind]}`, host, msg, started: false, xterm: null, fit: null };
    s.restart = el('button', { type: 'button', text: 'Start a new session', hidden: true, on: { click: () => start(s) } });
    s.box = el('div', { class: 'term', hidden: true }, host, el('div', { class: 'term-bar' }, s.restart, msg));
    // The tab: a label to swap to it and an × to close it.
    const label = el('button', { type: 'button', text: s.title, class: 'term-tab', attrs: { role: 'tab' }, on: { click: () => swap(id) } });
    const close = el('button', { type: 'button', text: '×', class: 'term-x', attrs: { 'aria-label': `Close ${s.title}`, title: 'Close this terminal' }, on: { click: () => closeSession(id) } });
    s.tab = el('span', { class: 'term-tabwrap' }, label, close);
    s.label = label;
    // xterm.js and its fit add-on are loaded by index.html as globals; they may be missing if npm install wasn't run.
    if (typeof Terminal === 'undefined' || typeof FitAddon === 'undefined') {
      msg.textContent = 'The terminal component is missing. Run "npm install" in the SSH Portal folder, then start the app again.';
      msg.className = 'fm-msg error';
    } else {
      const xterm = new Terminal({ fontFamily: 'Consolas, "Courier New", monospace', fontSize: 14, cursorBlink: true, scrollback: 5000, theme: themeColours() });
      const fit = new FitAddon.FitAddon();
      xterm.loadAddon(fit);
      s.xterm = xterm;
      s.fit = fit;
      sessions.set(id, s);
      // The box must be in the page before xterm.open, so xterm can measure it.
      stage.append(s.box);
      xterm.open(host);
      xterm.onData((data) => window.portal.termWrite(id, data)); // Tab goes to the shell, so completion works

      // Copy and paste through the system clipboard:
      //   Ctrl+C copies when text is selected (otherwise it is the normal Ctrl+C interrupt), Ctrl+Shift+C always copies;
      //   Ctrl+V / Ctrl+Shift+V paste; right-click copies a selection, or pastes when nothing is selected.
      /** Copy the selection; returns false if nothing was selected. */
      const copy = () => {
        if (!xterm.hasSelection()) return false;
        window.portal.clipboardWrite(xterm.getSelection());
        return true;
      };
      /** Paste the clipboard into the shell (xterm.paste handles bracketed-paste mode). */
      const paste = async () => {
        const text = await window.portal.clipboardRead();
        if (text) xterm.paste(text);
      };
      // Returning false stops xterm handling the key itself.
      xterm.attachCustomKeyEventHandler((e) => {
        if (e.type !== 'keydown' || !(e.ctrlKey || e.metaKey) || e.altKey) return true;
        const key = e.key.toLowerCase();
        if (key === 'c' && (e.shiftKey || xterm.hasSelection())) {
          e.preventDefault();
          if (copy()) xterm.clearSelection(); // so the next Ctrl+C is the normal interrupt
          return false;
        }
        if (key === 'v') {
          e.preventDefault(); // stop the browser pasting a second time
          paste();
          return false;
        }
        return true;
      });
      host.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        if (copy()) xterm.clearSelection();
        else paste();
      });
      // Tell the shell when the terminal's size changes, and refit whenever the box is resized.
      xterm.onResize(({ cols, rows }) => window.portal.termResize(id, cols, rows));
      new ResizeObserver(() => refit(s)).observe(host);
    }
    // Also reached when xterm is missing, so the tab still appears with its error message.
    sessions.set(id, s);
    if (!s.box.isConnected) stage.append(s.box);
    tabsBox.append(s.tab);
    swap(id);
    return id;
  }

  // ===============================================================================================
  // SWITCHING, CLOSING AND CLEARING SESSIONS
  // ===============================================================================================
  /**
   * Show a short message next to the buttons for 4 seconds.
   * @param {string} text
   */
  function flash(text) {
    hint.textContent = text;
    setTimeout(() => {
      // Only clear it if a newer message hasn't replaced it.
      if (hint.textContent === text) hint.textContent = '';
    }, 4000);
  }

  /**
   * Swap to another session.
   * @param {string} id - the session to show
   */
  function swap(id) {
    const target = sessions.get(id);
    if (!target) return;
    showing = id;
    hint.textContent = '';
    // Show only the target's box and highlight only its tab.
    for (const s of sessions.values()) {
      s.box.hidden = s !== target;
      s.label.classList.toggle('active', s === target);
    }
    refit(target);
    // Start the shell the first time a session is shown.
    if (!target.started) start(target);
    else target.xterm?.focus();
  }

  /**
   * Close one session: end its shell, remove its tab and show another one.
   * @param {string} id
   */
  function closeSession(id) {
    const s = sessions.get(id);
    if (!s) return;
    window.portal.termClose(id);
    s.xterm?.dispose();
    s.box.remove();
    s.tab.remove();
    sessions.delete(id);
    if (showing === id) {
      showing = null;
      // Show the most recently opened session that's left.
      const next = [...sessions.keys()].pop();
      if (next) swap(next);
      else hint.textContent = 'No terminals open. Use + Server or + This computer to start one.';
    }
  }

  /** Remove every session from the screen (main-connection.js closes the shells itself on disconnect). */
  function dropAll() {
    for (const s of sessions.values()) {
      s.xterm?.dispose();
      s.box.remove();
      s.tab.remove();
    }
    sessions = new Map();
    numbers.ssh = 0;
    numbers.local = 0;
    showing = null;
  }

  // ===============================================================================================
  // THE TERMINAL TOOL: BUILD THE TAB, SHOW, RESET
  // ===============================================================================================
  /** @type {Tool} */
  const termTool = {
    title: 'Terminal',
    /** Build the tab strip and the stage that holds the terminals. Runs once. */
    build(pane) {
      tabsBox = el('div', { class: 'term-tabs-list', attrs: { role: 'tablist' } });
      const addSsh = el('button', { type: 'button', text: '+ Server', class: 'term-add', on: { click: () => create('ssh') } });
      addLocal = el('button', { type: 'button', text: '+ This computer', class: 'term-add', hidden: !localOn, on: { click: () => create('local') } });
      hint = el('span', { class: 'fm-msg term-hint' });
      strip = el('div', { class: 'term-tabs' }, tabsBox, el('span', { class: 'tab-sep', text: '|' }), addSsh, addLocal, hint);
      stage = el('div', { class: 'term-stage' });
      pane.append(el('div', { class: 'term-wrap' }, strip, stage));
      // Output from a shell goes to its session's terminal.
      window.portal.onTermData((id, data) => sessions.get(id)?.xterm?.write(data));
      // When a shell ends, say so and offer to start a new one in the same tab.
      window.portal.onTermExit((id) => {
        const s = sessions.get(id);
        if (!s) return;
        s.started = false;
        s.xterm?.write(`\r\n[${KINDS[s.kind].ended}]\r\n`);
        s.restart.hidden = false;
      });
    },
    /** Each time the Terminal tab is shown. */
    onShow() {
      addLocal.hidden = !localOn;
      if (!sessions.size) create('ssh'); // the first time (or after every terminal was closed): open a server shell
      else if (showing) swap(showing);
    },
    /** After connecting or disconnecting: forget every session. */
    reset(context) {
      localOn = context?.localTerminal !== false;
      if (stage) {
        // Already built: also clear the tab strip.
        dropAll();
        tabsBox.replaceChildren();
        hint.textContent = '';
        addLocal.hidden = !localOn;
      } else {
        dropAll();
      }
    },
  };
  Tools.register('terminal', termTool);
})();
