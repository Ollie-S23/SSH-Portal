// tools.js: shows one built-in tool (the Terminal tab) at a time in the panel under the tab bar,
// and has a tiny helper for building page elements. Loaded before tool-terminal.js and renderer.js.

const Tools = (() => {
  const registry = new Map(); // name -> { build(container), onShow(), reset(context) }
  const built = new Set();
  let context = {};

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
    tool.onShow?.(context);
  }

  function hide() {
    document.getElementById('tool-panel').hidden = true;
  }

  /** Called after connecting and after disconnecting. */
  function reset(newContext = {}) {
    context = newContext;
    hide();
    for (const tool of registry.values()) tool.reset?.(context);
  }

  return { el, register, show, hide, reset };
})();
