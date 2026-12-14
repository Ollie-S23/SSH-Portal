// config.js: reads config.yaml, the file that switches app features on and off.
// No Electron code here, so it can be tested on its own. It understands the small part of YAML
// the config file uses: "section:" lines, indented "key: value" lines, and # comments.
// A line that is commented out (or deleted) simply uses the default value below.
// Mistakes never stop the app: a bad line is skipped, a warning is shown, and the default is used.

const fs = require('fs');

// Every setting: its default and what it accepts. Sections and keys must match config.yaml.
const SCHEMA = {
  connection: {
    password_login: { type: 'boolean', default: true },
    key_file_login: { type: 'boolean', default: true },
    auto_detect: { type: 'boolean', default: true },
    auto_detect_max_pages: { type: 'integer', default: 12, min: 1, max: 12 },
    custom_pages: { type: 'boolean', default: true },
    ssh_tunnels: { type: 'boolean', default: true },
    accept_self_signed_certs: { type: 'boolean', default: true },
  },
  saved: {
    saved_list: { type: 'boolean', default: true },
    recent_list: { type: 'boolean', default: true },
    recent_max: { type: 'integer', default: 15, min: 1, max: 50 },
  },
  tabs: {
    reload_button: { type: 'boolean', default: true },
    disconnect_button: { type: 'boolean', default: true },
    fullscreen_button: { type: 'boolean', default: true },
    new_tab_button: { type: 'boolean', default: true },
    remember_site_data: { type: 'boolean', default: true },
  },
  tools: {
    file_browser: { type: 'boolean', default: true },
    terminal: { type: 'boolean', default: true },
    local_terminal: { type: 'boolean', default: true },
  },
  themes: {
    theme_picker: { type: 'boolean', default: true },
    import: { type: 'boolean', default: true },
    export: { type: 'boolean', default: true },
    template: { type: 'boolean', default: true },
    delete: { type: 'boolean', default: true },
  },
  updates: {
    update_button: { type: 'boolean', default: true },
  },
};

/** @returns {Record<string, Record<string, boolean|number>>} a fresh copy of the default settings */
function defaults() {
  const out = {};
  for (const [section, keys] of Object.entries(SCHEMA)) {
    out[section] = {};
    for (const [key, rule] of Object.entries(keys)) out[section][key] = rule.default;
  }
  return out;
}

/** Remove a trailing # comment, leaving any # inside quotes alone. */
function stripComment(line) {
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#') {
      return line.slice(0, i);
    }
  }
  return line;
}

/** Convert the text after "key:" using the setting's type. Returns {value} or {error}. */
function convert(raw, rule) {
  let text = raw.trim();
  if (/^(".*"|'.*')$/.test(text)) text = text.slice(1, -1).trim();
  if (rule.type === 'boolean') {
    if (/^true$/i.test(text)) return { value: true };
    if (/^false$/i.test(text)) return { value: false };
    return { error: 'use true or false' };
  }
  if (!/^-?\d+$/.test(text)) return { error: `use a whole number from ${rule.min} to ${rule.max}` };
  const n = Number(text);
  if (n < rule.min || n > rule.max) return { error: `use a whole number from ${rule.min} to ${rule.max}` };
  return { value: n };
}

/**
 * Read the text of a config file.
 * @param {string} text - contents of config.yaml
 * @returns {{features: Record<string, Record<string, boolean|number>>, warnings: string[]}}
 */
function parseConfig(text) {
  const features = defaults();
  const warnings = [];
  const seen = new Set();
  let section = null; // current section name, or '' for an unknown one (its lines are skipped)

  String(text).split(/\r?\n/).forEach((rawLine, index) => {
    const lineNo = index + 1;
    const line = stripComment(rawLine).replace(/\s+$/, '');
    if (!line.trim()) return;
    if (/\t/.test(line.match(/^\s*/)[0])) {
      warnings.push(`config.yaml line ${lineNo}: use spaces, not tabs, to indent.`);
      return;
    }
    const indent = line.match(/^ */)[0].length;
    const m = line.trim().match(/^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$/);
    if (!m) {
      warnings.push(`config.yaml line ${lineNo}: couldn't read this line, so it was ignored.`);
      return;
    }
    const [, name, value] = m;

    if (indent === 0) {
      if (value !== '') {
        warnings.push(`config.yaml line ${lineNo}: "${name}" should be a section name with nothing after the colon.`);
        section = '';
      } else if (!SCHEMA[name]) {
        warnings.push(`config.yaml line ${lineNo}: unknown section "${name}" ignored.`);
        section = '';
      } else {
        section = name;
      }
      return;
    }

    if (!section) {
      if (section === null) warnings.push(`config.yaml line ${lineNo}: "${name}" is not inside a section, so it was ignored.`);
      return;
    }
    const rule = SCHEMA[section][name];
    if (!rule) {
      warnings.push(`config.yaml line ${lineNo}: unknown setting "${section}.${name}" ignored.`);
      return;
    }
    if (seen.has(`${section}.${name}`)) warnings.push(`config.yaml line ${lineNo}: "${section}.${name}" is set twice; the last one is used.`);
    seen.add(`${section}.${name}`);
    const result = convert(value, rule);
    if (result.error) {
      warnings.push(`config.yaml line ${lineNo}: "${section}.${name}" ${result.error}. Using the default (${rule.default}).`);
      features[section][name] = rule.default;
    } else {
      features[section][name] = result.value;
    }
  });

  return { features, warnings };
}

/**
 * Load the first config.yaml found in the given paths. If none can be read, everything is on.
 * @param {string[]} candidates - file paths, most preferred first
 * @returns {{features: object, warnings: string[], source: string|null}}
 */
function loadConfig(candidates) {
  for (const file of candidates) {
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    return { ...parseConfig(text), source: file };
  }
  return { features: defaults(), warnings: ['config.yaml was not found, so every feature is on.'], source: null };
}

module.exports = { SCHEMA, defaults, parseConfig, loadConfig };
