/**
 * @file renderer-tab-bar.js: the tab bar after connecting, and switching between it and the connect screen.
 *
 * Electron type: RENDERER PROCESS (app screen script, a part of renderer.js).
 *   Why: It draws and drives part of the interface, which is the renderer's job. Like renderer.js it is
 *   sandboxed and asks the main process for everything through window.portal. index.html loads it with a
 *   <script> tag before renderer.js; classic scripts on one page share one global scope, so its top-level
 *   names (functions, state) are visible to the other renderer-*.js files and renderer.js.
 *
 * Moved out of renderer.js: "AFTER CONNECTING: THE TAB BAR" and "SWITCHING SCREENS".
 */

// =================================================================================================
// AFTER CONNECTING: THE TAB BAR
//   Draws the tabs (Terminal, Files, then the web pages). Clicking one asks main-web-views.js to show that web page,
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
  renderRememberBtn(); // and the "Remembered" button next to it (renderer-address-tabs.js)
}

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
