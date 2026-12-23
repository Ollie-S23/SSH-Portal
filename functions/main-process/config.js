/**
 * @file config.js: reads config.yaml, the file that switches app features on and off.
 *
 * Electron type: MAIN PROCESS (helper module, loaded by main-state.js with require; uses no Electron APIs).
 *   Why: It reads config.yaml from disk with fs before the window exists. Free of Electron, so it can be tested with
 *   plain Node.
 *
 * No Electron code here, so it can be tested on its own. It understands the small part of YAML
 * the config file uses: "section:" lines, indented "key: value" lines, and # comments.
 * A line that is commented out (or deleted) simply uses the default value below.
 * Mistakes never stop the app: a bad line is skipped, a warning is shown, and the default is used.
 */

const fs = require('fs');

/**
 * A single setting's rule: what type of value it accepts and what it falls back to.
 * @typedef {Object} SettingRule
 * @property {'boolean'|'integer'} type - the kind of value the setting holds
 * @property {boolean|number} default - value used when the line is missing or invalid
 * @property {number} [min] - smallest allowed value (integers only)
 * @property {number} [max] - largest allowed value (integers only)
 */

// =================================================================================================
// EVERY SETTING: ITS TYPE AND DEFAULT
// =================================================================================================
/**
 * Every setting: its default and what it accepts. Sections and keys must match config.yaml.
 * @type {Record<string, Record<string, SettingRule>>}
 */
const SCHEMA = {
  // How the user logs in and what gets opened after connecting.
  connection: {
    password_login: { type: 'boolean', default: true },
    key_file_login: { type: 'boolean', default: true },
    auto_detect: { type: 'boolean', default: true },
    auto_detect_max_pages: { type: 'integer', default: 12, min: 1, max: 12 },
    custom_pages: { type: 'boolean', default: true },
    ssh_tunnels: { type: 'boolean', default: true },
    accept_self_signed_certs: { type: 'boolean', default: true },
  },
  // The saved-connections list and the recent-connections history.
  saved: {
    saved_list: { type: 'boolean', default: true },
    recent_list: { type: 'boolean', default: true },
    recent_max: { type: 'integer', default: 15, min: 1, max: 50 },
  },
  // Buttons on the tab bar and whether web pages keep their cookies/storage.
  tabs: {
    reload_button: { type: 'boolean', default: true },
    disconnect_button: { type: 'boolean', default: true },
    fullscreen_button: { type: 'boolean', default: true },
    new_tab_button: { type: 'boolean', default: true },
    remember_site_data: { type: 'boolean', default: true },
    downloads_button: { type: 'boolean', default: true },
    downloads_ask_where: { type: 'boolean', default: false },
  },
  // Built-in tool tabs (file browser and terminals).
  tools: {
    file_browser: { type: 'boolean', default: true },
    terminal: { type: 'boolean', default: true },
    local_terminal: { type: 'boolean', default: true },
  },
  // The theme picker and its import/export/template/delete actions.
  themes: {
    theme_picker: { type: 'boolean', default: true },
    import: { type: 'boolean', default: true },
    export: { type: 'boolean', default: true },
    template: { type: 'boolean', default: true },
    delete: { type: 'boolean', default: true },
  },
  // The "Check for updates" button.
  updates: {
    update_button: { type: 'boolean', default: true },
  },
};

// =================================================================================================
// READING CONFIG.YAML LINE BY LINE
// =================================================================================================
/**
 * Build a settings object where every key holds its default value.
 * A new object is made on every call, so callers can change it freely.
 * @returns {Record<string, Record<string, boolean|number>>} a fresh copy of the default settings
 */
function defaults() {
  const out = {};
  // Walk every section, then every key inside it, copying the rule's default value.
  for (const [section, keys] of Object.entries(SCHEMA)) {
    out[section] = {};
    for (const [key, rule] of Object.entries(keys)) out[section][key] = rule.default;
  }
  return out;
}

/**
 * Remove a trailing # comment, leaving any # inside quotes alone.
 * @param {string} line - one raw line of config.yaml
 * @returns {string} the line without its comment
 */
function stripComment(line) {
  let quote = ''; // the quote character we are currently inside, or '' when outside quotes
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      // Inside a quoted value: only the matching quote ends it.
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      // Start of a quoted value.
      quote = ch;
    } else if (ch === '#') {
      // A # outside quotes starts a comment: drop it and everything after.
      return line.slice(0, i);
    }
  }
  return line;
}

/**
 * Convert the text after "key:" using the setting's type.
 * @param {string} raw - the text after the colon
 * @param {SettingRule} rule - the setting's rule from SCHEMA
 * @returns {{value: boolean|number} | {error: string}} the converted value, or a message saying what to use instead
 */
function convert(raw, rule) {
  let text = raw.trim();
  // Accept values wrapped in matching quotes, e.g. "true" or '12'.
  if (/^(".*"|'.*')$/.test(text)) text = text.slice(1, -1).trim();
  if (rule.type === 'boolean') {
    // true/false in any letter case.
    if (/^true$/i.test(text)) return { value: true };
    if (/^false$/i.test(text)) return { value: false };
    return { error: 'use true or false' };
  }
  // Integer settings: must be a whole number (optionally negative) and within min..max.
  if (!/^-?\d+$/.test(text)) return { error: `use a whole number from ${rule.min} to ${rule.max}` };
  const n = Number(text);
  if (n < rule.min || n > rule.max) return { error: `use a whole number from ${rule.min} to ${rule.max}` };
  return { value: n };
}

/**
 * Read the text of a config file.
 * Starts from the defaults and overwrites each setting found in the text. Problems are
 * collected as warnings (with line numbers) instead of being thrown.
 * @param {string} text - contents of config.yaml
 * @returns {{features: Record<string, Record<string, boolean|number>>, warnings: string[]}}
 */
function parseConfig(text) {
  const features = defaults();
  const warnings = [];
  const seen = new Set(); // "section.key" names already set, to warn about duplicates
  let section = null; // current section name, or '' for an unknown one (its lines are skipped)

  // Handle both Windows (\r\n) and Unix (\n) line endings.
  String(text).split(/\r?\n/).forEach((rawLine, index) => {
    const lineNo = index + 1; // people count lines from 1
    const line = stripComment(rawLine).replace(/\s+$/, '');
    if (!line.trim()) return; // blank or comment-only line
    // YAML forbids tabs for indentation, so reject them with a clear message.
    if (/\t/.test(line.match(/^\s*/)[0])) {
      warnings.push(`config.yaml line ${lineNo}: use spaces, not tabs, to indent.`);
      return;
    }
    const indent = line.match(/^ */)[0].length;
    // Every useful line looks like "name: value" (value may be empty for a section header).
    const m = line.trim().match(/^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$/);
    if (!m) {
      warnings.push(`config.yaml line ${lineNo}: couldn't read this line, so it was ignored.`);
      return;
    }
    const [, name, value] = m;

    // Unindented line: a section header such as "tabs:".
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

    // Indented line: a setting inside the current section.
    if (!section) {
      // null means no section header has appeared yet; '' means we're inside a bad section
      // (already warned about), so its settings are skipped silently.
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
      // Invalid value: warn and fall back to the default (even if an earlier line set it).
      warnings.push(`config.yaml line ${lineNo}: "${section}.${name}" ${result.error}. Using the default (${rule.default}).`);
      features[section][name] = rule.default;
    } else {
      features[section][name] = result.value;
    }
  });

  return { features, warnings };
}

// =================================================================================================
// FINDING THE FILE
// =================================================================================================
/**
 * Load the first config.yaml found in the given paths. If none can be read, everything is on.
 * @param {string[]} candidates - file paths, most preferred first
 * @returns {{features: object, warnings: string[], source: string|null}} the settings, any warnings,
 *   and the path that was read (null when no file was found)
 */
function loadConfig(candidates) {
  for (const file of candidates) {
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      continue; // missing or unreadable: try the next candidate
    }
    return { ...parseConfig(text), source: file };
  }
  // No file could be read: run with every feature on.
  return { features: defaults(), warnings: ['config.yaml was not found, so every feature is on.'], source: null };
}

module.exports = { SCHEMA, defaults, parseConfig, loadConfig };
